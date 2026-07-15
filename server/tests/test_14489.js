import fs from 'fs';
import { solveFromText } from '../services/Scripting/deedTextSolver.js';

const text = fs.readFileSync('/home/artwalk/Downloads/training-20260530T124201Z-3-001/training/Legal Descriptions/_extracted/14489L.txt', 'utf8');
const result = solveFromText(text, { units: 'Feet' });
fs.writeFileSync('test_14489_out.txt', JSON.stringify({
  courses: result.originalCourses,
  error: result.traverse?.closure?.linearError
}, null, 2));
