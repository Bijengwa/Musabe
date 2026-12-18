// Musabe Control Center (MCC, 2026-12-18): the developer's own console (developer-console/, control.musabe.com).
// It is not a school account. One developer account lives only in backend/.env, set with "node scripts/mcc-password.js":
//   MCC_USERNAME, MCC_PASSWORD_HASH (bcrypt), MCC_SECRET (random, signs the sign-in cookie).
// Without them every /api/mcc call answers "not set up". Nothing here touches the school sign-in or its sessions.
// What it does: reads and sets the status of the guide book comments (guide_comments) and the suggestions (feedback).
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit').default || require('express-rate-limit');
const db = require('../db');
const { HttpError } = require('../lib/util');
const { publish } = require('../realtime');
const { ROLES } = require('../auth/roles');

const roleLabel = (r) => (r === 'parent' ? 'Parent' : ROLES[r]?.label || r);

const router = express.Router();
const PROD = process.env.NODE_ENV === 'production';
const SECURE = PROD || process.env.COOKIE_SECURE === 'true';
const COOKIE = SECURE ? '__Host-mcc_sid' : 'mcc_sid';
const TTL = 12 * 60 * 60 * 1000; // 12 hours, then sign in again
// The console's own address in production, e.g. MCC_ORIGIN=https://control.musabe.com
const ORIGIN = String(process.env.MCC_ORIGIN || '').replace(/\/$/, '');

const config = () => {
  const username = String(process.env.MCC_USERNAME || '').trim();
  const hash = String(process.env.MCC_PASSWORD_HASH || '').trim();
  const secret = String(process.env.MCC_SECRET || '');
  return username && /^\$2[aby]\$\d\d\$/.test(hash) && secret.length >= 32 ? { username, hash, secret } : null;
};

// The cookie: "<expiry>.<signature>". The key depends on the secret AND the password hash, so a new password
// (or a new secret) ends every open console at once.
const keyOf = (c) => crypto.createHmac('sha256', c.secret).update(`mcc:${c.username}:${c.hash}`).digest();
const sign = (c, exp) => crypto.createHmac('sha256', keyOf(c)).update(String(exp)).digest('base64url');
function tokenValid(c, token) {
  const m = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(String(token || ''));
  if (!m || Number(m[1]) < Date.now()) return false;
  const want = Buffer.from(sign(c, m[1])); const got = Buffer.from(m[2]);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
const cookieOpts = { httpOnly: true, sameSite: 'strict', secure: SECURE, path: '/' };

// Changes must come from the console itself (production: MCC_ORIGIN only; elsewhere also localhost).
function sameOrigin(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('sec-fetch-site') === 'cross-site') throw new HttpError(403, 'Request refused (another website).');
  const o = (req.get('origin') || '').replace(/\/$/, '');
  if (!o) return next();
  if ((ORIGIN && o === ORIGIN) || (!PROD && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o))) return next();
  throw new HttpError(403, 'Request refused (wrong website address).');
}

function setup(req, _res, next) {
  req.mcc = config();
  if (!req.mcc) throw new HttpError(503, 'The Control Center is not set up. In backend run: node scripts/mcc-password.js');
  next();
}

function requireMcc(req, _res, next) {
  if (!tokenValid(req.mcc, req.cookies?.[COOKIE])) throw new HttpError(401, 'Sign in to the Control Center.');
  next();
}

// Sign-in: 5 tries per 15 minutes per address. Wrong name and wrong password get the same answer.
const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true,
  message: { error: 'Too many tries. Wait 15 minutes and try again.' },
});
let dummy; // a real hash to compare against when the name is wrong, so both cases take the same time
const DUMMY = () => (dummy ||= bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12));

router.use(express.json({ limit: '20kb' }));
router.use(sameOrigin);
router.use(setup);

router.post('/login', loginLimit, async (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  if (!username || !password || password.length > 200) throw new HttpError(400, 'Write your username and password.');
  const nameOk = username.length === req.mcc.username.length
    && crypto.timingSafeEqual(Buffer.from(username.toLowerCase()), Buffer.from(req.mcc.username.toLowerCase()));
  const passOk = await bcrypt.compare(password, nameOk ? req.mcc.hash : DUMMY());
  if (!nameOk || !passOk) {
    console.warn(`MCC: failed sign-in from ${req.ip}`);
    throw new HttpError(401, 'Wrong username or password.');
  }
  const exp = Date.now() + TTL;
  res.cookie(COOKIE, `${exp}.${sign(req.mcc, exp)}`, { ...cookieOpts, maxAge: TTL });
  console.log(`MCC: signed in from ${req.ip}`);
  res.json({ username: req.mcc.username, expiresAt: new Date(exp) });
});

router.post('/logout', (_req, res) => {
  res.clearCookie(COOKIE, cookieOpts);
  res.json({ ok: true });
});

