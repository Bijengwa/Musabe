// Fixes from the November 2026 security test:
// - a phone that is not a guardian gets the same sign-in answer as one that is
// - two fee payments at the same moment cannot record more than the child owes
// - one bank reference cannot pay two control numbers
// - fee and library roles cannot read children's report cards
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;

const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const sms = require('../src/lib/sms');
const { listen, request } = require('./helpers');

const tag = `s${Date.now().toString(36)}`;
const password = `Test-${tag}-9x`;
const P = {};
let server, port, school, kid, item;
const cookie = (r) => (r.headers['set-cookie'] || [])[0]?.split(';')[0];
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });
const YEAR = 2034;

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({
    code: `sc${tag}`.slice(0, 20), name: `Security ${tag}`, short_name: `Sec ${tag}`.slice(0, 60),
    receipt_prefix: `S${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true,
  }).returning('*');
  const [cls] = await db('classes').insert({
    school_id: school.id, name: 'PRIMARY ONE', short_name: 'P 1', stream: tag.slice(0, 8).toUpperCase(),
    level: 'P1', curriculum: 'new',
  }).returning('*');
  [kid] = await db('students').insert({
    school_id: school.id, class_id: cls.id, admission_no: `K${tag}`.slice(0, 20),
    first_name: 'NEEMA', last_name: 'TEST', full_name: 'NEEMA TEST', sex: 'F', residence: 'day',
  }).returning('*');
  item = await db('items').first();
  await db('item_prices').insert({ item_id: item.id, school_id: school.id, price: 10000 });
  const make = [['bursar', 'bursar', school.id], ['librarian', 'librarian', school.id], ['teacher', 'teacher', school.id],
    ['acad', 'acad', school.id], ['acc', 'acc', null], ['fm', 'fm', null]];
  for (const [key, role, sid] of make) {
    const username = `sf_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({
      full_name: `Test ${key} ${tag}`, username, role, school_id: sid,
      password_hash: await bcrypt.hash(password, 4), must_change_password: false,
    }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: cookie(r) };
  }
  await db('fee_lines').insert({
    school_id: school.id, year: YEAR, term: 0, level: 'P1', residence: 'all', name: 'TUITION',
    amount: 50000, status: 'approved', created_by: P.fm.id, approved_by: P.fm.id, approved_at: db.fn.now(),
  });
  await db('academic_primary_report_cards').insert({
    school_id: school.id, class_id: cls.id, student_id: kid.id, year: YEAR, term: 1,
    subjects: JSON.stringify([{ subject: 'Mathematics', total: 40, max: 50, grade: 'A' }]),
    total: 40, average: 80, grade: 'A', status: 'released', teacher_remark: 'Private remark',
  });
});
test.after(async () => { if (server) server.close(); if (db) await db.destroy(); });

test('parent sign-in does not say whether the phone is on a student record', { skip }, async () => {
  const known = `074${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
  const unknown = '0611110002';
  const someone = P.acad.id;
  await db('student_guardians').insert({
    student_id: kid.id, school_id: school.id, full_name: 'ASHA TEST', phone: known, relationship: 'mother', created_by: someone,
  });
  const start = (phone) => request({ port, method: 'POST', path: '/api/parent/auth/start', headers: { 'X-Lang': 'en' }, body: { phone } });
  const a = await start(unknown);
  const b = await start(known);
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.equal(b.status, 200, JSON.stringify(b.json));
  assert.equal(a.json.ok, b.json.ok);
  assert.equal(a.json.minutes, b.json.minutes);
  assert.equal(a.json.dev, b.json.dev);
  assert.equal(a.json.error, undefined);
  assert.equal(Number((await db('parent_codes').where({ phone: unknown }).count({ n: '*' }).first()).n), 0);
  assert.equal(Number((await db('parent_codes').where({ phone: known }).count({ n: '*' }).first()).n), 1);
  const verify = (phone) => request({ port, method: 'POST', path: '/api/parent/auth/verify', headers: { 'X-Lang': 'en' }, body: { phone, code: '000000' } });
  const badUnknown = await verify(unknown);
  const badKnown = await verify(known);
  assert.equal(badUnknown.status, 400);
  assert.equal(badUnknown.json.error, badKnown.json.error);
  await db('parents').insert({ phone: known, full_name: 'ASHA TEST', active: false });
  const off = await start(known);
  assert.equal(off.status, a.status, 'a switched-off account must not be a different answer');
  assert.equal(off.json.ok, true);
  const orig = sms.mode;
  sms.mode = () => null;
  try {
    const x = await start(unknown);
    const y = await start(known);
    assert.equal(x.status, 503);
    assert.equal(x.json.error, y.json.error);
  } finally {
    sms.mode = orig;
  }
});

test('parallel fee payments cannot record more than the child owes', { skip }, async () => {
  const posts = await Promise.all(Array.from({ length: 8 }, () => as('bursar', 'POST', '/api/fees/payments', {
    studentId: kid.id, year: YEAR, amount: 50000, method: 'cash',
  })));
  const ok = posts.filter((r) => r.status === 201);
  assert.equal(ok.length, 1, posts.map((r) => `${r.status} ${r.json.error || ''}`).join(' | '));
  const paid = await db('fee_payments').where({ student_id: kid.id, year: YEAR }).sum('amount as paid').first();
  assert.equal(Number(paid.paid), 50000);
});

test('one bank reference cannot pay two control numbers', { skip }, async () => {
  const body = { studentName: 'NEEMA TEST', studentClass: 'P 1', lines: [{ itemId: item.id, qty: 1 }] };
  const b1 = await as('bursar', 'POST', '/api/bills', body);
  const b2 = await as('bursar', 'POST', '/api/bills', body);
  assert.equal(b1.status, 201, JSON.stringify(b1.json));
  assert.equal(b2.status, 201, JSON.stringify(b2.json));
  const ref = `SEC${tag}`.toUpperCase().slice(0, 20);
  const both = await Promise.all([b1.json.bill, b2.json.bill].map((bill) => as('acc', 'POST', `/api/bills/${bill.id}/paid`, {
    paidRef: ref, controlNo: bill.controlNo,
  })));
  const paid = both.filter((r) => r.status === 200);
  assert.equal(paid.length, 1, both.map((r) => `${r.status} ${r.json.error || r.json.bill?.status}`).join(' | '));
  const rows = await db('bills').whereIn('id', [b1.json.bill.id, b2.json.bill.id]).select('status', 'paid_ref');
  assert.equal(rows.filter((r) => r.status === 'paid').length, 1);
  assert.equal(rows.filter((r) => r.paid_ref === ref).length, 1);
});

test('finance and library roles cannot read report cards; the academic office can', { skip }, async () => {
  const path = `/api/academic/report-cards?school=${school.id}&year=${YEAR}&term=1`;
  for (const role of ['bursar', 'librarian', 'acc', 'teacher']) {
    const r = await as(role, 'GET', path);
    assert.equal(r.status, 403, `${role} ${r.status} ${JSON.stringify(r.json)}`);
  }
  const ok = await as('acad', 'GET', path);
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.cards.length, 1);
  assert.match(JSON.stringify(ok.json.cards[0].subjects), /Mathematics/);
});
