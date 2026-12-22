// The other tests use one connection. This one uses a real Postgres server with 20 connections at once.
// It needs an empty test database: TEST_DATABASE_URL=postgres://user:password@localhost:5432/name
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handle } from '../src/bot.js';

const url = process.env.TEST_DATABASE_URL;
const NOW = new Date('2026-12-01T04:00:00Z');

test('real Postgres, 20 connections: one booking per slot, and every loser gets a clear answer', { skip: !url }, async () => {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max: 20 });
  const seen = {};
  const db = {
    async transaction(fn) {
      const c = await pool.connect();
      try {
        for (let tries = 1; ; tries++) {
          try {
            await c.query('BEGIN');
            const out = await fn(c);
            await c.query('COMMIT');
            return out;
          } catch (e) {
            await c.query('ROLLBACK');
            seen[e.code] = (seen[e.code] ?? 0) + 1;
            // 40P01: Postgres stopped one of two transactions waiting for each other. Nothing was saved, so try again.
            if (e.code !== '40P01' || tries === 10) throw e;
          }
        }
      } finally { c.release(); }
    },
  };
  try {
    const { rows: [{ n }] } = await pool.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'");
    assert.equal(n, 0, 'use an empty database');
    await pool.query(readFileSync(new URL('../src/schema.sql', import.meta.url), 'utf8'));
    let id = 0;
    const say = (chat, text) => handle(db, { updateId: `u${id++}`, chatId: chat, text }, NOW);
    for (let day = 2; day <= 11; day++) {
      const people = Array.from({ length: 20 }, (_, i) => `d${day}p${i}`);
      await Promise.all(people.map(async (p, i) => {
        await say(p, `Guest ${i}`);
        await say(p, `98${String(day).padStart(2, '0')}0000${String(i).padStart(2, '0')}`);
      }));
      const slot = `2026-12-${String(day).padStart(2, '0')} 10:00`;
      const replies = await Promise.all(people.map(p => say(p, slot)));
      assert.equal(replies.filter(r => r.booked).length, 1, `winners on ${slot}`);
      assert.equal(replies.filter(r => r.clash && r.options.length === 3).length, 19, `losers on ${slot}`);
    }
    const count = async t => (await pool.query(`SELECT count(*)::int n FROM ${t}`)).rows[0].n;
    assert.equal(await count('bookings'), 10);
    assert.equal(await count('contacts'), 10);
    console.log('transactions tried again:', JSON.stringify(seen));
  } finally { await pool.end(); }
});
