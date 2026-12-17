// Year progress, Class progress and Students to watch (2026-12-08). Needs TEST_DATABASE_URL (a migrated, seeded TEST database).
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `g${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port; let school;
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });
const YEAR = 2019;   // a past year: roll calls are counted only up to today

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `pg${tag}`.slice(0, 20), name: `Progress School ${tag}`, short_name: `PG ${tag}`.slice(0, 60), receipt_prefix: `G${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  for (const [key, role, sid] of [['acad', 'acad', school.id], ['teacher', 'teacher', school.id], ['head', 'head', school.id], ['director', 'director', null], ['bursar', 'bursar', school.id]]) {
    const username = `pg_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0] };
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('progress pages: averages, grades, attendance and the students to watch', { skip }, async () => {
  const mkClass = (stream) => db('classes').insert({ school_id: school.id, level: 'P6', name: 'PRIMARY SIX', short_name: 'P 6', stream, curriculum: 'new', created_by: P.acad.id }).returning('*');
  const [a] = await mkClass(`A${tag}`.slice(0, 20)); const [b] = await mkClass(`B${tag}`.slice(0, 20));
  const sub = async (n) => (await db('academic_subjects').insert({ school_id: school.id, name: `${n} ${tag}`, stage: 'primary', created_by: P.acad.id }).returning('*'))[0];
  const math = await sub('Maths'); const eng = await sub('English');
  await db('class_subjects').insert([{ class_id: a.id, subject_id: math.id, teacher_id: P.teacher.id, created_by: P.acad.id }, { class_id: a.id, subject_id: eng.id, teacher_id: P.acad.id, created_by: P.acad.id },
    { class_id: b.id, subject_id: math.id, teacher_id: P.acad.id, created_by: P.acad.id }]);
  const kid = async (n, cls) => (await db('students').insert({ school_id: school.id, class_id: cls.id, admission_no: `${n}${tag}`.slice(0, 20), first_name: n, last_name: 'T', full_name: `${n} T ${tag}`.toUpperCase(), sex: 'F', created_by: P.acad.id, updated_by: P.acad.id }).returning('*'))[0];
  const good = await kid('Good', a); const weak = await kid('Weak', a); const falling = await kid('Fall', a); const away = await kid('Away', a); const other = await kid('Other', b);

  const paper = async (cls, subj, term, status, marks) => {
    const [p] = await db('academic_exam_papers').insert({ school_id: school.id, class_id: cls.id, subject_id: subj.id, teacher_id: P.acad.id, year: YEAR, term, title: `T${term} ${subj.name}`, total_marks: 100, status, created_by: P.acad.id }).returning('*');
    await db('academic_exam_marks').insert(marks.map(([st, pct]) => ({ paper_id: p.id, student_id: st.id, total: pct, percent: pct, entered_by: P.acad.id })));
  };
  // Term 1 (the term before): Fall had 80.
  await paper(a, math, 1, 'released', [[good, 85], [weak, 35], [falling, 80], [away, 70]]);
  // Term 2: Good 90/80, Weak 30/38 (two subjects low), Fall 62/60 (fell ~19 points), Away 70/70.
  await paper(a, math, 2, 'released', [[good, 90], [weak, 30], [falling, 62], [away, 70]]);
  await paper(a, eng, 2, 'submitted', [[good, 80], [weak, 38], [falling, 60], [away, 70]]);
  await paper(a, eng, 2, 'draft', [[good, 0], [weak, 0]]);   // a draft is never counted
  await paper(b, math, 2, 'released', [[other, 20]]);
  // Roll call in term 2: Away absent 4 of 6.
  for (let d = 1; d <= 6; d += 1) {
    const [rc] = await db('roll_calls').insert({ school_id: school.id, class_id: a.id, day: `${YEAR}-08-0${d}`, taken_by: P.acad.id }).returning('*');
    await db('roll_call_marks').insert([good, weak, falling, away].map((s) => ({ roll_call_id: rc.id, student_id: s.id, status: s.id === away.id && d <= 4 ? 'A' : 'P' })));
  }
  const q = `?school=${school.id}&year=${YEAR}&term=2`;

  // Students to watch
  assert.equal((await as('bursar', 'GET', `/api/progress/watch${q}`)).status, 403);
  let r = await as('head', 'GET', `/api/progress/watch${q}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const by = Object.fromEntries(r.json.students.map((s) => [s.id, s]));
  assert.ok(!by[good.id], JSON.stringify(r.json.students.map((s) => [s.name, s.why])));
  assert.equal(by[weak.id].avg, 34); assert.deepEqual(by[weak.id].why.map((w) => w.kind), ['low', 'subjects']);
  assert.equal(by[falling.id].why[0].kind, 'fall'); assert.equal(by[falling.id].before, 80);
  assert.deepEqual(by[away.id].why.map((w) => w.kind).sort(), ['absent', 'attendance']); assert.equal(by[away.id].attendance, 33);
  assert.ok(by[other.id], 'the other stream');
  assert.equal(r.json.papers.waiting, 1); assert.equal(r.json.papers.counted, 3);
  // A teacher sees only the classes he/she teaches.
  r = await as('teacher', 'GET', `/api/progress/watch?year=${YEAR}&term=2`);
  assert.equal(r.status, 200); assert.ok(!r.json.students.some((s) => s.id === other.id)); assert.equal(r.json.mineOnly, true);
  assert.equal((await request({ port, path: `/api/progress/watch/export.xlsx${q}`, cookie: P.head.cookie, binary: true })).status, 200);

  // Class progress
  assert.equal((await as('teacher', 'GET', `/api/progress/classes?year=${YEAR}&term=2`)).status, 403, 'teachers have no class progress page');
  r = await as('director', 'GET', `/api/progress/classes${q}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const ca = r.json.classes.find((c) => c.id === a.id);
  assert.equal(ca.pupils, 4); assert.equal(ca.avg, 62.5); assert.deepEqual(ca.grades, { A: 1, B: 1, C: 1, D: 0, E: 1 }); assert.equal(ca.weak, 1); assert.equal(ca.attendance, 83);
  r = await as('acad', 'GET', `/api/progress/classes/${a.id}${q}`);
  assert.equal(r.status, 200); assert.equal(r.json.pupils[0].id, good.id); assert.equal(r.json.pupils[0].position, 1); assert.equal(r.json.pupils[3].id, weak.id);
  assert.equal(r.json.subjects.length, 2);
  assert.equal((await request({ port, path: `/api/progress/classes/${a.id}/export.xlsx${q}`, cookie: P.acad.cookie, binary: true })).status, 200);

  // Year progress
  r = await as('director', 'GET', `/api/progress/year?school=${school.id}&year=${YEAR}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.pupils, 5); assert.equal(r.json.terms[0].papers.released, 1); assert.equal(r.json.terms[1].papers.total, 4);
  assert.equal(r.json.terms[0].avg, 67.5); assert.equal(r.json.months.find((m) => m.month === 8).pct, 83);
});