router.use(requireMcc);

router.get('/me', (req, res) => {
  const exp = Number(String(req.cookies[COOKIE]).split('.')[0]);
  res.json({ username: req.mcc.username, expiresAt: new Date(exp) });
});

// Numbers for the overview: what is waiting for the developer.
router.get('/summary', async (_req, res) => {
  const [c] = await db('guide_comments').select(
    db.raw("count(*) filter (where status = 'open')::int as open"),
    db.raw("count(*) filter (where status = 'seen')::int as seen"),
    db.raw('count(*)::int as total'));
  const [f] = await db('feedback').select(
    db.raw("count(*) filter (where status = 'new')::int as new"),
    db.raw("count(*) filter (where status in ('planned', 'in_progress'))::int as active"),
    db.raw("count(*) filter (where category = 'bug' and status not in ('done', 'rejected'))::int as bugs"),
    db.raw('count(*)::int as total'));
  res.json({ comments: c, feedback: f });
});

const COMMENT_STATUSES = ['open', 'seen', 'resolved'];
const FEEDBACK_STATUSES = ['new', 'planned', 'in_progress', 'done', 'rejected'];
const idOf = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'Bad id.'); return n; };

router.get('/comments', async (req, res) => {
  const status = String(req.query.status || '');
  if (status && !COMMENT_STATUSES.includes(status)) throw new HttpError(400, 'Unknown status.');
  const q = db('guide_comments as c').leftJoin('users as u', 'u.id', 'c.user_id').leftJoin('schools as s', 's.id', 'c.school_id')
    .select('c.id', 'c.role', 'c.section_key as section', 'c.section_title as sectionTitle', 'c.body', 'c.status',
      'c.created_at as at', 'c.status_at as statusAt', 'u.full_name as by', 's.short_name as school')
    .orderBy('c.created_at', 'desc').limit(500);
  if (status) q.where('c.status', status);
  res.json({ comments: (await q).map((r) => ({ ...r, roleLabel: roleLabel(r.role) })) });
});

router.patch('/comments/:id', async (req, res) => {
  const status = String(req.body?.status || '');
  if (!COMMENT_STATUSES.includes(status)) throw new HttpError(400, 'Status must be open, seen or resolved.');
  const [row] = await db('guide_comments').where({ id: idOf(req.params.id) })
    .update({ status, status_at: db.fn.now(), status_by: null }).returning(['id', 'user_id', 'status', 'status_at as statusAt']);
  if (!row) throw new HttpError(404, 'No such comment.');
  publish({ topics: ['guide'], userIds: [row.user_id] }); // the writer's guide book shows the new status
  res.json({ id: row.id, status: row.status, statusAt: row.statusAt });
});

router.get('/feedback', async (req, res) => {
  const status = String(req.query.status || '');
  if (status && !FEEDBACK_STATUSES.includes(status)) throw new HttpError(400, 'Unknown status.');
  const q = db('feedback as f').leftJoin('schools as s', 's.id', 'f.school_id')
    .select('f.id', 'f.title', 'f.body', 'f.category', 'f.priority', 'f.status', 'f.app', 'f.screen',
      'f.submitter_role as role', 'f.submitter_name as by', 'f.created_at as at', 'f.updated_at as updatedAt', 's.short_name as school')
    .orderBy('f.created_at', 'desc').limit(500);
  if (status) q.where('f.status', status);
  res.json({ feedback: (await q).map((r) => ({ ...r, roleLabel: roleLabel(r.role) })) });
});

router.patch('/feedback/:id', async (req, res) => {
  const status = String(req.body?.status || '');
  if (!FEEDBACK_STATUSES.includes(status)) throw new HttpError(400, 'Unknown status.');
  const [row] = await db('feedback').where({ id: idOf(req.params.id) })
    .update({ status, updated_at: db.fn.now(), updated_by: null }).returning(['id', 'status', 'school_id', 'user_id', 'updated_at as updatedAt']);
  if (!row) throw new HttpError(404, 'No such suggestion.');
  publish({ topics: ['feedback'], schoolId: row.school_id, userIds: [row.user_id] });
  res.json({ id: row.id, status: row.status, updatedAt: row.updatedAt });
});

// ---------- Costs (2026-12-18): what the developer paid for each service, and what the system counts itself ----------
const CATEGORIES = ['hosting', 'domain', 'sms', 'email', 'backup', 'software', 'other'];
const CURRENCIES = ['TZS', 'USD'];
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());
// "150,000" or "12.50" -> cents, as an integer. Never through a float sum.
function centsOf(v) {
  const t = String(v ?? '').replace(/[,\s]/g, '');
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'));
}
const costRow = (r) => ({ id: r.id, service: r.service, category: r.category, amountCents: Number(r.amount_cents), currency: r.currency,
  paidOn: r.paid_on, coversTo: r.covers_to, note: r.note, createdAt: r.created_at });
