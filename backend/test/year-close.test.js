// Closing the school year: promoted pupils move up, repeaters stay, the next year opens (2026-12-08).
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `y${Date.now().toString(36)}`;
const password = `Test-${tag}-9x`;
const P = {};
let server, port, school;
const cookie = (r) => (r.headers['set-cookie'] || [])[0]?.split(';')[0];
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: tag, name: `Year test ${tag}`, short_name: tag, receipt_prefix: tag.slice(-4) }).returning('*');
  for (const role of ['head', 'acad']) {
    const username = `${role}_${tag}`;
    const [u] = await db('users').insert({ full_name: `Test ${role} ${tag}`, username, role, school_id: school.id,
      password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[role] = { id: u.id, cookie: cookie(r) };
  }
});
test.after(async () => {
  if (!URL) return;
  await db('schools').where({ id: school.id }).update({ active: false });
  server.close(); await db.destroy();
});

test('The Head Master closes the year: pupils move up or repeat, and the planned year opens', { skip }, async () => {
  const klass = async (level) => (await db('classes').insert({ school_id: school.id, level, name: level, short_name: level, created_by: P.acad.id }).returning('*'))[0];
  const f1 = await klass('F1'); const f2 = await klass('F2');
  const pupil = async (n) => (await db('students').insert({ school_id: school.id, class_id: f1.id, admission_no: `${tag}-${n}`, first_name: 'PUPIL', last_name: `${tag}${n}`, full_name: `PUPIL ${n} ${tag}`, sex: 'M', status: 'active', created_by: P.acad.id }).returning('*'))[0];
  const a = await pupil(1); const b = await pupil(2);
  await db('academic_years').where({ school_id: school.id, status: 'current' }).update({ status: 'planned' });
  await db('academic_years').insert([{ school_id: school.id, year: 2090, status: 'current', opened_by: P.head.id }, { school_id: school.id, year: 2091, status: 'planned', opened_by: P.head.id }]);
  let r = await as('acad', 'PUT', '/api/years/2090/decisions', { decisions: [{ studentId: a.id, decision: 'promote' }, { studentId: b.id, decision: 'repeat' }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await as('head', 'POST', '/api/years/2090/close', {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.promote, 1);
  assert.equal((await db('students').where({ id: a.id }).first()).class_id, f2.id);
  assert.equal((await db('students').where({ id: b.id }).first()).class_id, f1.id);
  const years = await db('academic_years').where({ school_id: school.id }).whereIn('year', [2090, 2091]).orderBy('year').pluck('status');
  assert.deepEqual(years, ['closed', 'current']);
});

// A pupil marked "promote" in the last class the school runs graduates, and is counted once (2026-12-16).
test('Form Four marked promote in a school with no Form Five is counted as graduated, not also as promoted', { skip }, async () => {
  const [f4] = await db('classes').insert({ school_id: school.id, level: 'F4', name: 'F4', short_name: 'F4', created_by: P.acad.id }).returning('*');
  const [c] = await db('students').insert({ school_id: school.id, class_id: f4.id, admission_no: `${tag}-9`, first_name: 'PUPIL', last_name: `${tag}9`, full_name: `PUPIL 9 ${tag}`, sex: 'M', status: 'active', created_by: P.acad.id }).returning('*');
  await db('academic_years').insert({ school_id: school.id, year: 2092, status: 'planned', opened_by: P.head.id });
  const ids = await db('students').where({ school_id: school.id, status: 'active' }).pluck('id');
  let r = await as('acad', 'PUT', '/api/years/2091/decisions', { decisions: ids.map((id) => ({ studentId: id, decision: id === c.id ? 'promote' : 'repeat' })) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await as('head', 'POST', '/api/years/2091/close', {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.graduate, 1);
  assert.equal(r.json.promote, 0);
  assert.equal(r.json.promote + r.json.repeat + r.json.graduate, ids.length);
});
