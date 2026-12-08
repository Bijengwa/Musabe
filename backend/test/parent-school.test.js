// Parents app, school pages (2026-12-09): fees, results and report cards, attendance, holiday work.
// A parent sees only their own children. Needs TEST_DATABASE_URL (a TEST database).
const test = require('node:test');
const assert = require('node:assert/strict');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { sha256 } = require('../src/lib/util');
const { listen, request } = require('./helpers');

const tag = `ps${Date.now().toString(36)}`;
const phone = `07${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const year = Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' }).slice(0, 4));
let server; let port; let token; let school; let cls; let kid; let stranger; let staff;
const get = (path, lang = 'en') => request({ port, method: 'GET', path, headers: { 'X-Lang': lang, Authorization: `Bearer ${token}` } });

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  staff = (await db('users').orderBy('id').first('id')).id;
  [school] = await db('schools').insert({ code: `p${tag}`.slice(0, 20), name: `Parent School ${tag}`, short_name: 'PSA', receipt_prefix: tag.slice(-4).toUpperCase(), active: true }).returning('*');
  [cls] = await db('classes').insert({ school_id: school.id, level: 'P4', name: 'PRIMARY FOUR', short_name: 'P 4', stream: tag.slice(-6), curriculum: 'new', created_by: staff }).returning('*');
  const add = async (n, ph) => {
    const [s] = await db('students').insert({ school_id: school.id, class_id: cls.id, admission_no: `${n}${tag}`.slice(0, 20), first_name: n, last_name: 'TEST', full_name: `${n} TEST`, sex: 'F', residence: 'day' }).returning('*');
    await db('student_guardians').insert({ student_id: s.id, school_id: school.id, full_name: 'MARIAM JUMA', phone: ph, relationship: 'mother', created_by: staff });
    return s;
  };
  kid = await add('AMANI', phone);
  stranger = await add('BAHATI', `06${phone.slice(2)}`);
  // Signed in straight away (the SMS sign-in has its own tests).
  const [p] = await db('parents').insert({ phone, full_name: 'MARIAM JUMA', locale: 'en' }).returning('*');
  token = require('crypto').randomBytes(32).toString('hex');
  await db('parent_sessions').insert({ id: sha256(token), parent_id: p.id, device: 'test', expires_at: new Date(Date.now() + 864e5) });

  // Fees: 2 lines for P4 (one for boarders only), a 50% scholarship on tuition, two payments (one confirmed).
  await db('fee_lines').insert([
    { school_id: school.id, year, term: 0, level: 'P4', residence: 'all', name: 'TUITION', amount: 600000, status: 'approved', created_by: staff },
    { school_id: school.id, year, term: 1, level: null, residence: 'all', name: 'EXAMS', amount: 50000, status: 'approved', created_by: staff },
    { school_id: school.id, year, term: 0, level: 'P4', residence: 'boarding', name: 'BOARDING', amount: 900000, status: 'approved', created_by: staff },
    { school_id: school.id, year, term: 0, level: 'P4', residence: 'all', name: 'DRAFT', amount: 1000, status: 'draft', created_by: staff },
  ]);
  await db('fee_awards').insert({ school_id: school.id, student_id: kid.id, student_name: kid.full_name, year, kind: 'scholarship', fee_name: 'TUITION', percent_bp: 5000, reason: 'test', status: 'approved', asked_by: staff });
  await db('fee_payments').insert([
    { school_id: school.id, seq: 1, number: `F${tag}1`, student_id: kid.id, student_name: kid.full_name, year, term: 1, amount: 100000, method: 'cash', paid_on: `${year}-01-10`, status: 'confirmed', received_by: staff },
    { school_id: school.id, seq: 2, number: `F${tag}2`, student_id: kid.id, student_name: kid.full_name, year, term: 1, amount: 50000, method: 'mobile', reference: `R${tag}`, paid_on: `${year}-02-10`, received_by: staff },
  ]);
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('fees: what applies, the scholarship, payments and the balance; only own children', { skip }, async () => {
  let r = await get(`/api/parent/children/${kid.id}/fees`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.year, year);
  assert.ok(r.json.years.includes(year));
  assert.deepEqual(r.json.lines.map((l) => [l.name, l.amount]).sort(), [['EXAMS', 50000], ['TUITION', 600000]], 'not the boarding fee, not a draft');
  assert.deepEqual([r.json.due, r.json.off, r.json.net, r.json.paid, r.json.balance], [650000, 300000, 350000, 150000, 200000]);
  assert.deepEqual(r.json.awards.map((w) => [w.kind, w.feeName, w.percent, w.off]), [['scholarship', 'TUITION', 50, 300000]]);
  assert.deepEqual(r.json.payments.map((p) => [p.amount, p.method, p.confirmed]), [[100000, 'cash', true], [50000, 'mobile', false]]);
  assert.equal((await get(`/api/parent/children/${kid.id}/fees?year=1999`)).status, 404);
  r = await get(`/api/parent/children/${stranger.id}/fees`);
  assert.equal(r.status, 404, 'another family');
});
