// The parents' mobile app (Musabe Parents). Mounted at /api/parent.
//
// How a parent gets in (no username, no password):
//   1. The School Admin writes the parent's phone on the student's record (one by one or in the Excel class list).
//   2. The parent opens the app and types that phone number: POST /auth/start sends a 6-digit code by SMS.
//   3. The parent types the code: POST /auth/verify makes the account the first time and gives the app a token.
//      The app keeps the token in the phone's secure storage and sends it as "Authorization: Bearer <token>".
//   The parent stays signed in on that phone (180 days, or 60 days without opening the app).
//
// What a parent sees: every student whose record has their phone (any of the three schools), plus students the
// School Admin added as a guardian after a request (student_guardians). Nothing else: every child route checks this.
//
// Staff accounts never sign in here. A staff member who is also a parent signs in with the phone on the child's record.
// Messages come back in the language of the app (header X-Lang: sw | en). Kiswahili is the default.
const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit').default || require('express-rate-limit');
const db = require('../db');
const { HttpError, sha256, tzPhone, audit } = require('../lib/util');
const sms = require('../lib/sms');
const { yearOrCurrent } = require('../lib/academic-year');

const router = express.Router();

const LIFE = 180 * 24 * 60 * 60 * 1000;   // a sign-in lasts 180 days
const IDLE = 60 * 24 * 60 * 60 * 1000;    // ... or ends after 60 days without opening the app
const CODE_MIN = 10;                      // a code works for 10 minutes
const MAX_TRIES = 5;                      // wrong tries per code
const MAX_SENDS = 3;                      // codes per phone in 15 minutes
const MAX_PHONES = 5;                     // phones signed in at the same time per parent
// Codes asked for, per phone, including numbers that are not on a student record.
// Counted here so the answer (and the "too many" reply) is the same either way.
const sendTimes = new Map();
function recentSends(phone) {
  const now = Date.now();
  const list = (sendTimes.get(phone) || []).filter((t) => now - t < 15 * 60000);
  if (list.length) sendTimes.set(phone, list);
  else sendTimes.delete(phone);
  if (sendTimes.size > 10000) sendTimes.clear();
  return list;
}

// ---------- Messages (Kiswahili / English) ----------
const T = {
  phone: { sw: 'Andika namba ya simu yenye tarakimu 10 inayoanza na 06 au 07, mfano 0754 123 456.', en: 'Type a phone number of 10 digits starting with 06 or 07, e.g. 0754 123 456.' },
  unknown: { sw: 'Namba hii haijaandikwa kama namba ya mzazi katika shule yoyote ya Musabe. Wasiliana na ofisi ya shule ya mtoto wako ili waiweke kwenye taarifa za mwanafunzi.',
    en: "This number is not written as a parent's number at any Musabe school. Ask your child's school office to put it on the student's record." },
  off: { sw: 'Akaunti hii imezimwa na shule. Wasiliana na ofisi ya shule.', en: 'This account was switched off by the school. Contact the school office.' },
  smsOff: { sw: 'Huduma ya SMS bado haijawashwa. Jaribu tena baadaye.', en: 'SMS is not set up yet. Try again later.' },
  smsFail: { sw: 'Imeshindikana kutuma SMS. Jaribu tena baada ya muda mfupi.', en: 'The SMS could not be sent. Try again in a moment.' },
  tooMany: { sw: 'Umeomba namba mara nyingi. Subiri dakika 15 kisha ujaribu tena.', en: 'Too many codes asked for. Wait 15 minutes and try again.' },
  code: { sw: 'Namba ya uthibitisho imepitwa na muda au imekosewa mara nyingi. Omba namba mpya.', en: 'The code is too old or was typed wrong too many times. Ask for a new code.' },
  codeWrong: { sw: 'Namba si sahihi. Jaribu tena.', en: 'Wrong code. Try again.' },
  signin: { sw: 'Tafadhali ingia tena.', en: 'Please sign in again.' },
  notFound: { sw: 'Haikupatikana.', en: 'Not found.' },
  bad: { sw: 'Ombi si sahihi.', en: 'Bad request.' },
  reqFields: { sw: 'Chagua shule, uhusiano wako na mtoto, na uandike jina la mtoto.', en: "Choose the school and how you are related to the child, and type the child's name." },
  reqMany: { sw: 'Una maombi 5 yanayosubiri. Subiri shule ijibu kwanza.', en: 'You have 5 requests waiting. Wait for the school to answer first.' },
  limit: { sw: 'Maombi mengi sana. Subiri kidogo kisha ujaribu tena.', en: 'Too many requests. Wait a little and try again.' },
};
const lang = (req) => {
  const h = String(req.get('x-lang') || '').toLowerCase();
  if (h.startsWith('en')) return 'en';
  if (h.startsWith('sw')) return 'sw';
  return req.parent?.locale || 'sw';
};
const fail = (req, status, key) => new HttpError(status, T[key][lang(req)]);
const clean = (v, max) => String(v ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, max);
const phoneOf = (req, v) => {
  let p = null;
  try { p = tzPhone(v); } catch { /* below */ }
  if (!p) throw fail(req, 400, 'phone');
  return p;
};

// Limits. Many parents share one public address (mobile networks), so the limits count by phone or by sign-in,
// not only by address.
const keyed = (fn) => ({ standardHeaders: true, legacyHeaders: false, validate: { keyGeneratorIpFallback: false }, keyGenerator: fn,
  handler: (req, res) => res.status(429).json({ error: T.limit[lang(req)] }) });
