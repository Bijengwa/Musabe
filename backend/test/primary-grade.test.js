// Primary grading per school (2026-12-09).
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;   // before the db module loads
const PG = require('../src/lib/primary-grade');

test('primary grading: default bands, a changed scale, and bad scales refused', () => {
  assert.deepEqual([80, 75, 70, 55, 45, 10].map((p) => PG.gradeWith(p)), ['A', 'A', 'B', 'C', 'D', 'E']);
  const psle = PG.check({ A: 81, B: 61, C: 41, D: 21 });
  assert.deepEqual([90, 80, 61, 40, 21, 20].map((p) => PG.gradeWith(p, psle)), ['A', 'B', 'B', 'D', 'D', 'E']);
  assert.throws(() => PG.check({ A: 60, B: 61, C: 41, D: 21 }), /higher/);
  assert.throws(() => PG.check({ A: 81, B: 61, C: 41 }), /Grade D/);
});

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const bcrypt = require('bcryptjs');
const { listen, request } = require('./helpers');
let server; let port; const P = {}; let school;
const tag = `g${Date.now().toString(36)}`; const password = `Test-${tag}-9x`;

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `G${tag}`.slice(0, 20), name: `Grade School ${tag}`, short_name: 'GS', receipt_prefix: `G${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  for (const role of ['acad', 'teacher']) {
    const username = `pg_${role}_${tag}`;
    await db('users').insert({ full_name: `Test ${role}`, username, role, school_id: school.id, password_hash: await bcrypt.hash(password, 4), must_change_password: false });
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[role] = (r.headers['set-cookie'] || [])[0]?.split(';')[0];
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('primary grading: the Academic Master changes it; a teacher only reads it', { skip }, async () => {
  let r = await request({ port, method: 'GET', path: '/api/academic/primary-scale', cookie: P.acad });
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.deepEqual(r.json.mins, { A: 75, B: 65, C: 50, D: 40 }); assert.equal(r.json.canEdit, true);
  const mins = { A: 81, B: 61, C: 41, D: 21 };
  assert.equal((await request({ port, method: 'PUT', path: '/api/academic/primary-scale', cookie: P.teacher, body: { mins } })).status, 403);
  assert.equal((await request({ port, method: 'PUT', path: '/api/academic/primary-scale', cookie: P.acad, body: { mins: { ...mins, D: 50 } } })).status, 400);
  r = await request({ port, method: 'PUT', path: '/api/academic/primary-scale', cookie: P.acad, body: { mins } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(await PG.minsOf(school.id), mins);
});
