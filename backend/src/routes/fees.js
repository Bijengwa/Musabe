// School fees (2026-11-24), the Finance Office.
// - Fee structure: the Finance Manager writes fee lines (year, term, class level, day/boarding, name, amount). They are drafts.
//   The Manager or the Director approves a school's drafts for a year. The Finance Manager cannot approve his own lines.
//   An approved line is never changed: a new amount is a new line that takes over when approved (the old one is closed).
// - Payments: the Bursar records what a parent pays for a child (cash, bank slip, mobile money). One slip number is used once.
//   The Accountant or Assistant Accountant confirms each payment (never the Bursar).
// - Balances: what is due for each child (from the approved lines for his class level and day/boarding) less what was paid.
// Item prices (what the bursar sells) stay on the Items & prices page, also the Finance Manager's.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES } = require('../auth/roles');
const { publish } = require('../realtime');
const { sendExcel } = require('../lib/excel');
const { levelsFor, levelOf } = require('../lib/levels');
const { yearOrCurrent } = require('../lib/academic-year');

const router = express.Router();
router.use(requireAuth);

const TZ = 'Africa/Dar_es_Salaam';
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const clean = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const thisYear = () => Number(today().slice(0, 4));
const schoolOf = (u, wanted) => (allSchools(u) ? (Number(wanted) || null) : u.school_id);
const METHODS = { cash: 'Cash', bank: 'Bank', mobile: 'Mobile money' };
// When a fee is paid (2026-12-10): the parts of the year on the opening-payment letters. Some classes pay in 3 parts
// (January, April, July), some in 4 (and September). 0 = once for the whole year, paid with the first part.
const PARTS = ['Whole year', 'January', 'April', 'July', 'September'];
const PART_MONTH = [1, 1, 4, 7, 9];
const TERM = (t) => PARTS[t] ?? `Part ${t}`;
const partOf = (v) => {
  const t = v === undefined || v === null || v === '' ? 0 : Number(v);
  if (!Number.isInteger(t) || t < 0 || t > 4) throw new HttpError(400, 'Choose when it is paid: whole year, January, April, July or September.');
  return t;
};
const CHARGERS = ['acc', 'aacc', 'fm'];
// Health insurance (NHIF) as on the January fee letters. Not every child pays it through the school, so it is not a fee
// line of the class: it is added to the child who pays it, and the fee structure shows each class with and without it.
const NHIF_AMOUNT = { 2027: 50400 };
const nhifOf = (year) => (NHIF_AMOUNT[year] ? { name: 'BIMA (NHIF)', amount: NHIF_AMOUNT[year], term: 1 } : null);
const isNhif = (name) => /NHIF|BIMA/i.test(name);
const yearOf = (schoolId, v) => yearOrCurrent(db, schoolId, v);

const lineOut = (l) => ({ id: l.id, schoolId: l.school_id, school: l.school, year: l.year, term: l.term, termLabel: TERM(l.term), level: l.level, levelName: l.level ? levelOf(l.level)?.name || l.level : 'All classes',
  residence: l.residence, name: l.name, amount: l.amount, status: l.status, by: l.by, approvedBy: l.approved_by_name, closedAt: l.closed_at });

// ---------- Fee structure ----------
router.get('/structure', requirePage('fees'), async (req, res) => {
  const schoolId = schoolOf(req.user, req.query.school);
  const year = await yearOf(schoolId, req.query.year);
  const q = db('fee_lines as l').join('schools as s', 's.id', 'l.school_id').join('users as u', 'u.id', 'l.created_by').leftJoin('users as a', 'a.id', 'l.approved_by')
    .where('l.year', year).whereIn('l.status', req.query.history ? ['draft', 'approved', 'closed', 'withdrawn'] : ['draft', 'approved'])
    .select('l.*', 's.short_name as school', 'u.full_name as by', 'a.full_name as approved_by_name').orderBy('l.school_id').orderBy('l.term').orderBy('l.level').orderBy('l.name').orderBy('l.id');
  if (schoolId) q.where('l.school_id', schoolId);
  const rows = (await q).map(lineOut);
  const school = schoolId ? await db('schools').where({ id: schoolId }).first('code') : null;
  res.json({ year, lines: rows, nhif: nhifOf(year), drafts: rows.filter((r) => r.status === 'draft').length, levels: school ? levelsFor(school.code).map((l) => ({ key: l.key, name: l.name })) : [],
    canWrite: req.user.role === 'fm', canApprove: ['manager', 'director'].includes(req.user.role) });
});

router.post('/structure', requirePage('fees', 'f'), async (req, res) => {
  if (req.user.role !== 'fm') throw new HttpError(403, 'The Finance Manager writes the fee structure.');
  const b = req.body || {};
  const school = await db('schools').where({ id: Number(b.schoolId) || 0, active: true }).first();
  if (!school) throw new HttpError(400, 'Choose a school.');
  const year = await yearOf(school.id, b.year);
  const term = partOf(b.term);
  const level = b.level ? String(b.level) : null;
  if (level && !levelsFor(school.code).some((l) => l.key === level)) throw new HttpError(400, 'This class level is not in this school.');
  const residence = ['all', 'day', 'boarding'].includes(b.residence) ? b.residence : 'all';
  const name = clean(b.name, 60).toUpperCase();
  if (name.length < 3) throw new HttpError(400, 'Write the name of the fee, e.g. TUITION.');
  const amount = Number(b.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > 100000000) throw new HttpError(400, 'Write the amount in whole shillings.');
  const same = db('fee_lines').where({ school_id: school.id, year, term, residence, name }).where((w) => (level ? w.where({ level }) : w.whereNull('level')));
  if (await same.clone().where({ status: 'draft' }).first()) throw new HttpError(409, `${name} already has a draft for this class and term. Withdraw it first.`);
  const prev = await same.clone().where({ status: 'approved' }).first();
  if (prev && prev.amount === amount) throw new HttpError(409, `${name} is already approved at TSh ${amount.toLocaleString('en-GB')}.`);
  const [{ id }] = await db('fee_lines').insert({ school_id: school.id, year, term, level, residence, name, amount, created_by: req.user.id }).returning('id');
  await audit(req, 'fee.line', `Fee ${name} ${TERM(term).toLowerCase()} ${level ? levelOf(level)?.name : 'all classes'} ${residence === 'all' ? '' : residence} ${year}: TSh ${amount.toLocaleString('en-GB')}${prev ? ` (was ${prev.amount.toLocaleString('en-GB')})` : ''} waits for approval`,
    { schoolId: school.id, detail: { feeLineId: id } });
  publish({ topics: ['fees'], schoolId: school.id }, db);
  res.status(201).json({ id });
});

router.post('/structure/:id/withdraw', requirePage('fees', 'f'), async (req, res) => {
  if (req.user.role !== 'fm') throw new HttpError(403, 'The Finance Manager withdraws his own drafts.');
  const n = await db('fee_lines').where({ id: Number(req.params.id) || 0, status: 'draft' }).update({ status: 'withdrawn', closed_at: db.fn.now() });
  if (!n) throw new HttpError(404, 'Draft not found.');
  res.json({ ok: true });
});

// The Manager or the Director approves all drafts of one school and year. A new amount closes the one it replaces.
router.post('/structure/approve', requirePage('fees', 'f'), async (req, res) => {
  if (!['manager', 'director'].includes(req.user.role)) throw new HttpError(403, 'The Manager or the Director approves the fees.');
  const school = await db('schools').where({ id: Number(req.body?.schoolId) || 0 }).first();
  if (!school) throw new HttpError(400, 'Choose a school.');
  const year = await yearOf(school.id, req.body?.year);
  const n = await db.transaction(async (trx) => {
    const drafts = await trx('fee_lines').where({ school_id: school.id, year, status: 'draft' }).forUpdate().orderBy('id');
    for (const d of drafts) {
      const old = trx('fee_lines').where({ school_id: d.school_id, year: d.year, term: d.term, residence: d.residence, name: d.name, status: 'approved' }).where((w) => (d.level ? w.where({ level: d.level }) : w.whereNull('level')));
      await old.update({ status: 'closed', closed_by_line: d.id, closed_at: trx.fn.now() });
      await trx('fee_lines').where({ id: d.id }).update({ status: 'approved', approved_by: req.user.id, approved_at: trx.fn.now() });
    }
    if (drafts.length) await audit(req, 'fee.approve', `${drafts.length} fee line${drafts.length > 1 ? 's' : ''} approved for ${school.short_name} ${year}, total of lines TSh ${drafts.reduce((s, d) => s + d.amount, 0).toLocaleString('en-GB')}`, { schoolId: school.id }, trx);
    return drafts.length;
  });
  if (!n) throw new HttpError(409, 'There is nothing waiting for approval for this school and year.');
  publish({ topics: ['fees'], schoolId: school.id }, db);
  res.json({ approved: n });
});

