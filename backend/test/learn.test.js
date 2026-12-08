// Question bank, Head release is covered in academic.test.js, B-SMART preview, practice removal.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

// Set the database before any app module. bsmart pulls in the database client,
// and that client reads DATABASE_URL once, the first time it is loaded.
const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const { mapRows } = require('../src/lib/bsmart');
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `l${Date.now().toString(36)}`;
const password = `Test-${tag}-9x`;
const P = {};
let server, port, school, topic, item;
const cookie = (r) => (r.headers['set-cookie'] || [])[0]?.split(';')[0];
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `ls${tag}`.slice(0, 20), name: `Learn ${tag}`, short_name: `L ${tag}`.slice(0, 40), receipt_prefix: `L${tag.slice(-2)}`.toUpperCase(), active: true }).returning('*');
  const make = [['acad', 'acad', school.id], ['teacher', 'teacher', school.id], ['head', 'head', school.id], ['bursar', 'bursar', school.id], ['sadmin', 'sadmin', school.id]];
  for (const [key, role, sid] of make) {
    const username = `ln_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: cookie(r) };
  }
  topic = await db('syllabus_topics').where({ level: 'P3' }).first();
  if (topic) item = await db('syllabus_items').where({ topic_id: topic.id }).first();
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('a question must be tagged to a syllabus topic, and may have more than one', { skip }, async () => {
  assert.ok(topic, 'syllabus topics are loaded');
  assert.equal((await as('teacher', 'POST', '/api/learn/questions', { level: 'P3', subject: 'Maths', stem: 'What is two plus two?' })).status, 400);
  const one = await as('teacher', 'POST', '/api/learn/questions', { level: 'P3', subject: 'Maths', stem: `What is two plus two? ${tag}`, topics: [{ topicId: topic.id, itemId: item?.id || null }] });
  assert.equal(one.status, 201, JSON.stringify(one.json));
  const topic2 = await db('syllabus_topics').where({ level: 'P3' }).whereNot({ id: topic.id }).first();
  if (topic2) {
    const two = await as('acad', 'POST', '/api/learn/questions', { level: 'P3', subject: 'Maths', stem: `A longer question ${tag}`, topics: [{ topicId: topic.id }, { topicId: topic2.id }] });
    assert.equal(two.status, 201, JSON.stringify(two.json));
    const list = await as('head', 'GET', '/api/learn/questions');
    const saved = list.json.questions.find((q) => q.id === two.json.id);
    assert.equal(saved.topics.length, 2);
  }
  assert.equal((await as('bursar', 'POST', '/api/learn/questions', { level: 'P3', subject: 'Maths', stem: 'No', topics: [{ topicId: topic.id }] })).status, 403);
});

test('B-SMART columns map, and a practice student with no history can be removed', { skip }, async () => {
  const mapped = mapRows([
    { row: 1, cells: ['Adm No', 'Student name', 'Sex', 'Class', 'Parent phone', 'Amount', 'Payment date'] },
    { row: 2, cells: [`B${tag}`, 'Asha Juma', 'F', 'P 4', '0754111222', '50000', '2026-01-15'] },
  ]);
  assert.equal(mapped.errors.length, 0);
  assert.equal(mapped.students[0].admissionNo, `B${tag}`.toUpperCase());
  assert.equal(mapped.students[0].sex, 'F');
  assert.equal(mapped.students[0].payments[0].amount, 50000);
  const [cls] = await db('classes').insert({ school_id: school.id, name: 'PRIMARY FOUR', short_name: 'P 4', level: 'P4', stream: 'A', curriculum: 'new' }).returning('id');
  const [fake] = await db('students').insert({ school_id: school.id, class_id: cls.id, admission_no: `FAKE${tag}`.slice(0, 20), first_name: 'FAKE', last_name: 'PUPIL', full_name: 'FAKE PUPIL', sex: 'M', created_by: P.head.id, updated_by: P.head.id }).returning('id');
  const list = await as('sadmin', 'GET', '/api/bsmart/practice');
  assert.equal(list.status, 200, JSON.stringify(list.json));
  assert.ok(list.json.students.some((s) => s.id === (fake.id ?? fake)));
  const gone = await as('sadmin', 'POST', '/api/bsmart/practice/remove', { ids: [fake.id ?? fake], confirm: 'REMOVE' });
  assert.equal(gone.status, 200, JSON.stringify(gone.json));
  assert.equal(gone.json.removed, 1, JSON.stringify(gone.json));
  assert.equal((await db('students').where({ id: fake.id ?? fake }).first()).status, 'left');
});

test('the Head can send an announcement the parent feed is built to show', { skip }, async () => {
  const r = await as('head', 'POST', '/api/learn/announcements', { title: `Meeting ${tag}`, body: 'Parents meeting on Friday.' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const row = await db('parent_notices').where({ school_id: school.id, kind: 'announce' }).orderBy('id', 'desc').first();
  assert.equal(row.title, `Meeting ${tag}`);
  assert.equal(row.student_id, null);
  assert.equal((await as('teacher', 'POST', '/api/learn/announcements', { title: 'No', body: 'Teachers do not announce to every parent.' })).status, 403);
});
