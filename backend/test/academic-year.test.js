// Academic year and promotion. Runs as the restricted app account.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

// academic-year.js loads the database client. Set the test URL before that import.
const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const { destination } = require('../src/lib/academic-year');
const { levelsFor } = require('../src/lib/levels');
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `y${Date.now().toString(36)}`;
const password = `Test-${tag}-9x`;
const P = {};
let server, port, school, boys;
const cookie = (r) => (r.headers['set-cookie'] || [])[0]?.split(';')[0];
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `ys${tag}`.slice(0, 20), name: `Year School ${tag}`, short_name: `YS ${tag}`.slice(0, 40), receipt_prefix: `Y${tag.slice(-2)}`.toUpperCase(), levels: 'Nursery & Primary', active: true }).returning('*');
  [boys] = await db('schools').insert({ code: `yb${tag}`.slice(0, 20), name: `Boys ${tag}`, short_name: `YB ${tag}`.slice(0, 40), receipt_prefix: `B${tag.slice(-2)}`.toUpperCase(), levels: 'Form I–IV', active: true }).returning('*');
  const make = [['head', 'head', school.id], ['acad', 'acad', school.id], ['teacher', 'teacher', school.id], ['bursar', 'bursar', school.id]];
  for (const [key, role, sid] of make) {
    const username = `yr_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id ?? u, cookie: cookie(r) };
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('academic year is per school, and promotion is applied only when the Head closes the year', { skip }, async () => {
  const rows = await db('academic_years').where({ school_id: school.id });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'current');
  const cal = await as('head', 'GET', '/api/calendar');
  assert.equal(cal.status, 200, JSON.stringify(cal.json));
  assert.equal(cal.json.year, rows[0].year);
  const made = await as('head', 'POST', '/api/academic-years', { year: rows[0].year + 1 });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  assert.equal((await as('bursar', 'POST', '/api/academic-years', { year: 2099 })).status, 403);
  const cur = await as('head', 'POST', `/api/academic-years/${made.json.id}/current`, {});
  assert.equal(cur.status, 200);
  const switched = await db('academic_years').where({ school_id: school.id, status: 'current' });
  assert.equal(switched.length, 1);
  assert.equal(switched[0].year, rows[0].year + 1);
  // put the original year back so promotion closes a known year
  await as('head', 'POST', `/api/academic-years/${rows[0].id}/current`, {});
  const pre = levelsFor('pre');
  const classes = [
    { level: 'P1', stream: 'A' },
    { level: 'P2', stream: 'A' },
    { level: 'P7', stream: '' },
  ];
  assert.equal(destination(pre, classes.map((c, i) => ({ ...c, id: i + 1, active: true })), classes[0]).decision, 'promote');
  assert.equal(destination(pre, classes.map((c, i) => ({ ...c, id: i + 1, active: true })), { level: 'P7', stream: '' }).decision, 'graduate');
  const sec = levelsFor('boys');
  const forms = [{ level: 'F1', stream: 'A', id: 1, active: true }, { level: 'F4', stream: 'A', id: 2, active: true }];
  assert.equal(destination(sec, forms, forms[1]).decision, 'graduate');
  forms.push({ level: 'F5', stream: 'A', id: 3, active: true }, { level: 'F6', stream: 'A', id: 4, active: true });
  assert.equal(destination(sec, forms, { level: 'F4', stream: 'A' }).toClassId, 3);
  assert.equal(destination(sec, forms, { level: 'F6', stream: 'A' }).decision, 'graduate');

  const [p1] = await db('classes').insert({ school_id: school.id, name: 'PRIMARY ONE', short_name: 'P 1', level: 'P1', stream: `A${tag}`.slice(0, 12), curriculum: 'new', class_teacher_id: P.teacher.id }).returning('*');
  const [p2] = await db('classes').insert({ school_id: school.id, name: 'PRIMARY TWO', short_name: 'P 2', level: 'P2', stream: p1.stream, curriculum: 'new' }).returning('*');
  const [pupil] = await db('students').insert({ school_id: school.id, class_id: p1.id, admission_no: `P${tag}`.slice(0, 20), first_name: 'ALIA', last_name: 'YEAR', full_name: 'ALIA YEAR', sex: 'F', created_by: P.head.id, updated_by: P.head.id }).returning('*');
  const view = await as('teacher', 'GET', '/api/academic-years/promotion');
  assert.equal(view.status, 200, JSON.stringify(view.json));
  const row = view.json.classes.find((c) => c.id === p1.id);
  assert.equal(row.lines[0].decision, 'promote');
  assert.equal(row.lines[0].toClassId, p2.id);
  const save = await as('teacher', 'POST', `/api/academic-years/promotion/${p1.id}`, { lines: row.lines.map((l) => ({ studentId: l.studentId, decision: l.decision, toClassId: l.toClassId })) });
  assert.equal(save.status, 200, JSON.stringify(save.json));
  assert.equal((await as('teacher', 'POST', `/api/academic-years/promotion/${p1.id}/check`, {})).status, 403);
  assert.equal((await as('acad', 'POST', `/api/academic-years/promotion/${p1.id}/check`, {})).status, 200);
  assert.equal((await as('acad', 'POST', `/api/academic-years/promotion/${p1.id}/approve`, {})).status, 403);
  assert.equal((await as('head', 'POST', `/api/academic-years/promotion/${p1.id}/approve`, {})).status, 200);
  const current = await db('academic_years').where({ school_id: school.id, status: 'current' }).first();
  const preview = await as('head', 'GET', '/api/academic-years/close-preview');
  assert.equal(preview.json.ready, true, JSON.stringify(preview.json));
  const closed = await as('head', 'POST', '/api/academic-years/close', { confirm: 'CLOSE' });
  assert.equal(closed.status, 200, JSON.stringify(closed.json));
  assert.equal((await db('students').where({ id: pupil.id }).first()).class_id, p2.id);
  const hist = await db('student_enrolments').where({ student_id: pupil.id }).first();
  assert.equal(hist.result, 'promoted');
  assert.equal(hist.class_id, p1.id);
  const after = await db('academic_years').where({ school_id: school.id, status: 'current' }).first();
  assert.equal(after.year, current.year + 1);
});
