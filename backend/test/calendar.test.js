// Calendar, lipa numbers and bulk staff registration (2026-11-24).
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

const tag = `c${Date.now().toString(36)}`;
const password = `Test-${tag}-9x`;
const P = {};
let server, port, school, other, kid, kidDay, otherKid;
const cookie = (r) => (r.headers['set-cookie'] || [])[0]?.split(';')[0];
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });
const YEAR = 2033;

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `fs${tag}`.slice(0, 20), name: `Fees School ${tag}`, short_name: `FS ${tag}`.slice(0, 60), receipt_prefix: `F${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  [other] = await db('schools').insert({ code: `fo${tag}`.slice(0, 20), name: `Fees Other ${tag}`, short_name: `FO ${tag}`.slice(0, 60), receipt_prefix: `X${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  const [cls] = await db('classes').insert({ school_id: school.id, name: `PRIMARY FOUR`, stream: tag.slice(0, 6).toUpperCase(), level: 'P4', short_name: 'P 4', curriculum: 'new' }).returning('*');
  const [cls2] = await db('classes').insert({ school_id: other.id, name: `PRIMARY FOUR`, stream: tag.slice(0, 6).toUpperCase(), level: 'P4', short_name: 'P 4', curriculum: 'new' }).returning('*');
  const mk = (sid, c, n, adm) => ({ school_id: sid, admission_no: `${adm}${tag}`.slice(0, 20), first_name: n, last_name: 'TEST', full_name: `${n} TEST`, sex: 'F', class_id: c.id });
  [kid] = await db('students').insert(mk(school.id, cls, 'NEEMA', 'A')).returning('*');
  [kidDay] = await db('students').insert(mk(school.id, cls, 'JUMA', 'B')).returning('*');
  [otherKid] = await db('students').insert(mk(other.id, cls2, 'ASHA', 'C')).returning('*');
  const make = [['super', 'super', null], ['adir', 'adirector', null], ['acc', 'acc', null], ['head', 'head', school.id], ['head2', 'head', other.id], ['teacher', 'teacher', school.id], ['bursar', 'bursar', school.id]];
  for (const [key, role, sid] of make) {
    const username = `ca_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: cookie(r) };
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('only the Head Master writes terms; terms cannot overlap; another school cannot see them', { skip }, async () => {
  const t1 = { year: 2027, term: 1, opensOn: '2027-01-11', closesOn: '2027-06-08', breakFrom: '2027-03-25', breakTo: '2027-04-05', studyDays: 95 };
  assert.equal((await as('teacher', 'POST', '/api/calendar/terms', t1)).status, 403);
  assert.equal((await as('bursar', 'POST', '/api/calendar/terms', t1)).status, 403);
  assert.equal((await as('head', 'POST', '/api/calendar/terms', { ...t1, closesOn: '2027-01-01' })).status, 400);
  assert.equal((await as('head', 'POST', '/api/calendar/terms', { ...t1, breakFrom: '2026-12-01' })).status, 400, 'break outside the term');
  assert.equal((await as('head', 'POST', '/api/calendar/terms', t1)).status, 200);
  assert.equal((await as('head', 'POST', '/api/calendar/terms', { year: 2027, term: 2, opensOn: '2027-06-01', closesOn: '2027-12-03' })).status, 409, 'overlaps term 1');
  assert.equal((await as('head', 'POST', '/api/calendar/terms', { year: 2027, term: 2, opensOn: '2027-07-12', closesOn: '2027-12-03', breakFrom: '2027-09-10', breakTo: '2027-09-20', studyDays: 99 })).status, 200);
  assert.equal((await as('head', 'POST', '/api/calendar/terms', { ...t1, studyDays: 96 })).status, 200, 'a term can be corrected');
  const c = (await as('teacher', 'GET', '/api/calendar?year=2027')).json;
  assert.equal(c.terms.length, 2); assert.equal(c.terms[0].studyDays, 96); assert.equal(c.terms[0].opensOn, '2027-01-11'); assert.equal(c.canWrite, false);
  assert.equal((await as('head2', 'GET', '/api/calendar?year=2027')).json.terms.length, 0);
});

test('the Head Master declares a holiday, chooses who stays, makes the program, publishes', { skip }, async () => {
  const mk = async (sid, lvl, short) => (await db('classes').insert({ school_id: sid, name: lvl, stream: tag.slice(0, 5).toUpperCase(), level: lvl, short_name: short, curriculum: 'new' }).returning('*'))[0];
  const p4 = await mk(school.id, 'P4', 'P 4'); const p2 = await mk(school.id, 'P2', 'P 2');
  await db('students').insert({ school_id: school.id, admission_no: `Z${tag}`.slice(0, 20), first_name: 'ZAWADI', last_name: 'TEST', full_name: 'ZAWADI TEST', sex: 'F', class_id: p4.id });
  const h = { name: 'June holiday', fromDate: '2027-06-08', toDate: '2027-07-12' };
  assert.equal((await as('teacher', 'POST', '/api/calendar/holidays', h)).status, 403);
  assert.equal((await as('head', 'POST', '/api/calendar/holidays', { ...h, toDate: '2027-06-01' })).status, 400);
  const d = await as('head', 'POST', '/api/calendar/holidays', h);
  assert.equal(d.status, 201);
  assert.equal((await as('head', 'POST', '/api/calendar/holidays', h)).status, 409, 'same holiday twice');
  const id = d.json.id;
  const item = { day: '2027-06-15', start: '08:00', end: '10:00', activity: 'Mathematics revision' };
  assert.equal((await as('head', 'POST', `/api/calendar/holidays/${id}/items`, item)).status, 409, 'classes first');
  assert.equal((await as('head', 'PUT', `/api/calendar/holidays/${id}/program`, { levels: [] })).status, 400);
  assert.equal((await as('head2', 'PUT', `/api/calendar/holidays/${id}/program`, { levels: ['P4'] })).status, 404, 'another school');
  assert.equal((await as('head', 'PUT', `/api/calendar/holidays/${id}/program`, { levels: ['P4', 'P5', 'P6', 'P7'] })).status, 200);
  assert.equal((await as('head', 'POST', `/api/calendar/holidays/${id}/items`, { ...item, day: '2027-08-01' })).status, 400, 'outside the holiday');
  assert.equal((await as('head', 'POST', `/api/calendar/holidays/${id}/items`, { ...item, end: '07:00' })).status, 400);
  assert.equal((await as('head', 'POST', `/api/calendar/holidays/${id}/items`, { ...item, classId: p2.id })).status, 400, 'P2 does not stay');
  assert.equal((await as('head', 'POST', `/api/calendar/holidays/${id}/publish`)).status, 400, 'nothing to publish');
  const it = await as('head', 'POST', `/api/calendar/holidays/${id}/items`, { ...item, classId: p4.id, place: 'Class P4' });
  assert.equal(it.status, 201, JSON.stringify(it.json));
  const g = (await as('teacher', 'GET', `/api/calendar/holidays/${id}`)).json;
  assert.equal(g.classes.length, 2); assert.equal(g.items.length, 1); assert.equal(g.students, 3); assert.equal(g.canWrite, false);
  assert.equal((await as('head', 'POST', `/api/calendar/holidays/${id}/publish`)).status, 200);
  assert.equal((await as('head', 'POST', `/api/calendar/holidays/${id}/items`, item)).status, 409, 'published');
});

test('lipa numbers: the Accountant adds, the Bursar cannot; bills carry the parent claim', { skip }, async () => {
  const n = { schoolId: school.id, network: 'mpesa', number: `5${Date.now().toString().slice(-6)}`, accountName: 'MUSABE SCHOOL' };
  assert.equal((await as('bursar', 'POST', '/api/lipa', n)).status, 403);
  assert.equal((await as('acc', 'POST', '/api/lipa', { ...n, number: '12' })).status, 400);
  const a = await as('acc', 'POST', '/api/lipa', n);
  assert.equal(a.status, 201, JSON.stringify(a.json));
  assert.equal((await as('acc', 'POST', '/api/lipa', n)).status, 409);
  const l = (await as('bursar', 'GET', `/api/lipa`)).json;
  assert.equal(l.numbers.length, 1); assert.equal(l.canWrite, false);
});

test('Super Admin registers staff from Excel; usernames are made by the system', { skip }, async () => {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Staff');
  ws.addRow(['Full name', 'Role', 'School', 'Phone']);
  // Every staff account needs its own phone number (2026-12-08).
  const phone = (n) => `07${String(Date.now() + n).slice(-8)}`;
  ws.addRow([`Mary John Mushi${tag}`, 'Teacher', school.short_name, phone(1)]);
  ws.addRow([`Mary Peter Mushi${tag}`, 'Teacher', school.short_name, phone(2)]);
  ws.addRow([`Anna Peter Mushi${tag}`, 'Teacher', school.short_name, '']);
  ws.addRow(['Ash', 'Bursar', school.short_name, '']);
  ws.addRow([`Joseph Kim${tag}`, 'Wizard', school.short_name, '']);
  ws.addRow([`Neema Paul Lyimo${tag}`, 'Teacher', 'No Such School', '']);
  ws.addRow([`Peter Mwita${tag}`, 'Accountant', '', '07123']);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const post = (who, q) => request({ port, method: 'POST', path: `/api/users/bulk${q}`, cookie: P[who].cookie, rawBody: buf, headers: { 'content-type': 'application/octet-stream' } });
  assert.equal((await post('head', '')).status, 403);
  const chk = await post('super', '?check=1');
  assert.equal(chk.status, 200, JSON.stringify(chk.json));
  assert.equal(chk.json.ok, 2); assert.equal(chk.json.errors.length, 5, 'four wrong rows and one without a phone');
  assert.equal(await db('users').whereILike('full_name', `Mary%${tag}`).count({ n: '*' }).first().then((r) => Number(r.n)), 0, 'a check saves nothing');
  const r = await post('super', '');
  assert.equal(r.status, 201);
  assert.equal(r.json.created.length, 2);
  const names = r.json.created.map((c) => c.username);
  assert.equal(new Set(names).size, 2, 'two different usernames');
  assert.ok(names.every((n) => /^mary\.mushi/.test(n)));
  assert.ok(r.json.created.every((c) => c.tempPassword.length >= 8));
  const login = await request({ port, method: 'POST', path: '/api/auth/login', body: { username: r.json.created[0].username, password: r.json.created[0].tempPassword } });
  assert.equal(login.status, 200);
});

test('the Super Admin can refuse a password request', { skip }, async () => {
  await db('users').where({ id: P.bursar.id }).update({ reset_requested_at: db.fn.now() });
  assert.equal((await as('teacher', 'POST', `/api/users/${P.bursar.id}/refuse-reset`, {})).status, 403);
  assert.equal((await as('super', 'POST', `/api/users/${P.bursar.id}/refuse-reset`, { reason: 'Not known to the school' })).status, 200);
  assert.equal((await db('users').where({ id: P.bursar.id }).first()).reset_requested_at, null);
  assert.equal((await as('super', 'POST', `/api/users/${P.bursar.id}/refuse-reset`, {})).status, 409, 'nothing to refuse now');
});

test('the calendar is approved by the Assistant Director; a change makes it a draft again', { skip }, async () => {
  const year = 2034;
  const body = { year, schoolId: school.id };
  const state = async (who = 'head') => (await as(who, 'GET', `/api/calendar?year=${year}&school=${school.id}`)).json.approval;
  assert.equal((await state()).status, 'draft');
  assert.equal((await as('head', 'POST', '/api/calendar/submit', body)).status, 409, 'terms first');
  const t1 = { year, term: 1, opensOn: '2034-01-09', closesOn: '2034-06-08' };
  assert.equal((await as('head', 'POST', '/api/calendar/terms', t1)).status, 200);
  assert.equal((await as('head', 'POST', '/api/calendar/terms', { year, term: 2, opensOn: '2034-07-10', closesOn: '2034-12-01' })).status, 200);
  assert.equal((await as('teacher', 'POST', '/api/calendar/submit', body)).status, 403);
  assert.equal((await as('adir', 'POST', '/api/calendar/approve', body)).status, 409, 'nothing sent');
  assert.equal((await as('head', 'POST', '/api/calendar/submit', body)).status, 200);
  assert.equal((await as('head', 'POST', '/api/calendar/submit', body)).status, 409, 'already sent');
  assert.equal((await as('head', 'POST', '/api/calendar/approve', body)).status, 403);
  assert.equal((await as('super', 'POST', '/api/calendar/approve', body)).status, 403);
  assert.equal((await as('adir', 'POST', '/api/calendar/return', { ...body, note: '' })).status, 400);
  assert.equal((await as('adir', 'POST', '/api/calendar/return', { ...body, note: 'Add the visiting day' })).status, 200);
  assert.equal((await state()).note, 'Add the visiting day');
  assert.equal((await as('head', 'POST', '/api/calendar/submit', body)).status, 200);
  const sent = await state('adir');
  assert.equal((await as('adir', 'POST', '/api/calendar/approve', { ...body, submittedAt: '2000-01-01T00:00:00.000Z' })).status, 409, 'an older version');
  assert.equal((await as('adir', 'POST', '/api/calendar/approve', { ...body, submittedAt: sent.submittedAt })).status, 200);
  assert.equal((await state()).status, 'approved');
  const e = await as('head', 'POST', '/api/calendar/events', { title: 'Visiting day', startsOn: '2034-03-04' });
  assert.equal(e.status, 201);
  assert.equal((await state()).status, 'draft', 'an added event');
  const again = async () => {
    assert.equal((await as('head', 'POST', '/api/calendar/submit', body)).status, 200);
    assert.equal((await as('adir', 'POST', '/api/calendar/approve', body)).status, 200);
  };
  await again();
  assert.equal((await as('head', 'DELETE', `/api/calendar/events/${e.json.id}`)).status, 200);
  assert.equal((await state()).status, 'draft', 'a removed event');
  await again();
  assert.equal((await as('head', 'POST', '/api/calendar/terms', t1)).status, 200);
  assert.equal((await state()).status, 'draft', 'a changed term');
  await again();
  assert.equal((await as('head', 'POST', '/api/calendar/holidays', { name: 'June holiday', fromDate: '2034-06-09', toDate: '2034-07-09' })).status, 201);
  assert.equal((await state()).status, 'draft', 'a declared holiday');
});

test('parents get only the approved calendar and are told of events once', { skip }, async () => {
  const parents = require('../src/lib/calendar-parents');
  const year = 2035;
  const body = { year, schoolId: school.id };
  const copy = async () => (await db('school_calendar_approvals').where({ school_id: school.id, year }).first('snapshot'))?.snapshot;
  const told = async (title) => Number((await db('parent_notices').where({ school_id: school.id, kind: 'calendar', title }).count({ n: '*' }).first()).n);
  const pupils = Number((await db('students').where({ school_id: school.id, status: 'active' }).count({ n: '*' }).first()).n);
  const approve = async () => {
    assert.equal((await as('head', 'POST', '/api/calendar/submit', body)).status, 200);
    assert.equal((await as('adir', 'POST', '/api/calendar/approve', body)).status, 200);
  };
  const add = (title, startsOn, extra) => as('head', 'POST', '/api/calendar/events', { title, startsOn, audience: ['parents'], ...extra });
  await as('head', 'POST', '/api/calendar/terms', { year, term: 1, opensOn: '2035-01-08', closesOn: '2035-06-08' });
  await as('head', 'POST', '/api/calendar/terms', { year, term: 2, opensOn: '2035-07-09', closesOn: '2035-11-30' });
  await add('Staff training', '2035-02-01', { audience: ['teachers'] });
  const visit = await add('Open day', '2035-03-10');
  await approve();
  assert.deepEqual((await copy()).events.map((e) => e.title), ['Open day'], 'staff events stay inside');
  assert.equal(await told('School calendar 2035'), pupils);
  assert.equal(await told('Open day'), 0, 'the first approval sends one notice only');

  await add('Prize giving', '2035-04-14');
  await add('Form four party', '2035-04-20', { levels: ['F4'] });
  assert.equal((await copy()).events.length, 1, 'not approved yet');
  await approve();
  assert.equal(await told('Prize giving'), pupils);
  assert.equal(await told('Form four party'), 0, 'no pupil of that class');

  await parents.remindEvents('2035-03-06');
  assert.equal(await told('Reminder: Open day'), 0, 'four days before');
  await parents.remindEvents('2035-03-08');
  await parents.remindEvents('2035-03-09');
  assert.equal(await told('Reminder: Open day'), pupils, 'once');

  await as('head', 'DELETE', `/api/calendar/events/${visit.json.id}`);
  await approve();
  assert.equal(await told('Cancelled: Open day'), pupils);

  // The parent's own address: the approved copy only, for the child's class.
  const crypto = require('crypto');
  const phone = `07${Date.now().toString().slice(-8)}`;
  await db('student_guardians').insert({ student_id: kid.id, school_id: school.id, phone, full_name: 'MAMA TEST', relationship: 'mother', created_by: P.head.id });
  const [p] = await db('parents').insert({ phone }).returning('id');
  const token = crypto.randomBytes(32).toString('hex');
  await db('parent_sessions').insert({ id: crypto.createHash('sha256').update(token).digest('hex'), parent_id: p.id, expires_at: new Date(Date.now() + 3600000) });
  const get = (path) => request({ port, path, headers: { Authorization: `Bearer ${token}` } });
  await add('Not approved yet', '2035-05-05');
  const r = await get(`/api/parent/children/${kid.id}/calendar`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const c = r.json.calendars.find((x) => x.year === year);
  assert.equal(c.terms.length, 2);
  assert.deepEqual(c.events.map((x) => x.title), ['Prize giving'], 'no F4 event for a P4 pupil, nothing unapproved');
  assert.equal((await get(`/api/parent/children/${otherKid.id}/calendar`)).status, 404, 'not their child');
  assert.ok((await get(`/api/parent/notices?child=${kid.id}`)).json.notices.filter((n) => n.kind === 'calendar').every((n) => n.ref === null));
});

test('feed, repeats, cancel, files and events shared by several institutions', { skip }, async () => {
  const year = 2036;
  const feed = async (who, q = '') => (await as(who, 'GET', `/api/calendar/feed?year=${year}${q}`)).json;
  const titles = (f) => f.items.map((i) => i.title);
  const ev = { title: 'Debate club', category: 'activity', startsOn: '2036-03-03', startTime: '14:00', endTime: '16:00', audience: ['students'] };

  // Repeats: one row a week, in the same year.
  assert.equal((await as('head', 'POST', '/api/calendar/events', { ...ev, recurrence: 'weekly', until: '2037-01-01' })).status, 400);
  const r = await as('head', 'POST', '/api/calendar/events', { ...ev, recurrence: 'weekly', until: '2036-03-24' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.count, 4);
  let mine = await feed('head');
  assert.equal(mine.items.length, 4);
  assert.equal(mine.schools.length, 1);
  assert.equal(mine.items[0].approval, 'draft');
  assert.equal((await feed('head2')).items.length, 0, 'another school does not see it');
  assert.equal((await feed('head', `&school=${other.id}`)).schools[0].id, school.id, 'school staff always get their own school');

  // Cancel this and the later ones.
  const second = mine.items[1].refs[0].id;
  assert.equal((await as('teacher', 'POST', `/api/calendar/events/${second}/cancel`, { reason: 'Hall closed' })).status, 403);
  assert.equal((await as('head', 'POST', `/api/calendar/events/${second}/cancel`, { reason: '' })).status, 400);
  assert.equal((await as('head2', 'POST', `/api/calendar/events/${second}/cancel`, { reason: 'Hall closed' })).status, 404);
  assert.equal((await as('head', 'POST', `/api/calendar/events/${second}/cancel`, { reason: 'Hall closed', scope: 'series' })).json.cancelled, 3);
  mine = await feed('head');
  assert.deepEqual(mine.items.map((i) => i.cancelled), [false, true, true, true]);

  // A multi-day event, and several events on one day.
  await as('head', 'POST', '/api/calendar/events', { title: 'Science week', category: 'study', startsOn: '2036-03-03', endsOn: '2036-03-07' });
  const day = (await feed('head')).items.filter((i) => i.startsOn <= '2036-03-03' && i.endsOn >= '2036-03-03');
  assert.equal(day.length, 2);

  // Files: PDF only after a real check.
  const first = (await feed('head')).items.find((i) => i.title === 'Science week').refs[0].id;
  const send = (who, name, buf) => request({ port, method: 'POST', path: `/api/calendar/events/${first}/files`, cookie: P[who].cookie, rawBody: buf, headers: { 'content-type': 'application/octet-stream', 'x-file-name': name } });
  assert.equal((await send('head', 'plan.pdf', Buffer.from('not a pdf'))).status, 400);
  assert.equal((await send('teacher', 'plan.pdf', Buffer.from('%PDF-1.4\n%%EOF'))).status, 403);
  const f = await send('head', 'plan.pdf', Buffer.from('%PDF-1.4\n%%EOF'));
  assert.equal(f.status, 201, JSON.stringify(f.json));
  assert.equal((await as('teacher', 'GET', `/api/calendar/files/${f.json.id}`)).status, 200);
  assert.equal((await as('head2', 'GET', `/api/calendar/files/${f.json.id}`)).status, 404);

  // Shared events: the Assistant Director only, two institutions or more; published and told at once.
  const shared = { title: 'Joint prize giving', category: 'ceremony', startsOn: '2036-10-10', audience: ['parents'] };
  assert.equal((await as('adir', 'POST', '/api/calendar/events', { ...shared, schoolIds: [school.id] })).status, 400);
  assert.equal((await as('super', 'POST', '/api/calendar/events', { ...shared, schoolIds: [school.id, other.id] })).status, 403);
  const s = await as('adir', 'POST', '/api/calendar/events', { ...shared, schoolIds: [school.id, other.id] });
  assert.equal(s.status, 201, JSON.stringify(s.json));
  assert.equal((await as('adir', 'GET', `/api/calendar/feed?year=${year}&school=all`)).status, 400, 'no calendar of all schools together');
  assert.equal((await as('adir', 'GET', `/api/calendar/feed?year=${year}`)).status, 400, 'administration must name the school');
  const one = await feed('adir', `&school=${school.id}`);
  const joint = one.items.filter((i) => i.title === shared.title);
  assert.equal(joint.length, 1);
  assert.deepEqual(joint[0].schoolIds, [school.id], "only this school's copy");
  assert.ok([school.id, other.id].every((id) => joint[0].sharedWith.includes(id)));
  assert.equal(one.schools.length, 1);
  assert.equal(joint[0].approval, 'approved');
  assert.ok(titles(await feed('head2')).includes(shared.title));
  const told = async (title, sid) => Number((await db('parent_notices').where({ school_id: sid, title }).count({ n: '*' }).first()).n);
  assert.ok(await told(shared.title, school.id) > 0 && await told(shared.title, other.id) > 0);
  assert.equal((await as('head', 'PUT', `/api/calendar/events/${s.json.id}`, shared)).status, 403, 'a head cannot change a shared event');
  assert.equal((await as('adir', 'POST', `/api/calendar/events/${s.json.id}/cancel`, { reason: 'Moved to next year' })).status, 200);
  assert.ok(await told(`Cancelled: ${shared.title}`, other.id) > 0);
  assert.equal((await feed('head2')).items.find((i) => i.title === shared.title).cancelled, true);
});

test('events from Excel: template, preview, mistakes, duplicates, draft or sent for approval, one school only', { skip }, async () => {
  const ExcelJS = require('exceljs');
  const year = 2037;
  const bytes = (path, who) => request({ port, path, cookie: P[who].cookie, binary: true });
  const t = await bytes(`/api/calendar/events/template.xlsx?year=${year}`, 'head');
  assert.equal(t.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(t.body);
  const ws = wb.getWorksheet('Events');
  assert.deepEqual(ws.getRow(1).values.slice(1), ['Event Title', 'Category', 'Start Date', 'End Date', 'Start Time', 'End Time', 'Target Audience', 'Venue', 'Description', 'Term (optional)']);

  ws.addRow(['Parents meeting', "Parents' Events", new Date(Date.UTC(year, 1, 14)), '', new Date(Date.UTC(1899, 11, 30, 9, 0)), '12:00', 'Parents, Teachers', 'Hall', 'About term one', 1]);
  ws.addRow(['Science week', 'Academic / Terms', '2037-03-02', '2037-03-06', '', '', '', '', '', '']);
  ws.addRow(['science  week', 'Academic / Terms', '2037-03-02', '', '', '', '', '', '', '']);
  ws.addRow(['No', 'Wizardry', '2036-01-01', 'soon', '25:00', '', 'Martians', '', '', 3]);
  const file = Buffer.from(await wb.xlsx.writeBuffer());
  const upload = (who, q = '') => request({ port, method: 'POST', path: `/api/calendar/events/import/read?year=${year}${q}`, cookie: P[who].cookie, rawBody: file, headers: { 'content-type': 'application/octet-stream' } });
  assert.equal((await upload('teacher')).status, 403);
  assert.equal((await upload('adir', `&school=${school.id}`)).status, 403, 'imports are for the school itself');
  const read = await upload('head', `&school=${other.id}`);
  assert.equal(read.status, 200, JSON.stringify(read.json));
  const rows = read.json.rows;
  assert.equal(rows.length, 4);
  assert.deepEqual([rows[0].startsOn, rows[0].startTime, rows[0].category], ['2037-02-14', '09:00', 'parents']);
  assert.deepEqual(rows[0].errors, {});
  assert.equal(rows[2].duplicate, 'file');
  assert.deepEqual(Object.keys(rows[3].errors).sort(), ['audience', 'category', 'endsOn', 'startTime', 'startsOn', 'term', 'title']);
  const count = async (sid) => Number((await db('school_events').where({ school_id: sid, year }).count({ n: '*' }).first()).n);
  assert.equal(await count(school.id), 0, 'reading saves nothing');

  const save = (who, list, extra = {}) => as(who, 'POST', '/api/calendar/events/import', { year, rows: list, ...extra });
  assert.equal((await save('head', rows)).status, 400, 'mistakes');
  assert.equal((await save('head', rows.slice(0, 3))).status, 409, 'a duplicate not confirmed');
  assert.equal((await save('head', rows.slice(0, 2), { submit: true })).status, 409, 'terms are needed to send it');
  assert.equal(await count(school.id), 0, 'all or nothing');
  const told = async () => Number((await db('parent_notices').where({ school_id: school.id }).count({ n: '*' }).first()).n);
  const before = await told();
  const done = await save('head', rows.slice(0, 2), { schoolId: other.id });
  assert.equal(done.status, 201, JSON.stringify(done.json));
  assert.equal(await count(school.id), 2);
  assert.equal(await count(other.id), 0, 'never into another school');
  const feed = (await as('head', 'GET', `/api/calendar/feed?year=${year}`)).json;
  assert.equal(feed.items.length, 2, 'a week is one record');
  assert.ok(feed.items.every((i) => i.approval === 'draft'));
  assert.equal(feed.items.find((i) => i.title === 'Parents meeting').term, 1);
  assert.equal(await told(), before, 'nothing is told before approval');
  assert.equal((await as('head2', 'GET', `/api/calendar/feed?year=${year}`)).json.items.length, 0);

  const again = (await as('head', 'POST', '/api/calendar/events/import/check', { year, rows: rows.slice(0, 1) })).json.rows[0];
  assert.equal(again.duplicate, 'calendar');

  for (const [term, opensOn, closesOn] of [[1, '2037-01-12', '2037-06-05'], [2, '2037-07-13', '2037-12-04']]) await as('head', 'POST', '/api/calendar/terms', { year, term, opensOn, closesOn });
  // "Examinations / Sets" stays examinations after the preview; "Academic" typed in a file means Academic / Terms.
  for (const [title, category] of [['Mock sets', 'academic'], ['Exam week', 'Examinations / Sets'], ['Reading week', 'Academic']]) {
    assert.equal((await save('head', [{ title, category, startsOn: '2037-04-06' }])).status, 201);
  }
  const kept = await db('school_events').where({ school_id: school.id, year, starts_on: '2037-04-06' }).orderBy('id').pluck('category');
  assert.deepEqual(kept, ['academic', 'academic', 'study']);

  const sent = await save('head', [{ title: 'Sports day', category: 'activity', startsOn: '2037-09-19' }], { submit: true });
  assert.equal(sent.status, 201, JSON.stringify(sent.json));
  assert.equal((await as('head', 'GET', `/api/calendar/feed?year=${year}`)).json.schools[0].approval.status, 'submitted');
  assert.equal(await told(), before);
  assert.equal((await as('adir', 'POST', '/api/calendar/approve', { year, schoolId: school.id })).status, 200);
  assert.ok(await told() > before, 'parents hear after approval');
});

test('the Assistant Director comments on a day, a month and the year; the school reads and marks them done', { skip }, async () => {
  const base = { schoolId: school.id, year: YEAR };
  assert.equal((await as('head', 'POST', '/api/calendar/comments', { ...base, scope: 'year', body: 'Not mine to write' })).status, 403);
  assert.equal((await as('adir', 'POST', '/api/calendar/comments', { ...base, scope: 'day', day: '2020-01-01', body: 'Wrong year' })).status, 400);
  assert.equal((await as('adir', 'POST', '/api/calendar/comments', { ...base, scope: 'month', month: 13, body: 'Wrong month' })).status, 400);
  assert.equal((await as('adir', 'POST', '/api/calendar/comments', { ...base, scope: 'year', body: ' ' })).status, 400);
  const add = async (extra) => { const r = await as('adir', 'POST', '/api/calendar/comments', { ...base, ...extra }); assert.equal(r.status, 201, JSON.stringify(r.json)); return r.json.id; };
  const dayId = await add({ scope: 'day', day: `${YEAR}-03-14`, body: 'Move the meeting.' });
  await add({ scope: 'month', month: 3, body: 'March is full.' });
  const yearId = await add({ scope: 'year', body: 'Add the sports days.' });

  const path = `/api/calendar/comments?year=${YEAR}&school=${school.id}`;
  let r = await as('head', 'GET', path);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.comments.map((c) => c.scope), ['day', 'month', 'year']);
  assert.equal(r.json.comments[0].day, `${YEAR}-03-14`);
  assert.equal((await as('teacher', 'GET', path)).status, 403);
  assert.deepEqual((await as('head2', 'GET', path)).json.comments, [], 'another school gets only its own');
  assert.equal((await as('head2', 'POST', `/api/calendar/comments/${dayId}/done`, {})).status, 404);
  assert.equal((await as('adir', 'POST', `/api/calendar/comments/${dayId}/done`, {})).status, 403);
  assert.equal((await as('head', 'POST', `/api/calendar/comments/${dayId}/done`, {})).status, 200);
  assert.equal((await as('head', 'DELETE', `/api/calendar/comments/${yearId}`)).status, 403);
  assert.equal((await as('adir', 'DELETE', `/api/calendar/comments/${yearId}`)).status, 200);
  r = await as('head', 'GET', path);
  assert.equal(r.json.comments.length, 2);
  assert.ok(r.json.comments[0].doneAt && r.json.comments[0].doneBy);
  const bell = await as('head', 'GET', '/api/notifications');
  assert.match(JSON.stringify(bell.json), /Comment on the school calendar/);
});

test('the Super Admin can choose a strong temporary password; the person must change it', { skip }, async () => {
  assert.equal((await as('head', 'POST', `/api/users/${P.teacher.id}/reset-password`, { password: 'Chosen-Pass-2027-kw' })).status, 403);
  assert.equal((await as('super', 'POST', `/api/users/${P.teacher.id}/reset-password`, { password: 'short' })).status, 400);
  const r = await as('super', 'POST', `/api/users/${P.teacher.id}/reset-password`, { password: 'Chosen-Pass-2027-kw' });
  assert.deepEqual([r.status, r.json.tempPassword], [200, null], 'the password is not sent back');
  const u = await db('users').where({ id: P.teacher.id }).first('username', 'must_change_password', 'temp_password_expires_at');
  assert.ok(u.must_change_password && u.temp_password_expires_at);
  const login = await request({ port, method: 'POST', path: '/api/auth/login', body: { username: u.username, password: 'Chosen-Pass-2027-kw' } });
  assert.deepEqual([login.status, login.json.mustChangePassword], [200, true]);
});
