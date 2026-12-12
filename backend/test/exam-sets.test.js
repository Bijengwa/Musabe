// Exam sets & marks (2026-12-09): papers for many classes at once, the teacher sets the questions, absent pupils,
// release together, results sheet. Needs TEST_DATABASE_URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `e${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port; let school; let A; let B; let F; const kids = []; const sub = {};
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  const mk = async (c) => (await db('schools').insert({ code: `${c}${tag}`.slice(0, 20), name: `Exam School ${c} ${tag}`, short_name: `ES${c}`, receipt_prefix: `${c}${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*'))[0];
  school = await mk('A'); const other = await mk('B');
  for (const [key, role, sid] of [['head', 'head', school.id], ['acad', 'acad', school.id], ['teacher', 'teacher', school.id], ['teacher2', 'teacher', school.id], ['otherhead', 'head', other.id]]) {
    const username = `ex_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0] };
  }
  const cls = async (level, stream) => (await db('classes').insert({ school_id: school.id, level, name: level, short_name: level, stream: `${stream}${tag}`.slice(0, 20), curriculum: 'new', created_by: P.head.id }).returning('*'))[0];
  A = await cls('P5', 'A'); B = await cls('P5', 'B'); F = await cls('F2', 'A');
  for (const [i, n] of ['Mathematics', 'English', 'Science'].entries()) {
    sub[n] = (await db('academic_subjects').insert({ school_id: school.id, name: `${n} ${tag}`, code: n.slice(0, 3).toUpperCase(), stage: 'primary', sn: i + 1, created_by: P.head.id }).returning('*'))[0];
  }
  for (const c of [A, B, F]) {
    for (const n of ['Mathematics', 'English', 'Science']) await db('class_subjects').insert({ class_id: c.id, subject_id: sub[n].id, teacher_id: n === 'Mathematics' && c.id === A.id ? P.teacher.id : P.teacher2.id, created_by: P.head.id });
  }
  for (const [i, n] of ['ASHA', 'BARAKA', 'CHAUSIKU'].entries()) {
    kids.push((await db('students').insert({ school_id: school.id, class_id: A.id, admission_no: `EX${i}${tag}`.slice(0, 20), first_name: n, last_name: 'TEST', full_name: `${n} TEST ${tag}`.toUpperCase(), sex: 'F', created_by: P.head.id, updated_by: P.head.id }).returning('*'))[0]);
  }
  // Class B sits only two subjects in the exam timetable of the same name.
  for (const n of ['Mathematics', 'English']) {
    await db('academic_exam_timetable').insert({ school_id: school.id, class_id: B.id, subject_id: sub[n].id, year: 2026, term: 1, title: 'TERMINAL EXAM', exam_date: '2026-05-04', starts_at: '08:00', ends_at: '10:00', created_by: P.head.id });
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('exam sets: papers for many classes, questions, absent pupils, release together, results sheet', { skip }, async () => {
  const body = { schoolId: school.id, year: 2026, term: 1, name: 'Terminal Exam', startsOn: '2026-05-04', endsOn: '2026-05-08', classIds: [A.id, B.id] };
  assert.equal((await as('teacher', 'POST', '/api/exam-sets', body)).status, 403, 'a teacher does not make an exam');
  assert.equal((await as('acad', 'POST', '/api/exam-sets', { ...body, endsOn: '2026-05-01' })).status, 400);
  let r = await as('acad', 'POST', '/api/exam-sets', body);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.made, 5, 'class A: its 3 subjects; class B: the 2 in the exam timetable');
  const setId = r.json.id;
  assert.equal((await as('acad', 'POST', '/api/exam-sets', { ...body, name: 'terminal exam' })).status, 409, 'one name per term');
  const tt = await db('academic_exam_timetable').where({ class_id: B.id, title: 'TERMINAL EXAM' }).pluck('paper_id');
  assert.ok(tt.every(Boolean), 'the timetable boxes point to their papers');

  r = await as('acad', 'GET', '/api/exam-sets?year=2026&term=1');
  assert.deepEqual(r.json.sets.map((s) => [s.name, s.papers, s.classes, s.stages.new]), [['Terminal Exam', 5, 2, 5]]);
  r = await as('teacher', 'GET', `/api/exam-sets/${setId}`);
  assert.deepEqual(r.json.classes.flatMap((c) => c.papers.map((p) => p.subject)), [`Mathematics ${tag}`], 'a teacher sees only his or her papers');
  const math = r.json.classes[0].papers[0];
  assert.deepEqual([math.outOf, math.stage, math.pupils], [100, 'new', 3]);
  const notes = await db('audit_log').where({ action: 'examset.create' }).whereRaw("detail ->> 'examSetId' = ?", [String(setId)]).first('detail');
  assert.ok(notes.detail.userIds.includes(P.teacher.id), 'the subject teacher is told');

  // The teacher sets the questions (out of 80), then types the marks; one pupil was absent.
  assert.equal((await as('teacher2', 'PUT', `/api/academic/papers/${math.id}/questions`, { questions: [{ maxMarks: 50 }, { maxMarks: 30 }] })).status, 403, 'not his paper');
  r = await as('teacher', 'PUT', `/api/academic/papers/${math.id}/questions`, { questions: [{ name: 'Section A', maxMarks: 50 }, { name: 'Section B', maxMarks: 30 }] });
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.totalMarks, 80);
  r = await as('teacher', 'PUT', `/api/academic/papers/${math.id}/marks`, { rows: [
    { studentId: kids[0].id, marks: { 1: 40, 2: 30 } }, { studentId: kids[1].id, absent: true }, { studentId: kids[2].id, marks: { 1: 20, 2: 10 } }] });
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.saved, 3);
  r = await as('teacher', 'GET', `/api/academic/papers/${math.id}/marks`);
  assert.deepEqual(r.json.students.map((s) => [s.absent, s.percent]).sort(), [[false, 37.5], [false, 87.5], [true, null]]);
  assert.equal((await as('teacher', 'PUT', `/api/academic/papers/${math.id}/questions`, { questions: [{ maxMarks: 100 }] })).status, 409, 'marks typed: questions fixed');
  assert.equal((await as('teacher', 'POST', `/api/academic/papers/${math.id}/submit`)).status, 200, 'the absent pupil counts as done');

  // English (no questions set: out of 100) typed by the Academic Master, not sent.
  r = await as('acad', 'GET', `/api/exam-sets/${setId}`);
  const eng = r.json.classes.find((c) => c.id === A.id).papers.find((p) => p.subject.startsWith('English'));
  assert.equal(r.json.classes.find((c) => c.id === A.id).papers.find((p) => p.id === math.id).stage, 'sent');
  await as('acad', 'PUT', `/api/academic/papers/${eng.id}/marks`, { rows: kids.map((k, i) => ({ studentId: k.id, marks: { 1: [60, 80, 50][i] } })) });

  assert.equal((await as('head', 'POST', `/api/exam-sets/${setId}/release`)).status, 409, 'nothing checked yet');
  assert.equal((await as('acad', 'POST', `/api/academic/papers/${math.id}/review`, { approve: true })).status, 200);
  assert.equal((await as('acad', 'POST', `/api/exam-sets/${setId}/release`)).status, 403);
  r = await as('head', 'POST', `/api/exam-sets/${setId}/release`);
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.deepEqual(r.json, { released: 1, told: 3 });
  assert.equal(await db('parent_notices').where({ ref: `EXS${setId}` }).count('* as n').first().then((x) => Number(x.n)), 3, 'one notice per pupil, not per subject');

  // Results sheet: the absent pupil's average is from the papers sat.
  assert.equal((await as('teacher', 'GET', `/api/exam-sets/${setId}/results?class=${A.id}`)).status, 403);
  r = await as('acad', 'GET', `/api/exam-sets/${setId}/results?class=${A.id}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.subjects.map((s) => [s.subject.split(' ')[0], s.stage]), [['Mathematics', 'released'], ['English', 'typing'], ['Science', 'new']]);
  assert.deepEqual(r.json.rows.map((x) => [x.name.split(' ')[0], x.average, x.position, x.grade]), [['BARAKA', 80, 1, 'A'], ['ASHA', 73.75, 2, 'B'], ['CHAUSIKU', 43.75, 3, 'D']]);
  assert.deepEqual(r.json.rows[0].cells[0], { absent: true });
  assert.equal(r.json.secondary, false);
  r = await as('acad', 'GET', `/api/exam-sets/${setId}/results/print.html?class=${A.id}`);
  assert.equal(r.status, 200); assert.match(r.body, /ABS/); assert.match(r.body, /Not yet released/);
  r = await request({ port, method: 'GET', path: `/api/exam-sets/${setId}/results.xlsx?class=${A.id}`, cookie: P.head.cookie, binary: true });
  assert.equal(r.status, 200); assert.match(r.headers['content-type'], /spreadsheet/);

  // More classes; a secondary class gets points and division columns.
  r = await as('acad', 'POST', `/api/exam-sets/${setId}/classes`, { classIds: [F.id, A.id] });
  assert.equal(r.status, 200); assert.equal(r.json.made, 3, 'class A has its papers already');
  r = await as('acad', 'GET', `/api/exam-sets/${setId}/results?class=${F.id}`);
  assert.equal(r.json.secondary, true); assert.equal(r.json.bestOf, 7);
  assert.equal((await as('otherhead', 'GET', `/api/exam-sets/${setId}`)).status, 404, 'another school');
  assert.equal((await as('acad', 'POST', `/api/exam-sets/${setId}/close`)).status, 200);
  assert.equal((await as('acad', 'POST', `/api/exam-sets/${setId}/classes`, { classIds: [F.id] })).status, 409);
  await assert.rejects(db('exam_sets').where({ id: setId }).del(), /never deleted|permission denied/);
});

test('weekly tests: the candidate classes get an exam set every week from the first week', { skip }, async () => {
  const { weeklyFor } = require('../src/routes/exam-sets');
  const body = { schoolId: school.id, year: 2027, levels: ['F2'], weekday: 5, startsOn: '2027-06-01', endsOn: '2027-11-30' };
  assert.equal((await as('teacher', 'PUT', '/api/exam-sets/weekly', body)).status, 403, 'a teacher does not set the weekly tests');
  assert.equal((await as('acad', 'PUT', '/api/exam-sets/weekly', { ...body, levels: ['P9'] })).status, 400, 'a class the school does not have');
  assert.equal((await as('acad', 'PUT', '/api/exam-sets/weekly', { ...body, endsOn: '2027-05-01' })).status, 400);
  let r = await as('acad', 'PUT', '/api/exam-sets/weekly', body);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.plan.levels, r.json.plan.weekdayName, r.json.plan.startsOn], [['F2'], 'Friday', '2027-06-01']);
  const plan = await db('weekly_test_plans').where({ id: r.json.plan.id }).first();
  assert.equal(await weeklyFor(plan, '2027-05-24'), null, 'before the first week: nothing');
  const id = await weeklyFor(plan, '2027-06-14');
  assert.ok(id, 'a set for the week of 14 June');
  assert.equal(await weeklyFor(plan, '2027-06-17'), null, 'one set a week');
  const set = await db('exam_sets').where({ id }).first();
  assert.equal(set.name, 'Weekly test 18 Jun');
  const papers = await db('academic_exam_papers').where({ exam_set_id: id }).select('class_id', 'teacher_id');
  assert.equal(papers.length, 3, 'every subject of F2, none of P5');
  assert.ok(papers.every((p) => p.class_id === F.id && p.teacher_id === P.teacher2.id));
  r = await as('head', 'GET', '/api/exam-sets/weekly?year=2027');
  assert.deepEqual([r.json.weeks.map((w) => w.name), r.json.levels.includes('P5')], [['Weekly test 18 Jun'], true]);
  r = await as('acad', 'PUT', '/api/exam-sets/weekly', { ...body, active: false });
  assert.equal(await weeklyFor((await db('weekly_test_plans').where({ id: plan.id }).first()), '2027-06-21'), null, 'stopped: no more sets');
});
