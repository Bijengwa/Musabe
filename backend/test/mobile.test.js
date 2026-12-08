// Staff mobile app sign-in (2026-12-09): a token instead of a cookie, then the same routes and rules as the web.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `m${Date.now().toString(36)}`; const password = `Test-${tag}-9x`;
let server; let port; let school;
const bearer = (t) => ({ Authorization: `Bearer ${t}` });

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `M${tag}`.slice(0, 20), name: `Mobile School ${tag}`, short_name: 'MS', receipt_prefix: `M${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  for (const [u, temp] of [['teacher', false], ['newbie', true]]) {
    await db('users').insert({ full_name: `Test ${u}`, username: `mob_${u}_${tag}`, role: 'teacher', school_id: school.id, password_hash: await bcrypt.hash(password, 4), must_change_password: temp });
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('staff mobile: sign in for a token, use the normal routes, sign out', { skip }, async () => {
  assert.equal((await request({ port, method: 'POST', path: '/api/mobile/login', body: { username: `mob_teacher_${tag}`, password: 'wrong' } })).status, 401);
  assert.equal((await request({ port, method: 'POST', path: '/api/mobile/login', body: { username: `mob_newbie_${tag}`, password } })).status, 403, 'temporary password: web first');
  const r = await request({ port, method: 'POST', path: '/api/mobile/login', body: { username: `mob_teacher_${tag}`, password } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.token, /^[a-f0-9]{64}$/);
  assert.equal(r.headers['set-cookie'], undefined, 'no cookie');
  let me = await request({ port, method: 'GET', path: '/api/auth/me', headers: bearer(r.json.token) });
  assert.equal(me.status, 200); assert.equal(me.json.user.username, `mob_teacher_${tag}`);
  assert.equal((await request({ port, method: 'GET', path: '/api/auth/me', headers: bearer('f'.repeat(64)) })).status, 401);
  assert.equal((await request({ port, method: 'GET', path: '/api/payroll/runs', headers: bearer(r.json.token) })).status, 403, 'role rules as on the web');
  assert.equal((await request({ port, method: 'POST', path: '/api/mobile/logout', headers: bearer(r.json.token) })).status, 200);
  me = await request({ port, method: 'GET', path: '/api/auth/me', headers: bearer(r.json.token) });
  assert.equal(me.status, 401);
});
