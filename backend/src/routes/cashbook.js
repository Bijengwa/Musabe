// Cash book, cashier day book and bank reconciliation (2026-12-08). See migrations/20261208_074_cash_book.js and lib/cashbook.js.
// Who does what:
// - Accounts (cash boxes, bank accounts, mobile-money numbers), hand entries in any account, transfers and the bank
//   reconciliation: the Accountant and the Assistant Accountant.
// - The Cashier: hand entries in cash accounts and closing the day (counting the cash against the book).
//   Reads follow the same rule: a Cashier sees only cash accounts. Bank and mobile-money books stay with the
//   Accountant office and the leaders who look (Finance Manager, Assistant Finance Manager, Director, Manager, Super Admin).
// - The Accountant confirms each closed day (never one he closed himself).
// - The Finance Manager, Assistant Finance Manager, Director, Manager and Super Admin look.
// Nothing is changed or deleted: a wrong entry is reversed by a new one; a closed day and a locked month accept no new hand entries.
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { sendExcel, readRows } = require('../lib/excel');
const { uploadLimit } = require('../lib/guard');
const book = require('../lib/cashbook');

const router = express.Router();
router.use(requireAuth);

const KEEPERS = ['acc', 'aacc'];
const CASHIERS = ['cashier'];
const CONFIRMERS = ['acc'];
const KINDS = { cash: 'Cash', bank: 'Bank', mobile: 'Mobile money' };
const CATEGORIES = {
  in: ['Opening cash', 'Other income', 'Donation', 'Loan received', 'Refund received', 'Bank interest', 'Correction'],
  out: ['Bank charges', 'Statutory (PAYE, SDL, NSSF, WCF)', 'Utilities', 'Transport', 'Food and kitchen', 'Repairs', 'Petty cash', 'Fee refund', 'Other spending', 'Correction'],
};
const clean = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const id = (v, name = 'Record') => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new HttpError(400, `${name} is not valid.`); return n; };
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(v));
const tsh = (v, name, { min = 1, max = 10000000000, allowNegative = false } = {}) => {
  const n = Number(String(v ?? '').replace(/[,\s]/g, ''));
  if (!Number.isInteger(n) || (!allowNegative && n < min) || Math.abs(n) > max) throw new HttpError(400, `${name}: write whole shillings${allowNegative ? '' : ` from ${min.toLocaleString('en-GB')}`}.`);
  return n;
};
const fmt = (n) => Number(n || 0).toLocaleString('en-GB');
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: book.TZ });
const monthEnd = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
const monthStart = (y, m) => `${y}-${String(m).padStart(2, '0')}-01`;
const can = (list, req) => { if (!list.includes(req.user.role)) throw new HttpError(403, 'Your role cannot do this.'); };

async function account(accId) {
  const a = await db('money_accounts as a').leftJoin('schools as s', 's.id', 'a.school_id').where('a.id', id(accId, 'Account'))
    .first('a.*', 's.short_name as school', db.raw('a.opening_on::text as opening_on_t'));
  if (!a) throw new HttpError(404, 'Account not found.');
  return a;
}
const accOut = (a, balance) => ({ id: a.id, name: a.name, kind: a.kind, kindLabel: KINDS[a.kind], schoolId: a.school_id, school: a.school || 'Administration', bankName: a.bank_name, accountNo: a.account_no,
  openingOn: a.opening_on_t, openingBalance: Number(a.opening_balance), sources: a.sources, active: a.active, balance });
// May this person type in this account?
const mayWrite = (user, a) => KEEPERS.includes(user.role) || (CASHIERS.includes(user.role) && a.kind === 'cash');
// May this person read this account? Anyone who passed requirePage('cashbook') may, except a Cashier, who reads cash only.
const mayRead = (user, a) => !CASHIERS.includes(user.role) || a.kind === 'cash';
const mustRead = (user, a) => { if (!mayRead(user, a)) throw new HttpError(403, 'The Cashier reads only cash accounts. Bank and mobile-money books are for the Accountant office.'); };

// ---------- Accounts ----------
router.get('/accounts', requirePage('cashbook'), async (req, res) => {
  const rows = (await db('money_accounts as a').leftJoin('schools as s', 's.id', 'a.school_id').select('a.*', 's.short_name as school', db.raw('a.opening_on::text as opening_on_t')).orderBy('a.active', 'desc').orderBy('a.kind').orderBy('a.name'))
    .filter((a) => mayRead(req.user, a));
  const t = today(); const tomorrow = new Date(Date.parse(t) + 86400000).toISOString().slice(0, 10);
  const out = [];
  for (const a of rows) out.push({ ...accOut(a, await book.balanceBefore(a, tomorrow)), canWrite: mayWrite(req.user, a) });
  res.json({ accounts: out, sources: book.SOURCES, kinds: KINDS, categories: CATEGORIES, canManage: KEEPERS.includes(req.user.role), canClose: [...KEEPERS, ...CASHIERS].includes(req.user.role), cashOnly: CASHIERS.includes(req.user.role), today: t });
});

