import http from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { openDb } from './db.js';
import { handle } from './bot.js';
const page = readFileSync(new URL('../public/index.html', import.meta.url));
let db = await openDb();
const port = Number(process.env.PORT || 4173);
http.createServer(async (q, r) => {
  const json = (c, o) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  try {
    if (q.method === 'GET' && q.url === '/') { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return r.end(page); }
    if (q.method !== 'POST') return json(404, { error: 'not found' });
    if (!String(q.headers['content-type']).startsWith('application/json')) return json(415, { error: 'json only' });
    let body = '';
    for await (const c of q) { body += c; if (body.length > 2000) return json(413, { error: 'too long' }); }
    if (q.url === '/reset') { const old = db; db = await openDb(); await old.close(); return json(200, {}); }
    if (q.url !== '/say') return json(404, { error: 'not found' });
    const m = JSON.parse(body);
    if (!['a', 'b'].includes(m.chatId) || typeof m.text !== 'string') return json(400, { error: 'bad message' });
    json(200, await handle(db, { updateId: randomUUID(), chatId: m.chatId, text: m.text }));
  } catch (e) { console.error(e); json(500, { error: 'failed' }); }
}).listen(port, '127.0.0.1', () => console.log(`Open http://127.0.0.1:${port}`));