// ---------- What is due ----------
// What is paid in each part of the year (fee lines and this child's charges).
function partsOf(lines, charges) {
  const out = PARTS.map((label, term) => ({ term, label, month: PART_MONTH[term], amount: 0 }));
  for (const x of [...lines, ...charges]) out[x.term].amount += x.amount;
  return out.filter((p) => p.amount > 0);
}
const chargeOut = (x) => ({ id: x.id, name: x.name, amount: x.amount, term: x.term, termLabel: TERM(x.term), note: x.note, status: x.status, by: x.by,
  at: x.created_at, removedBy: x.removed_name || null, removedReason: x.removed_reason || null });
async function dueFor(trx, schoolId, year) {
  return trx('fee_lines').where({ school_id: schoolId, year, status: 'approved' });
}
const applies = (line, st) => (!line.level || line.level === st.level) && (line.residence === 'all' || line.residence === st.residence);
const dueOf = (lines, st) => lines.filter((l) => applies(l, st)).reduce((s, l) => s + l.amount, 0);

// Approved scholarships / discounts and refunds of one school-year (or of one child), by student.
async function extrasFor(trx, schoolId, year, studentId) {
  const a = trx('fee_awards').where({ school_id: schoolId, year, status: 'approved' });
  const r = trx('fee_refunds').where({ school_id: schoolId, year }).whereIn('status', ['asked', 'approved', 'paid']).groupBy('student_id', 'status').select('student_id', 'status', trx.raw('sum(amount)::int as s'));
  if (studentId) { a.where({ student_id: studentId }); r.where({ student_id: studentId }); }
  const c = trx('fee_charges').where({ school_id: schoolId, year, status: 'active' });
  if (studentId) c.where({ student_id: studentId });
  const [awards, refunds, charges] = await Promise.all([a, r, c]);
  const A = {}; for (const w of awards) (A[w.student_id] ||= []).push(w);
  const C = {}; for (const x of charges) (C[x.student_id] ||= []).push(x);
  const R = {}; for (const x of refunds) { const o = (R[x.student_id] ||= { paid: 0, held: 0 }); if (x.status === 'paid') o.paid += x.s; else o.held += x.s; }
  return { A, R, C };
}
// What one award takes off: a part of the fees it covers (all the fees, or one fee by name), or a fixed amount (never more than those fees).
const awardOff = (lines, st, w) => {
  const mine = lines.filter((l) => applies(l, st) && (!w.fee_name || l.name === w.fee_name));
  const base = mine.reduce((s, l) => s + l.amount, 0);
  return w.percent_bp ? Math.round((base * w.percent_bp) / 10000) : Math.min(w.amount, base);
};
// due = the fees; off = scholarships and discounts; net = what the parent must pay; paid = payments less refunds paid out;
// balance < 0 = the school holds money of the parent (credit); held = refunds asked or approved, not yet paid.
// charges = amounts for this child only (a debt from last year, NHIF ...), counted in "due".
function figures(lines, st, paidGross, ex) {
  const charges = (ex.C?.[st.id] || []).reduce((s, x) => s + x.amount, 0);
  const due = dueOf(lines, st) + charges;
  const off = Math.min(due, (ex.A[st.id] || []).reduce((s, w) => s + awardOff(lines, st, w), 0));
  const ref = ex.R[st.id] || { paid: 0, held: 0 };
  const paid = paidGross - ref.paid;
  return { due, charges, off, net: due - off, paid, refunded: ref.paid, held: ref.held, balance: due - off - paid };
}

// ---------- Unpaid fees with no reason (internal audit, 2026-12-13) ----------
// For the Accountant's internal audit. A student is listed when, in the school's current year:
//  1. the parent owes money that is already due: the fee lines and this child's charges whose part of the year has
//     started (January, April, July, September; "whole year" is due in January), less the scholarships and discounts
//     for those parts, less what was paid (less refunds paid out); and
//  2. nothing on the child's name explains it: no DENI amount (a debt) for that year, no scholarship or discount asked or
//     approved, and no refund asked, approved or paid (each refund has a written reason).
// The rule is kept here, beside the fee sums, so the audit and the Finance Office always count the same way.
const partStarted = (term, year, day) => {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
  return year < y || (year === y && m >= (PART_MONTH[term] ?? 1));
};
async function unpaidWithoutReason(schoolId, day = today()) {
  // Only "no current year" means there is nothing to check; any other error must reach the caller.
  const year = await yearOrCurrent(db, schoolId).catch((e) => { if (e instanceof HttpError && e.status === 409) return null; throw e; });
  if (!year) return { year: null, rows: [] };
  const [lines, sts, paid, ex, reasons] = await Promise.all([dueFor(db, schoolId, year), studentsOf(null, schoolId),
    db('fee_payments').where({ school_id: schoolId, year }).groupBy('student_id').select('student_id', db.raw('sum(amount)::int as paid')), extrasFor(db, schoolId, year),
    db.raw(`SELECT student_id FROM fee_charges WHERE school_id = ? AND year = ? AND status = 'active' AND name LIKE 'DENI%'
      UNION SELECT student_id FROM fee_awards WHERE school_id = ? AND year = ? AND status IN ('asked', 'approved')
      UNION SELECT student_id FROM fee_refunds WHERE school_id = ? AND year = ? AND status IN ('asked', 'approved', 'paid')`, [schoolId, year, schoolId, year, schoolId, year])]);
  const P = Object.fromEntries(paid.map((p) => [p.student_id, p.paid]));
  const why = new Set(reasons.rows.map((r) => r.student_id));
  const started = (x) => partStarted(x.term, year, day);
  const rows = [];
  for (const s of sts) {
    if (why.has(s.id)) continue;
    const f = figures(lines, s, P[s.id] || 0, ex);
    if (f.balance <= 0) continue;
    const mine = [...lines.filter((l) => applies(l, s)), ...(ex.C?.[s.id] || [])];
    const dueNow = mine.filter(started).reduce((t, x) => t + x.amount, 0);
    const offNow = f.due ? Math.round((f.off * dueNow) / f.due) : 0;
    const owing = Math.min(f.balance, dueNow - offNow - f.paid);
    if (owing <= 0) continue;
    rows.push({ id: s.id, admissionNo: s.admission_no, name: s.full_name, class: s.class_name ? `${s.class_name}${s.stream ? ` ${s.stream}` : ''}` : '', residence: s.residence,
      dueNow: dueNow - offNow, paid: f.paid, owing, balance: f.balance });
  }
  rows.sort((a, b) => b.owing - a.owing);
  return { year, rows };
}

async function studentsOf(user, schoolId, f = {}) {
  const q = db('students as s').leftJoin('classes as c', 'c.id', 's.class_id').where('s.school_id', schoolId).where('s.status', 'active')
    .select('s.id', 's.admission_no', 's.full_name', 's.residence', 'c.level', 'c.name as class_name', 'c.stream').orderBy('c.name').orderBy('c.stream').orderBy('s.full_name');
  if (f.class) q.where('s.class_id', Number(f.class));
  if (f.q) q.whereILike('s.full_name', `%${clean(f.q, 60)}%`);
  return q;
}

router.get('/balances', requirePage('fees'), async (req, res) => {
  const schoolId = schoolOf(req.user, req.query.school);
  if (!schoolId) throw new HttpError(400, 'Choose a school.');
  const year = await yearOf(schoolId, req.query.year);
  const [lines, sts, paid, ex] = await Promise.all([dueFor(db, schoolId, year), studentsOf(req.user, schoolId, req.query),
    db('fee_payments').where({ school_id: schoolId, year }).groupBy('student_id').select('student_id', db.raw('sum(amount)::int as paid')), extrasFor(db, schoolId, year)]);
  const P = Object.fromEntries(paid.map((p) => [p.student_id, p.paid]));
  let rows = sts.map((s) => ({ id: s.id, admissionNo: s.admission_no, name: s.full_name, class: s.class_name ? `${s.class_name}${s.stream ? ` ${s.stream}` : ''}` : '', residence: s.residence, ...figures(lines, s, P[s.id] || 0, ex) }));
  if (req.query.owing) rows = rows.filter((r) => r.balance > 0);
  if (req.query.credit) rows = rows.filter((r) => r.balance < 0);
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  res.json({ year, rows: rows.slice(0, 2000), totals: { due: sum('due'), off: sum('off'), net: sum('net'), paid: sum('paid'), balance: sum('balance'), owing: rows.filter((r) => r.balance > 0).length,
    credit: rows.filter((r) => r.balance < 0).length }, approved: lines.length });
});

