// Cash book, cashier day book and bank reconciliation (2026-12-08). Needs TEST_DATABASE_URL (a migrated, seeded TEST database).
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const ExcelJS = require('exceljs');
const http = require('http');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');
const tag = `c${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port; let school;
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });
const upload = (who, path, buf) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, method: 'POST', path, headers: { Cookie: P[who].cookie, 'Content-Type': 'application/octet-stream', 'Content-Length': buf.length } }, (x) => {
    let t = ''; x.on('data', (c) => { t += c; }); x.on('end', () => resolve({ status: x.statusCode, json: JSON.parse(t || 'null') }));
  });
  r.on('error', reject); r.end(buf);
});

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  school = await db('schools').where({ code: 'pre' }).first();
  for (const [key, role, sid] of [['acc', 'acc', null], ['aacc', 'aacc', null], ['cashier', 'cashier', null], ['fm', 'fm', null], ['director', 'director', null], ['bursar', 'bursar', school.id]]) {
    const username = `${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0] };
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('cash book, day book and bank reconciliation', { skip }, async () => {
  // A past month of its own for this run (days may not be in the future).
  const year = 2015 + (Date.now() % 9); const month = 1 + (Math.floor(Date.now() / 7) % 12); const mm = String(month).padStart(2, '0');
  const d = (n) => `${year}-${mm}-${String(n).padStart(2, '0')}`;
  // Accounts of a school of its own, so other tests' money never shows here.
  const [sch] = await db('schools').insert({ name: `Cash School ${tag}`, short_name: `CS${tag}`.slice(0, 20), code: `c${tag}`.slice(0, 20), receipt_prefix: Math.random().toString(36).slice(2, 6).toUpperCase() }).returning('*');
  const [cls] = await db('classes').insert({ school_id: sch.id, level: 'P1', name: 'PRIMARY ONE', short_name: 'P 1', stream: `C${tag}`.slice(0, 20), curriculum: 'new', created_by: P.acc.id }).returning('*');
  const [st] = await db('students').insert({ school_id: sch.id, class_id: cls.id, admission_no: `CB${tag}`.slice(0, 20), first_name: 'Cash', last_name: 'Kid', full_name: `CASH KID ${tag}`.toUpperCase(), sex: 'M', created_by: P.acc.id, updated_by: P.acc.id }).returning('*');

  assert.equal((await as('cashier', 'POST', '/api/cashbook/accounts', { name: 'x', kind: 'cash' })).status, 403);
  let r = await as('acc', 'POST', '/api/cashbook/accounts', { name: `Cash ${tag}`, kind: 'cash', schoolId: sch.id, openingOn: d(1), openingBalance: '100,000', sources: ['fees:cash'] });
  assert.equal(r.status, 201, JSON.stringify(r.json)); const cash = r.json.id;
  assert.equal((await as('acc', 'POST', '/api/cashbook/accounts', { name: `Cash two ${tag}`, kind: 'cash', schoolId: sch.id, openingOn: d(1), sources: ['fees:cash'] })).status, 409, 'one source, one account');
  r = await as('acc', 'POST', '/api/cashbook/accounts', { name: `CRDB ${tag}`, kind: 'bank', bankName: 'CRDB', accountNo: '0150', schoolId: sch.id, openingOn: d(1), openingBalance: 0, sources: ['fees:bank'] });
  assert.equal(r.status, 201); const bank = r.json.id;
  r = await as('acc', 'POST', '/api/cashbook/accounts', { name: `Mpesa ${tag}`, kind: 'mobile', accountNo: '0755000111', schoolId: sch.id, openingOn: d(1), openingBalance: 0, sources: ['fees:mobile'] });
  assert.equal(r.status, 201, JSON.stringify(r.json)); const mobile = r.json.id;

  const listed = await as('cashier', 'GET', '/api/cashbook/accounts');
  assert.equal(listed.status, 200);
  assert.equal(listed.json.cashOnly, true);
  assert.ok(listed.json.accounts.some((a) => a.id === cash));
  assert.equal(listed.json.accounts.some((a) => a.id === bank || a.id === mobile), false);
  assert.ok(listed.json.accounts.every((a) => a.kind === 'cash'));
  assert.equal(listed.json.accounts.some((a) => a.accountNo), false, 'a cash list has no bank or mobile account numbers');
  for (const path of [`/api/cashbook/accounts/${bank}/book`, `/api/cashbook/accounts/${bank}/book.xlsx`, `/api/cashbook/accounts/${bank}/days`, `/api/cashbook/accounts/${bank}/days/${d(10)}`, `/api/cashbook/accounts/${bank}/statements`,
    `/api/cashbook/accounts/${mobile}/book`, `/api/cashbook/accounts/${mobile}/book.xlsx`, `/api/cashbook/accounts/${mobile}/days`, `/api/cashbook/accounts/${mobile}/statements`]) {
    assert.equal((await as('cashier', 'GET', path)).status, 403, path);
  }
  assert.equal((await as('cashier', 'GET', `/api/cashbook/accounts/${cash}/book`)).status, 200);
  assert.equal((await as('cashier', 'GET', `/api/cashbook/accounts/${cash}/book.xlsx`)).status, 200);
  assert.equal((await as('cashier', 'GET', `/api/cashbook/accounts/${cash}/days`)).status, 200);
  for (const who of ['acc', 'aacc', 'fm', 'director']) {
    const all = await as(who, 'GET', '/api/cashbook/accounts');
    assert.equal(all.json.cashOnly, false, who);
    assert.ok(all.json.accounts.some((a) => a.id === bank && a.accountNo), who);
    assert.ok(all.json.accounts.some((a) => a.id === mobile), who);
    assert.equal((await as(who, 'GET', `/api/cashbook/accounts/${bank}/book`)).status, 200, who);
    assert.equal((await as(who, 'GET', `/api/cashbook/accounts/${mobile}/book.xlsx`)).status, 200, who);
  }

  const fee = (n, amount, method, day) => ({ school_id: sch.id, seq: n, number: `FP${tag}${n}`.slice(0, 30), student_id: st.id, student_name: st.full_name, year, amount, method, paid_on: day, received_by: P.bursar.id, reference: method === 'bank' ? 'SLIP9' : null });
  await db('fee_payments').insert([fee(1, 50000, 'cash', d(10)), fee(2, 70000, 'bank', d(10))]);

  // Cashier: cash only
  assert.equal((await as('cashier', 'POST', `/api/cashbook/accounts/${bank}/entries`, { day: d(10), direction: 'out', amount: 1, category: 'Bank charges', description: 'no' })).status, 403);
  r = await as('cashier', 'POST', `/api/cashbook/accounts/${cash}/entries`, { day: d(10), direction: 'out', amount: '20,000', category: 'Petty cash', description: 'Chalk and markers' });
  assert.equal(r.status, 201, JSON.stringify(r.json)); const petty = r.json.id;
  r = await as('fm', 'GET', `/api/cashbook/accounts/${cash}/book?from=${d(1)}&to=${d(10)}`);
  assert.equal(r.status, 200); assert.equal(r.json.opening, 100000); assert.equal(r.json.closing, 130000); assert.equal(r.json.lines.length, 2);
  assert.equal((await as('bursar', 'GET', `/api/cashbook/accounts/${cash}/book`)).status, 403);

  // Day book
  r = await as('cashier', 'GET', `/api/cashbook/accounts/${cash}/days/${d(10)}`); assert.equal(r.json.figures.closing, 130000); assert.equal(r.json.can.close, true);
  assert.equal((await as('cashier', 'POST', `/api/cashbook/accounts/${cash}/days/${d(10)}/close`, { counted: 125000 })).status, 400, 'short needs a reason');
  r = await as('cashier', 'POST', `/api/cashbook/accounts/${cash}/days/${d(10)}/close`, { notesCount: { 10000: 12, 5000: 1 }, note: 'Five thousand missing' });
  assert.equal(r.status, 201, JSON.stringify(r.json)); assert.equal(r.json.difference, -5000);
  assert.equal((await as('cashier', 'POST', `/api/cashbook/accounts/${cash}/entries`, { day: d(10), direction: 'in', amount: 5000, category: 'Correction', description: 'Found' })).status, 409, 'closed day');
  const dayRow = await db('cash_days').where({ account_id: cash }).first();
  assert.equal((await as('aacc', 'POST', `/api/cashbook/days/${dayRow.id}/confirm`, { note: 'ok' })).status, 403, 'Accountant confirms');
  assert.equal((await as('acc', 'POST', `/api/cashbook/days/${dayRow.id}/confirm`, {})).status, 400, 'short: write what was done');
  assert.equal((await as('acc', 'POST', `/api/cashbook/days/${dayRow.id}/confirm`, { note: 'Cashier to pay it back' })).status, 200);

  // Transfer cash -> bank (the accountant office; the Cashier cannot write in the bank book)
  assert.equal((await as('cashier', 'POST', '/api/cashbook/transfers', { fromId: cash, toId: bank, day: d(11), amount: 100000 })).status, 403);
  assert.equal((await as('aacc', 'POST', '/api/cashbook/transfers', { fromId: cash, toId: bank, day: d(11), amount: 100000, description: 'Cash banked', ref: 'DEP77' })).status, 201);
  // Reverse: once only
  assert.equal((await as('acc', 'POST', `/api/cashbook/entries/${petty}/reverse`, { reason: 'Test reversal' })).status, 201);
  assert.equal((await as('acc', 'POST', `/api/cashbook/entries/${petty}/reverse`, { reason: 'Again' })).status, 409);

  // Bank statement from Excel: two credits that are in the book, bank charges that are not.
  r = await as('aacc', 'POST', `/api/cashbook/accounts/${bank}/statements`, { year, month, openingBalance: 0, closingBalance: '165,000' });
  assert.equal(r.status, 201, JSON.stringify(r.json)); const sid = r.json.id;
  assert.equal((await as('cashier', 'GET', `/api/cashbook/statements/${sid}`)).status, 403);
  assert.equal((await as('acc', 'GET', `/api/cashbook/statements/${sid}`)).status, 200);
  assert.equal((await as('director', 'GET', `/api/cashbook/statements/${sid}`)).status, 200);
  assert.equal((await as('fm', 'GET', `/api/cashbook/statements/${sid}`)).status, 200);
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Statement');
  ws.addRow(['CRDB BANK STATEMENT']); ws.addRow(['Posting Date', 'Details', 'Reference', 'Debit', 'Credit', 'Balance']);
  ws.addRow([`11/${mm}/${year}`, 'Cash deposit', 'SLIP9', '', '70,000', '70000']);
  ws.addRow([`12/${mm}/${year}`, 'Cash deposit', 'DEP77', '', 100000, '170000']);
  ws.addRow([`31/${mm}/${year}`.replace(/^31/, '28'), 'Ledger fee', '', 5000, '', '165000']);
  r = await upload('aacc', `/api/cashbook/statements/${sid}/upload`, Buffer.from(await wb.xlsx.writeBuffer()));
  assert.equal(r.status, 201, JSON.stringify(r.json)); assert.equal(r.json.added, 3);
  r = await as('aacc', 'POST', `/api/cashbook/statements/${sid}/auto-match`); assert.equal(r.json.matched, 2);
  r = await as('fm', 'GET', `/api/cashbook/statements/${sid}`); assert.equal(r.json.sums.statementCheck, 0); assert.equal(r.json.sums.difference, 0); assert.equal(r.json.sums.bankOnly, -5000);
  assert.equal((await as('aacc', 'POST', `/api/cashbook/statements/${sid}/lock`)).status, 409, 'bank charges not in the book yet');
  const charge = r.json.lines.find((l) => !l.bookKey);
  assert.equal((await as('aacc', 'POST', `/api/cashbook/statements/${sid}/lines/${charge.id}/to-book`, { category: 'Bank charges' })).status, 201);
  r = await as('aacc', 'GET', `/api/cashbook/statements/${sid}`); assert.equal(r.json.sums.difference, 0); assert.equal(r.json.sums.bookClosing, 165000);
  assert.equal((await as('fm', 'POST', `/api/cashbook/statements/${sid}/lock`)).status, 403);
  assert.equal((await as('aacc', 'POST', `/api/cashbook/statements/${sid}/lock`)).status, 200);
  assert.equal((await as('acc', 'POST', `/api/cashbook/accounts/${bank}/entries`, { day: d(20), direction: 'out', amount: 1000, category: 'Bank charges', description: 'Late' })).status, 409, 'locked month');
  const x = await request({ port, path: `/api/cashbook/accounts/${cash}/book.xlsx?from=${d(1)}&to=${d(28)}`, cookie: P.fm.cookie, binary: true }); assert.equal(x.status, 200);
});
