// Payroll (2026-12-08). Runs only when TEST_DATABASE_URL points to a TEST database that is migrated and seeded.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { paye, computeLine, checkBands } = require('../src/lib/payroll');

const BANDS = [{ upTo: 270000, bp: 0 }, { upTo: 520000, bp: 800 }, { upTo: 760000, bp: 2000 }, { upTo: 1000000, bp: 2500 }, { upTo: null, bp: 3000 }];
const RATES = { nssf_employee_bp: 1000, nssf_employer_bp: 1000, wcf_bp: 50, sdl_bp: 350, sdl_on: true, heslb_bp: 1500, paye_bands: BANDS };

test('PAYE bands (TRA monthly table)', () => {
  assert.equal(paye(270000, BANDS), 0);
  assert.equal(paye(520000, BANDS), 20000);
  assert.equal(paye(760000, BANDS), 68000);
  assert.equal(paye(1000000, BANDS), 128000);
  assert.equal(paye(1500000, BANDS), 278000);
  assert.equal(checkBands(BANDS), null);
  assert.match(checkBands([{ upTo: 500, bp: 0 }, { upTo: 400, bp: 800 }, { upTo: null, bp: 100 }]), /bigger/);
});

test('one payslip: NSSF before PAYE, HESLB on basic, non-taxable allowance', () => {
  const l = computeLine({ emp: { basic_pay: 1000000, nssf: true, heslb: true }, rates: RATES,
    allowances: [{ name: 'House', amount: 200000, taxable: true }, { name: 'Lunch', amount: 50000, taxable: false }],
    deductions: [{ name: 'Advance', amount: 100000 }] });
  assert.equal(l.gross, 1250000);
  assert.equal(l.nssf_employee, 125000);
  assert.equal(l.taxable, 1075000);            // 1,200,000 taxable gross - 125,000
  assert.equal(l.paye, 128000 + 22500);         // 30% of 75,000 above 1,000,000
  assert.equal(l.heslb, 150000);
  assert.equal(l.net, 1250000 - 125000 - 150500 - 150000 - 100000);
  assert.equal(l.sdl, 43750); assert.equal(l.wcf, 6250); assert.equal(l.nssf_employer, 125000);
});

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');
const tag = `p${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port;
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  const school = await db('schools').where({ code: 'pre' }).first();
  for (const [key, role, sid] of [['acc', 'acc', null], ['aacc', 'aacc', null], ['fm', 'fm', null], ['director', 'director', null], ['teacher', 'teacher', school.id], ['bursar', 'bursar', school.id]]) {
    const username = `${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0], schoolId: sid };
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('payroll: only the Accountant prepares, approves and pays; staff see own approved payslip; loans go down', { skip }, async () => {
  const year = 2090 + (Date.now() % 9); const month = 1 + (Date.now() % 12);
  assert.equal((await as('aacc', 'POST', '/api/payroll/employees', { fullName: 'X Y', jobTitle: 'Cook', basicPay: 1 })).status, 403, 'the page is not his');
  assert.equal((await as('fm', 'POST', '/api/payroll/employees', { fullName: 'X Y', jobTitle: 'Cook', basicPay: 1 })).status, 403, 'FM only looks');
  assert.equal((await as('bursar', 'GET', '/api/payroll/runs')).status, 403);
  let r = await as('acc', 'POST', '/api/payroll/employees', { fullName: `Teacher ${tag}`, jobTitle: 'Teacher', basicPay: '1,000,000', userId: P.teacher.id, schoolId: P.teacher.schoolId, payMethod: 'bank', bankName: 'CRDB', bankAccount: '0150123456789', heslb: true });
  assert.equal(r.status, 201, JSON.stringify(r.json)); const t = r.json.id;
  assert.equal((await as('acc', 'POST', '/api/payroll/employees', { fullName: 'Guard', jobTitle: 'Guard', basicPay: 300000, payMethod: 'mobile', phone: '12' })).status, 400, 'bad phone');
  r = await as('acc', 'POST', '/api/payroll/employees', { fullName: `Guard ${tag}`, jobTitle: 'Guard', basicPay: 300000, payMethod: 'cash', nssf: false }); assert.equal(r.status, 201); const g = r.json.id;
  assert.equal((await as('acc', 'POST', `/api/payroll/employees/${t}/items`, { kind: 'allowance', name: 'House', amount: 200000 })).status, 201);
  r = await as('acc', 'POST', `/api/payroll/employees/${t}/items`, { kind: 'deduction', name: 'Salary advance', amount: 150000, balance: 200000 }); assert.equal(r.status, 201); const adv = r.json.id;

  assert.equal((await as('aacc', 'POST', '/api/payroll/runs', { year, month })).status, 403);
  r = await as('acc', 'POST', '/api/payroll/runs', { year, month }); assert.equal(r.status, 201, JSON.stringify(r.json)); const run = r.json.id;
  assert.equal((await as('acc', 'POST', '/api/payroll/runs', { year, month })).status, 409, 'one per month');
  r = await as('fm', 'GET', `/api/payroll/runs/${run}`); assert.equal(r.status, 200);
  const line = r.json.lines.find((l) => l.employeeId === t); const guard = r.json.lines.find((l) => l.employeeId === g);
  assert.equal(line.gross, 1200000); assert.equal(line.nssfEmployee, 120000); assert.equal(line.heslb, 150000);
  assert.equal(line.deductions[0].amount, 150000); assert.equal(guard.nssfEmployee, 0); assert.equal(guard.paye, 2400);
  assert.equal(r.json.run.can.approve, false, 'FM cannot approve');
  // This month's overtime for the guard
  r = await as('acc', 'PUT', `/api/payroll/runs/${run}/lines/${guard.id}/extras`, { extras: [{ kind: 'allowance', name: 'Overtime', amount: 20000 }] }); assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await as('acc', 'GET', `/api/payroll/runs/${run}`); assert.equal(r.json.lines.find((l) => l.employeeId === g).gross, 320000);
  // Before approval: no payslip for the teacher
  assert.equal((await as('teacher', 'GET', '/api/payroll/mine')).json.payslips.length, 0);
  assert.equal((await as('director', 'POST', `/api/payroll/runs/${run}/approve`)).status, 403, 'the Director only looks');
  assert.equal((await as('acc', 'POST', `/api/payroll/runs/${run}/paid`, { paidOn: '2090-01-28', ref: 'X' })).status, 409, 'approve first');
  assert.equal((await as('acc', 'POST', `/api/payroll/runs/${run}/approve`)).status, 200);
  assert.equal((await as('acc', 'PUT', `/api/payroll/runs/${run}/lines/${guard.id}/extras`, { extras: [] })).status, 409, 'locked');
  r = await as('teacher', 'GET', '/api/payroll/mine'); assert.equal(r.json.payslips.length, 1); assert.equal(r.json.payslips[0].net, line.net);
  const slip = await request({ port, path: `/api/payroll/mine/${r.json.payslips[0].id}.html`, cookie: P.teacher.cookie });
  assert.equal(slip.status, 200); assert.match(slip.body, /Net pay/); assert.match(slip.body, /\*\*\*\*6789/);
  assert.equal((await request({ port, path: `/api/payroll/mine/${guard.id}.html`, cookie: P.teacher.cookie })).status, 404, 'not his payslip');
  assert.equal((await as('acc', 'POST', `/api/payroll/runs/${run}/paid`, { paidOn: '2090-01-28', ref: 'CRDB batch 551' })).status, 200);
  const item = await db('payroll_items').where({ id: adv }).first(); assert.equal(Number(item.balance), 50000); assert.equal(item.active, true);
  const x = await request({ port, path: `/api/payroll/runs/${run}/payroll.xlsx`, cookie: P.fm.cookie, binary: true }); assert.equal(x.status, 200);
  const b = await request({ port, path: `/api/payroll/runs/${run}/bank.xlsx`, cookie: P.acc.cookie, binary: true }); assert.equal(b.status, 200);
  // Rates: Accountant only, checked
  assert.equal((await as('fm', 'PUT', '/api/payroll/settings', {})).status, 403);
  r = await as('acc', 'GET', '/api/payroll/settings'); const rates = r.json.rates;
  assert.equal((await as('acc', 'PUT', '/api/payroll/settings', { ...rates, payeBands: [{ upTo: 100, rate: 0 }, { upTo: 50, rate: 8 }, { rate: 9 }] })).status, 400);
  assert.equal((await as('acc', 'PUT', '/api/payroll/settings', rates)).status, 200);
});