const bodyPhone = (req) => String(req.body?.phone || '').replace(/\D/g, '').slice(-9);
const startLimit = rateLimit({ windowMs: 15 * 60000, limit: 6, ...keyed((req) => `s${bodyPhone(req)}|${req.ip}`) });
const startAddrLimit = rateLimit({ windowMs: 15 * 60000, limit: 200, ...keyed((req) => `a${req.ip}`) });
const verifyLimit = rateLimit({ windowMs: 15 * 60000, limit: 20, ...keyed((req) => `v${bodyPhone(req)}|${req.ip}`) });
const bearer = (req) => /^Bearer ([a-f0-9]{64})$/.exec(req.get('authorization') || '')?.[1];
const appLimit = rateLimit({ windowMs: 60000, limit: 300, ...keyed((req) => { const t = bearer(req); return t ? `t${sha256(t).slice(0, 24)}` : `i${req.ip}`; }) });
router.use(appLimit);

const parentOut = (p) => ({ id: p.id, phone: p.phone, fullName: p.full_name || '', locale: p.locale });

// ---------- Sign in ----------
// Is this phone a parent's? A guardian of a student (any school, any status), or already an account.
const onRecord = async (phone) => !!(await db('student_guardians').where({ phone }).first('id'));

router.post('/auth/start', startAddrLimit, startLimit, async (req, res) => {
  const phone = phoneOf(req, req.body?.phone);
  // Same reply for a number on a student's record and a number that is not. Saying "not found"
  // would let anyone check which phones belong to guardians of children.
  if (!sms.mode()) throw fail(req, 503, 'smsOff');
  const recent = recentSends(phone);
  if (recent.length >= MAX_SENDS) throw fail(req, 429, 'tooMany');
  const p = await db('parents').where({ phone }).first();
  const registered = !!p?.active || (!p && await onRecord(phone));
  if (registered) {
    const { n } = await db('parent_codes').where({ phone }).andWhereRaw("created_at > now() - interval '15 minutes'").count({ n: '*' }).first();
    if (Number(n) >= MAX_SENDS) throw fail(req, 429, 'tooMany');
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    await db.transaction(async (trx) => {
      await trx('parent_codes').where({ phone }).whereNull('used_at').update({ used_at: trx.fn.now() }); // older codes stop working
      await trx('parent_codes').insert({ phone, code_hash: sha256(`${phone}|${code}`), ip: req.ip, expires_at: new Date(Date.now() + CODE_MIN * 60000) });
    });
    const text = lang(req) === 'en'
      ? `Musabe Parents: your sign-in code is ${code}. It works for ${CODE_MIN} minutes. Do not give it to anyone.`
      : `Musabe Parents: namba yako ya kuingia ni ${code}. Inafanya kazi kwa dakika ${CODE_MIN}. Usimpe mtu yeyote.`;
    if (!(await sms.send(phone, text).catch(() => false))) throw fail(req, 502, 'smsFail');
  }
  recent.push(Date.now());
  sendTimes.set(phone, recent);
  res.json({ ok: true, hint: sms.hint(phone), minutes: CODE_MIN, dev: sms.mode() === 'dev' });
});

router.post('/auth/verify', verifyLimit, async (req, res) => {
  const phone = phoneOf(req, req.body?.phone);
  const code = String(req.body?.code || '').replace(/\D/g, '');
  const row = await db('parent_codes').where({ phone }).whereNull('used_at').andWhere('expires_at', '>', db.fn.now()).orderBy('id', 'desc').first();
  // One message for a wrong code, an old code, a used code and a number with no code,
  // so this step does not reveal whether the phone is on a student's record.
  const wrongCode = () => fail(req, 400, 'codeWrong');
  if (!row || row.attempts >= MAX_TRIES) throw wrongCode();
  const good = code.length === 6 && crypto.timingSafeEqual(Buffer.from(sha256(`${phone}|${code}`)), Buffer.from(row.code_hash));
  if (!good) {
    await db('parent_codes').where({ id: row.id }).increment('attempts', 1);
    throw wrongCode();
  }
  // Used once only, even if two taps arrive together.
  if (!(await db('parent_codes').where({ id: row.id }).whereNull('used_at').update({ used_at: db.fn.now() }))) throw fail(req, 400, 'code');

  let p = await db('parents').where({ phone }).first();
  if (p && !p.active) throw fail(req, 403, 'off');
  if (!p) {
    // First time: the account takes the guardian's name from the newest guardian record with this phone.
    const g = await db('student_guardians').where({ phone }).orderBy('updated_at', 'desc').first('full_name');
    await db('parents').insert({ phone, full_name: g?.full_name || null, locale: lang(req) }).onConflict('phone').ignore();
    p = await db('parents').where({ phone }).first();
    await audit(req, 'parent.register', `Parent ${p.full_name ? `${p.full_name} (${phone})` : phone} opened an account in the parents' app`);
  }
  const token = crypto.randomBytes(32).toString('hex');
  await db('parent_sessions').insert({ id: sha256(token), parent_id: p.id, device: clean(req.body?.device, 80) || null, ip: req.ip, expires_at: new Date(Date.now() + LIFE) });
  await db('parents').where({ id: p.id }).update({ last_login_at: db.fn.now() });
  // At most MAX_PHONES phones at once: the ones not used for longest are signed out.
  const extra = await db('parent_sessions').where({ parent_id: p.id }).orderBy('last_seen_at', 'desc').offset(MAX_PHONES).pluck('id');
  if (extra.length) await db('parent_sessions').whereIn('id', extra).del();
  res.json({ token, parent: parentOut(p) });
});

