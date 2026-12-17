// Scholarships, discounts and fee refunds (2026-12-08). Needs TEST_DATABASE_URL (a migrated, seeded TEST database).
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `w${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port; let school; let kid; let kid2;
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });
const YEAR = 2032;

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `aw${tag}`.slice(0, 20), name: `Award School ${tag}`, short_name: `AW ${tag}`.slice(0, 60), receipt_prefix: `W${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  const [cls] = await db('classes').insert({ school_id: school.id, name: 'PRIMARY FIVE', stream: tag.slice(0, 6).toUpperCase(), level: 'P5', short_name: 'P 5', curriculum: 'new' }).returning('*');
  const mk = (n, adm) => ({ school_id: school.id, admission_no: `${adm}${tag}`.slice(0, 20), first_name: n, last_name: 'TEST', full_name: `${n} TEST ${tag}`.toUpperCase(), sex: 'F', class_id: cls.id, residence: 'day' });
  [kid] = await db('students').insert(mk('Rehema', 'R')).returning('*');
  [kid2] = await db('students').insert(mk('Baraka', 'B')).returning('*');
  for (const [key, role, sid] of [['fm', 'fm', null], ['director', 'director', null], ['acc', 'acc', null], ['bursar', 'bursar', school.id], ['head', 'head', school.id], ['teacher', 'teacher', school.id]]) {
    const username = `aw_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0] };
  }
  // Approved fees: TUITION 800,000 + EXAMS 200,000 = 1,000,000 a year.
  await db('fee_lines').insert([['TUITION', 800000], ['EXAMS', 200000]].map(([name, amount]) => ({ school_id: school.id, year: YEAR, term: 0, level: 'P5', residence: 'all', name, amount, status: 'approved', created_by: P.fm.id, approved_by: P.director.id })));
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

const bal = async (id) => (await as('fm', 'GET', `/api/fees/student/${id}?year=${YEAR}`)).json;

test('scholarships: asked by the school, decided by the Finance Manager for the Director, counted in the balance', { skip }, async () => {
  const ask = { studentId: kid.id, year: YEAR, kind: 'scholarship', feeName: 'tuition', percent: 50, sponsor: 'Musabe Foundation', reason: 'Best pupil, family cannot pay' };
  assert.equal((await as('teacher', 'POST', '/api/fees/awards', ask)).status, 403);
  assert.equal((await as('director', 'POST', '/api/fees/awards', ask)).status, 403, 'the Director only looks');
  assert.equal((await as('bursar', 'POST', '/api/fees/awards', { ...ask, feeName: 'SPORTS' })).status, 400, 'no such fee');
  assert.equal((await as('bursar', 'POST', '/api/fees/awards', { ...ask, percent: 120 })).status, 400);
  let r = await as('bursar', 'POST', '/api/fees/awards', ask);
  assert.equal(r.status, 201, JSON.stringify(r.json)); const a1 = r.json.id;
  assert.equal((await as('head', 'POST', '/api/fees/awards', ask)).status, 409, 'one live award per child, year and fee');
  assert.equal((await bal(kid.id)).off, 0, 'not counted before approval');

  assert.equal((await as('director', 'POST', `/api/fees/awards/${a1}/decide`, { approve: true })).status, 403, 'the Finance Manager decides');
  assert.equal((await as('bursar', 'POST', `/api/fees/awards/${a1}/decide`, { approve: true })).status, 403);
  assert.equal((await as('fm', 'POST', `/api/fees/awards/${a1}/decide`, { approve: true })).status, 200);
  assert.equal((await as('fm', 'POST', `/api/fees/awards/${a1}/decide`, { approve: true })).status, 409);
  let b = await bal(kid.id);
  assert.equal(b.due, 1000000); assert.equal(b.off, 400000); assert.equal(b.net, 600000); assert.equal(b.balance, 600000);

  // A fixed discount on all the fees, refused then asked again.
  r = await as('head', 'POST', '/api/fees/awards', { studentId: kid2.id, year: YEAR, kind: 'discount', amount: '150,000', reason: 'Third child of the same family' });
  assert.equal(r.status, 201); const a2 = r.json.id;
  assert.equal((await as('fm', 'POST', `/api/fees/awards/${a2}/decide`, { approve: false })).status, 400, 'a refusal needs a reason');
  assert.equal((await as('fm', 'POST', `/api/fees/awards/${a2}/decide`, { approve: false, note: 'Only two children in school' })).status, 200);
  assert.equal((await as('head', 'POST', '/api/fees/awards', { studentId: kid2.id, year: YEAR, kind: 'discount', amount: 100000, reason: 'Staff child' })).status, 201, 'a refused one does not block');

  // The Bursar cannot take more than what is left to pay.
  assert.equal((await as('bursar', 'POST', '/api/fees/payments', { studentId: kid.id, year: YEAR, amount: 700000, method: 'cash' })).status, 409);
  assert.equal((await as('bursar', 'POST', '/api/fees/payments', { studentId: kid.id, year: YEAR, amount: 600000, method: 'cash' })).status, 201);

  // Lists: the Director sees, cannot act.
  r = await as('director', 'GET', `/api/fees/awards?school=${school.id}&year=${YEAR}`);
  assert.equal(r.status, 200); assert.equal(r.json.canDecide, false); assert.equal(r.json.awards.find((w) => w.id === a1).off, 400000);

  // Cancelling an approved award: only the Finance Manager, with a reason. Then the child owes again.
  assert.equal((await as('bursar', 'POST', `/api/fees/awards/${a1}/cancel`, { note: 'Left the sponsor' })).status, 403);
  assert.equal((await as('fm', 'POST', `/api/fees/awards/${a1}/cancel`, { note: 'Sponsor stopped' })).status, 200);
  b = await bal(kid.id); assert.equal(b.off, 0); assert.equal(b.balance, 400000);
  await assert.rejects(db('fee_awards').where({ id: a1 }).update({ amount: 5 }), /cannot be changed/);
  await assert.rejects(db('fee_awards').where({ id: a1 }).del(), /never deleted|permission denied/);
});

test('refunds: the Bursar asks, the Finance Manager approves, the Accountant pays, the cash book shows it', { skip }, async () => {
  // kid2: fees 1,000,000, discount 100,000 still waiting. The parent pays 1,000,000; the discount is then approved: 100,000 over.
  assert.equal((await as('bursar', 'POST', '/api/fees/payments', { studentId: kid2.id, year: YEAR, amount: 1000000, method: 'bank', reference: `S${tag}` })).status, 201);
  const w = await db('fee_awards').where({ student_id: kid2.id, status: 'asked' }).first();
  assert.equal((await as('fm', 'POST', `/api/fees/awards/${w.id}/decide`, { approve: true })).status, 200);
  let b = await bal(kid2.id); assert.equal(b.balance, -100000, 'the school holds 100,000 of the parent');
  let r = await as('fm', 'GET', `/api/fees/balances?school=${school.id}&year=${YEAR}&credit=1`);
  assert.equal(r.json.rows.length, 1); assert.equal(r.json.totals.credit, 1);

  const ask = { studentId: kid2.id, year: YEAR, amount: 100000, reason: 'Paid before the discount', payTo: 'Mama Baraka', method: 'mobile', payAccount: '0754000111' };
  assert.equal((await as('acc', 'POST', '/api/fees/refunds', ask)).status, 403);
  assert.equal((await as('bursar', 'POST', '/api/fees/refunds', { ...ask, payAccount: '' })).status, 400, 'mobile needs the number');
  assert.equal((await as('bursar', 'POST', '/api/fees/refunds', { ...ask, amount: 1000001 })).status, 409, 'never more than paid');
  r = await as('bursar', 'POST', '/api/fees/refunds', ask);
  assert.equal(r.status, 201, JSON.stringify(r.json)); assert.match(r.json.number, /\/REF\.0001$/); assert.equal(r.json.overCredit, false); const id = r.json.id;
  assert.equal((await as('bursar', 'POST', '/api/fees/refunds', { ...ask, amount: 900001 })).status, 409, 'asked refunds are held back');

  assert.equal((await as('acc', 'POST', `/api/fees/refunds/${id}/pay`, { payRef: 'MP1' })).status, 409, 'not approved yet');
  assert.equal((await as('director', 'POST', `/api/fees/refunds/${id}/decide`, { approve: true })).status, 403);
  assert.equal((await as('fm', 'POST', `/api/fees/refunds/${id}/decide`, { approve: true })).status, 200);
  assert.equal((await as('bursar', 'POST', `/api/fees/refunds/${id}/pay`, { payRef: 'MP1' })).status, 403);
  assert.equal((await as('acc', 'POST', `/api/fees/refunds/${id}/pay`, {})).status, 400, 'mobile needs the transaction number');
  assert.equal((await as('acc', 'POST', `/api/fees/refunds/${id}/pay`, { payRef: `MP${tag}` })).status, 200);
  assert.equal((await as('acc', 'POST', `/api/fees/refunds/${id}/pay`, { payRef: 'again' })).status, 409);
  b = await bal(kid2.id); assert.equal(b.balance, 0); assert.equal(b.refunded, 100000); assert.equal(b.refunds[0].status, 'paid');

  // The cash book of a mobile-money account that takes fee refunds shows it as money out.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });
  r = await as('acc', 'POST', '/api/cashbook/accounts', { name: `M-Pesa ${tag}`, kind: 'mobile', schoolId: school.id, openingOn: '2026-01-01', openingBalance: '500,000', sources: ['refunds:mobile'] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  r = await as('acc', 'GET', `/api/cashbook/accounts/${r.json.id}/book?from=${today}&to=${today}`);
  const line = r.json.lines.find((l) => l.key === `ref:${id}`);
  assert.ok(line); assert.equal(line.direction, 'out'); assert.equal(line.amount, 100000);

  const v = await request({ port, path: `/api/fees/refunds/${id}/voucher.html`, cookie: P.fm.cookie, binary: true });
  assert.equal(v.status, 200);
  await assert.rejects(db('fee_refunds').where({ id }).update({ pay_ref: 'X' }), /paid refund cannot be changed/);
});
