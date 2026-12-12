// Payroll (2026-12-08). See migrations/20261208_073_payroll.js and lib/payroll.js for the sums.
// Who does what (the owner, 2026-12-08): the payroll is the Accountant's work ONLY (not the Assistant Accountant):
// pay records, rates, preparing the month, approving it and recording that it was paid.
// The Finance Manager, the Director and the other leaders only look. Steps: draft -> approved -> paid.
// (The 'checked' status stays in the database in case a second check is added later.)
// Everyone with a system account sees their own payslips (My payslips), once the month is approved.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { sendExcel } = require('../lib/excel');
const { computeLine, checkBands } = require('../lib/payroll');

const router = express.Router();
router.use(requireAuth);

const EDITORS = ['acc'];
const PREPARERS = ['acc'];
const APPROVERS = ['acc'];
const PAYERS = ['acc'];
const RATE_KEEPERS = ['acc'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const STATUS = { draft: 'Being prepared', checked: 'Checked', approved: 'Approved, to pay', paid: 'Paid' };
const METHODS = { bank: 'Bank', mobile: 'Mobile money', cash: 'Cash' };

const clean = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const id = (v, name = 'Record') => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new HttpError(400, `${name} is not valid.`); return n; };
// Whole shillings: "1,250,000" or 1250000. No cents.
const tsh = (v, name, { min = 0, max = 100000000 } = {}) => {
  const n = Number(String(v ?? '').replace(/[,\s]/g, ''));
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name}: write whole shillings from ${min.toLocaleString('en-GB')} to ${max.toLocaleString('en-GB')}.`);
  return n;
};
const can = (list, req) => { if (!list.includes(req.user.role)) throw new HttpError(403, 'Your role cannot do this payroll step.'); };
const label = (r) => `${MONTHS[r.month - 1]} ${r.year}`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('en-GB');

async function settings(trx = db) {
  const s = await trx('payroll_settings').where({ id: 1 }).first();
  return { nssf_employee_bp: s.nssf_employee_bp, nssf_employer_bp: s.nssf_employer_bp, wcf_bp: s.wcf_bp, sdl_bp: s.sdl_bp, sdl_on: s.sdl_on, heslb_bp: s.heslb_bp, paye_bands: s.paye_bands };
}
const ratesOut = (s) => ({ nssfEmployee: s.nssf_employee_bp / 100, nssfEmployer: s.nssf_employer_bp / 100, wcf: s.wcf_bp / 100, sdl: s.sdl_bp / 100, sdlOn: s.sdl_on, heslb: s.heslb_bp / 100,
  payeBands: s.paye_bands.map((b) => ({ upTo: b.upTo, rate: b.bp / 100 })) });

// ---------- Rates ----------
router.get('/settings', requirePage('payroll'), async (req, res) => {
  const row = await db('payroll_settings as s').leftJoin('users as u', 'u.id', 's.updated_by').where('s.id', 1).first('s.*', 'u.full_name as by');
  res.json({ rates: ratesOut(row), updatedBy: row.by, updatedAt: row.updated_at, canEdit: RATE_KEEPERS.includes(req.user.role) });
});
router.put('/settings', requirePage('payroll', 'f'), async (req, res) => {
  can(RATE_KEEPERS, req);
  const b = req.body || {};
  const bp = (v, name, max) => { const n = Math.round(Number(v) * 100); if (!Number.isFinite(Number(v)) || n < 0 || n > max * 100) throw new HttpError(400, `${name} must be from 0% to ${max}%.`); return n; };
  const bands = (Array.isArray(b.payeBands) ? b.payeBands : []).map((x, i, all) => ({ upTo: i === all.length - 1 ? null : tsh(x.upTo, `PAYE band ${i + 1} upper limit`, { min: 1, max: 1000000000 }), bp: bp(x.rate, `PAYE band ${i + 1} rate`, 60) }));
  const bad = checkBands(bands); if (bad) throw new HttpError(400, bad);
  const row = { nssf_employee_bp: bp(b.nssfEmployee, 'NSSF (staff)', 30), nssf_employer_bp: bp(b.nssfEmployer, 'NSSF (employer)', 30), wcf_bp: bp(b.wcf, 'WCF', 10),
    sdl_bp: bp(b.sdl, 'SDL', 10), sdl_on: b.sdlOn !== false, heslb_bp: bp(b.heslb, 'HESLB', 30), paye_bands: JSON.stringify(bands), updated_by: req.user.id, updated_at: db.fn.now() };
  await db('payroll_settings').where({ id: 1 }).update(row);
  await audit(req, 'payroll.rates', 'Payroll rates changed', { detail: { ...row, updated_at: undefined, paye_bands: bands } });
  res.json({ ok: true });
});

// ---------- Staff pay records ----------
const empOut = (e, items = []) => ({ id: e.id, employeeNo: e.employee_no, fullName: e.full_name, userId: e.user_id, username: e.username || null, schoolId: e.school_id, school: e.school || 'Administration',
  jobTitle: e.job_title, gender: e.gender, startDate: e.start_t || null, basicPay: Number(e.basic_pay), tin: e.tin, nssfNo: e.nssf_no, heslb: e.heslb, nssf: e.nssf,
  payMethod: e.pay_method, bankName: e.bank_name, bankAccount: e.bank_account, phone: e.phone, active: e.active, note: e.note,
  items: items.filter((i) => i.employee_id === e.id).map((i) => ({ id: i.id, kind: i.kind, name: i.name, amount: Number(i.amount), taxable: i.taxable, balance: i.balance == null ? null : Number(i.balance), active: i.active })) });
const empQuery = () => db('payroll_employees as e').leftJoin('schools as s', 's.id', 'e.school_id').leftJoin('users as u', 'u.id', 'e.user_id')
  .select('e.*', 's.short_name as school', 'u.username', db.raw('e.start_date::text as start_t'));

router.get('/employees', requirePage('payroll'), async (req, res) => {
  const rows = await empQuery().orderBy('e.active', 'desc').orderBy('e.full_name');
  const items = rows.length ? await db('payroll_items').whereIn('employee_id', rows.map((r) => r.id)).orderBy('id') : [];
  // Staff accounts not yet on the payroll, to link quickly.
  const linked = rows.map((r) => r.user_id).filter(Boolean);
  const accounts = await db('users as u').leftJoin('schools as s', 's.id', 'u.school_id').where('u.active', true).whereNotIn('u.id', linked.length ? linked : [0])
    .select('u.id', 'u.full_name', 'u.role', 'u.school_id', 'u.gender', 'u.phone', 's.short_name as school').orderBy('u.full_name');
  res.json({ employees: rows.map((e) => empOut(e, items)), accounts: accounts.map((a) => ({ id: a.id, fullName: a.full_name, role: a.role, schoolId: a.school_id, school: a.school, gender: a.gender, phone: a.phone })),
    canEdit: EDITORS.includes(req.user.role), methods: METHODS });
});

function readEmployee(b) {
  const fullName = clean(b.fullName, 120).toUpperCase();
  if (fullName.length < 3) throw new HttpError(400, 'Write the full name.');
  const jobTitle = clean(b.jobTitle, 80);
  if (jobTitle.length < 2) throw new HttpError(400, 'Write the job title (for example Teacher, Cook, Guard).');
  const payMethod = METHODS[b.payMethod] ? b.payMethod : 'bank';
  const bankName = clean(b.bankName, 60) || null; const bankAccount = clean(b.bankAccount, 30).replace(/\s/g, '') || null;
  const phone = String(b.phone || '').replace(/\D/g, '').replace(/^255/, '0').slice(0, 15) || null;
  if (payMethod === 'bank' && (!bankName || !bankAccount)) throw new HttpError(400, 'Paid by bank: write the bank name and the account number.');
  if (payMethod === 'mobile' && !/^0[67]\d{8}$/.test(phone || '')) throw new HttpError(400, 'Paid by mobile money: write a phone number like 0754123456.');
  if (b.startDate && !/^\d{4}-\d{2}-\d{2}$/.test(b.startDate)) throw new HttpError(400, 'Choose a valid start date.');
  return { full_name: fullName, job_title: jobTitle, school_id: b.schoolId ? id(b.schoolId, 'School') : null, gender: ['m', 'f'].includes(b.gender) ? b.gender : null,
    start_date: b.startDate || null, basic_pay: tsh(b.basicPay, 'Basic pay', { min: 0, max: 50000000 }), tin: clean(b.tin, 20) || null, nssf_no: clean(b.nssfNo, 30) || null,
    heslb: b.heslb === true, nssf: b.nssf !== false, pay_method: payMethod, bank_name: payMethod === 'bank' ? bankName : null, bank_account: payMethod === 'bank' ? bankAccount : null,
    phone, note: clean(b.note, 300) || null };
}

router.post('/employees', requirePage('payroll', 'f'), async (req, res) => {
  can(EDITORS, req);
  const row = readEmployee(req.body || {});
  const userId = req.body.userId ? id(req.body.userId, 'Account') : null;
  if (userId && await db('payroll_employees').where({ user_id: userId }).first()) throw new HttpError(409, 'This staff account is already on the payroll.');
  const emp = await db.transaction(async (trx) => {
    const last = await trx('payroll_employees').max('id as m').first();
    const [e] = await trx('payroll_employees').insert({ ...row, user_id: userId, employee_no: `EMP-${String(Number(last.m || 0) + 1).padStart(4, '0')}`, created_by: req.user.id }).returning('*');
    return e;
  });
  await audit(req, 'payroll.employee', `Added to the payroll: ${emp.full_name} (${emp.employee_no}), basic pay TSh ${fmt(emp.basic_pay)}`, { schoolId: emp.school_id, detail: { employeeId: emp.id } });
  res.status(201).json({ id: emp.id });
});

router.put('/employees/:id', requirePage('payroll', 'f'), async (req, res) => {
  can(EDITORS, req);
  const old = await db('payroll_employees').where({ id: id(req.params.id) }).first();
  if (!old) throw new HttpError(404, 'Employee not found.');
  const row = { ...readEmployee(req.body || {}), active: req.body.active !== false, updated_by: req.user.id, updated_at: db.fn.now() };
  await db('payroll_employees').where({ id: old.id }).update(row);
  const changed = ['basic_pay', 'job_title', 'pay_method', 'bank_account', 'heslb', 'nssf', 'active'].filter((k) => String(old[k] ?? '') !== String(row[k] ?? ''));
  await audit(req, 'payroll.employee', `Pay record changed: ${row.full_name}${changed.length ? ` (${changed.join(', ')})` : ''}${String(old.basic_pay) !== String(row.basic_pay) ? `, basic pay TSh ${fmt(old.basic_pay)} -> ${fmt(row.basic_pay)}` : ''}`,
    { schoolId: row.school_id, detail: { employeeId: old.id, changed } });
  res.json({ ok: true });
});

router.post('/employees/:id/items', requirePage('payroll', 'f'), async (req, res) => {
  can(EDITORS, req);
  const emp = await db('payroll_employees').where({ id: id(req.params.id) }).first();
  if (!emp) throw new HttpError(404, 'Employee not found.');
  const b = req.body || {};
  const kind = b.kind === 'deduction' ? 'deduction' : 'allowance';
  const name = clean(b.name, 60); if (name.length < 2) throw new HttpError(400, 'Write what it is (for example House allowance, Salary advance).');
  const amount = tsh(b.amount, 'Amount each month', { min: 1, max: 50000000 });
  const balance = kind === 'deduction' && b.balance !== '' && b.balance != null ? tsh(b.balance, 'Amount owed', { min: 1, max: 500000000 }) : null;
  const [item] = await db('payroll_items').insert({ employee_id: emp.id, kind, name, amount, taxable: kind === 'allowance' ? b.taxable !== false : true, balance, created_by: req.user.id }).returning('*');
  await audit(req, 'payroll.item', `${emp.full_name}: ${kind} ${name} TSh ${fmt(amount)} a month${balance ? `, owed TSh ${fmt(balance)}` : ''}`, { schoolId: emp.school_id, detail: { employeeId: emp.id, itemId: item.id } });
  res.status(201).json({ id: item.id });
});
// Stop an allowance or deduction (never deleted: old payslips keep it).
router.post('/items/:id/stop', requirePage('payroll', 'f'), async (req, res) => {
  can(EDITORS, req);
  const item = await db('payroll_items').where({ id: id(req.params.id) }).first();
  if (!item) throw new HttpError(404, 'Not found.');
  await db('payroll_items').where({ id: item.id }).update({ active: false, updated_at: db.fn.now() });
  const emp = await db('payroll_employees').where({ id: item.employee_id }).first();
  await audit(req, 'payroll.item', `${emp.full_name}: ${item.name} stopped`, { schoolId: emp.school_id, detail: { employeeId: emp.id, itemId: item.id } });
  res.json({ ok: true });
});

// ---------- Monthly payroll ----------
// The lines of a run, from the pay records as they are now (keeps the extras typed for this month).
async function buildLines(trx, run, rates) {
  const emps = await trx('payroll_employees as e').leftJoin('schools as s', 's.id', 'e.school_id').where('e.active', true).select('e.*', 's.short_name as school');
  const items = emps.length ? await trx('payroll_items').whereIn('employee_id', emps.map((e) => e.id)).where('active', true) : [];
  const old = await trx('payroll_lines').where({ run_id: run.id });
  const extrasOf = new Map(old.map((l) => [l.employee_id, l.extras]));
  await trx('payroll_lines').where({ run_id: run.id }).whereNotIn('employee_id', emps.map((e) => e.id).concat([0])).del();
  for (const e of emps) {
    const mine = items.filter((i) => i.employee_id === e.id);
    const allowances = mine.filter((i) => i.kind === 'allowance').map((i) => ({ itemId: i.id, name: i.name, amount: Number(i.amount), taxable: i.taxable }));
    const deductions = mine.filter((i) => i.kind === 'deduction' && (i.balance == null || Number(i.balance) > 0))
      .map((i) => ({ itemId: i.id, name: i.name, amount: i.balance == null ? Number(i.amount) : Math.min(Number(i.amount), Number(i.balance)) }));
    const extras = extrasOf.get(e.id) || [];
    const sums = computeLine({ emp: e, allowances, extras, deductions, rates });
    const employee = { no: e.employee_no, name: e.full_name, title: e.job_title, school: e.school || 'Administration', schoolId: e.school_id, tin: e.tin, nssfNo: e.nssf_no,
      method: e.pay_method, bank: e.bank_name, account: e.bank_account, phone: e.phone, userId: e.user_id };
    const row = { employee: JSON.stringify(employee), allowances: JSON.stringify(allowances), extras: JSON.stringify(extras), deductions: JSON.stringify(deductions), ...sums, updated_at: trx.fn.now() };
    await trx('payroll_lines').insert({ run_id: run.id, employee_id: e.id, ...row }).onConflict(['run_id', 'employee_id']).merge(row);
  }
}

const runQuery = () => db('payroll_runs as r').join('users as p', 'p.id', 'r.prepared_by').leftJoin('users as c', 'c.id', 'r.checked_by').leftJoin('users as a', 'a.id', 'r.approved_by').leftJoin('users as d', 'd.id', 'r.paid_by')
  .select('r.*', 'p.full_name as prepared_name', 'c.full_name as checked_name', 'a.full_name as approved_name', 'd.full_name as paid_name', db.raw('r.paid_on::text as paid_t'),
    db.raw('(SELECT count(*) FROM payroll_lines l WHERE l.run_id = r.id)::int as people'),
    db.raw('(SELECT coalesce(sum(gross),0) FROM payroll_lines l WHERE l.run_id = r.id)::bigint as gross'),
    db.raw('(SELECT coalesce(sum(net),0) FROM payroll_lines l WHERE l.run_id = r.id)::bigint as net'),
    db.raw('(SELECT coalesce(sum(paye),0) FROM payroll_lines l WHERE l.run_id = r.id)::bigint as paye'),
    db.raw('(SELECT coalesce(sum(nssf_employee + nssf_employer),0) FROM payroll_lines l WHERE l.run_id = r.id)::bigint as nssf'),
    db.raw('(SELECT coalesce(sum(nssf_employer + wcf + sdl),0) FROM payroll_lines l WHERE l.run_id = r.id)::bigint as employer_cost'));
const runOut = (r, user) => ({ id: r.id, year: r.year, month: r.month, label: label(r), status: r.status, statusLabel: STATUS[r.status], note: r.note,
  people: r.people, gross: Number(r.gross), net: Number(r.net), paye: Number(r.paye), nssf: Number(r.nssf), employerCost: Number(r.employer_cost),
  preparedBy: r.prepared_name, preparedAt: r.prepared_at, checkedBy: r.checked_name, checkedAt: r.checked_at, approvedBy: r.approved_name, approvedAt: r.approved_at,
  paidBy: r.paid_name, paidOn: r.paid_t, payRef: r.pay_ref,
  can: user ? {
    refresh: r.status === 'draft' && PREPARERS.includes(user.role),
    approve: ['draft', 'checked'].includes(r.status) && APPROVERS.includes(user.role),
    pay: r.status === 'approved' && PAYERS.includes(user.role),
  } : {} });
const lineOut = (l) => ({ id: l.id, employeeId: l.employee_id, employee: l.employee, basic: Number(l.basic), allowances: l.allowances, extras: l.extras, deductions: l.deductions,
  gross: Number(l.gross), nssfEmployee: Number(l.nssf_employee), taxable: Number(l.taxable), paye: Number(l.paye), heslb: Number(l.heslb), totalDeductions: Number(l.total_deductions),
  net: Number(l.net), nssfEmployer: Number(l.nssf_employer), wcf: Number(l.wcf), sdl: Number(l.sdl) });

async function getRun(runId) { const r = await runQuery().where('r.id', id(runId, 'Payroll')).first(); if (!r) throw new HttpError(404, 'Payroll not found.'); return r; }

router.get('/runs', requirePage('payroll'), async (req, res) => {
  const runs = await runQuery().orderBy('r.year', 'desc').orderBy('r.month', 'desc').limit(60);
  res.json({ runs: runs.map((r) => runOut(r, req.user)), canPrepare: PREPARERS.includes(req.user.role) });
});
router.post('/runs', requirePage('payroll', 'f'), async (req, res) => {
  can(PREPARERS, req);
  const year = Number(req.body.year); const month = Number(req.body.month);
  if (!Number.isInteger(year) || year < 2024 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) throw new HttpError(400, 'Choose the month and year.');
  if (await db('payroll_runs').where({ year, month }).first()) throw new HttpError(409, `The payroll of ${MONTHS[month - 1]} ${year} already exists. Open it.`);
  const run = await db.transaction(async (trx) => {
    const rates = await settings(trx);
    const [r] = await trx('payroll_runs').insert({ year, month, rates: JSON.stringify(rates), prepared_by: req.user.id }).returning('*');
    await buildLines(trx, r, rates);
    return r;
  });
  await audit(req, 'payroll.prepare', `Payroll of ${label(run)} prepared`, { detail: { runId: run.id } });
  res.status(201).json({ id: run.id });
});
router.get('/runs/:id', requirePage('payroll'), async (req, res) => {
  const r = await getRun(req.params.id);
  const lines = await db('payroll_lines').where({ run_id: r.id }).orderByRaw("employee->>'school' NULLS FIRST").orderByRaw("employee->>'name'");
  const out = lines.map(lineOut);
  res.json({ run: runOut(r, req.user), rates: ratesOut(r.rates), lines: out,
    totals: ['basic', 'gross', 'nssfEmployee', 'paye', 'heslb', 'totalDeductions', 'net', 'nssfEmployer', 'wcf', 'sdl'].reduce((t, k) => ({ ...t, [k]: out.reduce((s, l) => s + l[k], 0) }), {}),
    problems: out.filter((l) => l.net < 0).map((l) => `${l.employee.name}: deductions are bigger than the pay (net TSh ${fmt(l.net)}).`) });
});
// Update from the pay records again (draft only): new staff, new pay, new loans; uses the rates of today.
router.post('/runs/:id/refresh', requirePage('payroll', 'f'), async (req, res) => {
  can(PREPARERS, req);
  const r = await getRun(req.params.id);
  if (r.status !== 'draft') throw new HttpError(409, 'Only a payroll being prepared can be updated.');
  await db.transaction(async (trx) => { const rates = await settings(trx); await trx('payroll_runs').where({ id: r.id }).update({ rates: JSON.stringify(rates) }); await buildLines(trx, r, rates); });
  await audit(req, 'payroll.prepare', `Payroll of ${label(r)} updated from the pay records`, { detail: { runId: r.id } });
  res.json({ ok: true });
});
// This month only: overtime, arrears, a fine... (draft only).
router.put('/runs/:id/lines/:line/extras', requirePage('payroll', 'f'), async (req, res) => {
  can(PREPARERS, req);
  const r = await getRun(req.params.id);
  if (r.status !== 'draft') throw new HttpError(409, 'Only a payroll being prepared can be changed.');
  const line = await db('payroll_lines').where({ id: id(req.params.line), run_id: r.id }).first();
  if (!line) throw new HttpError(404, 'Line not found.');
  const extras = (Array.isArray(req.body.extras) ? req.body.extras : []).slice(0, 10).map((x, i) => {
    const name = clean(x.name, 60); if (name.length < 2) throw new HttpError(400, `Line ${i + 1}: write what it is.`);
    return { kind: x.kind === 'deduction' ? 'deduction' : 'allowance', name, amount: tsh(x.amount, `Line ${i + 1}`, { min: 1, max: 50000000 }), taxable: x.kind === 'deduction' ? true : x.taxable !== false };
  });
  await db.transaction(async (trx) => {
    await trx('payroll_lines').where({ id: line.id }).update({ extras: JSON.stringify(extras) });
    await buildLines(trx, r, r.rates);
  });
  await audit(req, 'payroll.prepare', `Payroll of ${label(r)}: this month's extras for ${line.employee.name}: ${extras.map((x) => `${x.name} ${x.kind === 'deduction' ? '-' : '+'}${fmt(x.amount)}`).join(', ') || 'none'}`, { detail: { runId: r.id, lineId: line.id } });
  res.json({ ok: true });
});

