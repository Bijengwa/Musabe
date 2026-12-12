// Secondary report cards (2026-12-08). The sums run without a database; the flow needs TEST_DATABASE_URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const S = require('../src/lib/secondary');
const { listen, request } = require('./helpers');

const tag = `s${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port; let school; let other; let A; let B; const kid = []; const sub = {};
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });

test('grades, points, divisions and positions (NECTA)', () => {
  const g = (p) => S.gradeOf(p, S.DEFAULT).grade;
  assert.deepEqual([100, 75, 74.9, 65, 64.9, 45, 30, 29.9, 0].map(g), ['A', 'A', 'B', 'B', 'C', 'C', 'D', 'F', 'F']);
  const pts = (...p) => p.map((points) => ({ points }));
  assert.deepEqual(S.divisionOf(pts(1, 1, 1, 1, 1, 1, 1), S.DEFAULT), { points: 7, division: 'I' });
  assert.deepEqual(S.divisionOf(pts(1, 2, 3, 3, 1, 4, 5, 1), S.DEFAULT), { points: 15, division: 'I' }, 'only the best 7 count');
  assert.deepEqual(S.divisionOf(pts(3, 3, 3, 3, 3, 3, 3), S.DEFAULT), { points: 21, division: 'II' });
  assert.deepEqual(S.divisionOf(pts(4, 4, 4, 4, 4, 4, 4), S.DEFAULT), { points: 28, division: 'IV' });
  assert.deepEqual(S.divisionOf(pts(5, 5, 5, 5, 5, 5, 5), S.DEFAULT), { points: 35, division: '0' });
  assert.deepEqual(S.divisionOf(pts(1, 1), S.DEFAULT), { points: null, division: null }, 'too few subjects: no division');
  const items = [{ v: 50 }, { v: 80 }, { v: 50 }, { v: 10 }];
  const r = S.rank(items, (x) => x.v);
  assert.deepEqual(items.map((x) => r.get(x)), [2, 1, 2, 4], 'equal marks share a position');
  assert.throws(() => S.checkScale({ ...S.DEFAULT, grades: [{ grade: 'A', min: 50, points: 1 }, { grade: 'B', min: 60, points: 2 }] }), /highest to the lowest/);
  assert.throws(() => S.checkScale({ ...S.DEFAULT, grades: [{ grade: 'A', min: 50, points: 1 }, { grade: 'F', min: 10, points: 2 }] }), /start at 0/);
  assert.throws(() => S.checkScale({ ...S.DEFAULT, bestOf: 0 }), /from 1 to 15/);
  assert.deepEqual(S.checkScale(S.DEFAULT).grades.map((x) => x.grade), ['A', 'B', 'C', 'D', 'F']);
});

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  const mk = async (c) => (await db('schools').insert({ code: `${c}${tag}`.slice(0, 20), name: `Secondary School ${c} ${tag}`, short_name: `SS${c}`, receipt_prefix: `${c}${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*'))[0];
  school = await mk('A'); other = await mk('B');
  for (const [key, role, sid] of [['head', 'head', school.id], ['acad', 'acad', school.id], ['teacher', 'teacher', school.id], ['otherhead', 'head', other.id]]) {
    const username = `sc_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0] };
  }
  const cls = async (stream) => (await db('classes').insert({ school_id: school.id, level: 'F2', name: 'FORM TWO', short_name: 'F 2', stream: `${stream}${tag}`.slice(0, 20), curriculum: 'new', created_by: P.head.id }).returning('*'))[0];
  A = await cls('A'); B = await cls('B');
  for (const [i, [n, c]] of [['ASHA', A], ['BARAKA', A], ['CHAUSIKU', B], ['<DOTO>', B]].entries()) {
    kid.push((await db('students').insert({ school_id: school.id, class_id: c.id, admission_no: `SC${i}${tag}`.slice(0, 20), first_name: n, last_name: 'TEST', full_name: `${n} TEST ${tag}`.toUpperCase(),
      sex: i % 2 ? 'M' : 'F', created_by: P.head.id, updated_by: P.head.id }).returning('*'))[0]);
  }
  const subject = async (name, sn, extra = {}) => (await db('academic_subjects').insert({ school_id: school.id, name: `${name} ${tag}`, code: name.slice(0, 3).toUpperCase(), stage: 'secondary', sn, created_by: P.head.id, ...extra }).returning('*'))[0];
  for (const [i, n] of ['Mathematics', 'English', 'Biology', 'Chemistry', 'Physics', 'Geography', 'History', 'Kiswahili'].entries()) sub[n] = await subject(n, i + 1);
  sub.PhysT = await subject('Physics theory', 20, { parent_id: sub.Physics.id });
  sub.PhysP = await subject('Physics practical', 21, { parent_id: sub.Physics.id });
  sub.Civics = await subject('Civics', 30, { on_report: false });
  await db('class_subjects').insert({ class_id: A.id, subject_id: sub.Mathematics.id, teacher_id: P.teacher.id, created_by: P.head.id });

  // Marks (percent) of each student. ASHA: 8 subjects, Physics = (90 + 70) / 2. DOTO: 2 subjects only (incomplete).
  const marks = [
    [kid[0], { Mathematics: 80, English: 70, Biology: 60, Chemistry: 50, PhysT: 90, PhysP: 70, Geography: 40, History: 20, Kiswahili: 75, Civics: 99 }],
    [kid[1], Object.fromEntries(['Mathematics', 'English', 'Biology', 'Chemistry', 'PhysT', 'PhysP', 'Geography', 'History', 'Kiswahili'].map((s) => [s, 50]))],
    [kid[2], Object.fromEntries(['Mathematics', 'English', 'Biology', 'Chemistry', 'PhysT', 'PhysP', 'Geography', 'History', 'Kiswahili'].map((s) => [s, 30]))],
    [kid[3], { Mathematics: 95, English: 85 }],
  ];
  const papers = {};
  for (const c of [A, B]) {
    for (const s of ['Mathematics', 'English', 'Biology', 'Chemistry', 'PhysT', 'PhysP', 'Geography', 'History', 'Kiswahili', 'Civics']) {
      papers[`${c.id}${s}`] = (await db('academic_exam_papers').insert({ school_id: school.id, class_id: c.id, subject_id: sub[s].id, year: 2026, term: 1, title: `Terminal ${s}`, total_marks: 100, status: 'released', created_by: P.head.id }).returning('id'))[0].id;
    }
  }
  for (const [st, m] of marks) {
    for (const [s, percent] of Object.entries(m)) await db('academic_exam_marks').insert({ paper_id: papers[`${st.class_id}${s}`], student_id: st.id, total: percent, percent, entered_by: P.head.id });
  }
  // A paper not yet released does not count.
  const [draft] = await db('academic_exam_papers').insert({ school_id: school.id, class_id: A.id, subject_id: sub.Mathematics.id, year: 2026, term: 1, title: 'Draft', total_marks: 100, status: 'draft', created_by: P.head.id }).returning('id');
  await db('academic_exam_marks').insert({ paper_id: draft.id, student_id: kid[1].id, total: 100, percent: 100, entered_by: P.head.id });
  // Morning roll calls: ASHA present and late, BARAKA absent once.
  for (const [day, s0, s1] of [['2026-03-02', 'P', 'A'], ['2026-03-03', 'L', 'P']]) {
    const [rc] = await db('roll_calls').insert({ school_id: school.id, class_id: A.id, day, session: 'morning', taken_by: P.head.id }).returning('id');
    await db('roll_call_marks').insert([{ roll_call_id: rc.id, student_id: kid[0].id, status: s0 }, { roll_call_id: rc.id, student_id: kid[1].id, status: s1 }]);
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('secondary report cards: make, remarks, print, release, never changed', { skip }, async () => {
  const q = 'level=F2&year=2026&term=1';
  const body = { level: 'F2', year: 2026, term: 1 };
  assert.equal((await as('teacher', 'GET', '/api/secondary-cards/meta')).status, 403, 'a subject teacher does not see the cards');
  let r = await as('acad', 'GET', '/api/secondary-cards/meta');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.levels.map((l) => [l.level, l.classes.length]), [['F2', 2]]);
  assert.equal(r.json.canMake, true); assert.equal(r.json.canRelease, false);

  assert.equal((await as('head', 'POST', '/api/secondary-cards/generate', body)).status, 403, 'the Head Master does not make the cards');
  r = await as('acad', 'POST', '/api/secondary-cards/generate', { ...body, level: 'F3' });
  assert.equal(r.status, 409); assert.match(r.json.error, /No released exam papers/);
  r = await as('acad', 'POST', '/api/secondary-cards/generate', body);
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.cards, 4);

  r = await as('head', 'GET', `/api/secondary-cards?${q}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.status, 'ready');
  assert.deepEqual(r.json.divisions, { I: 1, II: 1, IV: 1, Incomplete: 1 });
  const card = (k) => r.json.cards.find((c) => c.studentId === kid[k].id);
  const asha = card(0);
  assert.equal(asha.average, 59.38);
  assert.equal(asha.points, 15); assert.equal(asha.division, 'I', 'best 7 of 8 subjects');
  assert.equal(asha.subjects.length, 8, 'Civics is not on the report; the two Physics papers are one subject');
  const phys = asha.subjects.find((s) => s.subjectId === sub.Physics.id);
  assert.equal(phys.percent, 80); assert.equal(phys.grade, 'A'); assert.equal(phys.papers.length, 2);
  const math = asha.subjects[0];
  assert.equal(math.subjectId, sub.Mathematics.id, 'subjects in their order');
  assert.deepEqual([math.grade, math.points, math.position, math.outOf, math.teacher], ['A', 1, 1, 2, `Test teacher ${tag}`]);
  assert.equal(card(1).subjects[0].percent, 50, 'a draft paper does not count');
  assert.deepEqual([card(1).points, card(1).division, card(2).division], [21, 'II', 'IV']);
  assert.deepEqual([card(3).division, card(3).points, card(3).average], [null, null, 90]);
  assert.deepEqual(r.json.cards.map((c) => [c.formPosition, c.position, c.outOf]), [[1, 1, 2], [2, 1, 2], [3, 2, 2], [4, 2, 2]]);
  assert.deepEqual([asha.daysPresent, asha.daysOpen, card(1).daysPresent, card(1).daysOpen], [2, 2, 1, 2]);

  // Remarks: the Academic Master writes the class teacher's, the Head Master his or her own.
  assert.equal((await as('acad', 'PUT', `/api/secondary-cards/${asha.id}/remarks`, { headRemark: 'x' })).status, 403);
  assert.equal((await as('acad', 'PUT', `/api/secondary-cards/${asha.id}/remarks`, { teacherRemark: '  Hard   working. ' })).status, 200);
  assert.equal((await as('head', 'PUT', `/api/secondary-cards/${asha.id}/remarks`, { headRemark: 'Keep it up.' })).status, 200);
  assert.equal((await as('otherhead', 'PUT', `/api/secondary-cards/${asha.id}/remarks`, { headRemark: 'x' })).status, 404, 'another school');
  assert.equal((await as('otherhead', 'GET', `/api/secondary-cards?${q}`)).json.cards.length, 0);
  // Made again: the sums again, the remarks stay.
  assert.equal((await as('acad', 'POST', '/api/secondary-cards/generate', body)).status, 200);
  const again = await db('secondary_report_cards').where({ id: asha.id }).first();
  assert.deepEqual([again.teacher_remark, again.head_remark], ['Hard working.', 'Keep it up.']);

  r = await as('head', 'GET', `/api/secondary-cards/print.html?${q}&class=${B.id}`);
  assert.equal(r.status, 200);
  assert.match(r.headers['content-security-policy'], /default-src 'none'/);
  assert.match(r.body, /STUDENT'S PROGRESS REPORT/);
  assert.match(r.body, /&lt;DOTO&gt;/, 'names are escaped');
  assert.match(r.body, /NOT YET APPROVED/);
  assert.equal((r.body.match(/class="card"/g) || []).length, 2, 'one stream');

  // Release: the Head Master only; the parents are told.
  assert.equal((await as('acad', 'POST', '/api/secondary-cards/release', body)).status, 403);
  r = await as('head', 'POST', '/api/secondary-cards/release', body);
  assert.equal(r.status, 200); assert.equal(r.json.released, 4);
  const notices = await db('parent_notices').where({ kind: 'report' }).whereIn('student_id', kid.map((k) => k.id)).select('ref', 'body');
  assert.equal(notices.length, 4);
  assert.ok(notices.some((n) => n.ref === `SRC${asha.id}` && /division I\b/.test(n.body)));
  assert.equal((await as('head', 'GET', `/api/secondary-cards?${q}`)).json.status, 'released');
  r = await as('head', 'GET', `/api/secondary-cards/print.html?school=${school.id}&id=${asha.id}`);
  assert.doesNotMatch(r.body, /NOT YET APPROVED/);
  assert.match(r.body, /Keep it up\./);

  // Released: never changed, never made again, never deleted.
  assert.equal((await as('head', 'PUT', `/api/secondary-cards/${asha.id}/remarks`, { headRemark: 'x' })).status, 409);
  assert.equal((await as('acad', 'POST', '/api/secondary-cards/generate', body)).status, 409);
  await assert.rejects(db('secondary_report_cards').where({ id: asha.id }).update({ average: 99 }), /released/);
  await assert.rejects(db('secondary_report_cards').where({ id: asha.id }).del(), /never deleted|permission denied/);
  const audits = await db('audit_log').where({ school_id: school.id }).where('action', 'like', 'seccard.%').pluck('action');
  assert.deepEqual([...new Set(audits)].sort(), ['seccard.generate', 'seccard.release']);
});

test('secondary grading: who may change it, and it is checked', { skip }, async () => {
  let r = await as('head', 'GET', '/api/secondary-cards/scale');
  assert.equal(r.status, 200); assert.equal(r.json.bestOf, 7); assert.equal(r.json.canEdit, true);
  assert.equal((await as('teacher', 'PUT', '/api/secondary-cards/scale', S.DEFAULT)).status, 403);
  r = await as('acad', 'PUT', '/api/secondary-cards/scale', { ...S.DEFAULT, grades: [{ grade: 'A', min: 50, points: 1 }, { grade: 'B', min: 60, points: 2 }] });
  assert.equal(r.status, 400); assert.match(r.json.error, /highest to the lowest/);
  r = await as('acad', 'PUT', '/api/secondary-cards/scale', { ...S.DEFAULT, bestOf: 8 });
  assert.equal(r.status, 200);
  assert.equal((await as('head', 'GET', '/api/secondary-cards/scale')).json.bestOf, 8);
  assert.equal((await as('otherhead', 'GET', '/api/secondary-cards/scale')).json.bestOf, 7, 'each school its own grading');
});
