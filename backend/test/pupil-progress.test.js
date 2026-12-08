// Pupil progress (2026-12-08): who sees which pupils and which subjects. Needs TEST_DATABASE_URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `pp${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port; let school;
const get = (who, path) => request({ port, method: 'GET', path, cookie: P[who].cookie });
const YEAR = 2018;

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: tag.slice(0, 20), name: `Pupil Progress ${tag}`, short_name: tag, receipt_prefix: tag.slice(-4).toUpperCase() }).returning('*');
  for (const [key, role] of [['acad', 'acad'], ['teacher', 'teacher'], ['stranger', 'teacher'], ['bursar', 'bursar']]) {
    const username = `${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: school.id, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0] };
  }
});
test.after(async () => {
  if (!URL) return;
  await db('schools').where({ id: school.id }).update({ active: false });
  server.close(); await db.destroy();
});

test('pupil progress: a teacher sees only the subjects he/she teaches; leaders see all', { skip }, async () => {
  const [cls] = await db('classes').insert({ school_id: school.id, level: 'F1', name: 'FORM ONE', short_name: 'F1', created_by: P.acad.id }).returning('*');
  const sub = async (n) => (await db('academic_subjects').insert({ school_id: school.id, name: `${n} ${tag}`, stage: 'secondary', created_by: P.acad.id }).returning('*'))[0];
  const math = await sub('Maths'); const eng = await sub('English');
  await db('class_subjects').insert([{ class_id: cls.id, subject_id: math.id, teacher_id: P.teacher.id, created_by: P.acad.id }, { class_id: cls.id, subject_id: eng.id, teacher_id: P.acad.id, created_by: P.acad.id }]);
  const [kid] = await db('students').insert({ school_id: school.id, class_id: cls.id, admission_no: `${tag}-1`, first_name: 'KID', last_name: tag, full_name: `KID ${tag}`, sex: 'F', created_by: P.acad.id, updated_by: P.acad.id }).returning('*');
  const paper = async (subj, teacherId, title, pct, status = 'released') => {
    const [p] = await db('academic_exam_papers').insert({ school_id: school.id, class_id: cls.id, subject_id: subj.id, teacher_id: teacherId, year: YEAR, term: 1, title, total_marks: 100, status, created_by: P.acad.id }).returning('*');
    await db('academic_exam_marks').insert({ paper_id: p.id, student_id: kid.id, total: pct, percent: pct, entered_by: P.acad.id });
  };
  await paper(math, P.teacher.id, 'Maths exam', 80);
  await paper(eng, P.acad.id, 'English exam', 40);
  await paper(eng, P.acad.id, 'English draft', 0, 'draft');   // a draft is never counted

  const list = `/api/pupil-progress?year=${YEAR}`;
  let r = await get('acad', list);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.pupils[0].avg, 60);
  r = await get('teacher', list);
  assert.deepEqual(r.json.subjects.map((s) => s.id), [math.id]);
  assert.equal(r.json.pupils[0].avg, 80);
  r = await get('teacher', `/api/pupil-progress/${kid.id}?year=${YEAR}`);
  assert.deepEqual(r.json.subjects.map((s) => s.id), [math.id]);
  r = await get('stranger', list);
  assert.equal(r.json.pupils.length, 0);
  assert.equal((await get('stranger', `/api/pupil-progress/${kid.id}?year=${YEAR}`)).status, 404);
  assert.equal((await get('bursar', list)).status, 403);
});