function readAccount(b) {
  const name = clean(b.name, 80); if (name.length < 3) throw new HttpError(400, 'Write the account name (for example CRDB collection account, Administration cash).');
  const kind = KINDS[b.kind] ? b.kind : null; if (!kind) throw new HttpError(400, 'Choose cash, bank or mobile money.');
  if (!isDay(b.openingOn)) throw new HttpError(400, 'Choose the day the book starts.');
  const sources = (Array.isArray(b.sources) ? b.sources : []).filter((s) => book.SOURCES[s]);
  return { name, kind, school_id: b.schoolId ? id(b.schoolId, 'School') : null, bank_name: kind === 'bank' ? clean(b.bankName, 60) || null : null,
    account_no: kind === 'cash' ? null : clean(b.accountNo, 40) || null, opening_on: b.openingOn, opening_balance: tsh(b.openingBalance || 0, 'Opening balance', { allowNegative: true }),
    sources: JSON.stringify([...new Set(sources)]) };
}
// A source may feed one active account only (per school), or money would show twice.
async function checkSources(row, selfId) {
  const others = await db('money_accounts').where({ active: true }).whereNot('id', selfId || 0);
  for (const o of others) for (const s of JSON.parse(row.sources)) {
    if (o.sources.includes(s) && (!o.school_id || !row.school_id || o.school_id === row.school_id)) throw new HttpError(409, `"${book.SOURCES[s]}" already goes to ${o.name}. One kind of money goes to one account.`);
  }
}
router.post('/accounts', requirePage('cashbook', 'f'), async (req, res) => {
  can(KEEPERS, req);
  const row = readAccount(req.body || {}); await checkSources(row);
  if (await db('money_accounts').whereRaw('lower(name) = lower(?)', [row.name]).first()) throw new HttpError(409, 'An account with this name exists.');
  const [a] = await db('money_accounts').insert({ ...row, created_by: req.user.id }).returning('*');
  await audit(req, 'cashbook.account', `Money account added: ${a.name} (${KINDS[a.kind]}), opening TSh ${fmt(a.opening_balance)} on ${row.opening_on}`, { schoolId: a.school_id, detail: { accountId: a.id } });
  res.status(201).json({ id: a.id });
});
router.put('/accounts/:id', requirePage('cashbook', 'f'), async (req, res) => {
  can(KEEPERS, req);
  const a = await account(req.params.id);
  const row = { ...readAccount(req.body || {}), active: req.body.active !== false };
  const used = await db('cash_days').where({ account_id: a.id }).first() || await db('bank_statements').where({ account_id: a.id }).first();
  if (used && (row.opening_on !== a.opening_on_t || Number(row.opening_balance) !== Number(a.opening_balance) || row.kind !== a.kind)) throw new HttpError(409, 'Days are closed or statements reconciled on this account: the kind, start day and opening balance cannot change.');
  if (row.active) await checkSources(row, a.id);
  await db('money_accounts').where({ id: a.id }).update({ ...row, updated_at: db.fn.now() });
  await audit(req, 'cashbook.account', `Money account changed: ${row.name}`, { schoolId: row.school_id, detail: { accountId: a.id } });
  res.json({ ok: true });
});

