// Works with any database object that has transaction(fn(tx)) and tx.query(sql, params).
const HOUR = 3600e3;
const MAX_DAYS = 90; // how far ahead people can book
const OPEN = 9, CLOSE = 17, OFFSET = 5.5 * HOUR; // India time, one-hour visits

export function cleanPhone(text) {
  let d = String(text).replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? '+91' + d : null;
}

export function parseSlot(text) {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):00$/.exec(String(text).trim());
  if (!m) return null;
  const [y, mo, d, h] = m.slice(1).map(Number);
  if (h < OPEN || h >= CLOSE) return null;
  const local = new Date(Date.UTC(y, mo - 1, d, h));
  if (local.getUTCMonth() !== mo - 1 || local.getUTCDate() !== d) return null; // rejects 31 Feb
  return new Date(local.getTime() - OFFSET);
}
const label = t => new Date(t.getTime() + OFFSET).toISOString().slice(0, 16).replace('T', ' ');
const example = now => label(new Date(now.getTime() + 24 * HOUR)).slice(0, 10) + ' 10:00';
const wantsPerson = t => /\b(talk|speak|chat)\b.*\b(person|human|someone|staff|manager|team)\b|\b(real person|human being|emergency|urgent|complaint)\b/i.test(t);
const isQuestion = t => /\?/.test(t) || /^(how|what|when|where|why|who|can|could|do|does|is|are)\s/i.test(t);
const range = t => [t.toISOString(), new Date(t.getTime() + HOUR).toISOString()];

export async function freeSlots(tx, near, now, count = 3) {
  const day = label(near).slice(0, 10), out = [];
  for (let h = OPEN; h < CLOSE; h++) {
    const t = parseSlot(`${day} ${String(h).padStart(2, '0')}:00`);
    if (t <= now) continue;
    const { rows } = await tx.query(
      "SELECT 1 FROM bookings WHERE status='confirmed' AND slot && tstzrange($1::timestamptz,$2::timestamptz)", range(t));
    if (!rows.length) out.push(t);
  }
  return out.sort((a, b) => Math.abs(a - near) - Math.abs(b - near)).slice(0, count).map(label);
}

async function step(tx, chat, s, text, now) {
  const save = (next, data) => tx.query('UPDATE sessions SET step=$2, data=$3::jsonb WHERE chat_id=$1', [chat, next, JSON.stringify(data)]);
  if (wantsPerson(text)) {
    await tx.query('INSERT INTO handovers(chat_id,message) VALUES($1,$2)', [chat, text.slice(0, 500)]);
    return { text: 'I have saved your request for a person, but this demo has no staff to contact you. In an emergency in India, call 112.', handover: true };
  }
  if (/^cancel$/i.test(text)) {
    const { rows } = await tx.query(
      "UPDATE bookings SET status='cancelled' WHERE id=(SELECT id FROM bookings WHERE chat_id=$1 AND status='confirmed' ORDER BY id DESC LIMIT 1) RETURNING id", [chat]);
    if (!rows.length) return { text: 'You have no booking to cancel.' };
    await save('time', s.data);
    return { text: `Cancelled. Send a new time if you want one, like ${example(now)}.` };
  }
  if (s.step === 'name') {
    if (isQuestion(text)) return { text: 'Sorry, I can only book visits, so I cannot answer that. To book, what is your name?' };
    if (text.length < 2 || text.length > 80) return { text: 'Hi! What is your name?' };
    await save('phone', { name: text });
    return { text: `Thanks, ${text}. What is your phone number?` };
  }
  if (s.step === 'phone') {
    const phone = cleanPhone(text);
    if (!phone) return { text: 'That does not look like an Indian mobile number. Please try again.' };
    await save('time', { ...s.data, phone });
    return { text: `Which time? Send it like ${example(now)} (9:00 to 16:00).` };
  }
  if (s.step === 'done') return { text: 'You are already booked. Send "cancel" to free the time.' };

  const t = parseSlot(text);
  if (!t) return { text: `Please send a time like ${example(now)} (9:00 to 16:00).` };
  if (t <= now) return { text: 'That time has passed. Please send a later one.' };
  if (t - now > MAX_DAYS * 24 * HOUR) return { text: `You can book up to ${MAX_DAYS} days ahead. Please send an earlier date.` };

  // People asking for the same time take turns. Without this, Postgres can stop them with a deadlock.
  await tx.query('SELECT pg_advisory_xact_lock($1::bigint)', [Math.floor(t.getTime() / 1000)]);
  await tx.query('SAVEPOINT try_booking');
  try {
    // Phone numbers are not verified here, so a repeat number must not rename the saved customer.
    const { rows: [c] } = await tx.query(
      `INSERT INTO contacts(phone,name) VALUES($1,$2)
       ON CONFLICT(phone) DO UPDATE SET updated_at=now() RETURNING id`, [s.data.phone, s.data.name]);
    await tx.query('INSERT INTO bookings(contact_id,chat_id,slot) VALUES($1,$2,tstzrange($3::timestamptz,$4::timestamptz))', [c.id, chat, ...range(t)]);
    await tx.query(`INSERT INTO crm_queue(contact_id) VALUES($1)
       ON CONFLICT(contact_id) DO UPDATE SET version=crm_queue.version+1`, [c.id]);
    await tx.query('RELEASE SAVEPOINT try_booking');
  } catch (e) {
    await tx.query('ROLLBACK TO SAVEPOINT try_booking');
    if (e.code !== '23P01') throw e; // 23P01 = the database blocked an overlap
    const options = await freeSlots(tx, t, now);
    return { text: options.length ? 'Sorry, that time was just taken. These are free:' : 'Sorry, that day is full. Please try another day.', options, clash: true };
  }
  await save('done', s.data);
  return { text: `Booked for ${label(t)}. Send "cancel" to free it.`, booked: true };
}

export async function handle(db, { updateId, chatId, text }, now = new Date()) {
  return db.transaction(async tx => {
    const first = await tx.query('INSERT INTO messages(update_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING update_id', [updateId]);
    if (!first.rows.length) {
      const { rows } = await tx.query('SELECT reply FROM messages WHERE update_id=$1', [updateId]);
      return { ...rows[0].reply, repeated: true };
    }
    await tx.query('INSERT INTO sessions(chat_id) VALUES($1) ON CONFLICT DO NOTHING', [chatId]);
    const { rows: [s] } = await tx.query('SELECT step,data FROM sessions WHERE chat_id=$1 FOR UPDATE', [chatId]);
    const reply = await step(tx, chatId, s, String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim(), now);
    await tx.query('UPDATE messages SET reply=$2::jsonb WHERE update_id=$1', [updateId, JSON.stringify(reply)]);
    return reply;
  });
}

// send(contact) must update-or-create by phone. If it fails, the row stays waiting and is tried again.
export async function syncCrm(db, send) {
  const { rows } = await db.query(`SELECT q.contact_id, q.version, c.phone, c.name FROM crm_queue q
    JOIN contacts c ON c.id=q.contact_id WHERE q.sent_version < q.version`);
  let sent = 0, failed = 0;
  for (const r of rows) {
    try { await send({ phone: r.phone, name: r.name }); } catch { failed++; continue; }
    await db.query('UPDATE crm_queue SET sent_version=GREATEST(sent_version,$2) WHERE contact_id=$1', [r.contact_id, r.version]);
    sent++;
  }
  return { sent, failed };
}
