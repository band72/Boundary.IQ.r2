import 'dotenv/config';
import crypto from 'crypto';
import { init, query } from '../services/db/core.js';

const PBKDF2_ITERATIONS = 310_000;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

async function main() {
  await init();
  const username = 'boundarytest123@mailinator.com';
  const newPassword = 'password123';
  const hash = hashPassword(newPassword);

  await query('UPDATE users SET passwordhash = ? WHERE username = ?', [hash, username]);
  console.log(`✅ Updated password for ${username} to: ${newPassword}`);
}

main().catch(err => console.error(err));
