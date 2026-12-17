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

test('home: the fees still to pay of each child', { skip }, async () => {
  const r = await get('/api/parent/me');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.children.find((c) => c.id === kid.id).feesDue, 200000);
});

test('results: released report cards and released exam marks only', { skip }, async () => {
  const [sub] = await db('academic_subjects').insert({ school_id: school.id, name: `Maths ${tag}`, code: 'MAT', stage: 'primary', sn: 1, created_by: staff }).returning('*');
  const paper = async (title, status) => (await db('academic_exam_papers').insert({ school_id: school.id, class_id: cls.id, subject_id: sub.id, teacher_id: staff, year, term: 1, title, total_marks: 100, status, created_by: staff,
    ...(status === 'released' ? { released_by: staff, released_at: db.fn.now() } : {}) }).returning('*'))[0];
  const done = await paper('MIDTERM', 'released'); const open = await paper('TERMINAL', 'submitted');
  await db('academic_exam_marks').insert([
    { paper_id: done.id, student_id: kid.id, question_marks: JSON.stringify({ 1: 72.5 }), total: 72.5, percent: 72.5, grade: 'B', absent: false, entered_by: staff },
    { paper_id: open.id, student_id: kid.id, question_marks: JSON.stringify({ 1: 90 }), total: 90, percent: 90, grade: 'A', absent: false, entered_by: staff }]);
  await db('academic_primary_report_cards').insert([
    { school_id: school.id, class_id: cls.id, student_id: kid.id, year, term: 1, subjects: JSON.stringify([{ subject: 'Maths', total: 72.5, max: 100, percent: 72.5, grade: 'B' }]), total: 72.5, average: 72.5, position: 2, out_of: 30, grade: 'B', teacher_remark: 'Good work', status: 'released', released_by: staff, released_at: new Date() },
    { school_id: school.id, class_id: cls.id, student_id: kid.id, year, term: 2, subjects: '[]', total: 0, average: 0, grade: 'E', status: 'ready' }]);
  let r = await get(`/api/parent/children/${kid.id}/results`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.cards.map((c) => [c.kind, c.term, c.average, c.position, c.outOf, c.teacherRemark]), [['primary', 1, 72.5, 2, 30, 'Good work']], 'not the card still being checked');
  assert.deepEqual(r.json.exams.map((e) => [e.name, e.average, e.papers.map((p) => [p.subject, p.percent, p.grade])]), [['MIDTERM', 72.5, [[`Maths ${tag}`, 72.5, 'B']]]], 'not the paper still with the school');
  r = await get(`/api/parent/children/${stranger.id}/results`);
  assert.equal(r.status, 404);
});

test('attendance: the morning roll call of the term, the days missed', { skip }, async () => {
  await db('school_terms').insert({ school_id: school.id, year, term: 1, opens_on: `${year}-01-05`, closes_on: `${year}-06-05`, created_by: staff }).catch(() => {});
  const marks = [['01-12', 'P'], ['01-13', 'L'], ['01-14', 'A'], ['01-15', 'S'], ['01-16', 'P']];
  for (const [d, st] of marks) {
    const [rc] = await db('roll_calls').insert({ school_id: school.id, class_id: cls.id, day: `${year}-${d}`, session: 'morning', taken_by: staff }).returning('id');
    await db('roll_call_marks').insert({ roll_call_id: rc.id, student_id: kid.id, status: st, note: st === 'S' ? 'Malaria' : null });
  }
  const r = await get(`/api/parent/children/${kid.id}/attendance?year=${year}&term=1`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.days, r.json.counts.P, r.json.counts.L, r.json.counts.A, r.json.counts.S, r.json.percent], [5, 2, 1, 1, 1, 60]);
  assert.deepEqual(r.json.missed.map((m) => [m.day.slice(5), m.status, m.note]), [['01-15', 'S', 'Malaria'], ['01-14', 'A', null], ['01-13', 'L', null]]);
});

test('phone alerts: the app gives its push address; new notices go to it once', { skip }, async () => {
  const push = require('../src/lib/push');
  const post = (path, body) => request({ port, method: 'POST', path, body, headers: { 'X-Lang': 'en', Authorization: `Bearer ${token}` } });
  assert.equal((await post('/api/parent/push-token', { token: 'nonsense' })).status, 400);
  const addr = `ExponentPushToken[${tag}abcdefghij]`;
  assert.equal((await post('/api/parent/push-token', { token: addr, platform: 'android' })).status, 200);
  await db('parent_notices').whereNull('pushed_at').update({ pushed_at: db.fn.now() });   // older notices of other tests
  await db('parent_notices').insert({ student_id: kid.id, school_id: school.id, kind: 'message', title: 'School trip', body: 'Friday' });
  await db('parent_notices').insert({ student_id: stranger.id, school_id: school.id, kind: 'message', title: 'Other family', body: 'x' });
  const sent = [];
  const fake = async (_url, opt) => { sent.push(...JSON.parse(opt.body)); return { ok: true, json: async () => ({ data: [{ status: 'ok' }] }) }; };
  let r = await push.run({ fetchFn: fake, force: true });
  assert.equal(r.sent, 1);
  assert.deepEqual(sent.map((m) => [m.to, m.title, m.data.childId]), [[addr, 'School trip', kid.id]]);
  r = await push.run({ fetchFn: fake, force: true });
  assert.equal(r.sent, 0, 'sent once');
  // Signing out turns the phone off.
  assert.equal((await post('/api/parent/auth/logout', { pushToken: addr })).status, 200);
  assert.equal((await db('parent_push_tokens').where({ token: addr }).first()).active, false);
});
