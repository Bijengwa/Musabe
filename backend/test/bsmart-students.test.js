// B-SMART Student details: the Bursar uploads, the Accountant approves, the pupils are registered with their parent's phone.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const ExcelJS = require('exceljs');
const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `b${Date.now().toString(36)}`;
const password = `Test-${tag}-9x`;
const P = {};
let server, port, school;
const cookie = (r) => (r.headers['set-cookie'] || [])[0]?.split(';')[0];

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  school = await db('schools').where({ code: 'pre' }).first();
  for (const role of ['bursar', 'acc']) {
    const username = `${role}_${tag}`;
    const [u] = await db('users').insert({ full_name: `Test ${role} ${tag}`, username, role, school_id: role === 'acc' ? null : school.id,
      password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[role] = { id: u.id, cookie: cookie(r) };
  }
  if (!await db('classes').where({ school_id: school.id, level: 'P3' }).whereNull('stream').first()) {
    await db('classes').insert({ school_id: school.id, level: 'P3', name: 'PRIMARY THREE', short_name: 'P3', curriculum: 'new', created_by: P.bursar.id });
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('B-SMART pupils are registered with the parent as guardian, then compare as the same', { skip }, async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Report');
  ws.addRow(['Admission No.', 'Student Name', 'Class', 'Stream Combination', 'Academic Year', 'Parent', 'Parent Mobile', 'Gender']);
  ws.addRow([`${tag}-1`, 'ASHA JUMA KOMBO', 'PRIMARY THREE', 'BLUE', '2026-2027', 'JUMA KOMBO', '0712345678', 'Female']);
  ws.addRow([`${tag}-2`, 'BARAKA ALLY SAID', 'PRIMARY THREE', 'PINK', '2026-2027', 'ALLY SAID', '0755000111', 'Male']);
  const body = Buffer.from(await wb.xlsx.writeBuffer());
  let r = await request({ port, method: 'POST', path: `/api/bsmart/files?school=${school.id}&year=2027`, rawBody: body, cookie: P.bursar.cookie });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const id = r.json.id ?? r.json.file?.id;
  r = await request({ port, method: 'POST', path: `/api/bsmart/files/${id}/approve`, cookie: P.acc.cookie });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const pupils = await db('students').where({ school_id: school.id }).whereIn('admission_no', [`${tag}-1`, `${tag}-2`]).orderBy('admission_no');
  assert.equal(pupils.length, 2, JSON.stringify(r.json));
  const guardians = await db('student_guardians').whereIn('student_id', pupils.map((s) => s.id)).orderBy('student_id');
  assert.deepEqual(guardians.map((g) => g.phone), ['0712345678', '0755000111']);
  r = await request({ port, method: 'GET', path: `/api/bsmart/files/${id}/compare`, cookie: P.acc.cookie });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.same, 2, JSON.stringify(r.json.differ));
});
