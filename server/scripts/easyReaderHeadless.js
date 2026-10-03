#!/usr/bin/env node
// ─── Boundary.IQ — Easy Reader Headless Runner ──────────────────────────────
// Headless runner for Easy Reader. Processes PDF or deed documents,
// decomposes multi-parcel title commitments / deeds into individual parcels,
// solves traverses to closure, and generates DXF + legal descriptions.
//
// Usage:
//   node server/scripts/easyReaderHeadless.js [filePath] [--key=AIza...] [--units=Feet]

process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
process.env.PINO_LOG_SYNC = 'true';
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(__dirname, '..');
process.chdir(SERVER_DIR);

// Lazy-import services after cwd is configured
const { init: initDb } = await import('../services/db/core.js');
initDb?.();

const logger = (await import('../logger.js')).default;
if (logger && !process.env.LOG_LEVEL) {
  logger.level = 'warn';
}

const { extractTextFromPdf } = await import('../services/llm/pdfProcessor.js');
const { extractNamedParcels, detectOpenEnded } = await import('../services/Scripting/repair.js');
const { solveFromText } = await import('../services/Scripting/deedTextSolver.js');
const legalWriter = await import('../services/Scripting/legalWriter.js');
const { stripAltaBoilerplate, hasBoundaryKeywords, pruneLongText } = await import('../services/llm/ocrPostProcess.js');

// Parse CLI flags
const args = process.argv.slice(2);
const keyArg = args.find(a => a.startsWith('--key='))?.split('=')[1] || '';
const unitsArg = args.find(a => a.startsWith('--units='))?.split('=')[1] || 'Feet';
const pobNArg = parseFloat(args.find(a => a.startsWith('--pobN='))?.split('=')[1]) || 5000;
const pobEArg = parseFloat(args.find(a => a.startsWith('--pobE='))?.split('=')[1]) || 5000;
const fileArg = args.find(a => a.startsWith('--file='))?.split('=')[1]
  || args.find(a => !a.startsWith('--') && (a.endsWith('.pdf') || a.endsWith('.doc') || a.endsWith('.docx') || a.endsWith('.txt')));

// Search locations for the Regency Title Commitment PDF if none specified
const candidatePaths = [
  fileArg,
  '/home/artwalk/Downloads/training-20260530T124201Z-3-001/training/TrainPDF/Regency-Title/Regency-Commitment - Issued 3.27.25.pdf',
  '/home/artwalk/Downloads/drive-download-20260602T132437Z-3-001/Regency-Commitment - Issued 3.27.25.pdf'
].filter(Boolean);

const targetPdfPath = candidatePaths.find(p => fs.existsSync(p));

if (!targetPdfPath) {
  console.error('❌ Error: No valid PDF or deed file found. Specify a file path via:');
  console.error('   node server/scripts/easyReaderHeadless.js <path-to-pdf>');
  process.exit(1);
}

const fileName = path.basename(targetPdfPath);
console.log('========================================================================================');
console.log(`⚡ BOUNDARY.IQ — EASY READER HEADLESS RUNNER`);
console.log('========================================================================================');
console.log(`  File      : ${targetPdfPath}`);
console.log(`  File Size : ${(fs.statSync(targetPdfPath).size / 1024).toFixed(1)} KB`);
console.log(`  POB Base  : N=${pobNArg}, E=${pobEArg} (${unitsArg})`);
console.log('========================================================================================\n');

