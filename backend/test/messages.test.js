// Messages to parents, ready for WhatsApp (2026-12-08). Needs TEST_DATABASE_URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { intl, chatLink } = require('../src/lib/whatsapp');
const { fill } = require('../src/routes/messages');
const { listen, request } = require('./helpers');

const tag = `m${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port; let school; let other; let A; let B; let kids;
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });

test('WhatsApp links and the words filled in', () => {
  assert.equal(intl('0712 345 678'), '255712345678');
  assert.equal(intl('+255 754 000111'), '255754000111');
  assert.equal(intl('712345678'), '255712345678');
  assert.equal(intl('123'), null);
  assert.match(chatLink('0712345678', 'Habari'), /^https:\/\/wa\.me\/255712345678\?text=Habari$/);
  assert.equal(chatLink('abc', 'x'), null);
  const body = 'Dear parent, {child} ({class}) closes on Friday. {school}';
  assert.equal(fill(body, { school: 'MNPS' }), 'Dear parent, your child closes on Friday. MNPS');
  assert.equal(fill(body, { child: 'ASHA', cls: 'P 4 A', school: 'MNPS' }), 'Dear parent, ASHA (P 4 A) closes on Friday. MNPS');
  assert.equal(fill('Mzazi, {child} amefaulu.', {}, 'sw'), 'Mzazi, mtoto wako amefaulu.');
});

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  const mk = async (c) => (await db('schools').insert({ code: `${c}${tag}`.slice(0, 20), name: `Message School ${c} ${tag}`, short_name: `MS${c}`.slice(0, 60), receipt_prefix: `${c}${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*'))[0];
  school = await mk('A'); other = await mk('B');
  for (const [key, role, sid] of [['head', 'head', school.id], ['acad', 'acad', school.id], ['teacher', 'teacher', school.id], ['bursar', 'bursar', school.id], ['otherhead', 'head', other.id], ['director', 'director', null]]) {
    const username = `ms_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0] };
  }
  const cls = async (stream) => (await db('classes').insert({ school_id: school.id, level: 'P4', name: 'PRIMARY FOUR', short_name: 'P 4', stream: `${stream}${tag}`.slice(0, 20), curriculum: 'new', created_by: P.head.id }).returning('*'))[0];
  A = await cls('A'); B = await cls('B');
  kids = [];
  for (const [i, [n, c]] of [['ASHA', A], ['BARAKA', A], ['CHAUSIKU', B]].entries()) {
    kids.push((await db('students').insert({ school_id: school.id, class_id: c.id, admission_no: `MS${i}${tag}`.slice(0, 20), first_name: n, last_name: 'TEST', full_name: `${n} TEST ${tag}`.toUpperCase(),
      sex: 'F', created_by: P.head.id, updated_by: P.head.id }).returning('*'))[0]);
  }
  const ph = Date.now().toString().slice(-8);
  await db('student_guardians').insert([
    { student_id: kids[0].id, school_id: school.id, phone: `07${ph}`, full_name: 'MAMA ASHA', relationship: 'mother', created_by: P.head.id },
    { student_id: kids[0].id, school_id: school.id, phone: `06${ph}`, full_name: 'BABA ASHA', relationship: 'father', created_by: P.head.id },
    { student_id: kids[2].id, school_id: school.id, phone: `07${ph}`, full_name: 'MAMA ASHA', relationship: 'mother', created_by: P.head.id },
  ]);
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('messages to parents: who may send, count, send to classes, the parents app, shares, the log, never changed', { skip }, async () => {
  assert.equal((await as('teacher', 'GET', '/api/messages/meta')).status, 403, 'a subject teacher does not send messages to parents');
  let r = await as('acad', 'GET', '/api/messages/meta');
  assert.equal(r.status, 200);
  assert.ok(r.json.templates.some((t) => t.lang === 'sw'), 'templates in Kiswahili too');
  assert.deepEqual(r.json.classes.filter((c) => [A.id, B.id].includes(c.id)).map((c) => [c.pupils, c.reach]), [[2, 1], [1, 1]]);

  r = await as('acad', 'POST', '/api/messages/count', { audience: 'classes', classIds: [A.id, B.id] });
  assert.deepEqual(r.json, { children: 3, withPhone: 2, phones: 2 }, 'one phone shared by two families is counted once');
  assert.equal((await as('acad', 'POST', '/api/messages/count', { audience: 'classes', classIds: [] })).status, 400);

  const msg = { audience: 'classes', classIds: [A.id], title: 'Parents meeting', body: 'Dear parent of {child} ({class}), the meeting is on [day]. {school}' };
  r = await as('acad', 'POST', '/api/messages', msg);
  assert.equal(r.status, 400); assert.match(r.json.error, /\[day\]/, 'parts in brackets must be filled in');
  r = await as('acad', 'POST', '/api/messages', { ...msg, body: 'Dear parent of {child} ({class}), the meeting is on Friday at 10. {school}' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const id = r.json.id;
  const n = await db('parent_notices').where({ kind: 'message', ref: `MSG${id}` }).orderBy('student_id').select('student_id', 'title', 'body');
  assert.equal(n.length, 2);
  assert.equal(n[0].body, `Dear parent of ${kids[0].full_name} (P 4 A${tag}), the meeting is on Friday at 10. MSA`);

  r = await as('head', 'GET', `/api/messages/${id}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.groupText, `Dear parent of your child (P 4 A${tag}), the meeting is on Friday at 10. MSA`, 'one class: the class is named in the group text');
  assert.match(r.json.groupLink, /^https:\/\/wa\.me\/\?text=/);
  const asha = r.json.pupils.find((p) => p.id === kids[0].id);
  assert.equal(asha.parents.length, 2);
  assert.match(asha.parents[0].whatsapp, /^https:\/\/wa\.me\/255\d{9}\?text=Dear%20parent%20of%20ASHA/);
  assert.equal(r.json.pupils.find((p) => p.id === kids[1].id).parents.length, 0);

  // Shares
  assert.equal((await as('acad', 'POST', `/api/messages/${id}/shared`, { kind: 'group' })).status, 200);
  assert.equal((await as('acad', 'POST', `/api/messages/${id}/shared`, { kind: 'parent', studentId: kids[0].id, phone: asha.parents[0].phone })).status, 200);
  assert.equal((await as('acad', 'POST', `/api/messages/${id}/shared`, { kind: 'parent', studentId: kids[1].id, phone: asha.parents[0].phone })).status, 400, 'not that pupil\'s parent');
  assert.equal((await as('acad', 'POST', `/api/messages/${id}/shared`, { kind: 'shout' })).status, 400);
  r = await as('head', 'GET', `/api/messages/${id}`);
  assert.equal(r.json.pupils.find((p) => p.id === kids[0].id).parents[0].shared, true);
  assert.equal(r.json.shares.length, 2);
  r = await as('bursar', 'GET', '/api/messages');
  const row = r.json.messages.find((m) => m.id === id);
  assert.equal(row.groupShares, 1); assert.equal(row.parentShares, 1); assert.equal(row.audienceLabel, `P 4 A${tag}`);

  // Another school does not see it; the head office does, with the school chosen.
  assert.equal((await as('otherhead', 'GET', `/api/messages/${id}`)).status, 404);
  assert.equal((await as('director', 'GET', '/api/messages')).status, 400, 'head office: choose a school');
  assert.ok((await as('director', 'GET', `/api/messages?school=${school.id}`)).json.messages.some((m) => m.id === id));

  // Chosen pupils, not in the app; a pupil of another school is refused.
  r = await as('head', 'POST', '/api/messages', { audience: 'pupils', studentIds: [kids[2].id], title: 'Fees', body: 'Mzazi wa {child}, tafadhali lipa ada.', lang: 'sw', toApp: false });
  assert.equal(r.status, 201);
  assert.equal(await db('parent_notices').where({ ref: `MSG${r.json.id}` }).first(), undefined);
  assert.equal((await as('otherhead', 'POST', '/api/messages', { audience: 'pupils', studentIds: [kids[2].id], title: 'Fees', body: 'Mzazi wa {child}, tafadhali lipa ada.' })).status, 400);

  // Excel of the parents
  r = await as('head', 'GET', `/api/messages/${id}/export.xlsx`);
  assert.equal(r.status, 200);

  // Never changed, never deleted
  await assert.rejects(db('parent_messages').where({ id }).update({ title: 'x' }), /cannot be changed|permission denied/);
  await assert.rejects(db('parent_message_shares').where({ message_id: id }).del(), /never deleted|permission denied/);
});

