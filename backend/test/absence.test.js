// Absence alerts to parents from the morning roll call (2026-12-08). Needs TEST_DATABASE_URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const D = require('../src/lib/duty');
const absence = URL ? require('../src/lib/absence') : null;
const { listen, request } = require('./helpers');

const tag = `a${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port; let school; let cls; let kids;
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });
const later = (min) => new Date(Date.now() + min * 60000);

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `ab${tag}`.slice(0, 20), name: `Absence School ${tag}`, short_name: `AB ${tag}`.slice(0, 60), receipt_prefix: `A${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  for (const [key, role] of [['second', 'second'], ['head', 'head'], ['teacher', 'teacher']]) {
    const username = `ab_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: school.id, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0] };
  }
  [cls] = await db('classes').insert({ school_id: school.id, level: 'P3', name: 'PRIMARY THREE', short_name: 'P 3', stream: `A${tag}`.slice(0, 20), curriculum: 'new', created_by: P.head.id }).returning('*');
  kids = [];
  for (const [i, n] of ['ASHA', 'BARAKA', 'CHAUSIKU', 'DEO'].entries()) {
    kids.push((await db('students').insert({ school_id: school.id, class_id: cls.id, admission_no: `AB${i}${tag}`.slice(0, 20), first_name: n, last_name: 'TEST', full_name: `${n} TEST ${tag}`.toUpperCase(),
      sex: 'F', created_by: P.head.id, updated_by: P.head.id }).returning('*'))[0]);
  }
  await db('student_guardians').insert({ student_id: kids[0].id, school_id: school.id, phone: `07${Date.now().toString().slice(-8)}`, full_name: 'MAMA ASHA TEST', relationship: 'mother', created_by: P.head.id });
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

const roll = (marks) => as('second', 'PUT', `/api/duty/rollcall/class/${cls.id}`, { day: D.today(), session: 'morning', marks: kids.map((k, i) => ({ studentId: k.id, status: marks[i] })) });
const notices = async (k) => db('parent_notices').where({ student_id: k.id, kind: 'absence' }).orderBy('id').select('title', 'body');

test('absence alerts: once per child per day after the wait, many days in a row, corrections, send now, settings', { skip }, async () => {
  // Baraka was absent the two school days before (morning roll calls of the class).
  for (const n of [2, 1]) {
    const [r] = await db('roll_calls').insert({ school_id: school.id, class_id: cls.id, day: D.addDays(D.today(), -n), session: 'morning', taken_by: P.second.id }).returning('id');
    await db('roll_call_marks').insert(kids.map((k, i) => ({ roll_call_id: r.id, student_id: k.id, status: i === 1 ? 'A' : 'P' })));
  }
  let r = await roll(['A', 'A', 'P', 'S']);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await absence.run({ schoolId: school.id });
  assert.equal((await notices(kids[0])).length, 0, 'nothing before the wait (30 minutes)');

  await absence.run({ schoolId: school.id, now: later(31) });
  const a = await notices(kids[0]);
  assert.equal(a.length, 1); assert.equal(a[0].title, 'Absent today'); assert.match(a[0].body, /ASHA TEST/);
  const b = await notices(kids[1]);
  assert.equal(b[0].title, 'Absent 3 days in a row'); assert.match(b[0].body, /3 school days in a row/);
  assert.equal((await notices(kids[3])).length, 0, 'sick is not absent');
  await absence.run({ schoolId: school.id, now: later(60) });
  assert.equal((await notices(kids[0])).length, 1, 'once per child per day');

  // The day's list
  assert.equal((await as('teacher', 'GET', '/api/duty/absence')).status, 403, 'a teacher not on duty this week has no roll call page');
  r = await as('head', 'GET', '/api/duty/absence');
  assert.equal(r.json.alerts.length, 2); assert.equal(r.json.canManage, true);
  const asha = r.json.alerts.find((x) => x.studentId === kids[0].id);
  assert.match(asha.parents[0].whatsapp, /^https:\/\/wa\.me\/2557\d{8}\?text=/);
  assert.equal(asha.sms, 'off');

  // A correction: Asha was there after all
  r = await roll(['P', 'A', 'A', 'S']);
  assert.equal(r.status, 200);
  assert.equal((await db('absence_alerts').where({ student_id: kids[0].id }).first()).status, 'withdrawn');
  assert.equal((await notices(kids[0]))[1].title, 'Correction: not absent');
  r = await as('head', 'GET', '/api/duty/absence');
  assert.equal(r.json.waiting.length, 1, 'Chausiku waits for the time');

  // Send now: the Second Master or the Head Master only
  assert.equal((await as('teacher', 'POST', '/api/duty/absence/send', { day: D.today() })).status, 403);
  r = await as('second', 'POST', '/api/duty/absence/send', { day: D.today() });
  assert.equal(r.status, 200); assert.equal(r.json.sent, 1);
  assert.equal((await notices(kids[2])).length, 1);
  assert.equal((await db('absence_alerts').where({ student_id: kids[2].id }).first()).sent_by, P.second.id);

  // Settings
  assert.equal((await as('teacher', 'PUT', '/api/duty/absence/settings', { alertsOn: false, waitMinutes: 10, streakDays: 3 })).status, 403);
  assert.equal((await as('second', 'PUT', '/api/duty/absence/settings', { alertsOn: true, waitMinutes: 500, streakDays: 3 })).status, 400);
  assert.equal((await as('second', 'PUT', '/api/duty/absence/settings', { alertsOn: false, waitMinutes: 0, streakDays: 2, smsOn: true })).status, 200);
  r = await as('head', 'GET', '/api/duty/absence');
  assert.deepEqual(r.json.settings, { alertsOn: false, waitMinutes: 0, streakDays: 2, smsOn: true });
  await db('absence_alerts').where({ student_id: kids[0].id }).update({ sms: 'sent' }).catch(() => {});
  await assert.rejects(db('absence_alerts').where({ student_id: kids[1].id }).del(), /never deleted|permission denied/);
});

test('absence alerts: SMS to the parents when switched on (dev mode logs it)', { skip }, async () => {
  const day = D.today();
  await db('absence_settings').where({ school_id: school.id }).update({ alerts_on: true, wait_minutes: 0, sms_on: true });
  await db('absence_alerts').where({ student_id: kids[0].id, day }).update({ status: 'withdrawn' }).catch(() => {});
  // Deo (no phone) is absent; the alert says no phone. Asha has an alert already (withdrawn): still once a day.
  const r = await roll(['A', 'A', 'A', 'A']);
  assert.equal(r.status, 200);
  await absence.run({ schoolId: school.id });
  const deo = await db('absence_alerts').where({ student_id: kids[3].id, day }).first();
  assert.equal(deo.sms, 'no_phone');
  assert.equal((await db('absence_alerts').where({ student_id: kids[0].id, day }).count('* as n').first()).n, '1');
});