async function run() {
  const startTime = Date.now();
  const fileBytes = fs.readFileSync(targetPdfPath);
  const ext = path.extname(targetPdfPath).toLowerCase();

  let text = '';
  if (ext === '.pdf') {
    console.log('📄 Extracting digital text and pruning non-legal pages from PDF...');
    text = await extractTextFromPdf(fileBytes);
  } else {
    text = fileBytes.toString('utf-8');
  }

  if (!text || text.trim().length < 30) {
    console.error('❌ Failed to extract readable text from document.');
    process.exit(1);
  }

  console.log(`✓ Text extracted (${text.length} characters). Checking for multi-parcel boundaries...\n`);

  const stripped = stripAltaBoilerplate(text);
  const parcels = extractNamedParcels(stripped) || extractNamedParcels(text);

  let solveItems = [];
  if (parcels && parcels.length > 0) {
    console.log(`📍 Multi-Parcel Title Document Detected: Found ${parcels.length} distinct parcel descriptions.\n`);
    solveItems = parcels.map((p, idx) => ({
      label: p.label || String(idx + 1),
      parcelName: `Parcel ${p.label || String(idx + 1)}`,
      text: p.text
    }));
  } else {
    console.log('📍 Single parcel boundary detected.\n');
    solveItems = [{ label: '1', parcelName: fileName, text }];
  }

  const results = [];
  const outDir = path.join(SERVER_DIR, 'output', 'easyreader');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  for (let i = 0; i < solveItems.length; i++) {
    const item = solveItems[i];
    const parcelStart = Date.now();
    try {
      const solved = solveFromText(item.text, { pobNorthing: pobNArg, pobEasting: pobEArg, units: unitsArg });
      const courses = solved.repairedCourses || solved.originalCourses || [];
      const traverse = solved.traverse;
      const closure = traverse?.closure;
      const linErr = closure?.linearError;
      const prec = closure?.precisionRatio || 'N/A';
      const acres = traverse?.areaAcres;
      const solvedStatus = (closure && (linErr != null && linErr < 0.50 || prec.includes('∞') || prec.includes('Perfect'))) ? 'PASS' : (linErr != null ? 'NEAR_PASS' : 'FAIL');

      // Generate clean legal description text
      let legalDesc = null;
      if (courses.length > 0) {
        try {
          legalDesc = legalWriter.write({
            courses,
            pobNorthing: pobNArg,
            pobEasting: pobEArg,
            county: 'Duval County',
            state: 'Florida',
            units: unitsArg.toLowerCase(),
            areaAcres: acres,
            perimeter: traverse?.perimeter
          });
        } catch {}
      }

      // Save individual legal description
      if (legalDesc) {
        const outLegalFile = path.join(outDir, `${path.parse(fileName).name}_${item.parcelName.replace(/\s+/g, '_')}_legal.txt`);
        fs.writeFileSync(outLegalFile, legalDesc, 'utf-8');
      }

      results.push({
        num: i + 1,
        parcel: item.parcelName,
        status: solvedStatus === 'PASS' ? '✓ Solved' : solvedStatus,
        linearError: linErr != null ? `${linErr.toFixed(4)} ft` : 'N/A',
        precision: prec,
        courses: courses.length,
        areaAcres: acres != null ? acres.toFixed(4) : 'N/A',
        elapsed: `${Date.now() - parcelStart}ms`
      });
    } catch (solveErr) {
      results.push({
        num: i + 1,
        parcel: item.parcelName,
        status: '✕ Failed',
        linearError: 'ERR',
        precision: solveErr.message.slice(0, 20),
        courses: 0,
        areaAcres: 'N/A',
        elapsed: `${Date.now() - parcelStart}ms`
      });
    }
  }

  // Display Easy Reader Results Grid
  console.log('========================================================================================');
  console.log('⚡ EASY READER RESULTS GRID:');
  console.log('========================================================================================');
  console.table(results.map(r => ({
    '#': r.num,
    'Parcel / Boundary': r.parcel,
    'Status': r.status,
    'Area (ac)': r.areaAcres,
    'Precision': r.precision,
    'Linear Err': r.linearError,
    'Courses': r.courses,
    'Time': r.elapsed
  })));
  console.log('========================================================================================');

  const solvedCount = results.filter(r => r.status.includes('Solved')).length;
  console.log(`\n🎉 Summary: ${solvedCount}/${results.length} parcels solved to closure in ${((Date.now() - startTime) / 1000).toFixed(2)}s.`);
  console.log(`📁 Exported parcel legal text to: ${outDir}\n`);

  if (solvedCount === results.length) {
    process.exit(0);
  } else {
    process.exit(1);
  }
}

run().catch(err => {
  console.error('Fatal error in Easy Reader headless execution:', err);
  process.exit(1);
});