// Approve (the Accountant): the month is locked; payslips show in My payslips.
router.post('/runs/:id/approve', requirePage('payroll', 'f'), async (req, res) => {
  can(APPROVERS, req);
  const r = await getRun(req.params.id);
  if (!['draft', 'checked'].includes(r.status)) throw new HttpError(409, 'This payroll is already approved.');
  if (!r.people) throw new HttpError(409, 'This payroll has nobody on it.');
  if (await db('payroll_lines').where({ run_id: r.id }).where('net', '<', 0).first()) throw new HttpError(409, 'Somebody has deductions bigger than the pay. Correct it first.');
  await db('payroll_runs').where({ id: r.id }).whereIn('status', ['draft', 'checked']).update({ status: 'approved', approved_by: req.user.id, approved_at: db.fn.now() });
  await audit(req, 'payroll.approve', `Payroll of ${label(r)} approved: net TSh ${fmt(r.net)} for ${r.people} people`, { detail: { runId: r.id } });
  res.json({ ok: true });
});
// Paid: the date and the bank / voucher reference. Loans and advances go down by what was taken.
router.post('/runs/:id/paid', requirePage('payroll', 'f'), async (req, res) => {
  can(PAYERS, req);
  const r = await getRun(req.params.id);
  if (r.status !== 'approved') throw new HttpError(409, 'Only an approved payroll can be marked as paid.');
  const paidOn = clean(req.body.paidOn, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) throw new HttpError(400, 'Choose the day it was paid.');
  const ref = clean(req.body.ref, 80); if (ref.length < 2) throw new HttpError(400, 'Write the bank transfer or voucher reference.');
  await db.transaction(async (trx) => {
    const n = await trx('payroll_runs').where({ id: r.id, status: 'approved' }).update({ status: 'paid', paid_by: req.user.id, paid_at: trx.fn.now(), paid_on: paidOn, pay_ref: ref });
    if (!n) throw new HttpError(409, 'This payroll changed. Open it again.');
    const lines = await trx('payroll_lines').where({ run_id: r.id });
    for (const l of lines) for (const d of l.deductions) {
      if (!d.itemId) continue;
      const item = await trx('payroll_items').where({ id: d.itemId }).forUpdate().first();
      if (item?.balance == null) continue;
      const left = Math.max(0, Number(item.balance) - Number(d.amount));
      await trx('payroll_items').where({ id: item.id }).update({ balance: left, active: left > 0, updated_at: trx.fn.now() });
    }
  });
  await audit(req, 'payroll.paid', `Payroll of ${label(r)} paid on ${paidOn} (${ref}): net TSh ${fmt(r.net)}`, { detail: { runId: r.id } });
  res.json({ ok: true });
});

