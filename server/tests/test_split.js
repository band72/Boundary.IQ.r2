import fs from 'fs';
import { extractNamedParcels } from '../services/Scripting/repair.js';

const t1 = fs.readFileSync('/home/artwalk/Downloads/training-20260530T124201Z-3-001/training/Legal Descriptions/_extracted/12926L.txt', 'utf8');
const p1 = extractNamedParcels(t1);
console.log('12926L.txt parcels:', p1?.length);
if (p1) p1.forEach((p, i) => console.log(` [${i}] ${p.label}: ${p.text.length} chars`));

const t2 = fs.readFileSync('/home/artwalk/Downloads/training-20260530T124201Z-3-001/training/Legal Descriptions/_extracted/13874L.txt', 'utf8');
const p2 = extractNamedParcels(t2);
console.log('13874L.txt parcels:', p2?.length);
if (p2) p2.forEach((p, i) => console.log(` [${i}] ${p.label}: ${p.text.length} chars`));
