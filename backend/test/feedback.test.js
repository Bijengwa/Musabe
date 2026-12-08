// Suggestions: any signed-in person can send one. Only the Super Admin can list, filter,
// change the status, and download the PDF. Never point TEST_DATABASE_URL at musabe_db.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
function databaseName(url) {
  try { return decodeURIComponent(new URL(url).pathname.replace(/^\//, '')); }
  catch { return ''; }
}
if (URL && databaseName(URL) === 'musabe_db') {
  throw new Error('Refusing to run tests against a database named musabe_db.');
}
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;

const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const sms = require('../src/lib/sms');
const { listen, request } = require('./helpers');

const tag = `fb${Date.now().toString(36)}`;
const password = `Test-${tag}-9x`;
const phone = `07${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const P = {};
let server, port, schoolId, lastCode;
const realSend = sms.send;
const cookie = (r) => (r.headers['set-cookie'] || [])[0]?.split(';')[0];
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });
const parentCall = (method, path, body, lang = 'sw') => request({
  port, method, path, body, headers: { 'X-Lang': lang, Authorization: `Bearer ${P.parent}` },
});

test.before(async () => {
  if (!URL) return;
  sms.send = async (_to, text) => { lastCode = /(\d{6})/.exec(text)[1]; return true; };
  ({ server, port } = await listen(app));
  const school = await db('schools').where({ code: 'pre' }).first();
  assert.ok(school, 'seeded school pre');
  schoolId = school.id;
  const other = await db('schools').where({ code: 'boys' }).first();
  for (const [key, role, sid] of [['super', 'super', null], ['teacher', 'teacher', schoolId], ['director', 'director', null]]) {
    const username = `${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({
      full_name: `Test ${key} ${tag}`, username, role, school_id: sid,
      password_hash: await bcrypt.hash(password, 4), must_change_password: false,
    }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    P[key] = { id: u.id, cookie: cookie(r) };
  }
  const studentId = (await db('students').insert({
    school_id: schoolId, admission_no: `FB-${tag}`, first_name: 'AMANI', last_name: 'FEED',
    full_name: 'AMANI FEED', sex: 'F',
  }).returning('id'))[0].id;
  await db('student_guardians').insert({
    student_id: studentId, school_id: schoolId, full_name: 'ASHA FEED', phone, relationship: 'mother', created_by: P.teacher.id,
  });
  // A second school on the same parent, so a school they do not attend can be refused.
  const boyId = (await db('students').insert({
    school_id: other.id, admission_no: `FB2-${tag}`, first_name: 'BARAKA', last_name: 'FEED',
    full_name: 'BARAKA FEED', sex: 'M',
  }).returning('id'))[0].id;
  await db('student_guardians').insert({
    student_id: boyId, school_id: other.id, full_name: 'ASHA FEED', phone, relationship: 'mother', created_by: P.teacher.id,
  });
  const start = await request({ port, method: 'POST', path: '/api/parent/auth/start', body: { phone }, headers: { 'X-Lang': 'en' } });
  assert.equal(start.status, 200, JSON.stringify(start.json));
  const verify = await request({ port, method: 'POST', path: '/api/parent/auth/verify', body: { phone, code: lastCode, device: 'test' }, headers: { 'X-Lang': 'en' } });
  assert.equal(verify.status, 200, JSON.stringify(verify.json));
  P.parent = verify.json.token;
  P.otherSchool = other.id;
});
test.after(async () => { sms.send = realSend; if (server) server.close(); if (db) await db.destroy(); });

test('signed-in staff and parents can send a suggestion; strangers cannot', { skip }, async () => {
  assert.equal((await request({ port, method: 'POST', path: '/api/feedback', body: { title: 'Hello there', description: 'Please add this thing', app: 'staff-web' } })).status, 401);
  assert.equal((await request({ port, method: 'POST', path: '/api/parent/feedback', body: { title: 'Hello there', description: 'Please add this thing' } })).status, 401);
  const bad = await as('teacher', 'POST', '/api/feedback', { title: 'Hi', description: 'too short', app: 'staff-web' });
  assert.equal(bad.status, 400);
  const badApp = await as('teacher', 'POST', '/api/feedback', { title: 'A real title', description: 'Please change this screen soon', app: 'parents' });
  assert.equal(badApp.status, 400);
  const badCat = await as('teacher', 'POST', '/api/feedback', { title: 'A real title', description: 'Please change this screen soon', app: 'staff-web', category: 'other' });
  assert.equal(badCat.status, 400);

  const sent = await as('teacher', 'POST', '/api/feedback', {
    title: `Show next week timetable ${tag}`, description: 'Teachers should see next week on My teaching before Monday.',
    category: 'feature', priority: 'high', app: 'staff-web', screen: 'My teaching · /teaching',
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  const row = await db('feedback').where({ id: sent.json.id }).first();
  assert.equal(row.submitter_role, 'teacher');
  assert.equal(row.school_id, schoolId);
  assert.equal(row.app, 'staff-web');
  assert.equal(row.status, 'new');
  assert.equal(row.category, 'feature');
  assert.equal(row.priority, 'high');
  assert.equal(row.user_id, P.teacher.id);
  assert.ok(row.created_at);

  const parentSent = await parentCall('POST', '/api/parent/feedback', {
    title: `Parent only idea ${tag}`, description: 'Please show the fee balance on the home screen.',
    category: 'change', app: 'staff-web', screen: '/home', schoolId: schoolId,
  });
  assert.equal(parentSent.status, 200, JSON.stringify(parentSent.json));
  const p = await db('feedback').where({ id: parentSent.json.id }).first();
  assert.equal(p.submitter_role, 'parent');
  assert.equal(p.app, 'parents', 'the parents app is recorded even if the body says otherwise');
  assert.equal(p.school_id, schoolId);
  assert.equal(p.submitter_name, 'ASHA FEED');
  assert.equal((await parentCall('POST', '/api/parent/feedback', {
    title: 'Wrong school idea', description: 'This school is not one of mine at all.', schoolId: 999999,
  })).status, 400);

  P.teacherItem = sent.json.id;
  P.parentItem = parentSent.json.id;
});

test('only the Super Admin can list, filter and change status', { skip }, async () => {
  assert.equal((await request({ port, path: '/api/feedback' })).status, 401);
  assert.equal((await as('teacher', 'GET', '/api/feedback')).status, 403);
  assert.equal((await as('director', 'GET', '/api/feedback')).status, 403);
  assert.equal((await parentCall('GET', '/api/feedback')).status, 401);
  assert.equal((await as('teacher', 'PATCH', `/api/feedback/${P.teacherItem}`, { status: 'planned' })).status, 403);
  assert.equal((await as('director', 'GET', '/api/feedback/export.pdf')).status, 403);

  const all = await as('super', 'GET', '/api/feedback');
  assert.equal(all.status, 200);
  const mine = all.json.items.filter((i) => i.id === P.teacherItem || i.id === P.parentItem);
  assert.equal(mine.length, 2);
  const teacherRow = mine.find((i) => i.id === P.teacherItem);
  assert.equal(teacherRow.role, 'teacher');
  assert.equal(teacherRow.roleLabel, 'Subject Teacher');
  assert.equal(teacherRow.school.shortName.length > 0, true);
  assert.equal(teacherRow.appLabel, 'Staff website');
  assert.equal(teacherRow.screen, 'My teaching · /teaching');
  assert.equal(teacherRow.categoryLabel, 'New feature');
  assert.equal(teacherRow.priorityLabel, 'High');

  const onlyTeacher = await as('super', 'GET', '/api/feedback?role=teacher&app=staff-web&status=new');
  assert.ok(onlyTeacher.json.items.some((i) => i.id === P.teacherItem));
  assert.ok(!onlyTeacher.json.items.some((i) => i.id === P.parentItem));
  const onlyParent = await as('super', 'GET', '/api/feedback?role=parent');
  assert.ok(onlyParent.json.items.some((i) => i.id === P.parentItem));
  assert.ok(!onlyParent.json.items.some((i) => i.id === P.teacherItem));
  assert.equal((await as('super', 'GET', '/api/feedback?role=nobody')).status, 400);
  assert.equal((await as('super', 'GET', '/api/feedback?from=not-a-date')).status, 400);

  await db('feedback').where({ id: P.teacherItem }).update({ created_at: '2020-01-15T08:00:00Z' });
  const old = await as('super', 'GET', '/api/feedback?from=2020-01-01&to=2020-01-31&role=teacher');
  assert.ok(old.json.items.some((i) => i.id === P.teacherItem));
  const newer = await as('super', 'GET', '/api/feedback?from=2024-01-01&role=teacher');
  assert.ok(!newer.json.items.some((i) => i.id === P.teacherItem));

  assert.equal((await as('super', 'PATCH', `/api/feedback/${P.teacherItem}`, { status: 'soon' })).status, 400);
  const upd = await as('super', 'PATCH', `/api/feedback/${P.teacherItem}`, { status: 'planned' });
  assert.equal(upd.status, 200);
  assert.equal(upd.json.status, 'planned');
  assert.equal(upd.json.statusLabel, 'Planned');
  const planned = await as('super', 'GET', '/api/feedback?status=planned&role=teacher');
  assert.ok(planned.json.items.some((i) => i.id === P.teacherItem));
  assert.equal((await as('super', 'PATCH', '/api/feedback/99999999', { status: 'done' })).status, 404);
});

// pdfkit writes WinAnsi text as hex pieces split for kerning, so the words are joined back here.
function pdfWords(buf) {
  const raw = buf.toString('latin1');
  let words = '';
  for (const m of raw.matchAll(/<([0-9A-Fa-f\s]+)>/g)) {
    const hex = m[1].replace(/\s/g, '');
    if (hex.length % 2 === 0) words += Buffer.from(hex, 'hex').toString('latin1');
  }
  return words;
}

test('the PDF is the filtered list, grouped, and closed to everyone else', { skip }, async () => {
  const denied = await as('teacher', 'GET', '/api/feedback/export.pdf?role=teacher');
  assert.equal(denied.status, 403);
  const pdf = await request({
    port, path: `/api/feedback/export.pdf?role=teacher&app=staff-web`, cookie: P.super.cookie, binary: true,
  });
  assert.equal(pdf.status, 200);
  assert.match(String(pdf.headers['content-type']), /application\/pdf/);
  assert.match(String(pdf.headers['content-disposition']), /musabe-suggestions-teacher\.pdf/);
  assert.equal(pdf.body.slice(0, 5).toString(), '%PDF-');
  const text = pdfWords(pdf.body);
  assert.match(text, /Subject Teacher/);
  assert.match(text, new RegExp(`Show next week timetable ${tag}`));
  assert.match(text, /Teachers should see next week/);
  assert.match(text, /My teaching/);
  assert.match(text, /Planned/);
  assert.match(text, /New feature/);
  assert.match(text, /High/);
  assert.match(text, /Page 1 of /);
  assert.doesNotMatch(text, new RegExp(`Parent only idea ${tag}`));

  const both = await request({ port, path: '/api/feedback/export.pdf', cookie: P.super.cookie, binary: true });
  const bothText = pdfWords(both.body);
  assert.match(bothText, new RegExp(`Parent only idea ${tag}`));
  assert.match(bothText, /Subject Teacher/);
  assert.match(bothText, /ASHA FEED/);
  assert.match(bothText, /Page 1 of /);
});
