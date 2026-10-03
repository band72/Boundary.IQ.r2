// ─── Batch Deed Route ───────────────────────────────────────────────────────
import { Router } from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { runRepairPipeline, extractNamedParcels, detectOpenEnded } from '../services/Scripting/repair.js';
import { solveFromText } from '../services/Scripting/deedTextSolver.js';
import * as legalWriter from '../services/Scripting/legalWriter.js';
import * as db from '../services/diagnosticsDb.js';
import { isWordDocument, convertToPdf } from '../services/docConversion.js';
import { resolvePathCaseInsensitive } from '../services/pathUtils.js';
import * as geminiVision from '../services/geminiVision.js';
import crypto from 'crypto';
import * as lockService from '../services/lockService.js';
import { requireAuth, trackDeedUsage } from '../middleware/auth.js';
import { createChildLogger } from '../logger.js';
import { userSettingsStore } from '../services/db/context.js';
import admin from 'firebase-admin';
import { getMulterStoragePath, uploadToGcs } from '../services/storageUtils.js';
import { validateGeminiKey } from '../services/llm/geminiProvider.js';
import { extractTextFromPdf } from '../services/llm/pdfProcessor.js';
import { hasBoundaryKeywords, pruneLongText, stripAltaBoilerplate } from '../services/llm/ocrPostProcess.js';

const log = createChildLogger('batchDeed');
const router = Router();
router.use(requireAuth);

