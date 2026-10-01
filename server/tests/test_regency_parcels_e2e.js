import 'dotenv/config';
process.env.PINO_LOG_LEVEL = 'silent';
import fs from 'fs';
import pdfParse from 'pdf-parse';
import { extractNamedParcels } from '../services/Scripting/repair.js';
import * as geminiVision from '../services/geminiVision.js';
import { solveFromText } from '../services/Scripting/deedTextSolver.js';

async function run() {
  console.log('=== REGENCY TITLE COMMITMENT END-TO-END VERIFICATION ===\n');

  const pdfPath = [
    '/home/artwalk/Downloads/drive-download-20260602T132437Z-3-001/Regency-Commitment - Issued 3.27.25.pdf',
    '/home/artwalk/Downloads/training-20260530T124201Z-3-001/training/TrainPDF/Regency-Title/Regency-Commitment - Issued 3.27.25.pdf'
  ].find(p => fs.existsSync(p));
  if (!pdfPath) {
    console.log('Skipping e2e test — test PDF not found on this machine.');
    return;
  }
  const pdfBytes = fs.readFileSync(pdfPath);
  const data = await pdfParse(pdfBytes);

  console.log(`Document text extracted: ${data.text.length} characters.`);
  
  const parcels = extractNamedParcels(data.text);
  if (!parcels) {
    console.error('FAIL: No parcels extracted from document!');
    process.exit(1);
  }

  console.log(`Successfully extracted ${parcels.length} parcels from Schedule A:`);
  parcels.forEach((p, i) => console.log(`  [${i + 1}] Parcel ${p.label}: ${p.text.length} chars, role=${p.role}`));

  console.log('\n--- Evaluating Traverses for Extracted Parcels ---');
  const pob = { northing: 5000, easting: 5000 };
  const units = 'Feet';

  const summary = [];
  for (const p of parcels) {
    try {
      const res = solveFromText(p.text, { pobNorthing: pob.northing, pobEasting: pob.easting, units });
      const courses = res?.courses || res?.originalCourses || [];
      const tr = res?.traverse;
      summary.push({
        parcel: p.label,
        courses: courses.length,
        solved: !!(tr && tr.closure),
        linearError: tr?.closure?.linearError?.toFixed(4) || 'N/A',
        precision: tr?.closure?.precisionRatio || 'N/A',
        areaAcres: tr?.areaAcres?.toFixed(3) || 'N/A',
        perimeter: tr?.perimeter?.toFixed(1) || 'N/A',
      });
    } catch (e) {
      summary.push({
        parcel: p.label,
        courses: 0,
        solved: false,
        linearError: 'ERR',
        precision: e.message.slice(0, 30),
        areaAcres: 'N/A',
        perimeter: 'N/A',
      });
    }
  }

  fs.writeFileSync('server/tests/regency_summary.json', JSON.stringify(summary, null, 2));
  console.log('\n========================================================================================');
  console.log('SCHEDULE A PARCELS TRAVERSE EVALUATION SUMMARY:');
  console.log('========================================================================================');
  console.table(summary);
  console.log('========================================================================================\n');
}

run().catch(err => {
  console.error('Verification failed:', err);
  process.exit(1);
});
