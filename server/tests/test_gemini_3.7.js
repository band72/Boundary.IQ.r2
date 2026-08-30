import 'dotenv/config';
import * as geminiVision from '../services/geminiVision.js';
import { solveFromCourses } from '../services/Scripting/deedTextSolver.js';

const deedText = `A parcel of land situated in County of Orange, State of Florida, more particularly described as follows: BEGINNING at the Northwest corner of Section 12, Township 22 South, Range 29 East; THENCE North 89°30'00" East, a distance of 660.00 feet; THENCE South 00°15'00" East, a distance of 1320.00 feet; THENCE South 89°30'00" West, a distance of 660.00 feet; THENCE North 00°15'00" West, a distance of 1320.00 feet to the POINT OF BEGINNING. Containing 20.00 acres, more or less.`;

async function runHeadlessTest() {
  console.log('====================================================');
  console.log('   BOUNDARY.IQ — GEMINI 3.7 FLASH HEADLESS TEST     ');
  console.log('====================================================\n');

  const apiKey = process.env.GEMINI_API_KEY || process.env.Gemini__ApiKey;
  if (!apiKey) {
    console.error('❌ Error: GEMINI_API_KEY is not set in environment / .env');
    process.exit(1);
  }

  const testModel = 'gemini-3.7-flash';
  console.log(`1. Initializing GeminiVision with provider: "gemini", model: "${testModel}"`);
  geminiVision.init(apiKey);
  geminiVision.setProvider('gemini', testModel);

  console.log(`Active Provider: ${geminiVision.getActiveProvider()}`);
  console.log(`Active Model:    ${geminiVision.getActiveModel()}\n`);

  console.log('2. Sending deed text payload for boundary extraction...');
  const buffer = Buffer.from(deedText, 'utf-8');

  try {
    const startTime = Date.now();
    const extractResult = await geminiVision.extractBoundary(buffer, 'text/plain');
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);

    console.log(`\n✅ Gemini 3.7 Flash extraction response received in ${elapsed}s:`);
    console.log(`- Classification: ${extractResult.classification}`);
    console.log(`- Preamble Found: ${extractResult.preambleFound}`);
    console.log(`- Courses Count:  ${extractResult.courses?.length || 0}`);
    console.log('\nExtracted Courses:');
    console.log(JSON.stringify(extractResult.courses, null, 2));

    if (!extractResult.courses || extractResult.courses.length === 0) {
      throw new Error('No courses extracted by Gemini 3.7 Flash.');
    }

    console.log('\n3. Running deterministic COGO Solver & Closure Verification...');
    const solveResult = solveFromCourses(extractResult.courses, {
      pobNorthing: 5000,
      pobEasting: 5000,
      units: 'Feet'
    });

    console.log('\n====================================================');
    console.log('                  SOLVER RESULTS                    ');
    console.log('====================================================');
    console.log(`Status:          ${solveResult.status}`);
    console.log(`Trust Level:     ${solveResult.trustLevel} (Score: ${solveResult.trustScore}/100)`);
    console.log(`Linear Error:    ${solveResult.traverse?.closure?.linearError?.toFixed(4)} feet`);
    console.log(`Precision Ratio: ${solveResult.traverse?.closure?.precisionRatio}`);
    console.log(`Perimeter:       ${solveResult.traverse?.perimeter?.toFixed(2)} feet`);
    console.log(`Calculated Area: ${solveResult.traverse?.areaAcres?.toFixed(4)} acres`);

    console.log('\nRepaired Legal Description:');
    console.log(solveResult.legalDescription || '(Generated description)');

    console.log('\n🎉 HEADLESS TEST PASSED: Gemini 3.7 Flash is fully functional!\n');
  } catch (err) {
    console.error('\n❌ Test failed with error:', err.message || err);
    if (err.stack) console.error(err.stack);
    process.exit(1);
  }
}

runHeadlessTest();