// Every route below needs a signed-in parent.
async function requireParent(req, _res, next) {
  const t = bearer(req);
  if (!t) throw fail(req, 401, 'signin');
  const row = await db('parent_sessions as s').join('parents as p', 'p.id', 's.parent_id')
    .where('s.id', sha256(t)).andWhere('s.expires_at', '>', db.fn.now())
    .select('p.*', 's.id as sid', 's.last_seen_at as seen').first();
  if (!row || !row.active) throw fail(req, 401, 'signin');
  const idle = Date.now() - new Date(row.seen).getTime();
  if (idle > IDLE) { await db('parent_sessions').where({ id: row.sid }).del(); throw fail(req, 401, 'signin'); }
  if (idle > 60000) db('parent_sessions').where({ id: row.sid }).update({ last_seen_at: db.fn.now() }).catch(() => {});
  row.notices_seen = Number(row.notices_seen) || 0;
  req.parent = row;
  next();
}

router.post('/auth/logout', requireParent, async (req, res) => {
  await db('parent_sessions').where({ id: req.parent.sid }).del();
  const push = require('../lib/push');
  if (push.validToken(req.body?.pushToken)) await db('parent_push_tokens').where({ token: req.body.pushToken, parent_id: req.parent.id, active: true }).update({ active: false, off_at: db.fn.now(), off_reason: 'signed out' });
  res.json({ ok: true });
});

// A holiday-work file opened in the phone's browser (which cannot send the sign-in token): the app first asks for a
// one-time link (below), good for 2 minutes and one download.
const fileLinks = new Map();
router.get('/file/:key', async (req, res) => {
  const key = String(req.params.key || '');
  const l = /^[a-f0-9]{48}$/.test(key) ? fileLinks.get(key) : null;
  fileLinks.delete(key);
  if (!l || l.until < Date.now()) throw fail(req, 404, 'notFound');
  const f = await db('holiday_files').where({ id: l.fileId }).first('file_name', 'mime', 'data');
  if (!f) throw fail(req, 404, 'notFound');
  require('./holiday').sendFile(res, f);
});

router.use(requireParent);

// ---------- Children ----------
// Ids of this parent's children: every student who has a guardian with this phone
// (written by the school, or added by the School Admin after a request).
async function childIds(p) {
  return [...new Set(await db('student_guardians').where({ phone: p.phone }).pluck('student_id'))];
}

const SQ = () => db('students as s').join('schools as sc', 'sc.id', 's.school_id').leftJoin('classes as c', 'c.id', 's.class_id')
  .leftJoin('photos as ph', 'ph.student_id', 's.id')
  .select('s.id', 's.full_name', 's.first_name', 's.last_name', 's.admission_no', 's.sex', 's.status', 's.school_id',
    'sc.name as school_name', 'sc.short_name as school_short', 'sc.code as school_code',
    'c.name as class_name', 'c.short_name as class_short', 'c.stream as class_stream', 'ph.updated_at as photo_at');
const classLabel = (s) => [s.class_short || s.class_name, s.class_stream].filter(Boolean).join(' ');
const classFull = (s) => [s.class_name, s.class_stream].filter(Boolean).join(' ');
const childOut = (s) => ({
  id: s.id, fullName: s.full_name, firstName: s.first_name, admissionNo: s.admission_no, sex: s.sex, status: s.status,
  class: classLabel(s), classFull: classFull(s),
  school: { id: s.school_id, name: s.school_name, shortName: s.school_short, code: s.school_code },
  photo: s.photo_at ? new Date(s.photo_at).getTime() : null,
});

// Summary numbers per child for the home screen.
async function summaries(ids, p) {
  const m = {};
  for (const id of ids) m[id] = { itemsWaiting: 0, bills: 0, billsTotal: 0, unread: 0, idCard: null, borrowed: 0 };
  if (!ids.length) return m;
  const [rec, bills, notes, cards, out] = await Promise.all([
    db('receipts').whereIn('student_id', ids).whereNot('status', 'given').groupBy('student_id').select('student_id').count({ n: '*' }),
    db('bills').whereIn('student_id', ids).where('status', 'pending').andWhere('expires_at', '>', db.fn.now()).groupBy('student_id').select('student_id').count({ n: '*' }).sum({ total: 'total' }),
    db('parent_notices').whereIn('student_id', ids).andWhere('id', '>', p.notices_seen).groupBy('student_id').select('student_id').count({ n: '*' }),
    db('id_cards').whereIn('student_id', ids).whereNull('ended_at').select('student_id', 'issued_at'),
    db('issue_lines as l').join('issues as i', 'i.id', 'l.issue_id').whereIn('i.student_id', ids).whereNotNull('l.copy_id').whereNull('l.returned')
      .groupBy('i.student_id').select('i.student_id').count({ n: '*' }),
  ]);
  for (const r of rec) m[r.student_id].itemsWaiting = Number(r.n);
  for (const r of bills) { m[r.student_id].bills = Number(r.n); m[r.student_id].billsTotal = Number(r.total); }
  for (const r of notes) m[r.student_id].unread = Number(r.n);
  for (const r of cards) m[r.student_id].idCard = r.issued_at;
  for (const r of out) m[r.student_id].borrowed = Number(r.n);
  return m;
}