const PLAN_MAX_FILE_SIZE = {
  free: 0.5 * 1024 * 1024,
  basic: 1.0 * 1024 * 1024,
  pro: 10.0 * 1024 * 1024,
  enterprise: 20.0 * 1024 * 1024
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const destDir = getMulterStoragePath();
    const userId = req.user?.id || 0;
    const userDirName = String(userId).padStart(6, '0');
    const userUploadsDir = path.join(destDir, userDirName);
    if (!fs.existsSync(userUploadsDir)) {
      fs.mkdirSync(userUploadsDir, { recursive: true });
    }
    cb(null, userUploadsDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = uuidv4();
    const safeName = path.basename(file.originalname).replace(/[^a-zA-Z0-9.\-_]/g, '_');
    cb(null, `${uniqueSuffix}-${safeName}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 51 * 1024 * 1024 }
}); // 51MB per file

const MAX_FILE_SIZE = 51 * 1024 * 1024;
const PER_DEED_TIMEOUT_MS = 3 * 60 * 1000; // 3 min max per deed — prevents a single hung file from stalling the batch

function normalizeMime(file) {
  const mime = (file.mimetype || '').toLowerCase();
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'image/jpeg';
  if (mime.includes('png')) return 'image/png';
  if (mime.includes('webp')) return 'image/webp';
  if (mime.includes('pdf')) return 'application/pdf';
  if (mime.includes('text') || mime.includes('plain')) return 'text/plain';
  if (mime.includes('msword') || mime.includes('wordprocessing')) return 'application/msword';
  const ext = (file.originalname || '').split('.').pop()?.toLowerCase();
  const map = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain' };
  return map[ext] || 'image/jpeg';
}

function parsePrecisionRatio(precisionStr) {
  if (!precisionStr) return 0;
  try {
    const parts = precisionStr.split(':');
    if (parts.length > 1) {
      const cleaned = parts[1].replace(/,/g, '').replace('∞', '999999999').trim();
      const val = parseFloat(cleaned);
      if (!isNaN(val)) return val;
    }
  } catch {}
  return 0;
}

// NOTE: Per-user mutex — each user can only run one batch at a time.
// Multiple users can process concurrently. For local Ollama deployments,
// the global lock (lockService.acquire) is still available if needed.
router.post('/process', upload.array('images', 20), async (req, res) => {
  let keepAlive = null;
  let hasLock = false;
  let files = [];
  try {
    const store = userSettingsStore.getStore();
    if (store) store.aiRequestType = 'batch-deed';

    // BYO Google API key (Easy Deed form) — lets a user run a batch with their
    // own Gemini key. Forces the gemini provider for THIS request only
    // (AsyncLocalStorage-scoped); never logged. Validated against Google before
    // it's trusted to bypass the platform credit gate / raise the size ceiling —
    // otherwise any non-empty garbage string would grant those privileges.
    const rawGeminiKey = String(
      (req.body && req.body.geminiApiKey) || req.headers['x-gemini-api-key'] || ''
    ).trim();
    let byoGeminiKey = '';
    if (rawGeminiKey) {
      const isValidKey = await validateGeminiKey(rawGeminiKey);
      if (!isValidKey) {
        return res.status(400).json({
          error: 'The provided Gemini API key could not be verified. Please check the key and try again.',
          code: 'INVALID_GEMINI_KEY'
        });
      }
      byoGeminiKey = rawGeminiKey;
    }
    if (store && byoGeminiKey) {
      store.geminiApiKey = byoGeminiKey;
      store.activeProvider = 'gemini';
      if (!String(store.activeModel || '').toLowerCase().startsWith('gemini')) {
        store.activeModel = 'gemini-3.5-flash';
      }
    }

    if (!lockService.acquirePerUser(req.user.id)) {
      const elapsedSec = lockService.statusPerUser(req.user.id);
      return res.status(503).json({
        error: `You already have a batch running (${elapsedSec || 0}s elapsed). Please wait for it to finish before submitting another.`
      });
    }
    hasLock = true;

    files = req.files || [];
    if (!files || files.length === 0) {
      if (hasLock) lockService.releasePerUser(req.user.id);
      return res.status(400).json({ error: 'No images provided.' });
    }
    if (files.length > 20) {
      if (hasLock) lockService.releasePerUser(req.user.id);
      return res.status(400).json({ error: 'Maximum 20 images per batch.' });
    }

    // Check file extension limits
    const ALLOWED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'pdf', 'doc', 'docx', 'txt'];
    for (const f of files) {
      const ext = (f.originalname || '').split('.').pop()?.toLowerCase();
      if (!ext || !ALLOWED_EXTENSIONS.includes(ext)) {
        if (hasLock) lockService.releasePerUser(req.user.id);
        // Clean up uploaded files
        for (const fileToClean of files) {
          if (fileToClean.path && fs.existsSync(fileToClean.path)) {
            fs.unlinkSync(fileToClean.path);
          }
        }
        return res.status(400).json({
          error: `Unsupported file format. Supported formats: ${ALLOWED_EXTENSIONS.join(', ')}.`,
          code: 'UNSUPPORTED_FILE_FORMAT'
        });
      }
    }

    // Check file size limits based on billing plan. A BYO key raises the ceiling
    // to the pro tier (the user is paying Google directly for extraction).
    const userPlan = req.user.plan || 'free';
    const maxSizeBytes = byoGeminiKey
      ? Math.max(PLAN_MAX_FILE_SIZE[userPlan] || 0, PLAN_MAX_FILE_SIZE.pro)
      : (PLAN_MAX_FILE_SIZE[userPlan] || PLAN_MAX_FILE_SIZE.free);
    for (const f of files) {
      if (f.size > maxSizeBytes) {
        if (hasLock) lockService.releasePerUser(req.user.id);
        // Clean up uploaded files
        for (const fileToClean of files) {
          if (fileToClean.path && fs.existsSync(fileToClean.path)) {
            fs.unlinkSync(fileToClean.path);
          }
        }
        const planLimitStr = `${(maxSizeBytes / 1024 / 1024).toFixed(1)} MB`;
        return res.status(400).json({
          error: byoGeminiKey
            ? `File size limit exceeded. Files must be under ${planLimitStr}.`
            : `File size limit exceeded. Your plan (${userPlan}) allows files up to ${planLimitStr}.`,
          code: 'FILE_SIZE_LIMIT_EXCEEDED'
        });
      }
    }

    // Daily credit gate — skipped for BYO-key batches (no platform quota used).
    if (!byoGeminiKey) {
      const creditCheck = await db.checkDailyLimit(req.user.id, req.user.plan, req.user.role, files.length);
      if (!creditCheck.allowed) {
        if (hasLock) lockService.releasePerUser(req.user.id);
        // Clean up uploaded files
        for (const f of files) {
          if (f.path && fs.existsSync(f.path)) {
            fs.unlinkSync(f.path);
          }
        }
        return res.status(429).json({
          error: 'Daily credit limit reached.',
          code: 'DAILY_LIMIT_REACHED',
          used: creditCheck.used,
          limit: creditCheck.limit,
          requested: files.length,
          upgradeUrl: '/billing',
          message: req.user.plan === 'free'
            ? `This batch requires ${files.length} credits, but you only have ${creditCheck.limit - creditCheck.used} free credits remaining today. Upgrade to Pro for more solves, or paste your own Google API key.`
            : `This batch requires ${files.length} credits, but you only have ${creditCheck.limit - creditCheck.used} credits remaining today under your ${req.user.plan} plan.`,
        });
      }

      // Increment usage counter for all files in the batch
      await db.incrementDailyUsage(req.user.id, files.length);
    }

    const storageType = process.env.UPLOAD_STORAGE_TYPE || 'persistent';
    if (storageType === 'cloud') {
      if (!admin.apps || admin.apps.length === 0) {
        // Clean up uploaded files
        for (const fileToClean of files) {
          if (fileToClean.path && fs.existsSync(fileToClean.path)) {
            try { fs.unlinkSync(fileToClean.path); } catch {}
          }
        }
        return res.status(500).json({
          error: 'Firebase Admin SDK is not initialized. Cannot use Cloud Storage. Please contact the administrator or switch storage settings.'
        });
      }

      const userId = req.user?.id || 0;
      const userDirName = String(userId).padStart(6, '0');

      try {
        for (const file of files) {
          const destination = `uploads/${userDirName}/${path.basename(file.path)}`;
          const mime = normalizeMime(file);
          await uploadToGcs(file.path, destination, mime);
          file.gcsPath = destination;
        }
      } catch (uploadErr) {
        // Clean up uploaded files
        for (const fileToClean of files) {
          if (fileToClean.path && fs.existsSync(fileToClean.path)) {
            try { fs.unlinkSync(fileToClean.path); } catch {}
          }
        }
        return res.status(500).json({
          error: `Failed to upload files to Cloud Storage: ${uploadErr.message}`
        });
      }
    }

    const pobN = parseFloat(req.query.pobN) || 5000;
    const pobE = parseFloat(req.query.pobE) || 5000;
    const refName = req.query.refName || null;
    const refN = req.query.refN != null ? parseFloat(req.query.refN) : null;
    const refE = req.query.refE != null ? parseFloat(req.query.refE) : null;
    const units = req.query.units || 'Feet';
    const county = req.query.county || null;
    const state = req.query.state || null;
    const maxTurns = Math.max(1, Math.min(5, parseInt(req.query.maxTurns) || 3)); // Fix #5

    const activeProvider = geminiVision.getActiveProvider();
    const isLocalLLM = activeProvider === 'ollama' || activeProvider === 'openai';
    const concurrency = isLocalLLM ? 1 : (parseInt(req.query.concurrency) || 5);

    if (isLocalLLM && parseInt(req.query.concurrency) > 1) {
      log.warn({ provider: activeProvider, requested: req.query.concurrency }, 'Local provider active — capping BatchDeed concurrency to 1 to prevent OOM/timeouts');
    }

    const batchId = uuidv4();
    const results = new Array(files.length);

    await db.saveBatchRun(batchId, files.length, 0.0);

    // Start keepalive heartbeat immediately to prevent idle connection timeout
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    keepAlive = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        clearInterval(keepAlive);
        return;
      }
      try {
        res.write(' '); // write standard whitespace spacer to keep connection active
        if (res.flush) res.flush();
      } catch {
        clearInterval(keepAlive);
      }
    }, 15000);

    // Process with concurrency limiter
    const active = 0;
    const queue = files.map((file, index) => async () => {
      const fileName = file.originalname;
      log.info({ fileName, index }, 'Batch item started');
      let fileHash = null;

      try {
        if (file.size > MAX_FILE_SIZE)
          throw new Error(`File exceeds 51 MB (${(file.size / 1024 / 1024).toFixed(1)} MB).`);

        if (!file.path || !fs.existsSync(file.path)) {
          throw new Error('File not found on server disk.');
        }

        const fileBytes = fs.readFileSync(file.path);
        fileHash = crypto.createHash('sha256').update(fileBytes).digest('hex');

        // Check cache
        const solvedCase = await db.findSolvedCase(fileName, fileHash);
        if (solvedCase?.extractionJson && solvedCase?.traverseJson) {
          log.info({ fileName, hash: fileHash.slice(0, 8) }, 'SQLite Case Finder: cache hit — reusing solved case');
          const cachedExtraction = JSON.parse(solvedCase.extractionJson);
          const cachedTraverse = JSON.parse(solvedCase.traverseJson);

          let cachedWriteResult = null;
          const courses = cachedExtraction.courses || cachedExtraction.Courses || [];
          if (courses.length > 0) {
            try {
              const text = legalWriter.write({
                courses, pobNorthing: pobN, pobEasting: pobE,
                county, state, units: units.toLowerCase(),
                areaAcres: cachedTraverse.areaAcres ?? cachedTraverse.AreaAcres ?? 0,
                perimeter: cachedTraverse.perimeter ?? cachedTraverse.Perimeter ?? 0,
              });
              cachedWriteResult = { legalDescription: text, courseCount: courses.length };
            } catch {}
          }

           results[index] = {
            fileName, status: 'success',
            extraction: cachedExtraction, traverse: cachedTraverse,
            legalDescription: cachedWriteResult, error: null,
            fileHash, 
            agentTurns: solvedCase.agentTurnsJson ? JSON.parse(solvedCase.agentTurnsJson) : null,
            solutionSteps: solvedCase.solutionStepsJson ? JSON.parse(solvedCase.solutionStepsJson) : null
          };
          const linErr = cachedTraverse.closure?.linearError ?? cachedTraverse.Closure?.LinearError ?? 0;
          const precRatio = cachedTraverse.closure?.precisionRatio ?? cachedTraverse.Closure?.PrecisionRatio ?? '';
          await db.saveDeedLog(batchId, fileName, solvedCase.parcelName || 'CACHED',
            courses.length, linErr,
            parsePrecisionRatio(precRatio), 'PASS', 'Stage 5: SQLite Case Finder Solved',
            solvedCase.extractionJson, solvedCase.traverseJson,
            solvedCase.agentTurnsJson ?? null, solvedCase.trustScore ?? null, solvedCase.solutionStepsJson ?? null,
            refName, refN, refE, pobN, pobE, fileHash);
          await db.incrementHeuristic('SQLite Case Finder Solved', 'Auto-retrieve Solved Boundary');
          return;
        }

        let imageBytes = fileBytes;
        let mime = normalizeMime(file);

        // Word doc conversion
        if (isWordDocument(fileName)) {
          log.info({ fileName }, 'Converting Word doc to PDF via LibreOffice');
          try {
            imageBytes = await convertToPdf(imageBytes, fileName);
            mime = 'application/pdf';
          } catch (err) {
            log.warn({ fileName, err: err.message }, 'LibreOffice conversion failed — checking for pre-extracted text fallback');
            const base = path.parse(fileName).name;
            const wordDocTrainingDir = process.env.WORD_DOC_TRAINING_DIR || '';
            const trainingBase = wordDocTrainingDir
              ? resolvePathCaseInsensitive(path.join(wordDocTrainingDir, '_extracted', base + '.txt'))
              : '';
            if (trainingBase && fs.existsSync(trainingBase)) {
              log.info({ fileName, fallback: trainingBase }, 'Using pre-extracted text fallback');
              imageBytes = fs.readFileSync(trainingBase);
              mime = 'text/plain';
            } else {
              throw err;
            }
          }
        }

        let rawDocText = null;
        // PDF digital text extraction, ALTA boilerplate stripping & page pruning
        if (mime === 'application/pdf') {
          try {
            const rawPdfText = await extractTextFromPdf(imageBytes);
            if (rawPdfText && rawPdfText.length > 50 && hasBoundaryKeywords(rawPdfText)) {
              const stripped = stripAltaBoilerplate(rawPdfText);
              const pruned = pruneLongText(stripped);
              rawDocText = pruned;
              imageBytes = Buffer.from(pruned, 'utf-8');
              mime = 'text/plain';
              log.info({ fileName, originalBytes: fileBytes.length, prunedChars: pruned.length }, 'BatchDeed: PDF digital text extracted and pruned of non-legal pages');
            }
          } catch (pdfErr) {
            log.warn({ fileName, err: pdfErr.message }, 'BatchDeed: Failed digital PDF extraction, falling back to raw buffer');
          }
        } else if (mime === 'text/plain') {
          rawDocText = imageBytes.toString('utf-8');
        }

        const upperName = fileName.toUpperCase();
        const isOpenEnded = ['EASEMENT', 'EAESMENT', 'EASMENT', 'ROAD', 'BLVD', 'R/W', 'RIGHT OF WAY', 'CENTERLINE'].some(k => upperName.includes(k));
        const pob = { northing: pobN, easting: pobE };

        // Check for multi-parcel deed / title commitment
        const namedParcels = rawDocText ? extractNamedParcels(rawDocText) : null;
        if (namedParcels && namedParcels.length >= 2) {
          log.info({ fileName, parcelCount: namedParcels.length, parcels: namedParcels.map(p => p.label) }, 'BatchDeed: Multi-parcel deed detected');
          const parcelResults = [];
          for (const { label, text: parcelText } of namedParcels) {
            const ext = path.extname(fileName);
            const base = path.parse(fileName).name;
            const parcelFileName = `${base}__${label}${ext}`;
            const parcelHash = crypto.createHash('sha256').update(parcelText).digest('hex');

            // Check solved cache for this parcel
            const solvedCase = await db.findSolvedCase(parcelFileName, parcelHash);
            if (solvedCase?.extractionJson && solvedCase?.traverseJson) {
              const cachedEx = JSON.parse(solvedCase.extractionJson);
              const cachedTr = JSON.parse(solvedCase.traverseJson);
              let cachedWrite = null;
              if (cachedEx.courses?.length > 0) {
                try {
                  cachedWrite = {
                    legalDescription: legalWriter.write({
                      courses: cachedEx.courses, pobNorthing: pobN, pobEasting: pobE,
                      county, state, units: units.toLowerCase(),
                      areaAcres: cachedTr.areaAcres ?? cachedTr.AreaAcres ?? 0,
                      perimeter: cachedTr.perimeter ?? cachedTr.Perimeter ?? 0,
                    }),
                    courseCount: cachedEx.courses.length,
                  };
                } catch {}
              }
              const pRes = {
                fileName: parcelFileName, status: 'success', extraction: cachedEx, traverse: cachedTr,
                legalDescription: cachedWrite, error: null, fileHash: parcelHash,
                agentTurns: solvedCase.agentTurnsJson ? JSON.parse(solvedCase.agentTurnsJson) : null,
                solutionSteps: solvedCase.solutionStepsJson ? JSON.parse(solvedCase.solutionStepsJson) : null,
              };
              parcelResults.push(pRes);
              continue;
            }

            if (!geminiVision.hasBoundaryKeywords(parcelText)) {
              parcelResults.push({
                fileName: parcelFileName, status: 'skipped',
                extraction: { courses: [], classification: 'LOT_BLOCK', rawText: parcelText },
                traverse: null, legalDescription: null, error: null,
                skipReason: 'Non-traversable (no boundary keywords)', fileHash: parcelHash,
              });
              continue;
            }

            const isOE = detectOpenEnded(parcelText, parcelFileName, false);
            let solvedParcel = null;

            // Fast deterministic deed text solver first
            try {
              const solved = solveFromText(parcelText, { pobNorthing: pobN, pobEasting: pobE, units });
              if (solved && solved.status === 'PASS' && (solved.repairedCourses?.length || solved.originalCourses?.length)) {
                const courses = solved.repairedCourses || solved.originalCourses;
                const traverse = solved.traverse;
                let writeRes = null;
                try {
                  writeRes = {
                    legalDescription: legalWriter.write({
                      courses, pobNorthing: pobN, pobEasting: pobE,
                      county, state, units: units.toLowerCase(),
                      areaAcres: traverse?.areaAcres, perimeter: traverse?.perimeter,
                    }),
                    courseCount: courses.length,
                  };
                } catch {}
                solvedParcel = {
                  fileName: parcelFileName, status: 'success',
                  extraction: { courses, classification: 'METES_AND_BOUNDS', rawText: parcelText },
                  traverse, legalDescription: writeRes, error: null, fileHash: parcelHash,
                  trustScore: solved.trustScore, trustLevel: solved.trustLevel,
                  solutionSteps: solved.steps,
                };
              }
            } catch (dtErr) {
              log.debug({ parcelFileName, err: dtErr.message }, 'BatchDeed: solveFromText did not pass, will fallback to repair pipeline');
            }

            // Fallback to runRepairPipeline if deterministic solver didn't pass
            if (!solvedParcel) {
              try {
                const pResult = await runRepairPipeline(Buffer.from(parcelText, 'utf-8'), 'text/plain', pob, units, isOE, parcelFileName, maxTurns);
                const pEx = pResult.finalExtraction;
                const pTr = pResult.finalTraverse;
                let pWrite = null;
                if (pEx?.courses?.length > 0) {
                  try {
                    pWrite = {
                      legalDescription: legalWriter.write({
                        courses: pEx.courses, pobNorthing: pobN, pobEasting: pobE,
                        county, state, units: units.toLowerCase(),
                        areaAcres: pTr?.areaAcres, perimeter: pTr?.perimeter,
                      }),
                      courseCount: pEx.courses.length,
                    };
                  } catch {}
                }
                const isPass = pResult.status === 'PASS' || pResult.status === 'MEANDER';
                solvedParcel = {
                  fileName: parcelFileName, status: isPass ? 'success' : 'error',
                  extraction: pEx, traverse: pTr, legalDescription: pWrite,
                  error: pResult.traverseError, fileHash: parcelHash,
                  trustScore: pResult.trustScore ?? null,
                  trustLevel: pResult.trustLevel ?? null,
                  agentTurns: pResult.agentTurns || null,
                  solutionSteps: pResult.solutionSteps || null,
                };
              } catch (rpErr) {
                log.warn({ parcelFileName, err: rpErr.message }, 'BatchDeed: runRepairPipeline failed for parcel');
                solvedParcel = {
                  fileName: parcelFileName, status: 'error',
                  extraction: null, traverse: null, legalDescription: null,
                  error: rpErr.message, fileHash: parcelHash,
                };
              }
            }

            parcelResults.push(solvedParcel);

            // Log parcel to DB
            const pLinear = solvedParcel.traverse?.closure?.linearError || 0;
            const pPrec = parsePrecisionRatio(solvedParcel.traverse?.closure?.precisionRatio);
            const pStatus = solvedParcel.status === 'success' ? 'PASS' : (solvedParcel.status === 'skipped' ? 'SKIPPED' : 'FAIL');
            const pStage = solvedParcel.status === 'success' ? 'Deterministic / Fast Solver' : 'BatchDeed Pipeline';
            await db.saveDeedLog(
              batchId, parcelFileName, `[${label}] ${base}`,
              solvedParcel.extraction?.courses?.length || 0,
              pLinear, pPrec, pStatus, pStage,
              solvedParcel.extraction ? JSON.stringify(solvedParcel.extraction) : null,
              solvedParcel.traverse ? JSON.stringify(solvedParcel.traverse) : null,
              solvedParcel.agentTurns ? JSON.stringify(solvedParcel.agentTurns) : null,
              solvedParcel.trustScore ?? null,
              solvedParcel.solutionSteps ? JSON.stringify(solvedParcel.solutionSteps) : null,
              refName, refN, refE, pobN, pobE, parcelHash
            );
          }

          if (parcelResults.length > 0) {
            const base = path.parse(fileName).name;
            const ext = path.extname(fileName);
            const combinedExtraction = {
              ...(parcelResults[0]?.extraction || {}),
              parcels: parcelResults.map(pr => ({
                parcelId: pr.fileName.replace(`${base}__`, '').replace(ext, ''),
                extraction: pr.extraction,
                traverse: pr.traverse,
                legalDescription: pr.legalDescription,
                status: pr.status,
              })),
            };
            const successfulCount = parcelResults.filter(p => p.status === 'success').length;
            results[index] = {
              fileName,
              status: successfulCount > 0 ? 'success' : 'error',
              isMultiParcel: true,
              parcels: parcelResults,
              extraction: combinedExtraction,
              traverse: parcelResults.find(p => p.traverse)?.traverse || parcelResults[0]?.traverse,
              legalDescription: parcelResults.find(p => p.legalDescription)?.legalDescription || parcelResults[0]?.legalDescription,
              error: null,
              fileHash,
              agentTurns: null,
            };
            return;
          }
        }

        let repairResult = null;
        if (mime === 'text/plain' && rawDocText) {
          try {
            const solved = solveFromText(rawDocText, { pobNorthing: pobN, pobEasting: pobE, units, isOpenEnded });
            if (solved && solved.status === 'PASS' && (solved.repairedCourses?.length || solved.originalCourses?.length)) {
              const courses = solved.repairedCourses || solved.originalCourses;
              repairResult = {
                finalExtraction: { courses, classification: 'METES_AND_BOUNDS', rawText: rawDocText },
                finalTraverse: solved.traverse,
                status: 'PASS',
                repairStageUsed: 'Stage 1: Deterministic Solver',
                trustScore: solved.trustScore,
                trustLevel: solved.trustLevel,
                solutionSteps: solved.steps,
                originalExtraction: { courses: solved.originalCourses },
              };
            }
          } catch {}
        }
        if (!repairResult) {
          repairResult = await runRepairPipeline(imageBytes, mime, pob, units, isOpenEnded, fileName, maxTurns);
        }

        const extraction = repairResult.finalExtraction;
        const traverse = repairResult.finalTraverse;
        const status = repairResult.status;
        const stageUsed = repairResult.repairStageUsed;

        let writeResult = null;
        if (extraction.courses?.length > 0) {
          try {
            const text = legalWriter.write({
              courses: extraction.courses, pobNorthing: pobN, pobEasting: pobE,
              county, state, units: units.toLowerCase(),
              areaAcres: traverse?.areaAcres, perimeter: traverse?.perimeter,
            });
            writeResult = { legalDescription: text, courseCount: extraction.courses.length };
          } catch {}
        }

        const isNonTraversable = (!extraction.courses || extraction.courses.length === 0) &&
          (['PLAT', 'LOT_BLOCK', 'SECTION_BREAKDOWN'].includes(extraction.classification) ||
           (repairResult.traverseError || '').toLowerCase().includes('no traversable') ||
           (repairResult.traverseError || '').toLowerCase().includes('zero segment') ||
           !geminiVision.hasBoundaryKeywords(extraction.rawText || extraction.rawJson || ''));

        if (isNonTraversable) {
          results[index] = {
            fileName, status: 'skipped',
            extraction, traverse: null, legalDescription: null,
            error: null, skipReason: `Non-traversable: ${extraction.classification}`,
            conceptualAnalysis: extraction.conceptualAnalysis || null,
            fileHash, agentTurns: null
          };
          await db.saveDeedLog(batchId, fileName, `[SKIPPED] ${path.parse(fileName).name}`, 0, 0, 0,
            'SKIPPED', 'Non-traversable document', JSON.stringify(extraction), null, null, null, null,
            refName, refN, refE, pobN, pobE, fileHash);
          return;
        }

        results[index] = {
          fileName, status: status === 'PASS' || status === 'MEANDER' ? 'success' : 'error',
          extraction, traverse, legalDescription: writeResult,
          error: repairResult.traverseError, originalExtraction: repairResult.originalExtraction,
          // Fix #11 / Fix #12: Surface trust score and bust index
          trustScore: repairResult.trustScore ?? null,
          trustLevel: repairResult.trustLevel ?? null,
          trustFlags: repairResult.trustFlags || [],
          bustCourseIndex: repairResult.bustCourseIndex ?? null,
          mentalMapSummary: extraction.mentalMapSummary || null,
          agentTurns: repairResult.agentTurns || null,
          fileHash
        };

        const linearError = traverse?.closure?.linearError || 0;
        const precisionRatio = parsePrecisionRatio(traverse?.closure?.precisionRatio);
        const parcelLabel = county && state ? `${county}, ${state}` : `[${extraction.classification}] SUBJECT PARCEL`;
        // Fix #12: persist agent turn telemetry and trust score
        const agentTurnsJson = repairResult.agentTurns?.length ? JSON.stringify(repairResult.agentTurns) : null;

        await db.saveDeedLog(batchId, fileName, parcelLabel, extraction.courses?.length || 0,
          linearError, precisionRatio, status, stageUsed,
          JSON.stringify(extraction), traverse ? JSON.stringify(traverse) : null,
          agentTurnsJson, repairResult.trustScore ?? null,
          repairResult.solutionSteps ? JSON.stringify(repairResult.solutionSteps) : null,
          refName, refN, refE, pobN, pobE, fileHash);

        if (extraction.courses?.length > 0) await db.incrementHeuristic(stageUsed, 'Auto-repair pipeline');
      } catch (ex) {
        log.error({ fileName, err: ex.message }, 'Batch item failed');
        results[index] = { fileName, status: 'error', extraction: null, traverse: null, legalDescription: null, error: ex.message, fileHash, agentTurns: null };
        await db.saveDeedLog(batchId, fileName, 'ERROR PARCEL', 0, 999, 0, 'ERROR', 'AI Extraction Error', null, null, null, null, null, refName, refN, refE, pobN, pobE, fileHash);
      } finally {
        try {
          const storageType = process.env.UPLOAD_STORAGE_TYPE || 'persistent';
          if (storageType === 'cloud') {
            if (file.path && fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
              log.info({ fileName }, 'Cleaned up temporary uploaded file from server disk');
            }
          }
        } catch (cleanupErr) {
          log.warn({ fileName, err: cleanupErr.message }, 'Failed to clean up uploaded file');
        }
      }
    });

    // Run with concurrency — each deed gets a hard 3-minute wall-clock limit
    const sem = new lockService.FifoSemaphore(concurrency);
    await Promise.all(queue.map(async (fn, idx) => {
      await sem.acquire();
      try {
        await Promise.race([
          fn(),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Per-deed timeout (${PER_DEED_TIMEOUT_MS / 1000}s) exceeded`)), PER_DEED_TIMEOUT_MS)
          ),
        ]);
      } catch (timeoutErr) {
        // Timeout or unhandled throw — log and mark failed so batch continues
        const fileName = files[idx]?.originalname || `file[${idx}]`;
        log.error({ fileName, err: timeoutErr.message }, 'Deed timed out or failed');
        if (!results[idx]) {
          let timeoutHash = null;
          try {
            if (files[idx]?.path && fs.existsSync(files[idx].path)) {
              timeoutHash = crypto.createHash('sha256').update(fs.readFileSync(files[idx].path)).digest('hex');
            }
          } catch {}
          results[idx] = { fileName, status: 'error', extraction: null, traverse: null, legalDescription: null, error: timeoutErr.message, fileHash: timeoutHash, agentTurns: null };
        }
      } finally {
        sem.release();
      }
    }));

    const succeeded = results.filter(r => r?.status === 'success').length;
    const passRate = results.length > 0 ? succeeded / results.length : 0;
    await db.saveBatchRun(batchId, results.length, passRate);

    if (keepAlive) clearInterval(keepAlive);
    res.write(JSON.stringify({ results, totalProcessed: results.length, succeeded, failed: results.length - succeeded }));
    res.end();
  } catch (ex) {
    if (keepAlive) clearInterval(keepAlive);
    log.error({ err: ex.message }, 'Batch process top-level error');
    if (res.headersSent) {
      res.write(JSON.stringify({ error: ex.message }));
      res.end();
    } else {
      res.status(500).json({ error: ex.message });
    }
  } finally {
    if (hasLock) {
      lockService.releasePerUser(req.user.id);
    }
    // Clean up any remaining files that were uploaded but not deleted yet
    if (files && files.length > 0) {
      const storageType = process.env.UPLOAD_STORAGE_TYPE || 'persistent';
      if (storageType === 'cloud') {
        for (const file of files) {
          try {
            if (file.path && fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
            }
          } catch {}
        }
      }
    }
  }
});

// ── Multer / form-data error handler ────────────────────────────────────────
// Catches 'Unexpected end of form', MulterError (LIMIT_FILE_SIZE, LIMIT_FILE_COUNT),
// and other multipart parsing errors so they return structured JSON instead of
// Express's default HTML error page.
router.use((err, req, res, next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'File exceeds the server-side 51 MB hard limit.', code: 'FILE_TOO_LARGE' });
  }
  if (err?.code === 'LIMIT_FILE_COUNT') {
    return res.status(400).json({ error: 'Maximum 20 files per batch.', code: 'TOO_MANY_FILES' });
  }
  if (err?.code === 'LIMIT_UNEXPECTED_FILE') {
    return res.status(400).json({ error: 'Unexpected file field.', code: 'UNEXPECTED_FIELD' });
  }
  if (err?.message?.includes('Unexpected end of form') || err?.message?.includes('multipart')) {
    return res.status(400).json({ error: 'No images provided or malformed multipart request.', code: 'INVALID_FORM' });
  }
  // Pass other errors to Express default handler
  next(err);
});

export default router;
