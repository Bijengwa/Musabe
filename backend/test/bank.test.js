// Question bank (2026-12-08). Needs TEST_DATABASE_URL (a migrated, seeded TEST database).
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `q${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port; let school;
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `qb${tag}`.slice(0, 20), name: `Bank School ${tag}`, short_name: `QB ${tag}`.slice(0, 60), receipt_prefix: `Q${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  for (const [key, role, sid] of [['acad', 'acad', school.id], ['teacher', 'teacher', school.id], ['teacher2', 'teacher', school.id], ['head', 'head', school.id], ['bursar', 'bursar', school.id]]) {
    const username = `qb_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0] };
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('question bank: teachers write, the Academic Master checks, papers print', { skip }, async () => {
  const [cls] = await db('classes').insert({ school_id: school.id, level: 'P5', name: 'PRIMARY FIVE', short_name: 'P 5', stream: `Q${tag}`.slice(0, 20), curriculum: 'new', created_by: P.acad.id }).returning('*');
  const [sci] = await db('academic_subjects').insert({ school_id: school.id, name: `Science ${tag}`, stage: 'primary', created_by: P.acad.id }).returning('*');
  const [eng] = await db('academic_subjects').insert({ school_id: school.id, name: `English ${tag}`, stage: 'primary', created_by: P.acad.id }).returning('*');
  await db('class_subjects').insert({ class_id: cls.id, subject_id: sci.id, teacher_id: P.teacher.id, created_by: P.acad.id });

  assert.equal((await as('bursar', 'GET', '/api/bank/meta')).status, 403);
  let r = await as('teacher', 'GET', '/api/bank/meta');
  assert.equal(r.status, 200); assert.equal(r.json.subjects.find((s) => s.id === sci.id).canWrite, true); assert.equal(r.json.subjects.find((s) => s.id === eng.id).canWrite, false);

  const mc = { subjectId: sci.id, level: 'P5', topic: 'Plants', kind: 'choice', text: 'Which part of a plant makes food?', options: ['Root', 'Leaf', 'Stem', 'Flower'], answer: 'b', marks: 1, difficulty: 'easy' };
  assert.equal((await as('teacher', 'POST', '/api/bank/questions', { ...mc, subjectId: eng.id })).status, 403, 'only subjects you teach');
  assert.equal((await as('teacher', 'POST', '/api/bank/questions', { ...mc, answer: 'E' })).status, 400, 'answer must be one of the choices');
  assert.equal((await as('teacher', 'POST', '/api/bank/questions', { ...mc, options: ['One'] })).status, 400);
  assert.equal((await as('teacher', 'POST', '/api/bank/questions', { ...mc, marks: 1.555 })).status, 400);
  r = await as('teacher', 'POST', '/api/bank/questions', mc);
  assert.equal(r.status, 201, JSON.stringify(r.json)); assert.equal(r.json.status, 'draft'); const q1 = r.json.id;
  r = await as('teacher', 'POST', '/api/bank/questions', { subjectId: sci.id, level: 'P5', kind: 'long', text: 'Explain how water moves from the roots to the leaves.', answer: 'Roots take water; xylem; transpiration pull.', marks: 6.5, send: true });
  assert.equal(r.json.status, 'waiting'); const q2 = r.json.id;
  r = await as('teacher', 'POST', '/api/bank/questions', { subjectId: sci.id, level: 'P5', kind: 'truefalse', text: 'The sun is a star.', answer: 'true', marks: 1, send: true });
  const q3 = r.json.id;

  // A draft is seen only by its writer and the Academic Master.
  assert.ok(!(await as('teacher2', 'GET', '/api/bank/questions')).json.questions.some((q) => q.id === q1));
  assert.ok((await as('acad', 'GET', '/api/bank/questions')).json.questions.some((q) => q.id === q1));
  assert.equal((await as('teacher2', 'PUT', `/api/bank/questions/${q1}`, { ...mc, text: 'Changed by another' })).status, 403);
  assert.equal((await as('teacher', 'PUT', `/api/bank/questions/${q1}`, { ...mc, text: 'Which part of a green plant makes food?', send: true })).status, 200);

  // Checking
  assert.equal((await as('teacher', 'POST', `/api/bank/questions/${q1}/check`, { approve: true })).status, 403);
  assert.equal((await as('acad', 'POST', `/api/bank/questions/${q1}/check`, { approve: false })).status, 400, 'a return needs a note');
  assert.equal((await as('acad', 'POST', `/api/bank/questions/${q1}/check`, { approve: true })).status, 200);
  assert.equal((await as('acad', 'POST', `/api/bank/questions/${q2}/check`, { approve: true })).status, 200);
  assert.equal((await as('acad', 'POST', `/api/bank/questions/${q3}/check`, { approve: false, note: 'Too easy for P5' })).status, 200);
  assert.equal((await as('teacher', 'PUT', `/api/bank/questions/${q1}`, mc)).status, 403, 'approved: only the Academic Master changes it');
  r = await as('teacher2', 'GET', `/api/bank/questions?subject=${sci.id}`);
  assert.deepEqual(r.json.questions.map((q) => q.id).sort(), [q1, q2].sort(), 'others see approved ones only');
  // The Academic Master's own question is approved at once.
  r = await as('acad', 'POST', '/api/bank/questions', { subjectId: sci.id, level: 'P5', kind: 'fill', text: 'Green plants make food by ______.', answer: 'photosynthesis', marks: 1 });
  assert.equal(r.json.status, 'approved'); const q4 = r.json.id;

  // Papers: approved questions only.
  const paper = { subjectId: sci.id, level: 'P5', title: 'Monthly test March', minutes: 90, instructions: 'Answer all questions.', parts: [{ heading: 'Choose the correct answer', items: [q1] }, { heading: 'Fill in the blanks', items: [q4] }, { heading: '', items: [q2] }] };
  assert.equal((await as('teacher', 'POST', '/api/bank/papers', { ...paper, parts: [{ heading: 'x', items: [q3] }] })).status, 400, 'a returned question');
  assert.equal((await as('teacher', 'POST', '/api/bank/papers', { ...paper, parts: [{ heading: 'x', items: [q1, q1] }] })).status, 400, 'twice');
  r = await as('teacher', 'POST', '/api/bank/papers', paper);
  assert.equal(r.status, 201, JSON.stringify(r.json)); const pid = r.json.id;
  r = await as('teacher', 'GET', `/api/bank/papers/${pid}`);
  assert.equal(r.json.total, 8.5); assert.equal(r.json.parts[2].heading, 'Question 3'); assert.equal(r.json.paper.title, 'MONTHLY TEST MARCH');
  assert.equal((await as('teacher2', 'GET', `/api/bank/papers/${pid}`)).status, 404, 'another teacher\'s paper');
  assert.equal((await as('head', 'GET', `/api/bank/papers/${pid}`)).status, 200);
  r = await as('acad', 'GET', `/api/bank/questions?subject=${sci.id}`);
  assert.equal(r.json.questions.find((q) => q.id === q1).usedIn, 1);
  const html = await request({ port, path: `/api/bank/papers/${pid}/print.html?answers=1`, cookie: P.teacher.cookie, binary: true });
  assert.equal(html.status, 200);

  // Retire, never delete.
  assert.equal((await as('acad', 'POST', `/api/bank/questions/${q3}/retire`, { note: 'Not in the syllabus' })).status, 200);
  assert.ok(!(await as('acad', 'GET', '/api/bank/questions')).json.questions.some((q) => q.id === q3), 'retired ones are hidden');
  await assert.rejects(db('bank_questions').where({ id: q3 }).del(), /never deleted|permission denied/);
  assert.equal((await as('head', 'POST', '/api/bank/questions', mc)).status, 403, 'the Head Master looks only');
});