// School fees still to pay this year, per child (0 when paid up or no fees set). A failure here never stops the home screen.
async function feesDue(ids) {
  const out = {};
  if (!ids.length) return out;
  const year = Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' }).slice(0, 4));
  const kids = await db('students as st').leftJoin('classes as c', 'c.id', 'st.class_id').whereIn('st.id', ids).select('st.id', 'st.school_id', 'st.residence', 'c.level');
  for (const k of kids) {
    try { out[k.id] = Math.max(0, Number((await require('./fees').parentStatement(k, year)).balance) || 0); } catch { out[k.id] = 0; }
  }
  return out;
}

router.get('/me', async (req, res) => {
  const p = req.parent;
  const ids = await childIds(p);
  const rows = ids.length ? await SQ().whereIn('s.id', ids).orderByRaw("s.status = 'left', s.school_id, s.first_name") : [];
  const sum = await summaries(ids, p);
  const pending = await db('parent_requests').where({ parent_id: p.id, status: 'pending' }).count({ n: '*' }).first();
  const fees = await feesDue(rows.filter((s) => s.status !== 'left').map((s) => s.id));
  res.json({ parent: parentOut(p), children: rows.map((s) => ({ ...childOut(s), ...sum[s.id], feesDue: fees[s.id] ?? 0 })), requestsPending: Number(pending.n) });
});

router.patch('/me', async (req, res) => {
  const ch = {};
  if (req.body?.fullName !== undefined) ch.full_name = clean(req.body.fullName, 120).toUpperCase() || null;
  if (req.body?.locale !== undefined) { if (!['sw', 'en'].includes(req.body.locale)) throw fail(req, 400, 'bad'); ch.locale = req.body.locale; }
  if (Object.keys(ch).length) await db('parents').where({ id: req.parent.id }).update(ch);
  res.json({ parent: parentOut(await db('parents').where({ id: req.parent.id }).first()) });
});

// One child of this parent, or 404 (never says whether the student exists).
async function myChild(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw fail(req, 404, 'notFound');
  const ids = await childIds(req.parent);
  if (!ids.includes(id)) throw fail(req, 404, 'notFound');
  return SQ().where('s.id', id).first();
}

router.get('/children/:id', async (req, res) => {
  const s = await myChild(req);
  const sum = (await summaries([s.id], req.parent))[s.id];
  const card = await db('id_cards').where({ student_id: s.id }).whereNull('ended_at').first('card_no', 'issued_at');
  res.json({ child: { ...childOut(s), ...sum, idCard: card ? { no: card.card_no, issuedAt: card.issued_at } : null } });
});

router.get('/children/:id/photo', async (req, res) => {
  const s = await myChild(req);
  const ph = await db('photos').where({ student_id: s.id }).first('mime', 'data');
  if (!ph) throw fail(req, 404, 'notFound');
  res.set({ 'Content-Type': ph.mime, 'Cache-Control': 'private, max-age=86400' });
  res.send(ph.data);
});

// Receipts (what was paid for) and whether the library has given the items.
router.get('/children/:id/receipts', async (req, res) => {
  const s = await myChild(req);
  const rs = await db('receipts').where({ student_id: s.id }).orderBy('sold_at', 'desc').limit(60)
    .select('id', 'number', 'total', 'method', 'reference', 'status', 'sold_at', 'given_at', 'student_class', 'payer_name');
  const lines = rs.length ? await db('receipt_lines').whereIn('receipt_id', rs.map((r) => r.id)).orderBy('id')
    .select('receipt_id', 'item_name', 'qty', 'unit_price', 'amount', 'given_qty', 'out_of_stock') : [];
  res.json({ receipts: rs.map((r) => ({
    id: r.id, number: r.number, total: r.total, method: r.method, reference: r.reference, status: r.status, soldAt: r.sold_at, givenAt: r.given_at,
    class: r.student_class, payer: r.payer_name,
    lines: lines.filter((l) => l.receipt_id === r.id).map((l) => ({ item: l.item_name, qty: l.qty, price: l.unit_price, amount: l.amount, given: l.given_qty, waitingStock: l.out_of_stock })),
  })) });
});

