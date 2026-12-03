import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
export async function openDb(dir) {
  const db = await PGlite.create(dir);
  await db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  return db;
}
