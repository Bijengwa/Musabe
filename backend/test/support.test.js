// Support plans (2026-12-08). Needs TEST_DATABASE_URL (a migrated, seeded TEST database).
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `s${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port; let school;
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });
const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `sp${tag}`.slice(0, 20), name: `Support School ${tag}`, short_name: `SP ${tag}`.slice(0, 60), receipt_prefix: `S${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  for (const [key, role] of [['acad', 'acad'], ['teacher', 'teacher'], ['teacher2', 'teacher'], ['helper', 'teacher'], ['head', 'head'], ['bursar', 'bursar']]) {
    const username = `sp_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: school.id, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0] };
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('support plans: open, diary, parent told, closed; never deleted', { skip }, async () => {
  const mk = async (stream) => (await db('classes').insert({ school_id: school.id, level: 'P5', name: 'PRIMARY FIVE', short_name: 'P 5', stream: `${stream}${tag}`.slice(0, 20), curriculum: 'new', created_by: P.acad.id }).returning('*'))[0];
  const [a, b] = [await mk('A'), await mk('B')];
  const [sub] = await db('academic_subjects').insert({ school_id: school.id, name: `Maths ${tag}`, stage: 'primary', created_by: P.acad.id }).returning('*');
  await db('class_subjects').insert({ class_id: a.id, subject_id: sub.id, teacher_id: P.teacher.id, created_by: P.acad.id });
  const kid = async (n, cls) => (await db('students').insert({ school_id: school.id, class_id: cls.id, admission_no: `${n}${tag}`.slice(0, 20), first_name: n, last_name: 'T', full_name: `${n} T ${tag}`.toUpperCase(), sex: 'F', created_by: P.acad.id, updated_by: P.acad.id }).returning('*'))[0];
  const amina = await kid('Amina', a); const baraka = await kid('Baraka', b);
  const phone = `07${String(Date.now()).slice(-8)}`;
  await db('student_guardians').insert({ student_id: amina.id, school_id: school.id, phone, full_name: 'MAMA AMINA TEST', relationship: 'mother', created_by: P.acad.id });

  assert.equal((await as('bursar', 'GET', '/api/support/meta')).status, 403);
  let r = await as('teacher', 'GET', '/api/support/meta');
  assert.equal(r.status, 200); assert.ok(r.json.staff.some((u) => u.id === P.helper.id)); assert.ok(!r.json.staff.some((u) => u.id === P.bursar.id));
  assert.deepEqual(r.json.classes.map((c) => c.id), [a.id], 'a teacher sees his/her classes');
  r = await as('teacher', 'GET', `/api/support/pupils?q=${tag}`);
  assert.deepEqual(r.json.pupils.map((p) => p.id), [amina.id]);

  const plan = { studentId: amina.id, reasons: ['marks', 'attendance'], problem: 'Amina is below 40% in Maths and missed 4 days in March.', goal: 'Above 50% in Maths by the end of term.',
    actions: 'Extra Maths on Tuesday and Thursday after classes; daily check of homework.', parentPart: 'Check homework every evening.', leadId: P.teacher.id, helpers: [P.helper.id], reviewOn: day(14) };
  assert.equal((await as('teacher', 'POST', '/api/support', { ...plan, studentId: baraka.id })).status, 403, 'not a pupil of his/her classes');
  assert.equal((await as('teacher', 'POST', '/api/support', { ...plan, reasons: [] })).status, 400);
  assert.equal((await as('teacher', 'POST', '/api/support', { ...plan, reviewOn: day(-3) })).status, 400, 'review before the start');
  assert.equal((await as('teacher', 'POST', '/api/support', { ...plan, helpers: [P.bursar.id] })).status, 400, 'helpers are staff who work with plans');
  assert.equal((await as('teacher', 'POST', '/api/support', { ...plan, tellParent: true, parentMessage: '' })).status, 400);
  r = await as('teacher', 'POST', '/api/support', { ...plan, tellParent: true, parentMessage: 'Amina has extra Maths on Tuesday and Thursday. Please check her homework every evening.' });
  assert.equal(r.status, 201, JSON.stringify(r.json)); const id = r.json.id;
  assert.equal((await as('acad', 'POST', '/api/support', plan)).status, 409, 'one open plan per pupil');
  assert.equal((await db('parent_notices').where({ student_id: amina.id, kind: 'support' })).length, 1);

  // Who sees it
  assert.equal((await as('teacher2', 'GET', `/api/support/${id}`)).status, 404);
  assert.equal((await as('helper', 'GET', `/api/support/${id}`)).status, 200, 'a helper sees the plan');
  assert.ok((await as('acad', 'GET', '/api/support')).json.plans.some((p) => p.id === id));
  r = await as('helper', 'GET', '/api/support?mine=1');
  assert.deepEqual(r.json.plans.map((p) => p.id), [id]);
  // The bell: the helper and the Academic Master are told; teacher2 is not.
  const told = async (who) => (await as(who, 'GET', '/api/notifications')).json.items.some((n) => n.summary.includes(amina.full_name));
  assert.equal(await told('helper'), true); assert.equal(await told('acad'), true); assert.equal(await told('teacher2'), false);

  // Diary
  assert.equal((await as('helper', 'POST', `/api/support/${id}/notes`, { kind: 'progress', text: 'Did all homework this week.', trend: 'better' })).status, 201);
  assert.equal((await as('helper', 'POST', `/api/support/${id}/notes`, { kind: 'review', text: 'Test 45%.', trend: 'better' })).status, 400, 'a review sets the next date');
  assert.equal((await as('teacher', 'POST', `/api/support/${id}/notes`, { kind: 'review', text: 'Weekly test 45%, up from 32%.', trend: 'better', nextReview: day(28) })).status, 201);
  assert.equal((await as('teacher', 'POST', `/api/support/${id}/notes`, { kind: 'parent', text: 'not like this' })).status, 400);
  r = await as('teacher', 'GET', `/api/support/${id}`);
  assert.equal(r.json.plan.reviewOn, day(28)); assert.equal(r.json.plan.lastTrend, 'better'); assert.equal(r.json.appParents, 0);
  assert.deepEqual(r.json.notes.map((n) => n.kind), ['review', 'progress', 'parent', 'open']);
  assert.equal(r.json.guardians[0].phone, phone);

  // Changes: the lead, the opener and the leaders; not a helper.
  assert.equal((await as('helper', 'PUT', `/api/support/${id}`, { ...plan, goal: 'Changed by a helper' })).status, 403);
  assert.equal((await as('helper', 'POST', `/api/support/${id}/parent`, { text: 'A message from a helper' })).status, 403);
  r = await as('acad', 'PUT', `/api/support/${id}`, { ...plan, reviewOn: day(28), helpers: [], goal: 'Above 50% in Maths and no absence without permission.', reason: 'Talked with the parent.' });
  assert.equal(r.status, 200); assert.equal(r.json.changed, true);
  assert.equal((await as('helper', 'GET', `/api/support/${id}`)).status, 404, 'no longer a helper');
  r = await as('acad', 'GET', `/api/support/${id}`);
  assert.match(r.json.notes[0].text, /Goal: Above 50%.*Helpers: none.*Why: Talked/);
  assert.equal((await as('teacher', 'POST', `/api/support/${id}/parent`, { text: 'Amina is doing better: 45% in the last Maths test.' })).status, 201);
  assert.equal((await db('parent_notices').where({ student_id: amina.id, kind: 'support' })).length, 2);
  const html = await request({ port, path: `/api/support/${id}/print.html`, cookie: P.teacher.cookie, binary: true });
  assert.equal(html.status, 200);
  const x = await request({ port, path: '/api/support/export.xlsx?status=all', cookie: P.head.cookie, binary: true });
  assert.equal(x.status, 200);

  // Close
  assert.equal((await as('teacher', 'POST', `/api/support/${id}/close`, { outcome: 'met' })).status, 400, 'say what happened');
  assert.equal((await as('teacher', 'POST', `/api/support/${id}/close`, { outcome: 'met', note: 'Maths 56% at the end of term, no absences.' })).status, 200);
  assert.equal((await as('teacher', 'POST', `/api/support/${id}/notes`, { kind: 'progress', text: 'After closing' })).status, 403);
  assert.equal((await as('acad', 'POST', `/api/support/${id}/close`, { outcome: 'met', note: 'Again please' })).status, 403);
  r = await as('head', 'GET', '/api/support?status=closed');
  assert.equal(r.json.counts.met, 1); assert.equal(r.json.plans[0].outcomeLabel, 'Goal met');
  assert.equal((await as('teacher', 'POST', '/api/support', { ...plan, reviewOn: day(7) })).status, 201, 'a new plan once the old one is closed');
  await assert.rejects(db('support_plans').where({ id }).del(), /never deleted|permission denied/);
  await assert.rejects(db('support_plans').where({ id }).update({ goal: 'x' }), /closed/);
  await assert.rejects(db('support_notes').where({ plan_id: id }).del());
});
