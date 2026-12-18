// Payments on the Students page (2026-12-16): only the money offices see a student's fees, payments and receipts.
// Runs only when TEST_DATABASE_URL points to a TEST database that is migrated and seeded. Never point it at real data.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;

const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `m${Date.now().toString(36)}`;
const password = `Pw-${tag}-7q`;
const P = {};
let server, port, school, other, kid;
const cookie = (r) => (r.headers['set-cookie'] || [])[0]?.split(';')[0];
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });
const YEAR = 2027;
const NAMES = { bursar: 'Rehema Juma Mollel', bursar2: 'Salum Ali Mrisho', fm: 'Upendo Peter Massawe', afm: 'Baraka John Kimaro', acc: 'Neema Paulo Lyimo',
  aacc: 'Hamisi Musa Kweka', manager: 'Joseph Daudi Swai', director: 'Agnes Mary Temba', storekeeper: 'Emmanuel Saidi Nyerere', cashier: 'Zawadi Hassan Mushi',
  head: 'Faraja Elia Minja', sadmin: 'Mwanaidi Omari Kessy', acad: 'Godfrey Luka Shirima' };
const SCHOOL = { bursar: 's', bursar2: 'o', head: 's', sadmin: 's', acad: 's' };

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `ms${tag}`.slice(0, 20), name: `Mlimani School ${tag}`, short_name: `MS ${tag}`.slice(0, 60), receipt_prefix: `M${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  [other] = await db('schools').insert({ code: `mo${tag}`.slice(0, 20), name: `Mto School ${tag}`, short_name: `MO ${tag}`.slice(0, 60), receipt_prefix: `N${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  const [cls] = await db('classes').insert({ school_id: school.id, name: 'PRIMARY SEVEN', stream: tag.slice(0, 6).toUpperCase(), level: 'P7', short_name: 'P 7', curriculum: 'new' }).returning('*');
  [kid] = await db('students').insert({ school_id: school.id, admission_no: `A${tag}`.slice(0, 20), first_name: 'IRENE', last_name: 'MAKUNDI', full_name: 'IRENE MAKUNDI', sex: 'F', class_id: cls.id, residence: 'day' }).returning('*');
  for (const [key, name] of Object.entries(NAMES)) {
    const role = key.replace(/2$/, '');
    const username = `sm_${key}_${tag}`.toLowerCase();
    const sid = SCHOOL[key] === 's' ? school.id : SCHOOL[key] === 'o' ? other.id : null;
    const [u] = await db('users').insert({ full_name: name, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: cookie(r) };
  }
  await db('fee_lines').insert([
    { school_id: school.id, year: YEAR, term: 1, level: 'P7', residence: 'all', name: 'ADA', amount: 500000, status: 'approved', created_by: P.fm.id, approved_by: P.manager.id },
    { school_id: school.id, year: YEAR, term: 2, level: 'P7', residence: 'all', name: 'MAHAFALI P.7', amount: 150000, status: 'approved', created_by: P.fm.id, approved_by: P.manager.id },
  ]);
  const pay = await as('bursar', 'POST', '/api/fees/payments', { studentId: kid.id, year: YEAR, term: 1, amount: 520000, method: 'cash' });
  assert.equal(pay.status, 201, JSON.stringify(pay.json));
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

const MONEY = ['bursar', 'fm', 'afm', 'acc', 'aacc', 'manager', 'director'];

test('the money offices see each student\'s fees in the list and the payments of one student', { skip }, async () => {
  for (const who of MONEY) {
    const l = await as(who, 'GET', `/api/students?school=${school.id}&year=${YEAR}`);
    assert.equal(l.status, 200, who);
    const row = l.json.students.find((s) => s.id === kid.id);
    assert.deepEqual({ net: row.fees.net, paid: row.fees.paid, balance: row.fees.balance }, { net: 650000, paid: 520000, balance: 130000 }, who);
    const m = await as(who, 'GET', `/api/students/${kid.id}/money?year=${YEAR}`);
    assert.equal(m.status, 200, who);
    assert.ok(m.json.lines.some((x) => x.name === 'MAHAFALI P.7'), 'graduation fee shown');
    assert.equal(m.json.payments[0].by, NAMES.bursar);
    assert.deepEqual(m.json.parts.map((p) => p.covered), [500000, 20000], 'payments cover January first, then April');
    const d = await as(who, 'GET', `/api/students/${kid.id}`);
    assert.equal(d.json.money, true, who);
  }
});

test('the others see students without any money, and cannot open the payments', { skip }, async () => {
  for (const who of ['head', 'sadmin', 'acad']) {
    const l = await as(who, 'GET', '/api/students');
    assert.equal(l.status, 200, who);
    const row = l.json.students.find((s) => s.id === kid.id);
    assert.ok(row && row.fees === undefined && l.json.feeYear === undefined, `${who} gets no fees in the list`);
    const d = await as(who, 'GET', `/api/students/${kid.id}`);
    assert.equal(d.json.money, false); assert.deepEqual(d.json.receipts, []);
    assert.equal((await as(who, 'GET', `/api/students/${kid.id}/money`)).status, 403, who);
  }
  for (const who of ['storekeeper', 'cashier']) {
    assert.equal((await as(who, 'GET', `/api/students/${kid.id}/money`)).status, 403, who);
    assert.equal((await as(who, 'GET', `/api/students?school=${school.id}`)).status, 403, `${who} has no Students page`);
  }
});

test('a bursar sees only the students of his/her own school', { skip }, async () => {
  assert.equal((await as('bursar2', 'GET', `/api/students/${kid.id}/money`)).status, 404);
});