// ---------- The book ----------
async function bookOf(a, from, to) {
  if (!isDay(from) || !isDay(to) || from > to) throw new HttpError(400, 'Choose the days.');
  const start = from < a.opening_on_t ? a.opening_on_t : from;
  const opening = await book.balanceBefore(a, start);
  let bal = opening;
  const lines = (await book.lines(a, start, to)).map((l) => { bal += l.direction === 'in' ? l.amount : -l.amount; return { ...l, balance: bal }; });
  const ids = lines.filter((l) => l.source === 'entry').map((l) => Number(l.key.slice(6)));
  const entries = ids.length ? await db('cashbook_entries as e').join('users as u', 'u.id', 'e.created_by').whereIn('e.id', ids).select('e.id', 'e.reverses', 'e.transfer_id', 'u.full_name as by') : [];
  const reversed = new Set((await db('cashbook_entries').whereIn('reverses', ids.length ? ids : [0]).pluck('reverses')).map(Number));
  const em = new Map(entries.map((e) => [e.id, e]));
  for (const l of lines) if (l.source === 'entry') { const e = em.get(Number(l.key.slice(6))); Object.assign(l, { entryId: e.id, by: e.by, reverses: e.reverses, transfer: !!e.transfer_id, reversed: reversed.has(e.id) }); }
  return { from: start, to, opening, closing: bal, moneyIn: lines.filter((l) => l.direction === 'in').reduce((s, l) => s + l.amount, 0), moneyOut: lines.filter((l) => l.direction === 'out').reduce((s, l) => s + l.amount, 0), lines };
}
router.get('/accounts/:id/book', requirePage('cashbook'), async (req, res) => {
  const a = await account(req.params.id); mustRead(req.user, a);
  const to = isDay(req.query.to) ? req.query.to : today(); const from = isDay(req.query.from) ? req.query.from : `${to.slice(0, 8)}01`;
  res.json({ account: { ...accOut(a), canWrite: mayWrite(req.user, a) }, ...(await bookOf(a, from, to)) });
});
router.get('/accounts/:id/book.xlsx', requirePage('cashbook'), async (req, res) => {
  const a = await account(req.params.id); mustRead(req.user, a);
  const to = isDay(req.query.to) ? req.query.to : today(); const from = isDay(req.query.from) ? req.query.from : `${to.slice(0, 8)}01`;
  const b = await bookOf(a, from, to);
  await sendExcel(res, `cash-book-${a.name.replace(/[^\w]+/g, '-').toLowerCase()}-${b.from}-to-${b.to}`, [{ name: 'Cash book', title: `${a.name}: cash book ${b.from} to ${b.to}`, columns: [
    { header: 'Date', key: 'day', width: 12 }, { header: 'Details', key: 'description', width: 46 }, { header: 'Ref.', key: 'ref', width: 18 },
    { header: 'Money in', key: 'in', type: 'money', width: 14 }, { header: 'Money out', key: 'out', type: 'money', width: 14 }, { header: 'Balance', key: 'balance', type: 'money', width: 16 }],
  rows: [{ day: b.from, description: 'Opening balance', balance: b.opening }, ...b.lines.map((l) => ({ ...l, in: l.direction === 'in' ? l.amount : null, out: l.direction === 'out' ? l.amount : null })),
    { description: 'Totals and closing balance', in: b.moneyIn, out: b.moneyOut, balance: b.closing }] }]);
});

