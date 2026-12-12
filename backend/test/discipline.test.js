// Discipline office and prefects (2026-12-08). Needs TEST_DATABASE_URL (a migrated, seeded TEST database).
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `d${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port; let school; let cls;
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });
const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });
const kid = async (n, sex = 'F') => (await db('students').insert({ school_id: school.id, class_id: cls.id, admission_no: `${n}${tag}`.slice(0, 20), first_name: n, last_name: 'T', full_name: `${n} T ${tag}`.toUpperCase(), sex, created_by: P.head.id, updated_by: P.head.id }).returning('*'))[0];

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `ds${tag}`.slice(0, 20), name: `Discipline School ${tag}`, short_name: `DS ${tag}`.slice(0, 60), receipt_prefix: `D${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  for (const [key, role] of [['disc', 'disc'], ['second', 'second'], ['head', 'head'], ['teacher', 'teacher'], ['teacher2', 'teacher'], ['acad', 'acad'], ['bursar', 'bursar']]) {
    const username = `ds_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: school.id, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0] };
  }
  [cls] = await db('classes').insert({ school_id: school.id, level: 'P6', name: 'PRIMARY SIX', short_name: 'P 6', stream: `D${tag}`.slice(0, 20), curriculum: 'new', created_by: P.head.id }).returning('*');
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('discipline: report, decide, Head Master approves a suspension, parent told, closed; teachers see their own', { skip }, async () => {
  const juma = await kid('Juma', 'M'); const neema = await kid('Neema');
  assert.equal((await as('bursar', 'GET', '/api/discipline/meta')).status, 403);
  const c = { studentId: juma.id, happenedOn: day(-1), place: 'Dormitory', category: 'fighting', severity: 'serious', what: 'Fought with another pupil after evening prep.', witnesses: 'Two prefects' };
  assert.equal((await as('teacher', 'POST', '/api/discipline', { ...c, happenedOn: day(1) })).status, 400, 'not in the future');
  assert.equal((await as('teacher', 'POST', '/api/discipline', { ...c, category: 'dancing' })).status, 400);
  assert.equal((await as('acad', 'POST', '/api/discipline', c)).status, 403, 'the Academic Master looks');
  let r = await as('teacher', 'POST', '/api/discipline', c);
  assert.equal(r.status, 201, JSON.stringify(r.json)); const id = r.json.id; assert.match(r.json.number, /\/DC\.0001$/);
  r = await as('teacher2', 'POST', '/api/discipline', { ...c, studentId: neema.id, category: 'late', severity: 'minor', what: 'Came after the assembly three days this week.' });
  const id2 = r.json.id;

  // Who sees what
  assert.deepEqual((await as('teacher', 'GET', '/api/discipline?status=all')).json.cases.map((x) => x.id), [id], 'a teacher sees the cases he/she reported');
  assert.equal((await as('teacher', 'GET', `/api/discipline/${id2}`)).status, 404);
  assert.equal((await as('acad', 'GET', '/api/discipline')).json.cases.length, 2);
  assert.equal((await as('teacher', 'GET', '/api/discipline/pupils-register')).status, 403);
  const told = async (who, text) => (await as(who, 'GET', '/api/notifications')).json.items.some((n) => n.summary.includes(text));
  assert.equal(await told('disc', juma.full_name), true);

  // Decide: a suspension by the Discipline Master waits for the Head Master.
  assert.equal((await as('teacher', 'POST', `/api/discipline/${id}/decide`, { action: 'warning', note: 'Warned' })).status, 403);
  assert.equal((await as('disc', 'POST', `/api/discipline/${id}/decide`, { action: 'suspension', note: 'Home for 3 days', suspensionDays: 0, suspensionFrom: day(1) })).status, 400);
  r = await as('disc', 'POST', `/api/discipline/${id}/decide`, { action: 'suspension', note: 'Home for 3 days with the parent.', suspensionDays: 3, suspensionFrom: day(1), followUpOn: day(7) });
  assert.equal(r.json.status, 'waiting');
  assert.equal(await told('head', 'for the Head Master'), true);
  assert.equal((await as('disc', 'POST', `/api/discipline/${id}/close`, { note: 'Done' })).status, 409, 'not approved yet');
  assert.equal((await as('second', 'POST', `/api/discipline/${id}/head`, { approve: true })).status, 403);
  assert.equal((await as('head', 'POST', `/api/discipline/${id}/head`, { approve: false })).status, 400, 'a return needs a note');
  assert.equal((await as('head', 'POST', `/api/discipline/${id}/head`, { approve: false, note: 'Two days is enough; call the parent first.' })).status, 200);
  assert.equal((await as('disc', 'GET', `/api/discipline/${id}`)).json.case.status, 'open');
  await as('disc', 'POST', `/api/discipline/${id}/decide`, { action: 'suspension', note: 'Two days at home.', suspensionDays: 2, suspensionFrom: day(1), followUpOn: day(7) });
  assert.equal((await as('head', 'POST', `/api/discipline/${id}/head`, { approve: true })).status, 200);
  r = await as('teacher', 'GET', `/api/discipline/${id}`);
  assert.equal(r.json.case.status, 'decided'); assert.equal(r.json.case.suspensionTo, day(2)); assert.equal(r.json.guardians.length, 0, 'a teacher does not get the phone numbers');
  assert.equal(await told('teacher', 'approved by the Head Master'), true, 'the teacher who reported hears the decision');

  // Parent and closing
  assert.equal((await as('disc', 'POST', `/api/discipline/${id}/parent`, { how: 'app', text: 'short' })).status, 400);
  assert.equal((await as('disc', 'POST', `/api/discipline/${id}/parent`, { how: 'app', text: 'Juma is suspended for two days from tomorrow. Please come to school with him on his return.' })).status, 201);
  assert.equal((await db('parent_notices').where({ student_id: juma.id, kind: 'discipline' })).length, 1);
  assert.equal((await as('second', 'POST', `/api/discipline/${id}/notes`, { text: 'Came back with the father; apologised.', followUp: true })).status, 201);
  assert.equal((await as('disc', 'POST', `/api/discipline/${id}/close`, { note: 'Suspension served, behaviour good since.' })).status, 200);
  assert.equal((await as('disc', 'POST', `/api/discipline/${id}/notes`, { text: 'After closing' })).status, 403);
  r = await as('disc', 'GET', `/api/discipline/${id}`);
  assert.deepEqual(r.json.notes.map((n) => n.kind), ['close', 'follow', 'parent', 'head', 'decision', 'head', 'decision', 'report']);

  // The Head Master decides a suspension himself: no waiting.
  r = await as('teacher', 'POST', '/api/discipline', { ...c, happenedOn: day(0), what: 'Fought again in the dining hall.' });
  assert.equal((await as('head', 'POST', `/api/discipline/${r.json.id}/decide`, { action: 'suspension', note: 'Five days.', suspensionDays: 5, suspensionFrom: day(1) })).json.status, 'decided');

  // Dismiss
  assert.equal((await as('disc', 'POST', `/api/discipline/${id2}/dismiss`, { note: 'x' })).status, 400);
  assert.equal((await as('disc', 'POST', `/api/discipline/${id2}/dismiss`, { note: 'The bus was late that week.' })).status, 200);
  r = await as('disc', 'GET', '/api/discipline/pupils-register');
  assert.equal(r.json.pupils.length, 1, 'dismissed cases are not in the register'); assert.equal(r.json.pupils[0].cases, 2); assert.equal(r.json.pupils[0].suspensions, 2);
  const x = await request({ port, path: '/api/discipline/export.xlsx?status=all', cookie: P.acad.cookie, binary: true });
  assert.equal(x.status, 200);
  assert.equal((await request({ port, path: `/api/discipline/${id}/print.html`, cookie: P.disc.cookie, binary: true })).status, 200);
  await assert.rejects(db('discipline_cases').where({ id }).del(), /never deleted|permission denied/);
  await assert.rejects(db('discipline_cases').where({ id }).update({ what: 'x' }), /finished/);
});

test('prefects: posts, appointed, election with paper votes, the Head Master approves', { skip }, async () => {
  const a = await kid('Asha'); const b = await kid('Bahati'); const z = await kid('Zuberi', 'M'); const y = await kid('Yusuf', 'M');
  assert.equal((await as('teacher', 'POST', '/api/prefects/posts', { name: 'Head Prefect' })).status, 403);
  let r = await as('disc', 'POST', '/api/prefects/posts', { name: 'Head Girl', seats: 1, sex: 'girls', sn: 1 });
  assert.equal(r.status, 201); const girl = r.json.id;
  const boys = (await as('disc', 'POST', '/api/prefects/posts', { name: 'Sports Prefect', seats: 2, sex: 'any', sn: 2 })).json.id;
  assert.equal((await as('disc', 'POST', '/api/prefects/posts', { name: 'head girl' })).status, 409, 'same name');

  r = await as('disc', 'GET', '/api/prefects/pupils?q=Zuberi');
  assert.equal(r.json.pupils[0]?.sex, 'M', 'the pupil search gives the sex for boys / girls posts');
  assert.equal((await as('teacher', 'GET', '/api/prefects/pupils?q=Zuberi')).status, 403);

  // Appointed
  assert.equal((await as('disc', 'POST', '/api/prefects', { postId: girl, studentId: z.id })).status, 400, 'the post is for girls');
  r = await as('disc', 'POST', '/api/prefects', { postId: girl, studentId: a.id });
  assert.equal(r.status, 201); const asha = r.json.id;
  assert.equal((await as('disc', 'POST', '/api/prefects', { postId: girl, studentId: b.id })).status, 409, 'one seat');
  assert.equal((await as('teacher', 'GET', '/api/prefects')).json.prefects.length, 1, 'teachers see the list');

  // Election
  r = await as('disc', 'POST', '/api/prefects/elections', { title: 'Prefect elections', heldOn: day(0) });
  assert.equal(r.status, 201); const el = r.json.id;
  for (const [post, s] of [[girl, a], [girl, b], [boys, z], [boys, y], [boys, b]]) assert.equal((await as('disc', 'POST', `/api/prefects/elections/${el}/candidates`, { postId: post, studentId: s.id })).status, 201);
  assert.equal((await as('disc', 'POST', `/api/prefects/elections/${el}/candidates`, { postId: girl, studentId: a.id })).status, 409);
  let d = (await as('disc', 'GET', `/api/prefects/elections/${el}`)).json;
  const cid = (post, s) => d.candidates.find((k) => k.postId === post && k.studentId === s.id).id;
  const votes = { [cid(girl, a)]: 40, [cid(girl, b)]: 55, [cid(boys, z)]: 30, [cid(boys, y)]: 30, [cid(boys, b)]: 30 };
  assert.equal((await as('disc', 'POST', `/api/prefects/elections/${el}/votes`, { voters: 100, votes: { ...votes, [cid(girl, a)]: 101 } })).status, 400, 'more votes than voters');
  assert.equal((await as('disc', 'POST', `/api/prefects/elections/${el}/votes`, { voters: 100, votes, count: true })).status, 409, 'tie for the last seat');
  votes[cid(boys, b)] = 29;
  assert.equal((await as('disc', 'POST', `/api/prefects/elections/${el}/votes`, { voters: 100, spoilt: 2, votes, count: true })).status, 200);
  assert.equal((await as('disc', 'POST', `/api/prefects/elections/${el}/approve`, { approve: true })).status, 403);
  assert.equal((await request({ port, path: `/api/prefects/elections/${el}/print.html`, cookie: P.head.cookie, binary: true })).status, 200);
  assert.equal((await as('head', 'POST', `/api/prefects/elections/${el}/approve`, { approve: true })).status, 200);
  r = await as('head', 'GET', '/api/prefects');
  const now = r.json.prefects;
  assert.deepEqual(now.map((p) => p.student).sort(), [b.full_name, y.full_name, z.full_name].sort(), 'Bahati is Head Girl; Zuberi and Yusuf are Sports Prefects');
  assert.equal((await db('prefects').where({ id: asha }).first()).end_reason, 'New election: PREFECT ELECTIONS'.replace('PREFECT ELECTIONS', 'Prefect elections'));
  assert.equal((await as('head', 'POST', `/api/prefects/elections/${el}/approve`, { approve: true })).status, 409, 'once');
  const year = Number(day(0).slice(0, 4));
  assert.equal((await as('acad', 'GET', `/api/prefects?year=${year}`)).json.prefects.length, 4, 'by year: also the one who ended');
  const p = now.find((x) => x.studentId === z.id).id;
  assert.equal((await as('disc', 'POST', `/api/prefects/${p}/end`, { reason: '' })).status, 400);
  assert.equal((await as('disc', 'POST', `/api/prefects/${p}/end`, { reason: 'Left the school' })).status, 200);
  await assert.rejects(db('prefects').where({ id: p }).del(), /never deleted|permission denied/);
  assert.equal((await request({ port, path: '/api/prefects/export.xlsx', cookie: P.teacher.cookie, binary: true })).status, 200);
});