const dateCols = "to_char(paid_on, 'YYYY-MM-DD') as paid_on, to_char(covers_to, 'YYYY-MM-DD') as covers_to";

router.get('/costs', async (req, res) => {
  const year = Number(req.query.year) || new Date().getFullYear();
  if (year < 2020 || year > 2100) throw new HttpError(400, 'Bad year.');
  const from = `${year}-01-01`; const to = `${year + 1}-01-01`;
  const payments = await db('mcc_costs').select('id', 'service', 'category', 'amount_cents', 'currency', 'note', 'created_at', db.raw(dateCols))
    .where('paid_on', '>=', from).where('paid_on', '<', to).orderBy([{ column: 'paid_on', order: 'desc' }, { column: 'id', order: 'desc' }]);
  // Every service ever paid for: its last payment and when it is paid until (for renewals), this year's total.
  const services = await db('mcc_costs as c').select('c.service', 'c.currency',
    db.raw('max(c.category) as category'),
    db.raw("to_char(max(c.paid_on), 'YYYY-MM-DD') as last_paid"),
    db.raw("to_char(max(c.covers_to), 'YYYY-MM-DD') as paid_until"),
    db.raw('sum(c.amount_cents) filter (where c.paid_on >= ? and c.paid_on < ?)::bigint as year_cents', [from, to]),
    db.raw('count(*) filter (where c.paid_on >= ? and c.paid_on < ?)::int as year_count', [from, to]))
    .groupBy('c.service', 'c.currency').orderBy('year_cents', 'desc');
  const months = await db('mcc_costs').select(db.raw('extract(month from paid_on)::int as month'), 'currency', db.raw('sum(amount_cents)::bigint as cents'))
    .where('paid_on', '>=', from).where('paid_on', '<', to).groupBy('month', 'currency');
  const sms = await db('mcc_usage').where('service', 'sms').where('at', '>=', from).where('at', '<', to)
    .select(db.raw('extract(month from at)::int as month'), 'currency',
      db.raw('count(*) filter (where ok)::int as sent'), db.raw('count(*) filter (where not ok)::int as failed'),
      db.raw('coalesce(sum(cost_cents), 0)::bigint as cents'))
    .groupBy('month', 'currency');
  res.json({
    year,
    payments: payments.map(costRow),
    services: services.map((r) => ({ service: r.service, category: r.category, currency: r.currency, lastPaid: r.last_paid,
      paidUntil: r.paid_until, yearCents: Number(r.year_cents || 0), yearCount: r.year_count })),
    months: months.map((r) => ({ month: r.month, currency: r.currency, cents: Number(r.cents) })),
    sms: sms.map((r) => ({ month: r.month, currency: r.currency, sent: r.sent, failed: r.failed, cents: Number(r.cents) })),
  });
});

router.post('/costs', async (req, res) => {
  const b = req.body || {};
  const service = String(b.service ?? '').replace(/\s+/g, ' ').trim();
  const category = String(b.category ?? '');
  const currency = String(b.currency ?? 'TZS');
  const amount = centsOf(b.amount);
  const paidOn = String(b.paidOn ?? '');
  const coversTo = String(b.coversTo ?? '');
  const note = String(b.note ?? '').trim();
  if (service.length < 2 || service.length > 80) throw new HttpError(400, 'Write the service name (2 to 80 letters).');
  if (!CATEGORIES.includes(category)) throw new HttpError(400, 'Choose a type.');
  if (!CURRENCIES.includes(currency)) throw new HttpError(400, 'Currency must be TZS or USD.');
  if (!amount) throw new HttpError(400, 'Write the amount paid, for example 150,000 or 12.50.');
  if (!isDate(paidOn)) throw new HttpError(400, 'Choose the date you paid.');
  if (coversTo && (!isDate(coversTo) || coversTo < paidOn)) throw new HttpError(400, '"Paid until" must be a date after the payment.');
  if (note.length > 500) throw new HttpError(400, 'Keep the note under 500 letters.');
  const [row] = await db('mcc_costs').insert({ service, category, amount_cents: amount, currency, paid_on: paidOn,
    covers_to: coversTo || null, note: note || null }).returning('id');
  const saved = await db('mcc_costs').where({ id: row.id }).first('id', 'service', 'category', 'amount_cents', 'currency', 'note', 'created_at', db.raw(dateCols));
  res.status(201).json(costRow(saved));
});

router.delete('/costs/:id', async (req, res) => {
  const n = await db('mcc_costs').where({ id: idOf(req.params.id) }).del();
  if (!n) throw new HttpError(404, 'No such payment.');
  res.json({ ok: true });
});

module.exports = router;
module.exports.centsOf = centsOf;
module.exports.tokenValid = tokenValid;
module.exports.sign = sign;
