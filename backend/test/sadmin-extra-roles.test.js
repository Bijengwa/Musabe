// A School Admin cannot take over a colleague who also holds an administration role (security audit, 2026-12-18).
// Before the fix, a School Admin could reset the password of a teacher who was also Accountant or Super Admin, get the
// temporary password, sign in as that person and use the extra role.
// Runs only when TEST_DATABASE_URL points to a TEST database that is migrated and seeded. Never point it at real data.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;

const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `x${Date.now().toString(36)}`;
const password = `Test-${tag}-9x`;
const P = {};
let server, port, school;
const cookie = (r) => (r.headers['set-cookie'] || [])[0]?.split(';')[0];
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  school = await db('schools').where({ code: 'pre' }).first();
  const make = [['sadmin', 'sadmin', school.id], ['super', 'super', null], ['plain', 'teacher', school.id], ['acc', 'teacher', school.id], ['boss', 'teacher', school.id]];
  for (const [key, role, schoolId] of make) {
    const username = `${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: schoolId,
      password_hash: await bcrypt.hash(password, 4), must_change_password: false, phone: '0712000000' }).returning('id');
    P[key] = { id: u.id, username };
  }
  for (const key of ['sadmin', 'super']) {
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username: P[key].username, password } });
    P[key].cookie = cookie(r);
  }
  // The Super Admin gives two of the teachers an administration role as an extra role.
  assert.equal((await as('super', 'POST', `/api/users/${P.acc.id}/roles`, { role: 'acc' })).status, 201);
  assert.equal((await as('super', 'POST', `/api/users/${P.boss.id}/roles`, { role: 'super' })).status, 201);
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('School Admin still resets the password of a plain teacher of the school', { skip }, async () => {
  const r = await as('sadmin', 'POST', `/api/users/${P.plain.id}/reset-password`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.tempPassword);
});

test('School Admin cannot reset, edit, switch off or change the roles of a teacher who is also Accountant or Super Admin', { skip }, async () => {
  for (const key of ['acc', 'boss']) {
    const before = await db('users').where({ id: P[key].id }).first('password_hash', 'phone', 'active');
    let r = await as('sadmin', 'POST', `/api/users/${P[key].id}/reset-password`, {});
    assert.equal(r.status, 403, `reset for ${key}: ${JSON.stringify(r.json)}`);
    assert.equal(r.json.tempPassword, undefined);
    assert.equal((await as('sadmin', 'PATCH', `/api/users/${P[key].id}`, { phone: '0712999999' })).status, 403, `edit ${key}`);
    assert.equal((await as('sadmin', 'PATCH', `/api/users/${P[key].id}`, { active: false })).status, 403, `switch off ${key}`);
    assert.equal((await as('sadmin', 'POST', `/api/users/${P[key].id}/roles`, { role: 'librarian' })).status, 403, `add role to ${key}`);
    const after = await db('users').where({ id: P[key].id }).first('password_hash', 'phone', 'active');
    assert.deepEqual(after, before, `${key} unchanged`);
  }
});

test('The staff list tells the School Admin that such an account cannot be changed', { skip }, async () => {
  const users = (await as('sadmin', 'GET', '/api/users')).json.users;
  assert.equal(users.find((u) => u.id === P.plain.id).canManage, true);
  assert.equal(users.find((u) => u.id === P.acc.id).canManage, false);
  assert.equal(users.find((u) => u.id === P.boss.id).canManage, false);
});

test('The Super Admin still resets the password of a teacher with an extra administration role', { skip }, async () => {
  const r = await as('super', 'POST', `/api/users/${P.acc.id}/reset-password`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
});