// ---------- Files ----------
router.get('/runs/:id/bank.xlsx', requirePage('payroll'), async (req, res) => {
  const r = await getRun(req.params.id);
  const lines = (await db('payroll_lines').where({ run_id: r.id })).map(lineOut).sort((a, b) => a.employee.method.localeCompare(b.employee.method) || a.employee.name.localeCompare(b.employee.name));
  await sendExcel(res, `payroll-bank-list-${r.year}-${String(r.month).padStart(2, '0')}`, [{ name: 'Bank list', title: `Musabe Schools: salaries of ${label(r)} (${STATUS[r.status]})`, columns: [
    { header: 'S/N', key: 'sn', type: 'int', width: 6 }, { header: 'Employee No.', key: 'no', width: 12 }, { header: 'Name', key: 'name', width: 30 }, { header: 'Paid by', key: 'method', width: 14 },
    { header: 'Bank', key: 'bank', width: 18 }, { header: 'Account No.', key: 'account', type: 'text', width: 20 }, { header: 'Phone', key: 'phone', type: 'text', width: 14 }, { header: 'Net pay', key: 'net', type: 'money', width: 14 }],
  rows: lines.map((l, i) => ({ sn: i + 1, no: l.employee.no, name: l.employee.name, method: METHODS[l.employee.method], bank: l.employee.bank, account: l.employee.account, phone: l.employee.phone, net: l.net })) }]);
});
router.get('/runs/:id/payroll.xlsx', requirePage('payroll'), async (req, res) => {
  const r = await getRun(req.params.id);
  const lines = (await db('payroll_lines').where({ run_id: r.id })).map(lineOut).sort((a, b) => a.employee.school.localeCompare(b.employee.school) || a.employee.name.localeCompare(b.employee.name));
  const sum = (l, list, kind) => list.filter((x) => !kind || x.kind === kind).reduce((s, x) => s + x.amount, 0);
  await sendExcel(res, `payroll-${r.year}-${String(r.month).padStart(2, '0')}`, [{ name: 'Payroll', title: `Musabe Schools: payroll of ${label(r)} (${STATUS[r.status]})`, columns: [
    { header: 'S/N', key: 'sn', type: 'int', width: 6 }, { header: 'Employee No.', key: 'no', width: 12 }, { header: 'Name', key: 'name', width: 28 }, { header: 'Job', key: 'title', width: 16 }, { header: 'School', key: 'school', width: 14 },
    { header: 'Basic', key: 'basic', type: 'money' }, { header: 'Allowances', key: 'allow', type: 'money' }, { header: 'Gross', key: 'gross', type: 'money' }, { header: 'NSSF (staff)', key: 'nssfEmployee', type: 'money' },
    { header: 'Taxable', key: 'taxable', type: 'money' }, { header: 'PAYE', key: 'paye', type: 'money' }, { header: 'HESLB', key: 'heslb', type: 'money' }, { header: 'Other deductions', key: 'other', type: 'money' },
    { header: 'Net pay', key: 'net', type: 'money' }, { header: 'NSSF (employer)', key: 'nssfEmployer', type: 'money' }, { header: 'WCF', key: 'wcf', type: 'money' }, { header: 'SDL', key: 'sdl', type: 'money' }],
  rows: lines.map((l, i) => ({ sn: i + 1, no: l.employee.no, name: l.employee.name, title: l.employee.title, school: l.employee.school, basic: l.basic,
    allow: sum(l, l.allowances) + sum(l, l.extras, 'allowance'), gross: l.gross, nssfEmployee: l.nssfEmployee, taxable: l.taxable, paye: l.paye, heslb: l.heslb,
    other: sum(l, l.deductions) + sum(l, l.extras, 'deduction'), net: l.net, nssfEmployer: l.nssfEmployer, wcf: l.wcf, sdl: l.sdl })) },
  { name: 'To TRA, NSSF, WCF', columns: [{ header: 'What', key: 'what', width: 40 }, { header: 'Amount', key: 'amount', type: 'money', width: 16 }, { header: 'Pay to', key: 'to', width: 26 }],
    rows: [
      { what: 'PAYE (from staff pay)', amount: lines.reduce((s, l) => s + l.paye, 0), to: 'TRA, by the 7th of next month' },
      { what: 'SDL (employer)', amount: lines.reduce((s, l) => s + l.sdl, 0), to: 'TRA, by the 7th of next month' },
      { what: 'NSSF (staff + employer)', amount: lines.reduce((s, l) => s + l.nssfEmployee + l.nssfEmployer, 0), to: 'NSSF' },
      { what: 'WCF (employer)', amount: lines.reduce((s, l) => s + l.wcf, 0), to: 'WCF' },
      { what: 'HESLB (student loans, from staff pay)', amount: lines.reduce((s, l) => s + l.heslb, 0), to: 'HESLB' },
    ] }]);
});

