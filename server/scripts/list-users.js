import 'dotenv/config';
import { init, query } from '../services/db/core.js';

async function main() {
  await init();
  const res = await query('SELECT * FROM users LIMIT 10');
  console.log('Users:', res.rows);
}

main().catch(err => console.error(err));
