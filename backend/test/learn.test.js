// Question bank, Head release is covered in academic.test.js, B-SMART preview, practice removal.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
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

test('a practice student with no history can be marked left by the School Admin', { skip }, async () => {
  const [cls] = await db('classes').insert({ school_id: school.id, name: 'PRIMARY FOUR', short_name: 'P 4', level: 'P4', stream: `A${tag}`.slice(0, 20), curriculum: 'new' }).returning('id');
  const [fake] = await db('students').insert({ school_id: school.id, class_id: cls.id, admission_no: `FAKE${tag}`.slice(0, 20), first_name: 'FAKE', last_name: 'PUPIL', full_name: 'FAKE PUPIL', sex: 'M', created_by: P.head.id, updated_by: P.head.id }).returning('id');
  const id = fake.id ?? fake;
  const list = await as('sadmin', 'GET', '/api/bsmart/practice');
  assert.equal(list.status, 200, JSON.stringify(list.json));
  assert.ok(list.json.students.some((s) => s.id === id));
  assert.equal((await as('bursar', 'GET', '/api/bsmart/practice')).status, 403);
  const gone = await as('sadmin', 'POST', '/api/bsmart/practice/leave', { ids: [id], confirm: 'LEAVE' });
  assert.equal(gone.status, 200, JSON.stringify(gone.json));
  assert.equal(gone.json.left, 1);
  assert.equal((await db('students').where({ id }).first()).status, 'left');
});

test('the Head can send an announcement the parent feed is built to show', { skip }, async () => {
  const r = await as('head', 'POST', '/api/learn/announcements', { title: `Meeting ${tag}`, body: 'Parents meeting on Friday.' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const row = await db('parent_notices').where({ school_id: school.id, kind: 'announce' }).orderBy('id', 'desc').first();
  assert.equal(row.title, `Meeting ${tag}`);
  assert.equal(row.student_id, null);
  assert.equal((await as('teacher', 'POST', '/api/learn/announcements', { title: 'No', body: 'Teachers do not announce to every parent.' })).status, 403);
});

// "Students to watch" used to fail (503) because it asked roll calls for a column that does not exist (2026-12-16).
test('Students to watch opens for the Head Master and the Academic Master', { skip }, async () => {
  for (const who of ['head', 'acad']) {
    const r = await as(who, 'GET', '/api/learn/watch');
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(Array.isArray(r.json.low) && Array.isArray(r.json.absent));
  }
});