router.get('/balances/export.xlsx', requirePage('fees'), async (req, res) => {
  const schoolId = schoolOf(req.user, req.query.school);
  if (!schoolId) throw new HttpError(400, 'Choose a school.');
  const year = await yearOf(schoolId, req.query.year);
  const [lines, sts, paid, ex] = await Promise.all([dueFor(db, schoolId, year), studentsOf(req.user, schoolId, req.query),
    db('fee_payments').where({ school_id: schoolId, year }).groupBy('student_id').select('student_id', db.raw('sum(amount)::int as paid')), extrasFor(db, schoolId, year)]);
  const P = Object.fromEntries(paid.map((p) => [p.student_id, p.paid]));
  await sendExcel(res, `musabe-fee-balances-${year}`, [{ name: 'Balances', title: `Musabe Schools: fee balances ${year} (TSh)`, columns: [
    { header: 'Adm. no', key: 'adm', width: 12 }, { header: 'Student', key: 'name', width: 30 }, { header: 'Class', key: 'cls', width: 18 }, { header: 'Day / boarding', key: 'res', width: 12 },
    { header: 'Fees', key: 'due', type: 'money', width: 14 }, { header: 'Scholarship / discount', key: 'off', type: 'money', width: 14 }, { header: 'To pay', key: 'net', type: 'money', width: 14 },
    { header: 'Paid (less refunds)', key: 'paid', type: 'money', width: 14 }, { header: 'Balance', key: 'balance', type: 'money', width: 14 }],
  rows: sts.map((s) => ({ adm: s.admission_no, name: s.full_name, cls: s.class_name ? `${s.class_name} ${s.stream || ''}`.trim() : '', res: s.residence || '', ...figures(lines, s, P[s.id] || 0, ex) })) }]);
});

// One child: what is due by fee line, what was paid, the balance.
router.get('/student/:id', requirePage('fees'), async (req, res) => {
  const st = await db('students as s').leftJoin('classes as c', 'c.id', 's.class_id').where('s.id', Number(req.params.id) || 0)
    .select('s.id', 's.school_id', 's.admission_no', 's.full_name', 's.residence', 'c.level', 'c.name as class_name', 'c.stream').first();
  if (!st || (!allSchools(req.user) && st.school_id !== req.user.school_id)) throw new HttpError(404, 'Student not found.');
  const year = await yearOf(st.school_id, req.query.year);
  const lines = (await dueFor(db, st.school_id, year)).filter((l) => applies(l, st));
  const pays = await db('fee_payments as p').join('users as u', 'u.id', 'p.received_by').where({ 'p.student_id': st.id, 'p.year': year }).orderBy('p.paid_on').orderBy('p.id')
    .select('p.*', 'u.full_name as by', db.raw('p.paid_on::text as paid_on_t'));
  const ex = await extrasFor(db, st.school_id, year, st.id);
  const f = figures(lines, st, pays.reduce((s, p) => s + p.amount, 0), ex);
  const [awards, refunds] = await Promise.all([db('fee_awards').where({ student_id: st.id, year }).orderBy('id'), db('fee_refunds').where({ student_id: st.id, year }).orderBy('id')]);
  res.json({ nhif: nhifOf(year), student: { id: st.id, name: st.full_name, admissionNo: st.admission_no, class: st.class_name ? `${st.class_name} ${st.stream || ''}`.trim() : '', residence: st.residence, schoolId: st.school_id },
    year, lines: lines.map((l) => ({ id: l.id, name: l.name, term: l.term, termLabel: TERM(l.term), amount: l.amount })), ...f,
    parts: partsOf(lines, ex.C?.[st.id] || []), canCharge: CHARGERS.includes(req.user.role),
    chargeList: (await db('fee_charges as x').join('users as u', 'u.id', 'x.created_by').leftJoin('users as r', 'r.id', 'x.removed_by').where({ 'x.student_id': st.id, 'x.year': year }).orderBy('x.id')
      .select('x.*', 'u.full_name as by', 'r.full_name as removed_name')).map(chargeOut),
    awards: awards.map((w) => ({ id: w.id, kind: w.kind, what: awardWhat(w), status: w.status, off: w.status === 'approved' ? awardOff(lines, st, w) : null, reason: w.reason })),
    refunds: refunds.map((r) => ({ id: r.id, number: r.number, amount: r.amount, status: r.status, reason: r.reason })),
    payments: pays.map((p) => ({ id: p.id, number: p.number, amount: p.amount, method: METHODS[p.method], reference: p.reference, paidOn: p.paid_on_t, term: TERM(p.term), status: p.status, by: p.by, payer: p.payer })),
    warning: st.residence ? null : 'Day or boarding is not set for this child: only the fees for everyone are counted.' });
});

// ---------- Amounts for one child (2026-12-10) ----------
// The Accountant, the Assistant Accountant or the Finance Manager adds an amount only this child pays: a debt brought
// from last year, NHIF paid through the school, a replacement item. A wrong one is taken off with a reason (never deleted).
router.post('/charges', requirePage('fees', 'f'), async (req, res) => {
  if (!CHARGERS.includes(req.user.role)) throw new HttpError(403, 'The Accountant or the Finance Manager adds an amount for one child.');
  const b = req.body || {};
  const st = await db('students').where({ id: Number(b.studentId) || 0 }).first('id', 'school_id', 'full_name', 'status');
  if (!st) throw new HttpError(404, 'Student not found.');
  const year = await yearOf(st.school_id, b.year);
  const term = partOf(b.term);
  const name = clean(b.name, 60).toUpperCase();
  if (name.length < 3) throw new HttpError(400, 'Write what it is for, for example DENI 2026 or NHIF.');
  const amount = Number(b.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > 100000000) throw new HttpError(400, 'Write the amount in whole shillings.');
  const note = clean(b.note, 200) || null;
  if (isNhif(name)) {
    const had = await db('fee_charges').where({ student_id: st.id, year, status: 'active' }).select('name');
    if (had.some((x) => isNhif(x.name))) throw new HttpError(409, `This child already has NHIF for ${year}.`);
  }
  const id = await db.transaction(async (trx) => {
    const [row] = await trx('fee_charges').insert({ school_id: st.school_id, student_id: st.id, year, term, name, amount, note, created_by: req.user.id }).returning('id');
    await audit(req, 'fee.charge', `${name} TSh ${fmt(amount)} (${TERM(term).toLowerCase()} ${year}) added for ${st.full_name}${note ? `: ${note}` : ''}`, { schoolId: st.school_id, detail: { chargeId: row.id, studentId: st.id } }, trx);
    return row.id;
  });
  publish({ topics: ['fees'], schoolId: st.school_id });
  res.status(201).json({ id });
});

router.post('/charges/:id/remove', requirePage('fees', 'f'), async (req, res) => {
  if (!CHARGERS.includes(req.user.role)) throw new HttpError(403, 'The Accountant or the Finance Manager takes off an amount.');
  const x = await db('fee_charges as x').join('students as s', 's.id', 'x.student_id').where('x.id', Number(req.params.id) || 0).first('x.*', 's.full_name');
  if (!x) throw new HttpError(404, 'Not found.');
  if (x.status !== 'active') throw new HttpError(409, 'This amount was already taken off.');
  const reason = clean(req.body?.reason, 200);
  if (reason.length < 5) throw new HttpError(400, 'Write why it is taken off.');
  await db.transaction(async (trx) => {
    await trx('fee_charges').where({ id: x.id }).update({ status: 'removed', removed_by: req.user.id, removed_at: trx.fn.now(), removed_reason: reason });
    await audit(req, 'fee.charge_remove', `${x.name} TSh ${fmt(x.amount)} (${x.year}) taken off for ${x.full_name}: ${reason}`, { schoolId: x.school_id, detail: { chargeId: x.id, studentId: x.student_id } }, trx);
  });
  publish({ topics: ['fees'], schoolId: x.school_id });
  res.json({ ok: true });
});

