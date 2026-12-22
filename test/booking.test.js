import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';
import { handle, syncCrm, cleanPhone, parseSlot } from '../src/bot.js';
const NOW = new Date('2030-01-01T00:00:00Z');
let n = 0;
const say = (db, chatId, text, updateId = 'u' + ++n) => handle(db, { updateId, chatId, text }, NOW);
async function ready(db, chat, name, phone) { await say(db, chat, name); await say(db, chat, phone); }
const live = async db => (await db.query("SELECT count(*)::int c FROM bookings WHERE status='confirmed'")).rows[0].c;
const T = '2030-01-15 10:00';

test('two people cannot book the same time, and the second gets other times', async () => {
  const db = await openDb();
  await ready(db, 'a', 'Asha', '9876543210'); await ready(db, 'b', 'Bilal', '9876543211');
  const r = await Promise.all([say(db, 'a', T), say(db, 'b', T)]);
  assert.equal(r.filter(x => x.booked).length, 1);
  const lost = r.find(x => x.clash);
  assert.equal(lost.options.length, 3); assert.ok(!lost.options.includes(T));
  assert.equal(await live(db), 1);
});
test('20 people ask for one time: exactly one wins', async () => {
  const db = await openDb();
  for (let i = 0; i < 20; i++) await ready(db, 'c' + i, 'Person ' + i, '98765432' + String(i).padStart(2, '0'));
  const r = await Promise.all([...Array(20).keys()].map(i => say(db, 'c' + i, T)));
  assert.equal(r.filter(x => x.booked).length, 1); assert.equal(await live(db), 1);
});
test('after a clash the chat continues without starting again', async () => {
  const db = await openDb();
  await ready(db, 'a', 'Asha', '9876543210'); await ready(db, 'b', 'Bilal', '9876543211');
  await say(db, 'a', T);
  const c = await say(db, 'b', T);
  assert.ok((await say(db, 'b', c.options[0])).booked);
});
test('a cancelled time can be booked again', async () => {
  const db = await openDb();
  await ready(db, 'a', 'Asha', '9876543210'); await ready(db, 'b', 'Bilal', '9876543211');
  await say(db, 'a', T); await say(db, 'a', 'cancel');
  assert.ok((await say(db, 'b', T)).booked);
});
test('back-to-back visits are allowed', async () => {
  const db = await openDb();
  await ready(db, 'a', 'Asha', '9876543210'); await ready(db, 'b', 'Bilal', '9876543211');
  await say(db, 'a', T); assert.ok((await say(db, 'b', '2030-01-15 11:00')).booked);
});
test('the same message delivered twice acts once', async () => {
  const db = await openDb();
  await ready(db, 'a', 'Asha', '9876543210');
  const [x, y] = await Promise.all([say(db, 'a', T, 'same'), say(db, 'a', T, 'same')]);
  assert.ok(x.booked && y.booked); assert.equal([x, y].filter(z => z.repeated).length, 1); assert.equal(await live(db), 1);
});
test('one phone written two ways is one contact', async () => {
  const db = await openDb();
  await ready(db, 'a', 'Asha', '98765 43210'); await say(db, 'a', T);
  await ready(db, 'a2', 'Asha P', '+91-9876543210'); await say(db, 'a2', '2030-01-15 12:00');
  assert.equal((await db.query('SELECT count(*)::int c FROM contacts')).rows[0].c, 1);
});
test('a losing first-time customer is not left half-saved', async () => {
  const db = await openDb();
  await ready(db, 'a', 'Asha', '9876543210'); await ready(db, 'b', 'Bilal', '9876543211');
  await say(db, 'a', T); await say(db, 'b', T);
  assert.equal((await db.query('SELECT count(*)::int c FROM contacts')).rows[0].c, 1);
});
test('CRM failure is retried and never makes a duplicate', async () => {
  const db = await openDb(); const crm = new Map(); let down = true;
  await ready(db, 'a', 'Asha', '9876543210'); await say(db, 'a', T);
  const send = async c => { if (down) throw new Error('down'); crm.set(c.phone, c); };
  assert.deepEqual(await syncCrm(db, send), { sent: 0, failed: 1 });
  down = false;
  assert.deepEqual(await syncCrm(db, send), { sent: 1, failed: 0 });
  assert.deepEqual(await syncCrm(db, send), { sent: 0, failed: 0 });
  assert.equal(crm.size, 1);
});
test('the chat survives a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'booking-'));
  let db = await openDb(dir); await ready(db, 'a', 'Asha', '9876543210'); await db.close();
  db = await openDb(dir); assert.ok((await say(db, 'a', T)).booked); await db.close();
  rmSync(dir, { recursive: true, force: true });
});
test('bad input is refused', () => {
  assert.equal(cleanPhone('123'), null); assert.equal(cleanPhone('09876543210'), '+919876543210');
  for (const t of ['tomorrow', '2030-02-31 10:00', '2030-01-15 10:30', '2030-01-15 17:00']) assert.equal(parseSlot(t), null);
});
test('PROOF: without the database rule, the same test double-books', async () => {
  const db = await openDb(); await db.exec('ALTER TABLE bookings DROP CONSTRAINT no_double_booking');
  await ready(db, 'a', 'Asha', '9876543210'); await ready(db, 'b', 'Bilal', '9876543211');
  await say(db, 'a', T); await say(db, 'b', T);
  assert.equal(await live(db), 2);
});
test('reusing a phone number does not rename the saved customer', async () => {
  const db = await openDb();
  await ready(db, 'a', 'Asha', '9876543210'); await say(db, 'a', T);
  await ready(db, 'b', 'Mallory', '9876543210'); await say(db, 'b', '2030-01-15 14:00');
  assert.deepEqual((await db.query('SELECT name FROM contacts')).rows, [{ name: 'Asha' }]);
});
test('asking for a person is saved at any step and the chat can continue', async () => {
  const db = await openDb();
  assert.ok((await say(db, 'a', 'I want to talk to a person')).handover);
  await ready(db, 'a', 'Asha', '9876543210');
  assert.ok((await say(db, 'a', 'This is an emergency')).handover);
  assert.equal((await db.query('SELECT count(*)::int c FROM handovers')).rows[0].c, 2);
  assert.ok((await say(db, 'a', T)).booked);
});
test('a question is not saved as a name', async () => {
  const db = await openDb();
  assert.match((await say(db, 'a', 'How much does a visit cost?')).text, /only book visits/);
  assert.match((await say(db, 'a', 'Asha')).text, /Thanks, Asha/);
});
test('bookings stop at 90 days ahead', async () => {
  const db = await openDb();
  await ready(db, 'a', 'Asha', '9876543210');
  assert.match((await say(db, 'a', '9999-01-15 10:00')).text, /90 days/);
  assert.match((await say(db, 'a', '2030-04-02 10:00')).text, /90 days/);
  assert.equal(await live(db), 0);
  assert.ok((await say(db, 'a', '2030-03-31 16:00')).booked);
});
test('hidden control characters do not break the chat', async () => {
  const db = await openDb();
  assert.match((await say(db, 'a', 'As\u0000ha')).text, /Thanks/);
});
