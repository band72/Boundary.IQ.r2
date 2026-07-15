import { solveDeedText } from '../services/Scripting/deedTextSolver.js';
import { init } from '../services/db/core.js';
import fs from 'fs';

const text = fs.readFileSync('/home/artwalk/Downloads/training-20260530T124201Z-3-001/training/Legal Descriptions/_extracted/12926L.txt', 'utf8');
(async () => {
  await init();
  const result = await solveDeedText(text, 'llama3.2', { units: 'Feet' });
  console.log('first tract status:', result.status, result.traverse?.closure?.linearError);
  if (result.tracts) {
    for (const t of result.tracts) {
      console.log('tract:', t.name, t.status, t.traverse?.closure?.linearError, t.originalCourses.length);
    }
  }
  process.exit(0);
})();
