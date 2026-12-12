// Phone alerts for the parents app (2026-12-09), through the Expo push service (https://exp.host).
// Every 30 seconds: the new parent notices (parent_notices.pushed_at empty) go as an alert to every phone where a
// parent of that pupil is signed in. A notice older than a day is marked without an alert (the server was off).
// PUSH_ALERTS=off turns the sending off (the notices are still marked); tests never send.
const db = require('../db');

const EXPO = 'https://exp.host/--/api/v2/push/send';
const TOKEN_RX = /^(Exponent|Expo)PushToken\[[A-Za-z0-9_-]{10,100}\]$/;
const BATCH = 100;

const validToken = (t) => typeof t === 'string' && TOKEN_RX.test(t);

// The phones (push tokens) of the parents of each pupil.
async function tokensFor(studentIds) {
  if (!studentIds.length) return new Map();
  const rows = await db('student_guardians as g').join('parents as p', 'p.phone', 'g.phone').join('parent_push_tokens as t', 't.parent_id', 'p.id')
    .whereIn('g.student_id', studentIds).where({ 'p.active': true, 't.active': true }).distinct('g.student_id', 't.token');
  const m = new Map();
  for (const r of rows) { if (!m.has(r.student_id)) m.set(r.student_id, []); m.get(r.student_id).push(r.token); }
  return m;
}

async function send(messages, fetchFn = fetch) {
  const dead = [];
  for (let i = 0; i < messages.length; i += BATCH) {
    const part = messages.slice(i, i + BATCH);
    const res = await fetchFn(EXPO, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(part) });
    if (!res.ok) throw new Error(`Expo push ${res.status}`);
    const body = await res.json().catch(() => ({}));
    (body.data || []).forEach((tk, j) => { if (tk?.status === 'error' && tk.details?.error === 'DeviceNotRegistered') dead.push(part[j].to); });
  }
  if (dead.length) await db('parent_push_tokens').whereIn('token', dead).update({ active: false, off_at: db.fn.now(), off_reason: 'removed from phone' });
  return dead.length;
}

let running = false;
async function run({ fetchFn = fetch, force = false } = {}) {
  if (running) return { sent: 0 };
  running = true;
  try {
    const rows = await db('parent_notices').whereNull('pushed_at').orderBy('id').limit(500).select('id', 'student_id', 'kind', 'title', 'body', 'created_at');
    if (!rows.length) return { sent: 0 };
    const old = Date.now() - 24 * 3600 * 1000;
    const fresh = rows.filter((n) => new Date(n.created_at).getTime() >= old);
    const off = !force && (process.env.PUSH_ALERTS === 'off' || process.env.NODE_ENV === 'test');
    let sent = 0;
    if (fresh.length && !off) {
      const tokens = await tokensFor([...new Set(fresh.map((n) => n.student_id))]);
      const messages = fresh.flatMap((n) => (tokens.get(n.student_id) || []).map((to) => ({
        to, title: n.title, body: String(n.body || '').slice(0, 180), sound: 'default', priority: 'high',
        data: { noticeId: Number(n.id), childId: n.student_id, kind: n.kind },
      })));
      if (messages.length) { await send(messages, fetchFn); sent = messages.length; }
    }
    await db('parent_notices').whereIn('id', rows.map((n) => n.id)).update({ pushed_at: db.fn.now() });
    return { sent };
  } finally { running = false; }
}

module.exports = { run, send, validToken, tokensFor };
