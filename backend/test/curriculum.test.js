// 2027 curriculum: last classes, subject names, periods, grading and the settings that stay editable.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const {
  PRIMARY_PERIODS, periodsFor, terminalOf, levelsForYear, primaryBand, ssnaResult, bestSeven, cardTotals, allocationWarnings,
} = require('../src/lib/curriculum');

test('periods, last classes and NECTA bands do not depend on the computer date', () => {
  const week = (level) => { const p = PRIMARY_PERIODS[level]; return p.KISW + p.ENG + p.MATHS + p.SCIE + p.GEO + p.HIST + p['A&S'] + p.RE + p.FRENCH + p.LIB; };
  assert.equal(week('P5'), 40);
  assert.equal(week('P3'), 40);
  assert.equal(periodsFor('P6', 'SCIE'), 5);
  assert.equal(periodsFor('F1', 'BST'), 2);
  assert.equal(periodsFor('F3', 'BST'), 4);
  assert.equal(terminalOf('pre', 2026, 'P6'), null);
  assert.equal(terminalOf('pre', 2027, 'P6').level, 'P6');
  assert.equal(terminalOf('pre', 2027, 'P7').level, 'P7');
  assert.equal(levelsForYear('pre', 2028).some((l) => l.key === 'P7'), false);
  assert.equal(levelsForYear('pre', 2027).some((l) => l.key === 'P7'), true);
  assert.equal(levelsForYear('boys', 2028).some((l) => l.key === 'F4'), true);
  assert.equal(primaryBand(41), 'A');
  assert.equal(primaryBand(10), 'E');
  const ssna = ssnaResult([
    { code: 'KISW', score: 40 }, { code: 'ENG', score: 30 }, { code: 'MATHS', score: 50 }, { code: 'SCIE', score: 20 },
    { code: 'HIST', score: 10 }, { code: 'GEO', score: 40 }, { code: 'A&S', score: 20 }, { code: 'FRENCH', score: 45 },
  ], { languageCounts: true, language: 'FRENCH' });
  assert.equal(ssna.papers, 7);
  assert.equal(ssna.best.length, 6);
  assert.equal(ssna.best.includes('HIST'), false);
  assert.equal(ssnaResult([{ code: 'FRENCH', score: 50 }, { code: 'KISW', score: 40 }], { languageCounts: false, language: 'FRENCH' }).papers, 1);
  const div = bestSeven([
    { code: 'A', score: 80 }, { code: 'B', score: 70 }, { code: 'C', score: 50 }, { code: 'D', score: 40 },
    { code: 'E', score: 20 }, { code: 'F', score: 76 }, { code: 'G', score: 66 },
  ], { divisionZero: true });
  assert.equal(div.points, 1 + 2 + 3 + 4 + 5 + 1 + 2);
  assert.equal(div.division, 'II');
  assert.equal(bestSeven(Array.from({ length: 7 }, (_, i) => ({ code: String(i), score: 20 })), { divisionZero: false }).division, null);
  assert.equal(cardTotals([{ total: 40, percent: 80, counted: true }, { total: 10, percent: 20, counted: false }]).total, 40);
  assert.deepEqual(allocationWarnings([{ classId: 1, subjectId: 9 }], [{ id: 9, name: 'English', periodsPerWeek: 6 }]), [{ classId: 1, subjectId: 9, name: 'English', wanted: 6, placed: 1 }]);
});

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { ensureSchoolSubjects } = URL ? require('../src/lib/subjects') : {};
const { listen, request } = require('./helpers');