// Control numbers waiting to be paid (bank / mobile money), and the last ones paid or cancelled.
// The parent paid to a lipa number and sends the transaction number. The Accountant checks the money and marks the control number paid.
router.post('/children/:id/bills/:bill/claim', async (req, res) => {
  const s = await myChild(req);
  const network = String(req.body?.network || '');
  const ref = String(req.body?.ref || '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 60);
  if (!['mpesa', 'tigo', 'airtel', 'halo', 'azam', 'other'].includes(network)) throw new HttpError(400, 'Choose the network you paid with.');
  if (ref.length < 6) throw new HttpError(400, 'Type the transaction number from the message you got.');
  const b = await db('bills').where({ id: Number(req.params.bill) || 0, student_id: s.id }).first();
  if (!b) throw new HttpError(404, 'Control number not found.');
  if (b.status !== 'pending') throw new HttpError(409, 'This control number is not waiting for payment.');
  if (new Date(b.expires_at) < new Date()) throw new HttpError(409, 'This control number has expired. Ask the school bursar to renew it.');
  if (b.claim_ref) throw new HttpError(409, 'You already sent a transaction number for this control number. The school is checking it.');
  await db('bills').where({ id: b.id }).update({ claim_network: network, claim_ref: ref, claim_at: db.fn.now() });
  await audit(req, 'bill.claim', `Parent says control number ${b.control_no} (${b.student_name}) was paid by mobile money: ${ref}`, { schoolId: b.school_id, detail: { billId: b.id } });
  res.json({ ok: true });
});

router.get('/children/:id/bills', async (req, res) => {
  const s = await myChild(req);
  const bs = await db('bills').where({ student_id: s.id })
    .andWhere((w) => w.where('status', 'pending').orWhereRaw("coalesce(paid_at, cancelled_at, created_at) > now() - interval '60 days'"))
    .orderBy('created_at', 'desc').limit(30)
    .select('id', 'control_no', 'total', 'status', 'expires_at', 'created_at', 'paid_at', 'claim_ref', 'claim_network', 'claim_at', 'school_id');
  const lipa = bs.length ? await db('lipa_numbers').where({ school_id: bs[0].school_id, active: true }).orderBy('network').select('network', 'number', 'account_name') : [];
  const lines = bs.length ? await db('bill_lines').whereIn('bill_id', bs.map((b) => b.id)).orderBy('id').select('bill_id', 'item_name', 'qty', 'amount') : [];
  const now = Date.now();
  res.json({ bills: bs.map((b) => ({
    id: b.id, controlNo: b.control_no, total: b.total, createdAt: b.created_at, expiresAt: b.expires_at, paidAt: b.paid_at, claimRef: b.claim_ref, claimNetwork: b.claim_network, claimAt: b.claim_at,
    lipa: lipa.map((l) => ({ network: l.network, number: l.number, name: l.account_name })),
    status: b.status === 'pending' && new Date(b.expires_at).getTime() < now ? 'expired' : b.status,
    lines: lines.filter((l) => l.bill_id === b.id).map((l) => ({ item: l.item_name, qty: l.qty, amount: l.amount })),
  })) });
});

// Things the school gave out to the child (books, instruments ...), and whether those that come back were returned.
router.get('/children/:id/issued', async (req, res) => {
  const s = await myChild(req);
  const rows = await db('issue_lines as l').join('issues as i', 'i.id', 'l.issue_id').where('i.student_id', s.id)
    .orderBy('i.at', 'desc').limit(100)
    .select('l.id', 'i.number', 'i.at', 'l.item_name', 'l.unit', 'l.qty', 'l.copy_id', 'l.returned', 'l.returned_at');
  res.json({ issued: rows.map((r) => ({ id: r.id, number: r.number, at: r.at, item: r.item_name, unit: r.unit, qty: r.qty,
    comesBack: !!r.copy_id, returned: r.returned, returnedAt: r.returned_at })) });
});

// ---------- School fees (2026-12-09) ----------
// The fees of the year that apply to the child, scholarships / discounts, payments, refunds and the balance.
// ?year= one of `years` (the years with approved fees or payments for the child); the current year by default.
router.get('/children/:id/fees', async (req, res) => {
  const s = await myChild(req);
  const st = await db('students as st').leftJoin('classes as c', 'c.id', 'st.class_id').where('st.id', s.id).first('st.id', 'st.school_id', 'st.residence', 'c.level');
  const current = await yearOrCurrent(db, s.school_id, null);
  const years = [...new Set([current, ...(await db('fee_payments').where({ student_id: s.id }).distinct('year').pluck('year')),
    ...(await db('fee_lines').where({ school_id: s.school_id, status: 'approved' }).distinct('year').pluck('year'))])].sort((a, b) => b - a);
  const year = Number(req.query.year) || current;
  if (!years.includes(year)) throw fail(req, 404, 'notFound');
  res.json({ years, ...(await require('./fees').parentStatement(st, year)) });
});

// ---------- Holiday work (2026-12-08) ----------
// The holiday packages given out for the child's class: each subject's work (typed, or a file to download), the day it
// comes back, and when the teacher has marked it, whether it came back and the mark.
router.get('/children/:id/holiday', async (req, res) => {
  const s = await myChild(req);
  const kid = await db('students').where({ id: s.id }).first('class_id');
  const works = kid?.class_id ? await db('holiday_works as w').join('holiday_packages as h', 'h.id', 'w.package_id').join('academic_subjects as sub', 'sub.id', 'w.subject_id')
    .join('users as t', 't.id', 'w.teacher_id').leftJoin('holiday_files as f', 'f.id', 'w.file_id')
    .where({ 'w.class_id': kid.class_id, 'w.status': 'approved' }).whereIn('h.status', ['given', 'closed'])
    .orderBy('h.given_on', 'desc').orderBy('sub.name').limit(200)
    .select('w.id', 'w.package_id', 'w.instructions', 'w.file_id', 'w.out_of', 'f.file_name', 'sub.name as subject', 't.full_name as teacher',
      'h.title', 'h.note', 'h.status', db.raw('h.given_on::text as given_on'), db.raw('h.due_on::text as due_on')) : [];
  const marks = works.length ? await db('holiday_marks').where({ student_id: s.id }).whereIn('work_id', works.map((w) => w.id)).select('work_id', 'returned', 'mark', 'comment') : [];
  const packs = new Map();
  for (const w of works) {
    if (!packs.has(w.package_id)) packs.set(w.package_id, { id: w.package_id, title: w.title, note: w.note, givenOn: w.given_on, dueOn: w.due_on, closed: w.status === 'closed', works: [] });
    const m = marks.find((x) => x.work_id === w.id);
    packs.get(w.package_id).works.push({ id: w.id, subject: w.subject, teacher: w.teacher, instructions: w.instructions, file: w.file_id ? { id: w.file_id, name: w.file_name } : null,
      outOf: w.out_of == null ? null : Number(w.out_of), returned: m ? m.returned : null, mark: m?.mark == null ? null : Number(m.mark), comment: m?.comment || null });
  }
  res.json({ packages: [...packs.values()] });
});

router.post('/children/:id/holiday/files/:fid/link', async (req, res) => {
  const s = await myChild(req);
  const fid = Number(req.params.fid);
  if (!Number.isInteger(fid) || fid <= 0) throw fail(req, 404, 'notFound');
  const ok = await db('holiday_works as w').join('holiday_packages as h', 'h.id', 'w.package_id').join('students as st', 'st.class_id', 'w.class_id')
    .where({ 'w.file_id': fid, 'st.id': s.id, 'w.status': 'approved' }).whereIn('h.status', ['given', 'closed']).first('w.id');
  if (!ok) throw fail(req, 404, 'notFound');
  for (const [k, v] of fileLinks) if (v.until < Date.now()) fileLinks.delete(k);
  const key = require('crypto').randomBytes(24).toString('hex');
  fileLinks.set(key, { fileId: fid, until: Date.now() + 120000 });
  res.json({ path: `/file/${key}` });
});

router.get('/children/:id/holiday/files/:fid', async (req, res) => {
  const s = await myChild(req);
  const fid = Number(req.params.fid);
  if (!Number.isInteger(fid) || fid <= 0) throw fail(req, 404, 'notFound');
  const f = await db('holiday_files as f').join('holiday_works as w', 'w.file_id', 'f.id').join('holiday_packages as h', 'h.id', 'w.package_id')
    .join('students as st', 'st.class_id', 'w.class_id').where({ 'f.id': fid, 'st.id': s.id, 'w.status': 'approved' }).whereIn('h.status', ['given', 'closed'])
    .first('f.file_name', 'f.mime', 'f.data');
  if (!f) throw fail(req, 404, 'notFound');
  require('./holiday').sendFile(res, f);
});

// ---------- School calendar ----------
// Only the copy the Assistant Director approved, for this year and later, with the events of the child's class.
router.get('/children/:id/calendar', async (req, res) => {
  const s = await myChild(req);
  if (s.status === 'left') return res.json({ calendars: [] });
  const parents = require('../lib/calendar-parents');
  const year = Number(parents.today().slice(0, 4));
  const pupil = await db('students as st').leftJoin('classes as c', 'c.id', 'st.class_id').where('st.id', s.id).first('c.level', 'st.residence');
  const level = String(pupil?.level || '').toUpperCase();
  const rows = await db('school_calendar_approvals').where({ school_id: s.school_id }).where('year', '>=', year).whereNotNull('snapshot').orderBy('year').select('year', 'snapshot', 'snapshot_at');
  const shared = await parents.sharedFor(s.school_id, year);   // events of several institutions are published at once
  const mine = (e) => (!e.levels.length || e.levels.includes(level)) && (!e.residence || e.residence === pupil?.residence);
  const years = [...new Set([...rows.map((r) => r.year), ...shared.map((e) => e.year)])].sort();
  res.json({ calendars: years.map((y) => {
    const r = rows.find((x) => x.year === y);
    const events = [...(r?.snapshot.events || []), ...shared.filter((e) => e.year === y)].filter(mine)
      .sort((a, b) => a.startsOn.localeCompare(b.startsOn));
    return {
      year: y, approvedAt: r?.snapshot_at || null, terms: r?.snapshot.terms || [],
      holidays: (r?.snapshot.holidays || []).map(({ levels, ...h }) => ({ ...h, childStays: levels.includes(level) })),
      events: events.map((e) => ({ id: e.id, title: e.title, category: e.category, startsOn: e.startsOn, endsOn: e.endsOn, startTime: e.startTime, endTime: e.endTime, place: e.place, note: e.note, cancelled: !!e.cancelled })),
    };
  }) });
});

// ---------- Results and report cards (2026-12-09) ----------
// Only what the school released: the report cards (primary and secondary) and the marks of each released exam paper.
router.get('/children/:id/results', async (req, res) => {
  const s = await myChild(req);
  const [prim, sec, marks] = await Promise.all([
    db('academic_primary_report_cards as r').join('classes as c', 'c.id', 'r.class_id').where({ 'r.student_id': s.id, 'r.status': 'released' })
      .orderBy([{ column: 'r.year', order: 'desc' }, { column: 'r.term', order: 'desc' }])
      .select('r.id', 'r.year', 'r.term', 'r.subjects', 'r.total', 'r.average', 'r.position', 'r.out_of', 'r.grade', 'r.teacher_remark', 'r.head_remark', 'r.released_at', 'c.name as class_name', 'c.stream'),
    db('secondary_report_cards as r').join('classes as c', 'c.id', 'r.class_id').where({ 'r.student_id': s.id, 'r.status': 'released' })
      .orderBy([{ column: 'r.year', order: 'desc' }, { column: 'r.term', order: 'desc' }])
      .select('r.*', 'c.name as class_name', 'c.stream'),
    db('academic_exam_marks as m').join('academic_exam_papers as p', 'p.id', 'm.paper_id').join('academic_subjects as sub', 'sub.id', 'p.subject_id')
      .leftJoin('exam_sets as e', 'e.id', 'p.exam_set_id').where({ 'm.student_id': s.id, 'p.status': 'released' })
      .orderBy([{ column: 'p.year', order: 'desc' }, { column: 'p.term', order: 'desc' }, { column: 'p.released_at', order: 'desc' }]).limit(300)
      .select('p.id', 'p.year', 'p.term', 'p.title', 'p.exam_set_id', 'e.name as set_name', 'sub.name as subject', 'm.percent', 'm.grade', 'm.absent', 'p.released_at'),
  ]);
  const cls = (r) => [r.class_name, r.stream].filter(Boolean).join(' ');
  const num = (v) => (v == null ? null : Number(v));
  const cards = [
    ...prim.map((r) => ({ kind: 'primary', id: r.id, year: r.year, term: r.term, className: cls(r), average: num(r.average), grade: r.grade, position: r.position, outOf: r.out_of,
      subjects: (r.subjects || []).map((x) => ({ subject: x.subject, percent: num(x.percent), grade: x.grade })), teacherRemark: r.teacher_remark, headRemark: r.head_remark, releasedAt: r.released_at })),
    ...sec.map((r) => ({ kind: 'secondary', id: Number(r.id), year: r.year, term: r.term, className: cls(r), average: num(r.average), grade: r.grade, position: r.position, outOf: r.out_of,
      formPosition: r.form_position, formOutOf: r.form_out_of, points: r.points, division: r.division, daysPresent: r.days_present, daysOpen: r.days_open,
      subjects: (r.subjects || []).map((x) => ({ subject: x.subject, percent: num(x.percent), grade: x.grade, points: x.points ?? null, remark: x.remark || null })),
      teacherRemark: r.teacher_remark, headRemark: r.head_remark, releasedAt: r.released_at })),
  ].sort((a, b) => b.year - a.year || b.term - a.term);
  // Exams: one group per exam (an exam set, or papers of the same title in the term).
  const groups = new Map();
  for (const m of marks) {
    const key = m.exam_set_id ? `s${m.exam_set_id}` : `${m.year}-${m.term}-${String(m.title || '').toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, { key, name: m.set_name || m.title || '', year: m.year, term: m.term, releasedAt: m.released_at, papers: [] });
    groups.get(key).papers.push({ id: m.id, subject: m.subject, percent: m.absent ? null : Math.round(Number(m.percent) * 10) / 10, grade: m.absent ? null : m.grade, absent: !!m.absent });
  }
  const exams = [...groups.values()].map((g) => {
    const sat = g.papers.filter((p) => !p.absent);
    return { ...g, average: sat.length ? Math.round((sat.reduce((a, p) => a + p.percent, 0) / sat.length) * 10) / 10 : null };
  });
  res.json({ cards, exams });
});

// ---------- Attendance (2026-12-09) ----------
// The morning roll call of a term: how many days present, late, absent, sick and with permission, and the days missed.
router.get('/children/:id/attendance', async (req, res) => {
  const s = await myChild(req);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });
  let year = Number(req.query.year); let term = Number(req.query.term);
  if (!(year >= 2000 && year <= 2100 && [1, 2].includes(term))) {
    const t = await require('./teaching').helpers.termOf(s.school_id, today); year = t.year; term = t.term;
  }
  const { from, to } = await require('../lib/secondary').termRange(s.school_id, year, term);
  const rows = await db('roll_call_marks as k').join('roll_calls as r', 'r.id', 'k.roll_call_id')
    .where({ 'k.student_id': s.id, 'r.session': 'morning' }).whereBetween('r.day', [from, to < today ? to : today])
    .orderBy('r.day', 'desc').select(db.raw('r.day::text as day'), 'k.status', 'k.note');
  const counts = { P: 0, L: 0, A: 0, S: 0, R: 0 };
  for (const r of rows) counts[r.status] = (counts[r.status] || 0) + 1;
  const here = counts.P + counts.L;
  const terms = await db('roll_call_marks as k').join('roll_calls as r', 'r.id', 'k.roll_call_id').where('k.student_id', s.id)
    .distinct(db.raw('extract(year from r.day)::int as y')).then((x) => x.map((r) => r.y).sort((a, b) => b - a));
  res.json({ year, term, from, to, years: terms.length ? terms : [year], days: rows.length, counts, percent: rows.length ? Math.round((here / rows.length) * 100) : null,
    missed: rows.filter((r) => r.status !== 'P').map((r) => ({ day: r.day, status: r.status, note: r.note || null })) });
});

// ---------- Phone alerts (2026-12-09) ----------
// The app sends its Expo push address after sign-in; one address belongs to one parent (the last to sign in on it).
router.post('/push-token', async (req, res) => {
  const push = require('../lib/push');
  const token = req.body?.token;
  if (!push.validToken(token)) throw fail(req, 400, 'bad');
  const platform = ['ios', 'android', 'web'].includes(req.body?.platform) ? req.body.platform : null;
  await db('parent_push_tokens').insert({ parent_id: req.parent.id, token, platform, active: true, seen_at: db.fn.now() })
    .onConflict('token').merge({ parent_id: req.parent.id, platform, active: true, seen_at: db.fn.now(), off_at: null, off_reason: null });
  res.json({ ok: true });
});

// ---------- Notices ----------
// From the school about the children: items collected, issued, returned, receipts, calendar. Newest first, 40 at a time.
router.get('/notices', async (req, res) => {
  const p = req.parent;
  let ids = await childIds(p);
  if (req.query.child) ids = ids.filter((i) => i === Number(req.query.child));
  if (!ids.length) return res.json({ notices: [], unread: 0, more: false });
  const schools = await db('students').whereIn('id', ids).pluck('school_id');
  const q = db('parent_notices as n').leftJoin('students as s', 's.id', 'n.student_id').join('schools as sc', 'sc.id', 'n.school_id')
    .where((w) => w.whereIn('n.student_id', ids).orWhere((a) => a.whereNull('n.student_id').whereIn('n.school_id', schools)))
    .orderBy('n.id', 'desc').limit(41)
    .select('n.id', 'n.student_id', 'n.kind', 'n.title', 'n.body', 'n.ref', 'n.created_at', 's.first_name', 's.full_name', 'sc.short_name as school');
  if (Number(req.query.before) > 0) q.andWhere('n.id', '<', Number(req.query.before));
  const rows = await q;
  const more = rows.length > 40;
  const list = rows.slice(0, 40).map((x) => ({ ...x, id: Number(x.id) }));
  const fresh = list.filter((n) => n.id > p.notices_seen).map((n) => n.id);
  if (fresh.length) await db('parent_notices').whereIn('id', fresh).whereNull('sent_at').update({ sent_at: db.fn.now() });
  const { n } = await db('parent_notices').where('id', '>', p.notices_seen)
    .where((w) => w.whereIn('student_id', ids).orWhere((a) => a.whereNull('student_id').whereIn('school_id', schools)))
    .count({ n: '*' }).first();
  res.json({ unread: Number(n), more, notices: list.map((x) => ({ id: x.id, childId: x.student_id, child: x.first_name || 'School', childFull: x.full_name || x.school, school: x.school,
    kind: x.kind, title: x.title, body: x.body, ref: x.kind === 'calendar' ? null : x.ref, at: x.created_at, unread: x.id > p.notices_seen,
    link: x.kind === 'report' ? 'results' : null })) });
});

// The parent has seen the notices up to this one.
router.post('/notices/seen', async (req, res) => {
  const ids = await childIds(req.parent);
  const schools = ids.length ? await db('students').whereIn('id', ids).pluck('school_id') : [];
  const top = ids.length ? Number((await db('parent_notices').where((w) => w.whereIn('student_id', ids).orWhere((a) => a.whereNull('student_id').whereIn('school_id', schools))).max({ m: 'id' }).first()).m) || 0 : 0;
  const upTo = Math.min(Number(req.body?.upTo) || top, top);
  if (upTo > req.parent.notices_seen) await db('parents').where({ id: req.parent.id }).update({ notices_seen: upTo });
  res.json({ ok: true });
});

// ---------- "My child is missing" ----------
router.get('/schools', async (_req, res) => {
  res.json({ schools: await db('schools').where({ active: true }).orderBy('id').select('id', 'name', 'short_name as shortName', 'code') });
});

router.get('/requests', async (req, res) => {
  const rows = await db('parent_requests as r').join('schools as sc', 'sc.id', 'r.school_id').where('r.parent_id', req.parent.id)
    .orderBy('r.created_at', 'desc').limit(30)
    .select('r.id', 'r.child_name', 'r.admission_no', 'r.class_name', 'r.relation', 'r.status', 'r.answer', 'r.created_at', 'r.decided_at', 'sc.short_name as school');
  res.json({ requests: rows.map((r) => ({ id: r.id, childName: r.child_name, admissionNo: r.admission_no, className: r.class_name, relation: r.relation,
    status: r.status, answer: r.answer, school: r.school, at: r.created_at, decidedAt: r.decided_at })) });
});

router.post('/requests', async (req, res) => {
  const p = req.parent;
  const schoolId = Number(req.body?.schoolId);
  const childName = clean(req.body?.childName, 120).toUpperCase();
  const relation = String(req.body?.relation || '');
  if (!Number.isInteger(schoolId) || schoolId <= 0 || childName.length < 3 || !['mother', 'father', 'guardian'].includes(relation)) throw fail(req, 400, 'reqFields');
  const school = await db('schools').where({ id: schoolId, active: true }).first('id');
  if (!school) throw fail(req, 400, 'reqFields');
  const { n } = await db('parent_requests').where({ parent_id: p.id, status: 'pending' }).count({ n: '*' }).first();
  if (Number(n) >= 5) throw fail(req, 429, 'reqMany');
  const admissionNo = clean(req.body?.admissionNo, 20).toUpperCase() || null;
  const className = clean(req.body?.className, 40).toUpperCase() || null;
  const [row] = await db('parent_requests').insert({ parent_id: p.id, school_id: schoolId, child_name: childName, admission_no: admissionNo,
    class_name: className, relation, note: clean(req.body?.note, 200) || null }).returning('id');
  const who = p.full_name ? `${p.full_name} (${p.phone})` : p.phone;
  await audit(req, 'parent.request', `Parent ${who} asks to see ${childName}${admissionNo ? `, Adm. No. ${admissionNo}` : ''}${className ? `, ${className}` : ''} (${relation}) in the parents' app`,
    { schoolId, detail: { requestId: row?.id ?? row } });
  res.json({ ok: true });
});

// A suggestion about the parents app. The name, the role "parent", the school (when there is one),
// the screen and the time are taken from the signed-in parent. The list is only for the Super Admin.
router.post('/feedback', async (req, res) => {
  const id = await require('./feedback').createForParent(req);
  res.json({ ok: true, id });
});

module.exports = { router };
