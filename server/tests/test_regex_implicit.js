import { extractNamedParcels } from '../services/Scripting/repair.js';
import fs from 'fs';

const t = fs.readFileSync('/home/artwalk/Downloads/training-20260530T124201Z-3-001/training/Legal Descriptions/_extracted/13874L.txt', 'utf8');

// Test implicit dividers
const implicitRe = /(?:^|\n)[ \t]*(?:THAT CERTAIN TRACT OR PARCEL|A PART OF|A TRACT OF LAND|PARCEL NO\.|PART OF THE)[ \t]/gi;
let m;
while ((m = implicitRe.exec(t)) !== null) {
  console.log('Found implicit:', m[0].trim(), 'at', m.index);
}