// Payslips as a page to print (A5, one per sheet). ?line=ID for one person.
function payslipHtml(run, lines) {
  const row = (name, amount, minus) => `<tr><td>${esc(name)}</td><td class="n">${minus ? '- ' : ''}${fmt(amount)}</td></tr>`;
  const slips = lines.map((l) => {
    const e = l.employee;
    const pays = [['Basic pay', l.basic], ...l.allowances.map((a) => [a.name, a.amount]), ...l.extras.filter((x) => x.kind === 'allowance').map((x) => [x.name, x.amount])];
    const cuts = [['NSSF', l.nssfEmployee], ['PAYE', l.paye], ['HESLB', l.heslb], ...l.deductions.map((d) => [d.name, d.amount]), ...l.extras.filter((x) => x.kind === 'deduction').map((x) => [x.name, x.amount])].filter(([, a]) => a > 0);
    return `<section class="slip"><header><div><b>MUSABE SCHOOLS</b><div class="m">Payslip, ${esc(label(run))}</div></div><div class="r"><b>${esc(e.name)}</b><div class="m">${esc(e.no)} · ${esc(e.title)} · ${esc(e.school)}</div></div></header>
<div class="cols"><table><thead><tr><th>Pay</th><th class="n">TSh</th></tr></thead><tbody>${pays.map(([n, a]) => row(n, a)).join('')}</tbody><tfoot><tr><td>Gross pay</td><td class="n">${fmt(l.gross)}</td></tr></tfoot></table>
<table><thead><tr><th>Deductions</th><th class="n">TSh</th></tr></thead><tbody>${cuts.map(([n, a]) => row(n, a)).join('')}</tbody><tfoot><tr><td>Total deductions</td><td class="n">${fmt(l.totalDeductions)}</td></tr></tfoot></table></div>
<div class="net"><span>Net pay</span><b>TSh ${fmt(l.net)}</b></div>
<div class="m">Taxable pay TSh ${fmt(l.taxable)}${e.tin ? ` · TIN ${esc(e.tin)}` : ''}${e.nssfNo ? ` · NSSF No. ${esc(e.nssfNo)}` : ''} · Paid by ${esc(METHODS[e.method])}${e.method === 'bank' && e.account ? ` (${esc(e.bank)} ****${esc(String(e.account).slice(-4))})` : ''}</div>
<div class="m">Employer also pays for you: NSSF TSh ${fmt(l.nssfEmployer)}, WCF TSh ${fmt(l.wcf)}${l.sdl ? `, SDL TSh ${fmt(l.sdl)}` : ''}.</div>
<footer>${run.status === 'draft' || run.status === 'checked' ? '<b class="draft">NOT YET APPROVED</b>' : `Approved by ${esc(run.approved_name || '')}${run.paid_t ? ` · Paid on ${esc(run.paid_t)}` : ''}`}</footer></section>`;
  }).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Payslips ${esc(label(run))}</title><style>
@page{size:A5 landscape;margin:8mm}body{font:12px/1.4 system-ui,Segoe UI,Arial,sans-serif;color:#111;margin:0;padding:16px;background:#f3f4f6}
.slip{background:#fff;max-width:190mm;margin:0 auto 16px;padding:14px 18px;border:1px solid #d1d5db;border-radius:6px;break-after:page}
header{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #14532d;padding-bottom:8px;margin-bottom:10px}.r{text-align:right}.m{color:#4b5563;font-size:11px;margin-top:2px}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:18px}table{width:100%;border-collapse:collapse}th,td{padding:3px 0;border-bottom:1px solid #e5e7eb;text-align:left}th{font-size:11px;color:#4b5563;font-weight:600}
.n{text-align:right;font-variant-numeric:tabular-nums}tfoot td{font-weight:700;border-bottom:0;border-top:1px solid #9ca3af}
.net{display:flex;justify-content:space-between;align-items:center;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:4px;padding:8px 12px;margin:12px 0 8px;font-size:15px}
footer{margin-top:8px;font-size:11px;color:#374151}.draft{color:#b91c1c}.bar{max-width:190mm;margin:0 auto 12px;display:flex;justify-content:flex-end}.bar button{font:inherit;padding:8px 14px;border-radius:6px;border:1px solid #14532d;background:#14532d;color:#fff;cursor:pointer}
@media print{body{background:#fff;padding:0}.slip{border:0;margin:0;max-width:none}.bar{display:none}}</style></head>
<body><div class="bar"><button onclick="print()">Print</button></div>${slips || '<p>No payslips.</p>'}</body></html>`;
}
const sendHtml = (res, html) => { res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'", 'X-Content-Type-Options': 'nosniff' }); res.send(html); };
router.get('/runs/:id/payslips.html', requirePage('payroll'), async (req, res) => {
  const r = await getRun(req.params.id);
  const q = db('payroll_lines').where({ run_id: r.id }).orderByRaw("employee->>'name'");
  if (req.query.line) q.where({ id: id(req.query.line) });
  sendHtml(res, payslipHtml(r, (await q).map(lineOut)));
});

// ---------- My payslips (any staff member with an account, approved months only) ----------
router.get('/mine', async (req, res) => {
  const rows = await db('payroll_lines as l').join('payroll_runs as r', 'r.id', 'l.run_id').join('payroll_employees as e', 'e.id', 'l.employee_id')
    .where('e.user_id', req.user.id).whereIn('r.status', ['approved', 'paid']).orderBy('r.year', 'desc').orderBy('r.month', 'desc')
    .select('l.id', 'l.gross', 'l.net', 'l.total_deductions', 'r.year', 'r.month', 'r.status', db.raw('r.paid_on::text as paid_t'));
  res.json({ payslips: rows.map((x) => ({ id: x.id, label: label(x), gross: Number(x.gross), deductions: Number(x.total_deductions), net: Number(x.net), paid: x.status === 'paid', paidOn: x.paid_t })) });
});
router.get('/mine/:line.html', async (req, res) => {
  const l = await db('payroll_lines as l').join('payroll_employees as e', 'e.id', 'l.employee_id').where('l.id', id(req.params.line)).where('e.user_id', req.user.id).first('l.*');
  if (!l) throw new HttpError(404, 'Payslip not found.');
  const r = await getRun(l.run_id);
  if (!['approved', 'paid'].includes(r.status)) throw new HttpError(404, 'Payslip not found.');
  sendHtml(res, payslipHtml(r, [lineOut(l)]));
});

module.exports = router;