test('message templates: the school makes its own, head office templates are for every school, switched off not deleted', { skip }, async () => {
  let r = await as('acad', 'POST', '/api/messages/templates', { title: 'Sports day', category: 'other', lang: 'en', body: 'Dear parent, sports day is on [day]. {school}' });
  assert.equal(r.status, 201); const own = r.json;
  assert.equal((await as('acad', 'POST', '/api/messages/templates', { title: 'For all', category: 'other', lang: 'en', body: 'Dear parent, hello to everybody.', allSchools: true })).status, 403);
  assert.equal((await as('acad', 'POST', '/api/messages/templates', { title: 'Bad', category: 'nope', lang: 'en', body: 'Dear parent, hello.' })).status, 400);
  r = await as('director', 'POST', '/api/messages/templates', { title: `All ${tag}`, category: 'health', lang: 'sw', body: 'Mzazi, tafadhali kumbuka chanjo.', allSchools: true, schoolId: school.id });
  assert.equal(r.status, 201); const all = r.json;
  assert.equal((await as('acad', 'PUT', `/api/messages/templates/${all.id}`, { ...all, title: 'Mine now' })).status, 403);
  assert.equal((await as('otherhead', 'PUT', `/api/messages/templates/${own.id}`, { ...own })).status, 404);
  assert.equal((await as('acad', 'PUT', `/api/messages/templates/${own.id}`, { ...own, active: false })).status, 200);
  r = await as('otherhead', 'GET', '/api/messages/meta');
  assert.ok(r.json.templates.some((t) => t.id === all.id)); assert.ok(!r.json.templates.some((t) => t.id === own.id));
  r = await as('acad', 'GET', '/api/messages/meta');
  assert.ok(!r.json.templates.some((t) => t.id === own.id), 'switched off: not offered');
  await db('parent_message_templates').where({ id: all.id }).update({ active: false });
  await assert.rejects(db('parent_message_templates').where({ id: own.id }).del(), /never deleted|permission denied/);
});
