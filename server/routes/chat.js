import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { aiChat } from '../services/chatService.js';
import { runRepairPipeline } from '../services/Scripting/repair.js';
import { generateDxf, generateCombinedDxf } from '../services/dxfExport.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const router = express.Router();

import admin from 'firebase-admin';
import { getMulterStoragePath, uploadToGcs, getGcsReadUrl } from '../services/storageUtils.js';

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const destDir = getMulterStoragePath();
    const userUploadsDir = path.join(destDir, 'chat');
    if (!fs.existsSync(userUploadsDir)) {
      fs.mkdirSync(userUploadsDir, { recursive: true });
    }
    cb(null, userUploadsDir);
  },
  filename: (_req, file, cb) => cb(null, `chat_${Date.now()}_${file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_')}`),
});
const upload = multer({ storage, limits: { fileSize: 25 * 1024 * 1024 } });

// All chat routes require authentication
router.use(requireAuth);

router.post('/message', upload.single('image'), asyncHandler(async (req, res) => {
  let { message, history } = req.body;
  const imageFile = req.file;
  
  if (typeof history === 'string') {
    try {
      history = JSON.parse(history);
    } catch (err) {
      history = [];
    }
  } else if (!Array.isArray(history)) {
    history = [];
  }

  // 1. Get AI conversational response
  const aiResponse = await aiChat(message, history, imageFile?.path || null);

  // 2. Best-effort visual/COGO extraction if image was attached or message contains deed text
  let pipelineResult = null;
  const hasDeedKeywords = message && /thence|beginning|commencing|degrees|minutes|seconds|feet|chains|links|rods|north|south|east|west/i.test(message);

  if (imageFile || hasDeedKeywords) {
    try {
      const inputBytes = imageFile ? fs.readFileSync(imageFile.path) : Buffer.from(message, 'utf-8');
      const mime = imageFile ? (imageFile.mimetype || 'image/jpeg') : 'text/plain';
      const fileName = imageFile ? imageFile.path : 'ChatTextSolve.txt';

      const result = await runRepairPipeline(
        inputBytes,
        mime,
        { northing: 5000, easting: 5000 },
        'Feet',
        false, // isOpenEnded
        fileName // fileName
      );

      if (result) {
        const stations = result.finalTraverse?.stations || [];
        const adjusted = result.finalTraverse?.adjustedStations || [];
        const courses = result.finalExtraction?.courses || [];
        
        let dxfContent = '';
        if (result.finalExtraction?.parcels && result.finalExtraction.parcels.length > 0) {
          dxfContent = generateCombinedDxf(result.finalExtraction.parcels);
        } else if (stations.length > 0) {
          dxfContent = generateDxf(stations, adjusted, courses, {
            jobName: 'ChatExtract',
            units: 'Feet'
          }, result.bustCourseIndex);
        }

        pipelineResult = {
          points: adjusted.length > 0 ? adjusted : (stations.length > 0 ? stations : []),
          stations: stations,
          adjustedStations: adjusted,
          courses: courses,
          closure: result.finalTraverse?.closure || null,
          dxfContent: dxfContent || null,
          parcels: result.finalExtraction?.parcels || null
        };
      }
    } catch (err) {
      console.warn('[ChatRoute] Best-effort plat/text extraction failed:', err.message);
    }
  }

  let returnImageUrl = null;
  if (imageFile) {
    const storageType = process.env.UPLOAD_STORAGE_TYPE || 'persistent';
    if (storageType === 'cloud') {
      if (admin.apps && admin.apps.length > 0) {
        const destination = `chat/${path.basename(imageFile.path)}`;
        const mime = imageFile.mimetype || 'image/jpeg';
        try {
          await uploadToGcs(imageFile.path, destination, mime);
          returnImageUrl = await getGcsReadUrl(destination);
        } catch (uploadErr) {
          console.error('[ChatRoute] GCS upload failed:', uploadErr.message);
          returnImageUrl = `/uploads/chat/${path.basename(imageFile.path)}`;
        } finally {
          try {
            if (fs.existsSync(imageFile.path)) {
              fs.unlinkSync(imageFile.path);
            }
          } catch {}
        }
      } else {
        console.error('[ChatRoute] Firebase Admin SDK not initialized, cannot upload to Cloud Storage.');
        returnImageUrl = `/uploads/chat/${path.basename(imageFile.path)}`;
      }
    } else {
      returnImageUrl = `/uploads/chat/${path.basename(imageFile.path)}`;
    }
  }

  res.json({
    response: aiResponse,
    pipelineResult,
    imageUrl: returnImageUrl
  });
}));

export default router;
