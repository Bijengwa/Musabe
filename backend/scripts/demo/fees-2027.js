// Test data: about 90 of every 100 pupils have paid the 2027 fees in full, 7 a part, 3 nothing, THROUGH THE WEBSITE'S OWN
// API: the Bursar uploads the B-SMART payment report and records each payment, the Accountant approves and confirms.
//
//   LOAD_PASSWORDS="first|second" FILL_DB=<database name> node scripts/demo/fees-2027.js
//
// Payments cannot be deleted. Take a backup first. Passwords come from the environment and are never saved.
const path = require('path');
const ExcelJS = require('exceljs');
const ROOT = path.join(__dirname, '..', '..');
require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });

const passwords = String(process.env.LOAD_PASSWORDS || '').split('|').filter(Boolean);
if (!passwords.length) { console.error('Set LOAD_PASSWORDS (staff passwords, separated by |).'); process.exit(1); }
if (process.env.NODE_ENV === 'production' || !process.env.FILL_DB || process.env.FILL_DB !== process.env.DATABASE_NAME) {
  console.error('This writes test data. Set FILL_DB to the development database named in .env.'); process.exit(1);
}
Object.assign(process.env, { PUSH_ALERTS: 'off', SMS_PROVIDER: '', NEON_REALTIME_URL: '', NEON_REALTIME_SECRET: '', API_RATE_LIMIT: '10000000', UPLOAD_RATE_LIMIT: '10000000' });
const YEAR = 2027;

let base; const jars = new Map();
async function signIn(username) {
  for (const password of passwords) {
    const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ username, password, remember: true }) });
    if (r.ok) { jars.set(username, r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')); return; }
  }
  throw new Error(`Cannot sign in as ${username}`);
}
async function api(username, method, url, body, raw) {
  if (!jars.has(username)) await signIn(username);
  const r = await fetch(base + url, { method, headers: { Cookie: jars.get(username), Origin: base, ...(raw ? { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'test-data-payments.xlsx' } : body ? { 'Content-Type': 'application/json' } : {}) },
    body: raw || (body ? JSON.stringify(body) : undefined) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${username} ${method} ${url}: ${r.status} ${j.error || ''}`);
  return j;
}
async function pool(list, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) await fn(list[i++]); })); }
function rnd(...keys) { let h = 2166136261; for (const ch of keys.join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; }
// The same pupil is in the same group in both books: full (90%), part (7%) or nothing (3%).
const share = (id) => { const x = rnd('paid', id); return x < 0.9 ? 1 : x < 0.97 ? 0.3 + rnd('part', id) * 0.5 : 0; };
const dayOf = (id) => new Date(Date.UTC(2026, 9, 5) + Math.floor(rnd('day', id) * 62) * 864e5).toISOString().slice(0, 10); // 5 Oct to 5 Dec 2026

async function main() {
  const app = require(path.join(ROOT, 'src', 'server'));
  const db = require(path.join(ROOT, 'src', 'db'));
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
  console.log(`Database: ${db.client.config.connection.database}`);
  const acc = (await db('users').where({ role: 'acc', active: true }).first('username')).username;
  for (const s of await db('schools').where({ active: true }).orderBy('id').select('id', 'code')) {
    const bursar = (await db('users').where({ role: 'bursar', school_id: s.id, active: true }).first('username')).username;

    // 1. The B-SMART payment report: what is still not paid on each pupil's control number.
    const status = await api(bursar, 'GET', `/api/bsmart/status?school=${s.id}&year=${YEAR}`);
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Payment');
    ws.addRow(['Reference No.', 'Admission No.', 'Receipt No', 'Paid Amount', 'Date', 'Transaction Channel', 'Payer Name', 'Term']);
    let rows = 0;
    for (const p of status.students) {
      const key = p.studentId || p.adm;
      const amount = Math.round((p.billed * share(key)) / 100) * 100 - p.paid;
      const full = share(key) === 1 ? p.billed - p.paid : amount;
      if (full < 1) continue;
      const day = dayOf(key);
      ws.addRow([p.numbers[p.numbers.length - 1], p.adm, `TEST${s.id}-${String(++rows).padStart(5, '0')}`, full, day.split('-').reverse().join('/'), 'CRDB (test)', 'TEST DATA', '']);
    }
    if (rows) {
      const up = await api(bursar, 'POST', `/api/bsmart/files?school=${s.id}&year=${YEAR}&academic=${YEAR}`, null, Buffer.from(await wb.xlsx.writeBuffer()));
      await api(acc, 'POST', `/api/bsmart/files/${up.id}/approve`, {});
    }

    // The fees depend on day or boarding. Where it was never written, the Bursar chooses one (test data: 7 in 10 day).
    const noRes = await db('students').where({ school_id: s.id, status: 'active' }).whereNull('residence').pluck('id');
    await pool(noRes, 6, (id) => api(bursar, 'POST', `/api/fees/student/${id}/residence`, { residence: rnd('res', id) < 0.7 ? 'day' : 'boarding' }));
    if (noRes.length) console.log(`${s.code}: day or boarding chosen for ${noRes.length} pupils (test data)`);

    // 2. The school's own book: the Bursar records each payment, the Accountant confirms it.
    const bal = await api(bursar, 'GET', `/api/fees/balances?school=${s.id}&year=${YEAR}`);
    let done = 0; let failed = 0; let why = '';
    await pool(bal.rows.filter((r) => r.balance > 0), 6, async (r) => {
      const part = share(r.id);
      const amount = part === 1 ? r.balance : Math.round((r.net * part) / 1000) * 1000 - r.paid;
      if (amount < 1) return;
      try {
        const made = await api(bursar, 'POST', '/api/fees/payments', { studentId: r.id, year: YEAR, term: 0, amount: Math.min(amount, r.balance), method: 'bank', reference: `TEST${s.id}-${r.id}`, paidOn: dayOf(r.id), note: 'Test data' });
        await api(acc, 'POST', `/api/fees/payments/${made.payment.id}/confirm`, {});
        done++;
      } catch (e) { failed++; why = why || e.message; }
    });
    const after = await api(bursar, 'GET', `/api/fees/balances?school=${s.id}&year=${YEAR}`);
    const bs = await api(bursar, 'GET', `/api/bsmart/status?school=${s.id}&year=${YEAR}`);
    const due = after.rows.filter((r) => r.net > 0);
    console.log(`${s.code}: school book ${done} payments (${failed} refused${why ? `, first: ${why}` : ''}); paid in full ${due.filter((r) => r.balance <= 0).length} of ${due.length}. B-SMART ${rows} rows; paid in full ${bs.totals.paid} of ${bs.totals.students}.`);
  }
  server.close(); await db.destroy(); process.exit(0);
}
main().catch((e) => { console.error('STOPPED:', e.message); process.exit(1); });