const tag = `c${Date.now().toString(36)}`;
const password = `Test-${tag}-9x`;
const P = {};
let server, port, school;
const cookie = (r) => (r.headers['set-cookie'] || [])[0]?.split(';')[0];
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `pc${tag}`.slice(0, 20), name: `Curr ${tag}`, short_name: `C ${tag}`.slice(0, 40), receipt_prefix: `C${tag.slice(-2)}`.toUpperCase(), levels: 'Nursery & Primary', active: true }).returning('*');
  for (const [key, role] of [['head', 'head'], ['acad', 'acad']]) {
    const username = `cu_${key}_${tag}`.toLowerCase();
    await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: school.id, password_hash: await bcrypt.hash(password, 4), must_change_password: false });
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { cookie: cookie(r) };
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('closing 2027 graduates Standard Six and Standard Seven, and 2028 does not open Standard Seven', { skip }, async () => {
  // Schools are seeded after migrations, so the built-in subjects are written here.
  // Opening a class does the same thing. Another test must not have to run first.
  for (const code of ['pre', 'boys']) {
    const row = await db('schools').where({ code }).first('id');
    await ensureSchoolSubjects(db, row.id, code);
  }
  const pre = await db('schools').where({ code: 'pre' }).first('id');
  const hist = await db('academic_subjects').where({ school_id: pre.id, level: 'P6', short_name: 'HIST' }).first();
  const arts = await db('academic_subjects').where({ school_id: pre.id, level: 'P6', short_name: 'A&S' }).first();
  const lower = await db('academic_subjects').where({ school_id: pre.id, level: 'P1', short_name: 'C.A.S' }).first();
  const ict = await db('academic_subjects').where({ school_id: pre.id, level: 'P6', short_name: 'ICT' }).first();
  assert.equal(hist.name, 'Historia ya Tanzania na Maadili');
  assert.equal(hist.periods_per_week, 5);
  assert.equal(arts.name, 'Arts and Sports');
  assert.equal(lower.name, 'Culture, Arts and Sports');
  assert.equal(ict.counts_in_total, false);
  assert.equal(ict.national_exam, false);
  const boys = await db('schools').where({ code: 'boys' }).first('id');
  const maths = await db('academic_subjects').where({ school_id: boys.id, level: 'F1', short_name: 'MATHS' }).first();
  assert.equal(maths.periods_per_week, 5);
  const book = await db('syllabi').where({ ref: 'SEC-MATHS' }).first();
  assert.match(book.note, /not loaded yet/);
  const gap = await db('syllabus_topics as t').join('syllabi as s', 's.id', 't.syllabus_id').where({ 's.ref': 'HIST', 't.level': 'P6', 't.no': '4.2' }).first('t.gap_note', 't.periods');
  assert.equal(gap.periods, null);
  assert.match(gap.gap_note, /blank/);
  const arabic = await db('syllabus_topics as t').join('syllabi as s', 's.id', 't.syllabus_id').where({ 's.ref': 'ARA', 't.level': 'P6', 't.no': '2.3' }).first('t.text');
  assert.match(arabic.text, /mwitiko sahihi/);
  const term = await db('school_terms').where({ school_id: pre.id, year: 2027, term: 1 }).first();
  assert.equal(term.verified, false);
  assert.match(term.source_note, /Ministry circular/);

  const current = await db('academic_years').where({ school_id: school.id, status: 'current' }).first();
  await db('academic_years').where({ id: current.id }).update({ year: 2027 });
  const [p6] = await db('classes').insert({ school_id: school.id, name: 'PRIMARY SIX', short_name: 'P 6', level: 'P6', stream: `A${tag}`.slice(0, 12), curriculum: 'new' }).returning('*');
  await db('classes').insert({ school_id: school.id, name: 'PRIMARY SEVEN', short_name: 'P 7', level: 'P7', stream: p6.stream, curriculum: 'old' });
  const [pupil] = await db('students').insert({ school_id: school.id, class_id: p6.id, admission_no: `S${tag}`.slice(0, 20), first_name: 'SAID', last_name: 'YEAR', full_name: 'SAID YEAR', sex: 'M' }).returning('*');
  const view = await as('head', 'GET', '/api/academic-years/promotion');
  assert.equal(view.status, 200, JSON.stringify(view.json));
  assert.match(view.json.transition.join(' '), /Standard Six/);
  assert.match(view.json.transition.join(' '), /Standard Seven/);
  const line = view.json.classes.find((c) => c.id === p6.id).lines[0];
  assert.equal(line.decision, 'graduate');
  const saved = await as('acad', 'POST', `/api/academic-years/promotion/${p6.id}`, { lines: [{ studentId: pupil.id, decision: 'promote', toClassId: p6.id }] });
  assert.equal(saved.status, 400);

  await db('academic_years').where({ id: current.id }).update({ year: 2028 });
  const blocked = await as('acad', 'POST', '/api/students/classes', { level: 'P7', streams: ['Z'] });
  assert.equal(blocked.status, 400, JSON.stringify(blocked.json));
  assert.match(blocked.json.error, /Standard Seven/);

  const lang = await as('acad', 'PUT', `/api/curriculum/students/${pupil.id}/language`, { language: 'french' });
  assert.equal(lang.status, 200, JSON.stringify(lang.json));
  const mark = await as('acad', 'POST', '/api/curriculum/assessment', { studentId: pupil.id, year: 2027, component: 'ssna', score: 40, maxScore: 50 });
  assert.equal(mark.status, 200, JSON.stringify(mark.json));
  const grade = await as('acad', 'POST', '/api/curriculum/band', { score: 41 });
  assert.equal(grade.json.grade, 'A');
});