// No hand entry on a closed cash day or inside a locked bank month.
async function checkOpen(trx, a, day) {
  if (day < a.opening_on_t) throw new HttpError(400, `This book starts on ${a.opening_on_t}.`);
  if (day > today()) throw new HttpError(400, 'The day cannot be in the future.');
  if (await trx('cash_days').where({ account_id: a.id, day }).first()) throw new HttpError(409, `The day ${day} is closed for ${a.name}. Write it on today's date with a note.`);
  const [y, m] = day.split('-').map(Number);
  if (await trx('bank_statements').where({ account_id: a.id, year: y, month: m, status: 'locked' }).first()) throw new HttpError(409, `${a.name} is reconciled and locked for this month.`);
}
router.post('/accounts/:id/entries', requirePage('cashbook', 'f'), async (req, res) => {
  const a = await account(req.params.id);
  if (!mayWrite(req.user, a)) throw new HttpError(403, a.kind === 'cash' ? 'Only the Cashier and the Accountant office write in this book.' : 'Only the Accountant office writes in bank and mobile-money books.');
  const b = req.body || {};
  const direction = b.direction === 'out' ? 'out' : b.direction === 'in' ? 'in' : null; if (!direction) throw new HttpError(400, 'Choose money in or money out.');
  if (!isDay(b.day)) throw new HttpError(400, 'Choose the day.');
  const category = clean(b.category, 40); if (!CATEGORIES[direction].includes(category)) throw new HttpError(400, 'Choose what kind of money it is.');
  const description = clean(b.description, 200); if (description.length < 3) throw new HttpError(400, 'Write the details (who, what for).');
  const amount = tsh(b.amount, 'Amount');
  const e = await db.transaction(async (trx) => {
    await checkOpen(trx, a, b.day);
    const [row] = await trx('cashbook_entries').insert({ account_id: a.id, day: b.day, direction, amount, category, description, ref: clean(b.ref, 60) || null, created_by: req.user.id }).returning('*');
    return row;
  });
  await audit(req, 'cashbook.entry', `${a.name}: ${direction === 'in' ? 'money in' : 'money out'} TSh ${fmt(amount)} on ${b.day}, ${category}: ${description}`, { schoolId: a.school_id, detail: { accountId: a.id, entryId: e.id } });
  res.status(201).json({ id: e.id });
});
router.post('/entries/:id/reverse', requirePage('cashbook', 'f'), async (req, res) => {
  const e = await db('cashbook_entries').where({ id: id(req.params.id) }).first();
  if (!e) throw new HttpError(404, 'Entry not found.');
  const a = await account(e.account_id);
  if (!mayWrite(req.user, a)) throw new HttpError(403, 'You cannot write in this book.');
  if (e.reverses) throw new HttpError(409, 'This entry is itself a reversal.');
  if (e.transfer_id) throw new HttpError(409, 'Reverse a transfer with a new transfer the other way.');
  const reason = clean(req.body.reason, 150); if (reason.length < 3) throw new HttpError(400, 'Write why it is reversed.');
  const day = today();
  const r = await db.transaction(async (trx) => {
    await checkOpen(trx, a, day);
    try {
      const [row] = await trx('cashbook_entries').insert({ account_id: a.id, day, direction: e.direction === 'in' ? 'out' : 'in', amount: e.amount, category: 'Correction',
        description: `Reverses entry ${e.id} (${e.description}): ${reason}`.slice(0, 200), ref: e.ref, reverses: e.id, created_by: req.user.id }).returning('*');
      return row;
    } catch (x) { if (x.code === '23505') throw new HttpError(409, 'This entry is already reversed.'); throw x; }
  });
  await audit(req, 'cashbook.entry', `${a.name}: entry ${e.id} (TSh ${fmt(e.amount)}) reversed: ${reason}`, { schoolId: a.school_id, detail: { accountId: a.id, entryId: r.id } });
  res.status(201).json({ id: r.id });
});
// Money moved between two accounts (cash banked, money sent to petty cash...): two entries, one transfer number.
router.post('/transfers', requirePage('cashbook', 'f'), async (req, res) => {
  const b = req.body || {};
  const from = await account(b.fromId); const to = await account(b.toId);
  if (from.id === to.id) throw new HttpError(400, 'Choose two different accounts.');
  if (!mayWrite(req.user, from) || !mayWrite(req.user, to)) throw new HttpError(403, 'You cannot write in both books.');
  if (!isDay(b.day)) throw new HttpError(400, 'Choose the day.');
  const amount = tsh(b.amount, 'Amount'); const ref = clean(b.ref, 60) || null;
  const description = clean(b.description, 150) || 'Transfer';
  const tid = `T${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  await db.transaction(async (trx) => {
    await checkOpen(trx, from, b.day); await checkOpen(trx, to, b.day);
    await trx('cashbook_entries').insert([
      { account_id: from.id, day: b.day, direction: 'out', amount, category: 'Transfer', description: `To ${to.name}: ${description}`.slice(0, 200), ref, transfer_id: tid, created_by: req.user.id },
      { account_id: to.id, day: b.day, direction: 'in', amount, category: 'Transfer', description: `From ${from.name}: ${description}`.slice(0, 200), ref, transfer_id: tid, created_by: req.user.id },
    ]);
  });
  await audit(req, 'cashbook.transfer', `TSh ${fmt(amount)} moved from ${from.name} to ${to.name} on ${b.day}`, { detail: { from: from.id, to: to.id, transfer: tid } });
  res.status(201).json({ ok: true });
});

// ---------- Cashier day book (cash accounts) ----------
const NOTES = [10000, 5000, 2000, 1000, 500, 200, 100, 50];
async function dayFigures(a, day) {
  const opening = await book.balanceBefore(a, day);
  const lines = await book.lines(a, day, day);
  const moneyIn = lines.filter((l) => l.direction === 'in').reduce((s, l) => s + l.amount, 0);
  const moneyOut = lines.filter((l) => l.direction === 'out').reduce((s, l) => s + l.amount, 0);
  return { opening, moneyIn, moneyOut, closing: opening + moneyIn - moneyOut, lines };
}
const dayOut = (d) => d && ({ id: d.id, day: d.day_t, opening: Number(d.opening), moneyIn: Number(d.money_in), moneyOut: Number(d.money_out), closing: Number(d.closing), counted: Number(d.counted),
  difference: Number(d.difference), notesCount: d.notes_count, note: d.note, closedBy: d.closed_name, closedById: d.closed_by, closedAt: d.closed_at, confirmedBy: d.confirmed_name, confirmedAt: d.confirmed_at, confirmNote: d.confirm_note });
const daysQuery = () => db('cash_days as d').join('users as c', 'c.id', 'd.closed_by').leftJoin('users as k', 'k.id', 'd.confirmed_by')
  .select('d.*', db.raw('d.day::text as day_t'), 'c.full_name as closed_name', 'k.full_name as confirmed_name');

router.get('/accounts/:id/days', requirePage('cashbook'), async (req, res) => {
  const a = await account(req.params.id); mustRead(req.user, a);
  const rows = await daysQuery().where('d.account_id', a.id).orderBy('d.day', 'desc').limit(62);
  res.json({ days: rows.map(dayOut), waiting: rows.filter((d) => !d.confirmed_at).length });
});
router.get('/accounts/:id/days/:day', requirePage('cashbook'), async (req, res) => {
  const a = await account(req.params.id); mustRead(req.user, a);
  if (a.kind !== 'cash') throw new HttpError(400, 'The day book is for cash accounts.');
  if (!isDay(req.params.day)) throw new HttpError(400, 'Choose the day.');
  const saved = await daysQuery().where({ 'd.account_id': a.id, 'd.day': req.params.day }).first();
  const now = await dayFigures(a, req.params.day);
  const lastClosed = await db('cash_days').where({ account_id: a.id }).where('day', '<', req.params.day).max('day as d').first();
  res.json({ account: accOut(a), day: req.params.day, figures: now, saved: dayOut(saved), notes: NOTES,
    // the book changed after the day was closed (a fee payment entered later for that day, for example)
    changedSinceClosed: saved ? Number(saved.closing) !== now.closing : false,
    lastClosed: lastClosed?.d ? new Date(lastClosed.d).toLocaleDateString('en-CA') : null,
    can: { close: !saved && [...KEEPERS, ...CASHIERS].includes(req.user.role) && req.params.day <= today() && req.params.day >= a.opening_on_t,
      confirm: !!saved && !saved.confirmed_at && CONFIRMERS.includes(req.user.role) && saved.closed_by !== req.user.id } });
});
router.post('/accounts/:id/days/:day/close', requirePage('cashbook', 'f'), async (req, res) => {
  can([...KEEPERS, ...CASHIERS], req);
  const a = await account(req.params.id);
  if (a.kind !== 'cash') throw new HttpError(400, 'The day book is for cash accounts.');
  const day = req.params.day; if (!isDay(day) || day > today() || day < a.opening_on_t) throw new HttpError(400, 'Choose a day from the start of the book to today.');
  let counted; let notesCount = null;
  if (req.body.notesCount && typeof req.body.notesCount === 'object') {
    notesCount = {}; counted = 0;
    for (const n of NOTES) { const k = Number(req.body.notesCount[n] || 0); if (!Number.isInteger(k) || k < 0 || k > 100000) throw new HttpError(400, `Count of ${n} notes / coins is not valid.`); if (k) { notesCount[n] = k; counted += k * n; } }
  } else counted = tsh(req.body.counted, 'Cash counted', { min: 0 });
  const note = clean(req.body.note, 300) || null;
  const f = await dayFigures(a, day);
  const difference = counted - f.closing;
  if (difference !== 0 && !note) throw new HttpError(400, `The cash counted is TSh ${fmt(Math.abs(difference))} ${difference < 0 ? 'less' : 'more'} than the book. Write why.`);
  try {
    await db('cash_days').insert({ account_id: a.id, day, opening: f.opening, money_in: f.moneyIn, money_out: f.moneyOut, closing: f.closing, counted, difference, notes_count: notesCount ? JSON.stringify(notesCount) : null, note, closed_by: req.user.id });
  } catch (x) { if (x.code === '23505') throw new HttpError(409, 'This day is already closed.'); throw x; }
  await audit(req, 'cashbook.day', `${a.name}: day ${day} closed. Book TSh ${fmt(f.closing)}, counted TSh ${fmt(counted)}${difference ? `, ${difference < 0 ? 'short' : 'over'} TSh ${fmt(Math.abs(difference))}` : ''}`, { schoolId: a.school_id, detail: { accountId: a.id, day, difference } });
  res.status(201).json({ ok: true, difference });
});
router.post('/days/:id/confirm', requirePage('cashbook', 'f'), async (req, res) => {
  can(CONFIRMERS, req);
  const d = await db('cash_days').where({ id: id(req.params.id) }).first();
  if (!d) throw new HttpError(404, 'Day not found.');
  if (d.confirmed_at) throw new HttpError(409, 'This day is already confirmed.');
  if (d.closed_by === req.user.id) throw new HttpError(403, 'You closed this day. Someone else confirms it.');
  const note = clean(req.body.note, 300) || null;
  if (Number(d.difference) !== 0 && !note) throw new HttpError(400, 'The cash was short or over. Write what was done about it.');
  await db('cash_days').where({ id: d.id }).whereNull('confirmed_at').update({ confirmed_by: req.user.id, confirmed_at: db.fn.now(), confirm_note: note });
  const a = await account(d.account_id);
  await audit(req, 'cashbook.confirm', `${a.name}: day ${new Date(d.day).toLocaleDateString('en-CA')} confirmed${note ? `: ${note}` : ''}`, { schoolId: a.school_id, detail: { accountId: a.id, dayId: d.id } });
  res.json({ ok: true });
});

// ---------- Bank reconciliation ----------
const stmtOut = (s) => ({ id: s.id, accountId: s.account_id, year: s.year, month: s.month, openingBalance: Number(s.opening_balance), closingBalance: Number(s.closing_balance), status: s.status, lockedBy: s.locked_name || null, lockedAt: s.locked_at });
async function statement(sid) {
  const s = await db('bank_statements as s').leftJoin('users as u', 'u.id', 's.locked_by').where('s.id', id(sid, 'Statement')).first('s.*', 'u.full_name as locked_name');
  if (!s) throw new HttpError(404, 'Statement not found.');
  return s;
}
// Keys already matched in OTHER statements of this account: they were cleared there.
const matchedElsewhere = async (s) => new Set(await db('bank_statement_lines as l').join('bank_statements as b', 'b.id', 'l.statement_id').where('b.account_id', s.account_id).whereNot('b.id', s.id).whereNotNull('l.book_key').pluck('l.book_key'));

async function reconciliation(s) {
  const a = await account(s.account_id);
  const end = monthEnd(s.year, s.month); const start = monthStart(s.year, s.month);
  const lines = await db('bank_statement_lines as l').leftJoin('users as u', 'u.id', 'l.matched_by').where('l.statement_id', s.id).orderBy('l.day').orderBy('l.id')
    .select('l.*', db.raw('l.day::text as day_t'), 'u.full_name as matched_name');
  const elsewhere = await matchedElsewhere(s);
  // Book lines of the month, and older ones never cleared (carried forward), never later than the month end.
  const bookLines = (await book.lines(a, null, end)).filter((l) => !elsewhere.has(l.key));
  const mine = new Set(lines.map((l) => l.book_key).filter(Boolean));
  const bookClosing = await book.balanceBefore(a, new Date(Date.parse(end) + 86400000).toISOString().slice(0, 10));
  const open = bookLines.filter((l) => !mine.has(l.key));
  const inTransit = open.filter((l) => l.direction === 'in').reduce((x, l) => x + l.amount, 0);
  const outstanding = open.filter((l) => l.direction === 'out').reduce((x, l) => x + l.amount, 0);
  const bankOnly = lines.filter((l) => !l.book_key).reduce((x, l) => x + Number(l.amount), 0);
  const adjustedBank = Number(s.closing_balance) + inTransit - outstanding;
  const adjustedBook = bookClosing + bankOnly;
  const stmtSum = lines.reduce((x, l) => x + Number(l.amount), 0);
  return {
    statement: stmtOut(s), account: accOut(a),
    lines: lines.map((l) => ({ id: l.id, day: l.day_t, description: l.description, ref: l.ref, amount: Number(l.amount), bookKey: l.book_key, matchedBy: l.matched_name })),
    book: bookLines.map((l) => ({ ...l, matched: mine.has(l.key), older: l.day < start })),
    sums: { bookClosing, inTransit, outstanding, bankOnly, adjustedBank, adjustedBook, difference: adjustedBank - adjustedBook,
      // the lines typed must add up: opening + lines = closing on the statement
      statementCheck: Number(s.opening_balance) + stmtSum - Number(s.closing_balance) },
  };
}

router.get('/accounts/:id/statements', requirePage('cashbook'), async (req, res) => {
  const a = await account(req.params.id); mustRead(req.user, a);
  const rows = await db('bank_statements as s').leftJoin('users as u', 'u.id', 's.locked_by').where('s.account_id', a.id).orderBy('s.year', 'desc').orderBy('s.month', 'desc').select('s.*', 'u.full_name as locked_name');
  res.json({ statements: rows.map(stmtOut), canWork: KEEPERS.includes(req.user.role) });
});
router.post('/accounts/:id/statements', requirePage('cashbook', 'f'), async (req, res) => {
  can(KEEPERS, req);
  const a = await account(req.params.id);
  if (a.kind === 'cash') throw new HttpError(400, 'Bank reconciliation is for bank and mobile-money accounts.');
  const year = Number(req.body.year); const month = Number(req.body.month);
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) throw new HttpError(400, 'Choose the month.');
  try {
    const [s] = await db('bank_statements').insert({ account_id: a.id, year, month, opening_balance: tsh(req.body.openingBalance, 'Opening balance on the statement', { allowNegative: true }),
      closing_balance: tsh(req.body.closingBalance, 'Closing balance on the statement', { allowNegative: true }), created_by: req.user.id }).returning('*');
    await audit(req, 'cashbook.statement', `${a.name}: bank statement ${month}/${year} started`, { schoolId: a.school_id, detail: { statementId: s.id } });
    res.status(201).json({ id: s.id });
  } catch (x) { if (x.code === '23505') throw new HttpError(409, 'This month already has a statement. Open it.'); throw x; }
});
router.get('/statements/:id', requirePage('cashbook'), async (req, res) => {
  const s = await statement(req.params.id);
  mustRead(req.user, await account(s.account_id));
  res.json({ ...(await reconciliation(s)), canWork: KEEPERS.includes(req.user.role) });
});

const openStatement = async (req) => { can(KEEPERS, req); const s = await statement(req.params.id); if (s.status === 'locked') throw new HttpError(409, 'This month is locked.'); return s; };
function readLine(x, i) {
  const day = clean(x.day, 10); if (!isDay(day)) throw new HttpError(400, `Line ${i + 1}: the date is not valid (use YYYY-MM-DD).`);
  const description = clean(x.description, 200) || 'Bank line';
  const amount = tsh(x.amount, `Line ${i + 1}`, { allowNegative: true }); if (!amount) throw new HttpError(400, `Line ${i + 1}: the amount cannot be 0.`);
  return { day, description, ref: clean(x.ref, 60) || null, amount };
}
router.post('/statements/:id/lines', requirePage('cashbook', 'f'), async (req, res) => {
  const s = await openStatement(req);
  const lines = (Array.isArray(req.body.lines) ? req.body.lines : []).slice(0, 2000).map(readLine);
  if (!lines.length) throw new HttpError(400, 'Add at least one line.');
  await db('bank_statement_lines').insert(lines.map((l) => ({ ...l, statement_id: s.id })));
  res.status(201).json({ added: lines.length });
});
// Excel from the bank: a header row with Date and either Amount, or Debit / Credit (also Withdrawal / Deposit, Money out / Money in).
const parseDay = (t) => {
  const v = String(t || '').trim(); if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  const n = Number(v); if (Number.isFinite(n) && n > 30000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
  return '';
};
const num = (t) => { const v = String(t || '').replace(/[,\s]/g, '').replace(/^\((.*)\)$/, '-$1'); if (!v) return 0; const n = Number(v); return Number.isFinite(n) ? Math.round(n) : NaN; };
router.post('/statements/:id/upload', requirePage('cashbook', 'f'), uploadLimit, express.raw({ type: () => true, limit: '5mb' }), async (req, res) => {
  const s = await openStatement(req);
  const raw = await readRows(req.body);
  const hi = raw.rows.findIndex((r) => r.cells.some((c) => /^(value\s*)?date|^trans.*date|^posting date|^tarehe/i.test(c)) && r.cells.some((c) => /amount|debit|credit|withdraw|deposit|money (in|out)|kiasi/i.test(c)));
  if (hi < 0) throw new HttpError(400, 'No header row found. The file needs a Date column and Amount, or Debit and Credit columns.');
  const h = raw.rows[hi].cells.map((c) => String(c).toLowerCase());
  const col = (re) => h.findIndex((c) => re.test(c));
  const cDate = col(/date|tarehe/); const cDesc = col(/desc|narration|details|particular|maelezo/); const cRef = col(/ref|cheque|chq/);
  const cAmt = col(/^amount|kiasi/); const cOut = col(/debit|withdraw|money out|paid out/); const cIn = col(/credit|deposit|money in|paid in/);
  if (cAmt < 0 && (cOut < 0 || cIn < 0)) throw new HttpError(400, 'Need an Amount column, or both Debit and Credit columns.');
  const lines = []; const problems = [];
  for (const r of raw.rows.slice(hi + 1)) {
    const day = parseDay(r.cells[cDate]); if (!day) { if (r.cells.some(Boolean) && !/balance|total/i.test(r.cells.join(' '))) problems.push(`Row ${r.row}: no date, skipped.`); continue; }
    const amount = cAmt >= 0 ? num(r.cells[cAmt]) : num(r.cells[cIn]) - num(r.cells[cOut]);
    if (Number.isNaN(amount)) { problems.push(`Row ${r.row}: the amount is not a number.`); continue; }
    if (!amount) continue;
    lines.push({ statement_id: s.id, day, description: clean(cDesc >= 0 ? r.cells[cDesc] : '', 200) || 'Bank line', ref: clean(cRef >= 0 ? r.cells[cRef] : '', 60) || null, amount });
  }
  if (!lines.length) throw new HttpError(400, `No lines with a date and an amount were found.${problems.length ? ` ${problems.slice(0, 3).join(' ')}` : ''}`);
  await db('bank_statement_lines').insert(lines);
  await audit(req, 'cashbook.statement', `Bank statement ${s.month}/${s.year}: ${lines.length} lines read from Excel`, { detail: { statementId: s.id } });
  res.status(201).json({ added: lines.length, problems: problems.slice(0, 20) });
});
router.post('/statements/:id/lines/:line/delete', requirePage('cashbook', 'f'), async (req, res) => {
  const s = await openStatement(req);
  const n = await db('bank_statement_lines').where({ id: id(req.params.line), statement_id: s.id }).del();
  if (!n) throw new HttpError(404, 'Line not found.');
  res.json({ ok: true });
});
// Match automatically: same amount and direction, the bank date 0 to 7 days after the book date; a same reference wins.
router.post('/statements/:id/auto-match', requirePage('cashbook', 'f'), async (req, res) => {
  const s = await openStatement(req);
  const r = await reconciliation(s);
  const free = r.book.filter((l) => !l.matched);
  let n = 0;
  await db.transaction(async (trx) => {
    for (const line of r.lines.filter((l) => !l.bookKey)) {
      const cands = free.filter((b) => (b.direction === 'in' ? b.amount : -b.amount) === line.amount && !b.taken)
        .map((b) => ({ b, gap: (Date.parse(line.day) - Date.parse(b.day)) / 86400000 })).filter((x) => x.gap >= -2 && x.gap <= 7)
        .sort((x, y) => (Number(!!(y.b.ref && line.ref && y.b.ref === line.ref)) - Number(!!(x.b.ref && line.ref && x.b.ref === line.ref))) || Math.abs(x.gap) - Math.abs(y.gap));
      if (!cands.length) continue;
      cands[0].b.taken = true;
      await trx('bank_statement_lines').where({ id: line.id }).update({ book_key: cands[0].b.key, matched_by: req.user.id, matched_at: trx.fn.now() });
      n += 1;
    }
  });
  res.json({ matched: n });
});
router.post('/statements/:id/match', requirePage('cashbook', 'f'), async (req, res) => {
  const s = await openStatement(req);
  const line = await db('bank_statement_lines').where({ id: id(req.body.lineId, 'Line'), statement_id: s.id }).first();
  if (!line) throw new HttpError(404, 'Line not found.');
  if (req.body.key == null) { await db('bank_statement_lines').where({ id: line.id }).update({ book_key: null, matched_by: null, matched_at: null }); return res.json({ ok: true }); }
  const r = await reconciliation(s);
  const b = r.book.find((x) => x.key === req.body.key);
  if (!b) throw new HttpError(400, 'That cash-book line is not in this account up to the month end.');
  if (b.matched) throw new HttpError(409, 'That cash-book line is already matched.');
  if ((b.direction === 'in' ? b.amount : -b.amount) !== Number(line.amount)) throw new HttpError(400, `The amounts differ: book TSh ${fmt(b.amount)} ${b.direction}, bank TSh ${fmt(line.amount)}.`);
  await db('bank_statement_lines').where({ id: line.id }).update({ book_key: b.key, matched_by: req.user.id, matched_at: db.fn.now() });
  res.json({ ok: true });
});
// A bank line that is not in the book (charges, interest, a deposit nobody recorded): put it in the book and match it.
router.post('/statements/:id/lines/:line/to-book', requirePage('cashbook', 'f'), async (req, res) => {
  const s = await openStatement(req);
  const line = await db('bank_statement_lines').where({ id: id(req.params.line), statement_id: s.id }).first(db.raw('*'), db.raw('day::text as day_t'));
  if (!line) throw new HttpError(404, 'Line not found.');
  if (line.book_key) throw new HttpError(409, 'This line is already matched.');
  const direction = Number(line.amount) > 0 ? 'in' : 'out';
  const category = clean(req.body.category, 40); if (!CATEGORIES[direction].includes(category)) throw new HttpError(400, 'Choose what kind of money it is.');
  const a = await account(s.account_id);
  const e = await db.transaction(async (trx) => {
    if (await trx('cash_days').where({ account_id: a.id, day: line.day_t }).first()) throw new HttpError(409, 'That day is closed.');
    const [row] = await trx('cashbook_entries').insert({ account_id: a.id, day: line.day_t, direction, amount: Math.abs(Number(line.amount)), category, description: `From the bank statement: ${line.description}`.slice(0, 200), ref: line.ref, created_by: req.user.id }).returning('*');
    await trx('bank_statement_lines').where({ id: line.id }).update({ book_key: `entry:${row.id}`, matched_by: req.user.id, matched_at: trx.fn.now() });
    return row;
  });
  await audit(req, 'cashbook.entry', `${a.name}: ${category} TSh ${fmt(e.amount)} on ${line.day_t} written from the bank statement`, { schoolId: a.school_id, detail: { accountId: a.id, entryId: e.id } });
  res.status(201).json({ id: e.id });
});
router.post('/statements/:id/lock', requirePage('cashbook', 'f'), async (req, res) => {
  const s = await openStatement(req);
  const r = await reconciliation(s);
  if (r.sums.statementCheck !== 0) throw new HttpError(409, `The statement lines do not add up to the closing balance (off by TSh ${fmt(r.sums.statementCheck)}). A line is missing or wrong.`);
  if (r.sums.difference !== 0) throw new HttpError(409, `Not reconciled yet: difference TSh ${fmt(r.sums.difference)}.`);
  const notInBook = r.lines.filter((l) => !l.bookKey).length;
  if (notInBook) throw new HttpError(409, `${notInBook} bank line${notInBook === 1 ? ' is' : 's are'} not in the cash book yet (charges, interest...). Put ${notInBook === 1 ? 'it' : 'them'} in the book first.`);
  await db('bank_statements').where({ id: s.id, status: 'open' }).update({ status: 'locked', locked_by: req.user.id, locked_at: db.fn.now() });
  await audit(req, 'cashbook.reconciled', `${r.account.name}: ${s.month}/${s.year} reconciled and locked. Book TSh ${fmt(r.sums.bookClosing)}, bank TSh ${fmt(s.closing_balance)}`, { schoolId: r.account.schoolId, detail: { statementId: s.id } });
  res.json({ ok: true });
});

module.exports = router;