// The opening-payment letter of one child for a year (like the school's "Malipo ya kufungua shule" letter): old debts,
// each fee by part of the year, the total of each part, the control number. Printed and given to the parent.
router.get('/student/:id/letter.html', requirePage('fees'), async (req, res) => {
  const st = await db('students as s').leftJoin('classes as c', 'c.id', 's.class_id').join('schools as sc', 'sc.id', 's.school_id').where('s.id', Number(req.params.id) || 0)
    .select('s.id', 's.school_id', 's.admission_no', 's.full_name', 's.residence', 'c.level', 'c.name as class_name', 'c.stream', 'sc.name as school_name').first();
  if (!st || (!allSchools(req.user) && st.school_id !== req.user.school_id)) throw new HttpError(404, 'Student not found.');
  const year = await yearOf(st.school_id, req.query.year);
  const lines = (await dueFor(db, st.school_id, year)).filter((l) => applies(l, st));
  const ex = await extrasFor(db, st.school_id, year, st.id);
  const charges = ex.C[st.id] || [];
  const bill = await db('bsmart_bills').where({ student_id: st.id }).orderBy('year', 'desc').first('control_no');
  const used = PARTS.map((_, t) => t).filter((t) => t > 0 && [...lines, ...charges].some((x) => x.term === t || (t === 1 && x.term === 0)));
  const cols = used.length ? used : [1];
  const byName = new Map();
  for (const x of [...lines, ...charges.filter((c) => !/^DENI/.test(c.name))]) {
    const o = byName.get(x.name) || { name: x.name, parts: {}, total: 0 };
    const t = x.term === 0 ? 1 : x.term;
    o.parts[t] = (o.parts[t] || 0) + x.amount; o.total += x.amount; byName.set(x.name, o);
  }
  const rows = [...byName.values()];
  const debts = charges.filter((c) => /^DENI/.test(c.name));
  const colTotal = (t) => rows.reduce((s, r) => s + (r.parts[t] || 0), 0);
  const all = rows.reduce((s, r) => s + r.total, 0);
  const debt = debts.reduce((s, d) => s + d.amount, 0);
  const f = figures(lines, st, (await db('fee_payments').where({ student_id: st.id, year }).sum('amount as s').first()).s || 0, ex);
  const e = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const cls = `${st.class_name || ''}${st.stream ? ` ${st.stream}` : ''}${st.residence ? ` (${st.residence === 'boarding' ? 'BWENI' : 'KUTWA'})` : ''}`;
  const mon = { 1: 'JANUARI', 2: 'APRILI', 3: 'JULAI', 4: 'SEPTEMBA' };
  const firstDue = colTotal(cols[0]) + debt;
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").set('X-Content-Type-Options', 'nosniff').type('html').send(`<!doctype html><html lang="sw"><head><meta charset="utf-8"><title>${e(st.full_name)} ${year}</title>
<style>body{font:13px/1.45 Arial,sans-serif;color:#111;max-width:760px;margin:20px auto;padding:0 16px}h1{font-size:17px;margin:0;text-align:center}h2{font-size:14px;margin:6px 0 14px;text-align:center}h3{font-size:13px;margin:16px 0 6px}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #888;padding:5px 7px;text-align:left}td.n,th.n{text-align:right;white-space:nowrap}th{background:#f1f1f1}tr.t td{font-weight:bold;background:#fafafa}
.box{border:1.5px solid #111;padding:8px 10px;margin-top:12px;font-weight:bold}.sig{display:flex;gap:40px;margin-top:44px}.sig div{flex:1;border-top:1px solid #111;padding-top:4px;text-align:center}ol{padding-left:18px}@media print{body{margin:0}}</style></head><body>
<h1>${e(st.school_name)}</h1><h2>MALIPO YA KUFUNGUA SHULE JANUARI ${year}</h2>
<p><b>JINA LA MWANAFUNZI:</b> ${e(st.full_name)} &nbsp; <b>NAMBA:</b> ${e(st.admission_no)} &nbsp; <b>DARASA:</b> ${e(cls)}</p>
<h3>1. MADENI YA ${year - 1}</h3><table><tr><th>Aina ya deni</th><th class="n">Kiasi (TSh)</th></tr>
${debts.length ? debts.map((d) => `<tr><td>${e(d.name)}${d.note ? ` <span style="color:#555">(${e(d.note)})</span>` : ''}</td><td class="n">${fmt(d.amount)}</td></tr>`).join('') : '<tr><td>Hakuna deni</td><td class="n">0</td></tr>'}
<tr class="t"><td>JUMLA</td><td class="n">${fmt(debt)}</td></tr></table>
<h3>2. MCHANGANUO WA ADA NA MALIPO MENGINEYO ${year}</h3><table><tr><th>Malipo</th>${cols.map((t) => `<th class="n">${mon[t]}</th>`).join('')}<th class="n">JUMLA</th></tr>
${rows.map((r) => `<tr><td>${e(r.name)}</td>${cols.map((t) => `<td class="n">${r.parts[t] ? fmt(r.parts[t]) : ''}</td>`).join('')}<td class="n">${fmt(r.total)}</td></tr>`).join('')}
<tr class="t"><td>JUMLA</td>${cols.map((t) => `<td class="n">${fmt(colTotal(t))}</td>`).join('')}<td class="n">${fmt(all)}</td></tr></table>
<div class="box">JUMLA YA MALIPO YANAYOHITAJIKA ${mon[cols[0]]} ${year} (pamoja na deni): TSh ${fmt(firstDue)}</div>
${f.off ? `<p>Punguzo / ufadhili ulioidhinishwa: TSh ${fmt(f.off)}.</p>` : ''}${f.paid ? `<p>Kilicholipwa tayari kwa ${year}: TSh ${fmt(f.paid)}. Salio la mwaka: TSh ${fmt(f.balance)}.</p>` : ''}
<div class="box">LIPA KUTUMIA CONTROL NUMBER YA MWANAFUNZI: ${bill ? e(bill.control_no) : '________________'}</div>
<h3>3. UKUMBUSHO</h3><ol><li>Malipo yote yafanyike kupitia benki ya CRDB, CRDB Wakala na mitandao yote ya simu. Hakikisha unalipa kupitia control number ya mwanafunzi na kuleta nakala ya malipo shuleni.</li>
<li>Tunza control number hii: itatumika kwa malipo ya ada ya mwanao kwa mwaka mzima.</li><li>Usitume pesa kwenye namba ya mwalimu au mfanyakazi wa shule kwa malipo yanayohusu shule.</li>
<li>Mwanao hatapokelewa kama hatakamilisha malipo ya awamu husika.</li></ol>
<div class="sig"><div>MHASIBU</div><div>MENEJA</div></div></body></html>`);
});

router.post('/student/:id/residence', requirePage('fees', 'f'), async (req, res) => {
  if (!['bursar', 'sadmin'].includes(req.user.role)) throw new HttpError(403, 'The Bursar or the School Admin sets day or boarding.');
  const residence = ['day', 'boarding'].includes(req.body?.residence) ? req.body.residence : null;
  if (!residence) throw new HttpError(400, 'Choose day or boarding.');
  const n = await db('students').where({ id: Number(req.params.id) || 0, school_id: req.user.school_id }).update({ residence });
  if (!n) throw new HttpError(404, 'Student not found in your school.');
  res.json({ residence });
});

// ---------- Payments ----------
const payQuery = (user, f = {}) => {
  const q = db('fee_payments as p').join('schools as s', 's.id', 'p.school_id').join('users as u', 'u.id', 'p.received_by').leftJoin('users as c', 'c.id', 'p.confirmed_by').leftJoin('students as st', 'st.id', 'p.student_id');
  const school = schoolOf(user, f.school);
  if (school) q.where('p.school_id', school);
  if (user.role === 'bursar' && f.mine) q.where('p.received_by', user.id);
  if (f.status === 'recorded' || f.status === 'confirmed') q.where('p.status', f.status);
  if (f.student) q.where('p.student_id', Number(f.student));
  if (isDate(f.from)) q.where('p.paid_on', '>=', f.from);
  if (isDate(f.to)) q.where('p.paid_on', '<=', f.to);
  if (f.q) { const t = `%${clean(f.q, 60)}%`; q.where((w) => w.whereILike('p.student_name', t).orWhereILike('p.number', t).orWhereILike('p.reference', t)); }
  return q;
};
const payCols = ['p.*', 's.short_name as school', 'u.full_name as by', 'c.full_name as confirmed_name', 'st.admission_no', db.raw('p.paid_on::text as paid_on_t')];
const payOut = (p) => ({ id: p.id, number: p.number, schoolId: p.school_id, school: p.school, studentId: p.student_id, student: p.student_name, admissionNo: p.admission_no, year: p.year, term: TERM(p.term),
  amount: p.amount, method: METHODS[p.method], reference: p.reference, paidOn: p.paid_on_t, payer: p.payer, note: p.note, status: p.status, by: p.by, confirmedBy: p.confirmed_name, receivedAt: p.received_at });

router.get('/payments', requirePage('fees'), async (req, res) => {
  const rows = await payQuery(req.user, req.query).orderBy('p.paid_on', 'desc').orderBy('p.id', 'desc').limit(300).select(payCols);
  const open = await payQuery(req.user, { ...req.query, status: 'recorded' }).count('* as n').sum('p.amount as sum').first();
  res.json({ payments: rows.map(payOut), waiting: Number(open.n), waitingSum: Number(open.sum) || 0, canRecord: req.user.role === 'bursar', canConfirm: ['acc', 'aacc'].includes(req.user.role) });
});
router.get('/payments/export.xlsx', requirePage('fees'), async (req, res) => {
  const rows = await payQuery(req.user, req.query).orderBy('p.paid_on').orderBy('p.id').select(payCols);
  await sendExcel(res, 'musabe-fee-payments', [{ name: 'Fee payments', title: 'Musabe Schools: fee payments (TSh)', columns: [
    { header: 'Number', key: 'number', width: 18 }, { header: 'Date', key: 'paidOn', width: 12 }, { header: 'School', key: 'school', width: 16 }, { header: 'Student', key: 'student', width: 30 }, { header: 'Year', key: 'year', width: 7 },
    { header: 'Term', key: 'term', width: 11 }, { header: 'Amount', key: 'amount', type: 'money', width: 14 }, { header: 'Method', key: 'method', width: 13 }, { header: 'Reference', key: 'reference', width: 20 },
    { header: 'Received by', key: 'by', width: 22 }, { header: 'Confirmed by', key: 'confirmedBy', width: 22 }], rows: rows.map(payOut) }]);
});

router.post('/payments', requirePage('fees', 'f'), async (req, res) => {
  if (req.user.role !== 'bursar') throw new HttpError(403, 'The Bursar records fee payments.');
  const b = req.body || {};
  const year = await yearOf(req.user.school_id, b.year);
  const term = partOf(b.term);
  const amount = Number(b.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > 100000000) throw new HttpError(400, 'Write the amount in whole shillings.');
  const method = METHODS[b.method] ? b.method : null;
  if (!method) throw new HttpError(400, 'Choose cash, bank or mobile money.');
  const reference = clean(b.reference, 60).toUpperCase() || null;
  if (method !== 'cash' && (!reference || reference.length < 4)) throw new HttpError(400, 'Write the bank slip or mobile money transaction number.');
  const paidOn = isDate(b.paidOn) ? b.paidOn : today();
  if (paidOn > today()) throw new HttpError(400, 'The date cannot be in the future.');
  const id = await db.transaction(async (trx) => {
    // Lock before reading what is already paid. Two clerks (or two taps) must not both
    // pass the balance check and then both insert, which would record more than the child owes.
    await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`fee_payments:${req.user.school_id}`]);
    const st = await trx('students as s').leftJoin('classes as c', 'c.id', 's.class_id').where({ 's.id': Number(b.studentId) || 0, 's.school_id': req.user.school_id })
      .select('s.id', 's.full_name', 's.residence', 'c.level').first();
    if (!st) throw new HttpError(404, 'Student not found in your school.');
    const lines = await dueFor(trx, req.user.school_id, year);
    if (!dueOf(lines, st)) throw new HttpError(409, `No approved fees for this child in ${year}. The Finance Manager writes them and the Manager approves them first${st.residence ? '' : ' (and day or boarding must be set)'}.`);
    const [{ paid }] = await trx('fee_payments').where({ student_id: st.id, year }).sum('amount as paid');
    const f = figures(lines, st, Number(paid) || 0, await extrasFor(trx, req.user.school_id, year, st.id));
    if (amount > f.balance) throw new HttpError(409, `This is more than the child owes for ${year}: to pay TSh ${f.net.toLocaleString('en-GB')}${f.off ? ` (after a scholarship or discount of TSh ${f.off.toLocaleString('en-GB')})` : ''}, paid TSh ${f.paid.toLocaleString('en-GB')}, balance TSh ${Math.max(0, f.balance).toLocaleString('en-GB')}.`);
    await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`fee_payments:${req.user.school_id}`]);
    const [{ n }] = await trx('fee_payments').where({ school_id: req.user.school_id }).max('seq as n');
    const seq = (Number(n) || 0) + 1;
    const school = await trx('schools').where({ id: req.user.school_id }).first('receipt_prefix');
    const number = `${school.receipt_prefix}/FEE.${String(seq).padStart(4, '0')}`;
    let row;
    try {
      [row] = await trx('fee_payments').insert({ school_id: req.user.school_id, seq, number, student_id: st.id, student_name: st.full_name, year, term, amount, method, reference, paid_on: paidOn,
        payer: clean(b.payer, 120).toUpperCase() || null, note: clean(b.note, 200) || null, received_by: req.user.id }).returning('id');
    } catch (e) {
      if (e.code === '23505') throw new HttpError(409, `The number ${reference} was already used for a fee payment in this school.`);
      throw e;
    }
    await audit(req, 'fee.payment', `${number}: TSh ${amount.toLocaleString('en-GB')} (${METHODS[method]}${reference ? ` ${reference}` : ''}) for ${st.full_name}, ${TERM(term).toLowerCase()} ${year}`, { schoolId: req.user.school_id, detail: { feePaymentId: row.id } }, trx);
    return row.id;
  });
  publish({ topics: ['fees'], schoolId: req.user.school_id }, db);
  const p = await payQuery(req.user, {}).where('p.id', id).select(payCols).first();
  res.status(201).json({ payment: payOut(p) });
});

router.post('/payments/:id/confirm', requirePage('fees', 'f'), async (req, res) => {
  if (!['acc', 'aacc'].includes(req.user.role)) throw new HttpError(403, 'The Accountant or the Assistant Accountant confirms fee payments.');
  const ok = await db.transaction(async (trx) => {
    const p = await trx('fee_payments').where({ id: Number(req.params.id) || 0 }).forUpdate().first();
    if (!p) throw new HttpError(404, 'Payment not found.');
    if (p.status !== 'recorded') throw new HttpError(409, `${p.number} is already confirmed.`);
    await trx('fee_payments').where({ id: p.id }).update({ status: 'confirmed', confirmed_by: req.user.id, confirmed_at: trx.fn.now() });
    await audit(req, 'fee.confirm', `${p.number} confirmed (TSh ${p.amount.toLocaleString('en-GB')}, ${p.student_name})`, { schoolId: p.school_id, detail: { feePaymentId: p.id } }, trx);
    return p;
  });
  publish({ topics: ['fees'], schoolId: ok.school_id }, db);
  res.json({ ok: true });
});

// ---------- Scholarships and discounts ----------
// The Bursar or the Head (own school) or the Finance Manager asks. The Finance Manager decides in the Director's name;
// the Director, the Manager and the others only look. An approved award is cancelled (with a reason), never changed.
const KINDS = { scholarship: 'Scholarship', discount: 'Discount' };
const ASKERS = ['bursar', 'head', 'fm'];
const fmt = (n) => Number(n).toLocaleString('en-GB');
const awardWhat = (w) => `${w.percent_bp ? `${w.percent_bp % 100 ? (w.percent_bp / 100).toFixed(2) : w.percent_bp / 100}%` : `TSh ${fmt(w.amount)}`} of ${w.fee_name || 'all the fees'}`;
const noteOf = (v) => clean(v, 300);
const mySchool = (user, schoolId) => allSchools(user) || user.school_id === schoolId;

async function studentFor(user, id, trx = db) {
  const st = await trx('students as s').leftJoin('classes as c', 'c.id', 's.class_id').where('s.id', Number(id) || 0)
    .select('s.id', 's.school_id', 's.full_name', 's.residence', 's.status', 'c.level').first();
  if (!st || !mySchool(user, st.school_id)) throw new HttpError(404, 'Student not found.');
  return st;
}

const awardQuery = (user, f = {}) => {
  const q = db('fee_awards as w').join('schools as s', 's.id', 'w.school_id').join('users as a', 'a.id', 'w.asked_by').leftJoin('users as d', 'd.id', 'w.decided_by').leftJoin('users as x', 'x.id', 'w.cancelled_by')
    .leftJoin('students as st', 'st.id', 'w.student_id')
    .select('w.*', 's.short_name as school', 'a.full_name as asked_name', 'd.full_name as decided_name', 'x.full_name as cancelled_name', 'st.admission_no');
  const school = schoolOf(user, f.school);
  if (school) q.where('w.school_id', school);
  if (f.year) { const y = Number(f.year); if (Number.isInteger(y)) q.where('w.year', y); }
  if (['asked', 'approved', 'rejected', 'cancelled'].includes(f.status)) q.where('w.status', f.status);
  if (f.q) { const t = `%${clean(f.q, 60)}%`; q.where((w) => w.whereILike('w.student_name', t).orWhereILike('w.sponsor', t)); }
  return q;
};
const awardOut = (w, user) => ({ id: w.id, school: w.school, schoolId: w.school_id, studentId: w.student_id, student: w.student_name, admissionNo: w.admission_no, year: w.year, kind: w.kind, kindLabel: KINDS[w.kind],
  feeName: w.fee_name, percent: w.percent_bp ? w.percent_bp / 100 : null, amount: w.amount, what: awardWhat(w), sponsor: w.sponsor, reason: w.reason, status: w.status,
  askedBy: w.asked_name, askedAt: w.asked_at, decidedBy: w.decided_name, decidedAt: w.decided_at, decideNote: w.decide_note, cancelledBy: w.cancelled_name, cancelNote: w.cancel_note,
  mine: w.asked_by === user.id });

router.get('/awards', requirePage('fees'), async (req, res) => {
  const rows = await awardQuery(req.user, req.query).orderByRaw("CASE w.status WHEN 'asked' THEN 0 ELSE 1 END").orderBy('w.id', 'desc').limit(500);
  const out = rows.map((w) => awardOut(w, req.user));
  // What each approved award takes off this year's fees.
  const ids = [...new Set(rows.filter((w) => w.status === 'approved').map((w) => w.student_id))];
  if (ids.length) {
    const sts = await db('students as s').leftJoin('classes as c', 'c.id', 's.class_id').whereIn('s.id', ids).select('s.id', 's.school_id', 's.residence', 'c.level');
    const L = {};
    for (const st of sts) for (const w of rows.filter((x) => x.student_id === st.id && x.status === 'approved')) {
      const k = `${st.school_id}:${w.year}`; L[k] ||= await dueFor(db, st.school_id, w.year);
      out.find((o) => o.id === w.id).off = awardOff(L[k], st, w);
    }
  }
  res.json({ awards: out, waiting: out.filter((w) => w.status === 'asked').length, totalOff: out.reduce((s, w) => s + (w.off || 0), 0),
    canAsk: ASKERS.includes(req.user.role), canDecide: req.user.role === 'fm' });
});

router.post('/awards', requirePage('fees'), async (req, res) => {
  if (!ASKERS.includes(req.user.role)) throw new HttpError(403, 'The Bursar, the Head or the Finance Manager asks for a scholarship or a discount.');
  const b = req.body || {};
  const st = await studentFor(req.user, b.studentId);
  if (st.status !== 'active') throw new HttpError(409, 'This student is not in school now.');
  const year = await yearOf(st.school_id, b.year);
  const kind = KINDS[b.kind] ? b.kind : null;
  if (!kind) throw new HttpError(400, 'Choose scholarship or discount.');
  const feeName = clean(b.feeName, 60).toUpperCase() || null;
  if (feeName && !(await db('fee_lines').where({ school_id: st.school_id, year, name: feeName }).whereIn('status', ['draft', 'approved']).first())) throw new HttpError(400, `There is no fee called ${feeName} in ${year} for this school.`);
  let percentBp = null, amount = null;
  if (b.percent !== undefined && b.percent !== null && b.percent !== '') {
    const pc = Number(String(b.percent).replace(',', '.'));
    if (!Number.isFinite(pc) || pc <= 0 || pc > 100 || Math.round(pc * 100) !== pc * 100) throw new HttpError(400, 'Write a part from 0.01 to 100 percent.');
    percentBp = Math.round(pc * 100);
  } else {
    amount = Number(String(b.amount ?? '').replace(/[,\s]/g, ''));
    if (!Number.isInteger(amount) || amount < 1 || amount > 100000000) throw new HttpError(400, 'Write a percent, or an amount in whole shillings.');
  }
  const reason = noteOf(b.reason);
  if (reason.length < 5) throw new HttpError(400, 'Write why this child gets it.');
  const sponsor = clean(b.sponsor, 120) || null;
  let id;
  try {
    [{ id }] = await db('fee_awards').insert({ school_id: st.school_id, student_id: st.id, student_name: st.full_name, year, kind, fee_name: feeName, percent_bp: percentBp, amount, sponsor, reason, asked_by: req.user.id }).returning('id');
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, `${st.full_name} already has a ${feeName || 'whole-year'} scholarship or discount for ${year} (asked or approved). Cancel it first.`);
    throw e;
  }
  const w = { percent_bp: percentBp, amount, fee_name: feeName };
  await audit(req, 'fee.award.ask', `${KINDS[kind]} asked for ${st.full_name} ${year}: ${awardWhat(w)}`, { schoolId: st.school_id, detail: { feeAwardId: id } });
  publish({ topics: ['fees'], schoolId: st.school_id }, db);
  res.status(201).json({ id });
});

router.post('/awards/:id/decide', requirePage('fees'), async (req, res) => {
  if (req.user.role !== 'fm') throw new HttpError(403, "The Finance Manager decides scholarships and discounts in the Director's name.");
  const approve = req.body?.approve === true;
  const note = noteOf(req.body?.note) || null;
  if (!approve && (!note || note.length < 3)) throw new HttpError(400, 'Write why it is refused.');
  const w = await db.transaction(async (trx) => {
    const x = await trx('fee_awards').where({ id: Number(req.params.id) || 0 }).forUpdate().first();
    if (!x) throw new HttpError(404, 'Not found.');
    if (x.status !== 'asked') throw new HttpError(409, 'This one is already decided.');
    await trx('fee_awards').where({ id: x.id }).update({ status: approve ? 'approved' : 'rejected', decided_by: req.user.id, decided_at: trx.fn.now(), decide_note: note });
    await audit(req, approve ? 'fee.award.approve' : 'fee.award.reject', `${KINDS[x.kind]} for ${x.student_name} ${x.year} (${awardWhat(x)}) ${approve ? "approved in the Director's name" : `refused: ${note}`}`, { schoolId: x.school_id, detail: { feeAwardId: x.id } }, trx);
    return x;
  });
  publish({ topics: ['fees'], schoolId: w.school_id }, db);
  res.json({ ok: true });
});

router.post('/awards/:id/cancel', requirePage('fees'), async (req, res) => {
  const note = noteOf(req.body?.note);
  if (note.length < 3) throw new HttpError(400, 'Write why it is cancelled.');
  const w = await db.transaction(async (trx) => {
    const x = await trx('fee_awards').where({ id: Number(req.params.id) || 0 }).forUpdate().first();
    if (!x || !mySchool(req.user, x.school_id)) throw new HttpError(404, 'Not found.');
    const own = x.asked_by === req.user.id && x.status === 'asked';
    if (!(req.user.role === 'fm' && ['asked', 'approved'].includes(x.status)) && !own) throw new HttpError(403, 'Only the Finance Manager cancels an approved one; the person who asked may take back a request.');
    await trx('fee_awards').where({ id: x.id }).update({ status: 'cancelled', cancelled_by: req.user.id, cancelled_at: trx.fn.now(), cancel_note: note });
    await audit(req, 'fee.award.cancel', `${KINDS[x.kind]} for ${x.student_name} ${x.year} (${awardWhat(x)}) cancelled: ${note}`, { schoolId: x.school_id, detail: { feeAwardId: x.id } }, trx);
    return x;
  });
  publish({ topics: ['fees'], schoolId: w.school_id }, db);
  res.json({ ok: true });
});

router.get('/awards/export.xlsx', requirePage('fees'), async (req, res) => {
  const rows = (await awardQuery(req.user, req.query).orderBy('w.school_id').orderBy('w.student_name')).map((w) => awardOut(w, req.user));
  await sendExcel(res, 'musabe-scholarships', [{ name: 'Scholarships', title: 'Musabe Schools: scholarships and discounts', columns: [
    { header: 'School', key: 'school', width: 14 }, { header: 'Student', key: 'student', width: 30 }, { header: 'Adm. no', key: 'admissionNo', width: 12 }, { header: 'Year', key: 'year', width: 7 },
    { header: 'Kind', key: 'kindLabel', width: 12 }, { header: 'What', key: 'what', width: 28 }, { header: 'Sponsor', key: 'sponsor', width: 22 }, { header: 'Reason', key: 'reason', width: 40 },
    { header: 'Status', key: 'status', width: 11 }, { header: 'Asked by', key: 'askedBy', width: 22 }, { header: 'Decided by', key: 'decidedBy', width: 22 }], rows }]);
});

// ---------- Refunds ----------
// The Bursar (own school) or the Finance Manager asks; the Finance Manager decides; the Accountant pays it out.
// A refund can never be more than what the parent paid for that year less the refunds already asked or paid.
const RSTAT = ['asked', 'approved', 'rejected', 'paid', 'cancelled'];
const refundQuery = (user, f = {}) => {
  const q = db('fee_refunds as r').join('schools as s', 's.id', 'r.school_id').join('users as a', 'a.id', 'r.asked_by').leftJoin('users as d', 'd.id', 'r.decided_by').leftJoin('users as p', 'p.id', 'r.paid_by')
    .leftJoin('students as st', 'st.id', 'r.student_id')
    .select('r.*', 's.short_name as school', 'a.full_name as asked_name', 'd.full_name as decided_name', 'p.full_name as paid_name', 'st.admission_no', db.raw('r.paid_on::text as paid_on_t'));
  const school = schoolOf(user, f.school);
  if (school) q.where('r.school_id', school);
  if (RSTAT.includes(f.status)) q.where('r.status', f.status);
  if (f.q) { const t = `%${clean(f.q, 60)}%`; q.where((w) => w.whereILike('r.student_name', t).orWhereILike('r.number', t)); }
  return q;
};
const refundOut = (r, user) => ({ id: r.id, number: r.number, school: r.school, schoolId: r.school_id, studentId: r.student_id, student: r.student_name, admissionNo: r.admission_no, year: r.year, amount: r.amount,
  reason: r.reason, payTo: r.pay_to, method: r.method, methodLabel: METHODS[r.method], payAccount: r.pay_account, status: r.status, askedBy: r.asked_name, askedAt: r.asked_at,
  decidedBy: r.decided_name, decideNote: r.decide_note, paidBy: r.paid_name, paidOn: r.paid_on_t, payRef: r.pay_ref, mine: r.asked_by === user.id });

router.get('/refunds', requirePage('fees'), async (req, res) => {
  const rows = await refundQuery(req.user, req.query).orderByRaw("CASE r.status WHEN 'asked' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END").orderBy('r.id', 'desc').limit(500);
  const out = rows.map((r) => refundOut(r, req.user));
  res.json({ refunds: out, waiting: out.filter((r) => r.status === 'asked').length, toPay: out.filter((r) => r.status === 'approved').reduce((s, r) => s + r.amount, 0),
    canAsk: ['bursar', 'fm'].includes(req.user.role), canDecide: req.user.role === 'fm', canPay: ['acc', 'aacc'].includes(req.user.role) });
});

router.post('/refunds', requirePage('fees'), async (req, res) => {
  if (!['bursar', 'fm'].includes(req.user.role)) throw new HttpError(403, 'The Bursar or the Finance Manager asks for a refund.');
  const b = req.body || {};
  const st0 = await studentFor(req.user, b.studentId);
  const year = await yearOf(st0.school_id, b.year);
  const amount = Number(String(b.amount ?? '').replace(/[,\s]/g, ''));
  if (!Number.isInteger(amount) || amount < 1 || amount > 100000000) throw new HttpError(400, 'Write the amount in whole shillings.');
  const reason = noteOf(b.reason);
  if (reason.length < 5) throw new HttpError(400, 'Write why the money goes back.');
  const payTo = clean(b.payTo, 120).toUpperCase();
  if (payTo.length < 3) throw new HttpError(400, 'Write the name of the parent who gets the money.');
  const method = METHODS[b.method] ? b.method : null;
  if (!method) throw new HttpError(400, 'Choose cash, bank or mobile money.');
  const payAccount = clean(b.payAccount, 60) || null;
  if (method !== 'cash' && (!payAccount || payAccount.length < 6)) throw new HttpError(400, 'Write the bank account or the phone number for the money.');
  const out = await db.transaction(async (trx) => {
    const st = await studentFor(req.user, b.studentId, trx);
    await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`fee_refunds:${st.school_id}`]);
    const [{ paid }] = await trx('fee_payments').where({ student_id: st.id, year }).sum('amount as paid');
    const f = figures(await dueFor(trx, st.school_id, year), st, Number(paid) || 0, await extrasFor(trx, st.school_id, year, st.id));
    const room = f.paid - f.held;
    if (amount > room) throw new HttpError(409, `This is more than can go back for ${year}: paid TSh ${fmt(f.paid)}${f.held ? `, refunds already asked TSh ${fmt(f.held)}` : ''}. At most TSh ${fmt(Math.max(0, room))}.`);
    const [{ n }] = await trx('fee_refunds').where({ school_id: st.school_id }).max('seq as n');
    const seq = (Number(n) || 0) + 1;
    const school = await trx('schools').where({ id: st.school_id }).first('receipt_prefix');
    const number = `${school.receipt_prefix}/REF.${String(seq).padStart(4, '0')}`;
    const [{ id }] = await trx('fee_refunds').insert({ school_id: st.school_id, seq, number, student_id: st.id, student_name: st.full_name, year, amount, reason, pay_to: payTo, method, pay_account: payAccount, asked_by: req.user.id }).returning('id');
    await audit(req, 'fee.refund.ask', `${number}: refund of TSh ${fmt(amount)} asked for ${st.full_name} ${year}${amount > -f.balance ? ` (more than the TSh ${fmt(Math.max(0, -f.balance))} paid over the fees)` : ''}`, { schoolId: st.school_id, detail: { feeRefundId: id } }, trx);
    return { id, number, schoolId: st.school_id, overCredit: amount > -f.balance };
  });
  publish({ topics: ['fees'], schoolId: out.schoolId }, db);
  res.status(201).json(out);
});

router.post('/refunds/:id/decide', requirePage('fees'), async (req, res) => {
  if (req.user.role !== 'fm') throw new HttpError(403, "The Finance Manager decides refunds in the Director's name.");
  const approve = req.body?.approve === true;
  const note = noteOf(req.body?.note) || null;
  if (!approve && (!note || note.length < 3)) throw new HttpError(400, 'Write why it is refused.');
  const r = await db.transaction(async (trx) => {
    const x = await trx('fee_refunds').where({ id: Number(req.params.id) || 0 }).forUpdate().first();
    if (!x) throw new HttpError(404, 'Not found.');
    if (x.status !== 'asked') throw new HttpError(409, 'This refund is already decided.');
    await trx('fee_refunds').where({ id: x.id }).update({ status: approve ? 'approved' : 'rejected', decided_by: req.user.id, decided_at: trx.fn.now(), decide_note: note });
    await audit(req, approve ? 'fee.refund.approve' : 'fee.refund.reject', `${x.number}: refund of TSh ${fmt(x.amount)} to ${x.pay_to} (${x.student_name}) ${approve ? 'approved' : `refused: ${note}`}`, { schoolId: x.school_id, detail: { feeRefundId: x.id } }, trx);
    return x;
  });
  publish({ topics: ['fees'], schoolId: r.school_id }, db);
  res.json({ ok: true });
});

router.post('/refunds/:id/pay', requirePage('fees'), async (req, res) => {
  if (!['acc', 'aacc'].includes(req.user.role)) throw new HttpError(403, 'The Accountant or the Assistant Accountant pays out a refund.');
  const b = req.body || {};
  const paidOn = isDate(b.paidOn) ? b.paidOn : today();
  if (paidOn > today()) throw new HttpError(400, 'The date cannot be in the future.');
  const payRef = clean(b.payRef, 60).toUpperCase() || null;
  const r = await db.transaction(async (trx) => {
    const x = await trx('fee_refunds').where({ id: Number(req.params.id) || 0 }).forUpdate().first();
    if (!x) throw new HttpError(404, 'Not found.');
    if (x.status !== 'approved') throw new HttpError(409, x.status === 'paid' ? `${x.number} is already paid.` : 'Only an approved refund is paid out.');
    if (x.method !== 'cash' && (!payRef || payRef.length < 4)) throw new HttpError(400, 'Write the bank or mobile money transaction number.');
    if (paidOn < x.decided_at.toLocaleDateString('en-CA', { timeZone: TZ })) throw new HttpError(400, 'The money cannot go out before the refund was approved.');
    await trx('fee_refunds').where({ id: x.id }).update({ status: 'paid', paid_by: req.user.id, paid_on: paidOn, pay_ref: payRef, paid_at: trx.fn.now() });
    await audit(req, 'fee.refund.paid', `${x.number}: TSh ${fmt(x.amount)} paid back to ${x.pay_to} (${METHODS[x.method]}${payRef ? ` ${payRef}` : ''}) on ${paidOn}`, { schoolId: x.school_id, detail: { feeRefundId: x.id } }, trx);
    return x;
  });
  publish({ topics: ['fees', 'cashbook'], schoolId: r.school_id }, db);
  res.json({ ok: true });
});

router.post('/refunds/:id/cancel', requirePage('fees'), async (req, res) => {
  const note = noteOf(req.body?.note);
  if (note.length < 3) throw new HttpError(400, 'Write why it is cancelled.');
  const r = await db.transaction(async (trx) => {
    const x = await trx('fee_refunds').where({ id: Number(req.params.id) || 0 }).forUpdate().first();
    if (!x || !mySchool(req.user, x.school_id)) throw new HttpError(404, 'Not found.');
    const own = x.asked_by === req.user.id && x.status === 'asked';
    if (!(req.user.role === 'fm' && ['asked', 'approved'].includes(x.status)) && !own) throw new HttpError(403, 'Only the Finance Manager cancels an approved refund; the person who asked may take back a request.');
    await trx('fee_refunds').where({ id: x.id }).update({ status: 'cancelled', decide_note: note });
    await audit(req, 'fee.refund.cancel', `${x.number}: refund of TSh ${fmt(x.amount)} cancelled: ${note}`, { schoolId: x.school_id, detail: { feeRefundId: x.id } }, trx);
    return x;
  });
  publish({ topics: ['fees'], schoolId: r.school_id }, db);
  res.json({ ok: true });
});

// A refund voucher to print and sign (the parent signs when the money is received).
router.get('/refunds/:id/voucher.html', requirePage('fees'), async (req, res) => {
  const r = await refundQuery(req.user, {}).where('r.id', Number(req.params.id) || 0).first();
  if (!r || !mySchool(req.user, r.school_id)) throw new HttpError(404, 'Not found.');
  const school = await db('schools').where({ id: r.school_id }).first('name');
  const e = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const row = (k, v) => `<tr><th>${e(k)}</th><td>${e(v)}</td></tr>`;
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'").set('X-Content-Type-Options', 'nosniff').type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${e(r.number)}</title>
<style>body{font:14px/1.45 Arial,sans-serif;color:#111;max-width:680px;margin:24px auto;padding:0 16px}h1{font-size:18px;margin:0}h2{font-size:15px;margin:4px 0 16px;font-weight:normal}table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:6px 8px;text-align:left;vertical-align:top}th{width:34%;background:#f3f3f3}.sig{display:flex;gap:24px;margin-top:40px}.sig div{flex:1;border-top:1px solid #111;padding-top:4px;font-size:12px}@media print{body{margin:0}}</style></head><body>
<h1>${e(school?.name)}</h1><h2>Fee refund voucher <b>${e(r.number)}</b></h2><table>
${row('Student', `${r.student_name}${r.admission_no ? ` (${r.admission_no})` : ''}`)}${row('Fees of the year', r.year)}${row('Amount (TSh)', fmt(r.amount))}${row('Reason', r.reason)}
${row('Paid to', r.pay_to)}${row('How', `${METHODS[r.method]}${r.pay_account ? `: ${r.pay_account}` : ''}`)}${row('Asked by', r.asked_name)}${row('Approved by', r.decided_name ? `${r.decided_name}, for the Director` : 'Not yet approved')}
${row('Paid out', r.status === 'paid' ? `${r.paid_on_t} by ${r.paid_name}${r.pay_ref ? `, ref ${r.pay_ref}` : ''}` : 'Not yet paid')}</table>
<div class="sig"><div>Accountant</div><div>Parent who received the money</div><div>Date</div></div></body></html>`);
});

// The fees of one child for a year, for the parents app (2026-12-09): the lines that apply, approved scholarships /
// discounts, payments (recorded or confirmed), refunds paid out or waiting, and the balance. Same sums as the Finance Office.
async function parentStatement(st, year) {
  const lines = (await dueFor(db, st.school_id, year)).filter((l) => applies(l, st));
  const [pays, ex, awards, refunds] = await Promise.all([
    db('fee_payments').where({ student_id: st.id, year }).orderBy('paid_on').orderBy('id').select('id', 'number', 'amount', 'method', 'reference', 'term', 'status', db.raw('paid_on::text as paid_on_t')),
    extrasFor(db, st.school_id, year, st.id),
    db('fee_awards').where({ student_id: st.id, year, status: 'approved' }).orderBy('id'),
    db('fee_refunds').where({ student_id: st.id, year }).whereIn('status', ['approved', 'paid']).orderBy('id').select('id', 'number', 'amount', 'status'),
  ]);
  const f = figures(lines, st, pays.reduce((s, p) => s + p.amount, 0), ex);
  return { year, ...f, residence: st.residence || null,
    lines: [...lines.map((l) => ({ id: l.id, name: l.name, term: l.term, amount: l.amount })),
      ...(ex.C?.[st.id] || []).map((x) => ({ id: `c${x.id}`, name: x.name, term: x.term, amount: x.amount }))],
    awards: awards.map((w) => ({ id: w.id, kind: w.kind, feeName: w.fee_name, percent: w.percent_bp ? w.percent_bp / 100 : null, amount: w.percent_bp ? null : w.amount, off: awardOff(lines, st, w), sponsor: w.sponsor || null })),
    payments: pays.map((p) => ({ id: p.id, number: p.number, amount: p.amount, method: p.method, reference: p.reference, term: p.term, paidOn: p.paid_on_t, confirmed: p.status === 'confirmed' })),
    refunds: refunds.map((r) => ({ id: r.id, number: r.number, amount: r.amount, paid: r.status === 'paid' })) };
}

// ---------- Students page (2026-12-16) ----------
// The fee year shown on the Students page: the newest year with approved fees, never more than one year ahead
// (in December the next year's fees are already being paid). Without approved fees: this year.
async function feeYear(schoolIds) {
  const q = db('fee_lines').where({ status: 'approved' }).where('year', '<=', thisYear() + 1);
  if (schoolIds?.length) q.whereIn('school_id', schoolIds);
  const r = await q.max('year as y').first();
  return Number(r?.y) || thisYear();
}

// Fee figures of many students at once (the Students list). students: rows with id, school_id, residence, class_level.
// Returns a Map: student id -> { due, off, net, paid, balance, hasFees }.
async function moneyFor(students, year) {
  const bySchool = new Map();
  for (const s of students) { if (!bySchool.has(s.school_id)) bySchool.set(s.school_id, []); bySchool.get(s.school_id).push(s); }
  const out = new Map();
  for (const [schoolId, list] of bySchool) {
    const [lines, paid, ex] = await Promise.all([dueFor(db, schoolId, year),
      db('fee_payments').where({ school_id: schoolId, year }).groupBy('student_id').select('student_id', db.raw('sum(amount)::int as paid')), extrasFor(db, schoolId, year)]);
    const P = Object.fromEntries(paid.map((p) => [p.student_id, p.paid]));
    for (const s of list) {
      const st = { id: s.id, level: s.class_level, residence: s.residence };
      const f = figures(lines, st, P[s.id] || 0, ex);
      out.set(s.id, { due: f.due, off: f.off, net: f.net, paid: f.paid, balance: f.balance, hasFees: f.due > 0 });
    }
  }
  return out;
}

// One student's money for the staff (the Payments tab of the student's page): the parents' statement, plus who received
// and who confirmed each payment, what is due and paid in each part of the year, and the B-SMART (bank) numbers.
async function staffStatement(st, year) {
  const s = await parentStatement(st, year);
  const lines = (await dueFor(db, st.school_id, year)).filter((l) => applies(l, st));
  const ex = await extrasFor(db, st.school_id, year, st.id);
  const [pays, bbills, bpays] = await Promise.all([
    db('fee_payments as p').join('users as u', 'u.id', 'p.received_by').leftJoin('users as c', 'c.id', 'p.confirmed_by').where({ 'p.student_id': st.id, 'p.year': year })
      .select('p.id', 'p.payer', 'u.full_name as by', 'c.full_name as confirmed_by'),
    db('bsmart_bills').where({ student_id: st.id, year }).orderBy('id').select('id', 'control_no', 'amount'),
    db('bsmart_payments').where({ student_id: st.id, year }).orderBy('paid_on').orderBy('id').select('id', 'control_no', 'amount', 'channel', db.raw('paid_on::text as paid_on_t')),
  ]);
  const who = Object.fromEntries(pays.map((p) => [p.id, p]));
  // Payments are not tied to one part: what was paid (and any scholarship) covers the parts in order, January first.
  let left = Math.max(0, s.paid + s.off);
  const parts = partsOf(lines, ex.C?.[st.id] || []).map((p) => { const covered = Math.min(p.amount, left); left -= covered; return { ...p, covered }; });
  return { ...s,
    lines: s.lines.map((l) => ({ ...l, termLabel: TERM(l.term), own: String(l.id).startsWith('c') })).sort((a, b) => a.term - b.term || a.name.localeCompare(b.name)),
    payments: s.payments.map((p) => ({ ...p, termLabel: TERM(p.term), methodLabel: METHODS[p.method] || p.method, payer: who[p.id]?.payer || null, by: who[p.id]?.by || null, confirmedBy: who[p.id]?.confirmed_by || null })),
    parts,
    bsmart: bbills.length || bpays.length ? { numbers: [...new Set(bbills.map((b) => b.control_no))], billed: bbills.length ? bbills[bbills.length - 1].amount : 0,
      paid: bpays.reduce((n, p) => n + p.amount, 0), payments: bpays.map((p) => ({ id: p.id, controlNo: p.control_no, amount: p.amount, channel: p.channel || null, paidOn: p.paid_on_t })) } : null };
}

module.exports = router;
module.exports.parentStatement = parentStatement;
module.exports.staffStatement = staffStatement;
module.exports.moneyFor = moneyFor;
module.exports.feeYear = feeYear;
module.exports.unpaidWithoutReason = unpaidWithoutReason;
