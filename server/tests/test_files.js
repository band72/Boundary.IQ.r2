import fs from 'fs';
import { extractNamedParcels } from '../services/Scripting/repair.js';

const text = fs.readFileSync('/home/artwalk/Downloads/training-20260530T124201Z-3-001/training/Legal Descriptions/_extracted/11617-PARCEL 2.txt', 'utf8');
const p = extractNamedParcels(text);
console.log('Result:', p ? p.length : 'null');
