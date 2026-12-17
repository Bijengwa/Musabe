// Teach the whole school year 2026 THROUGH THE WEBSITE'S OWN API, signed in as each person, into the DEVELOPMENT
// database named in .env: the Head Master writes the school calendar (the Assistant Director approves it), the Academic
// Master plans (who teaches what, timetables, tests, exams), teachers write their lessons week by week and type marks,
// the Academic Master checks them, the Head Master releases them and the report cards, and the pupils elect prefects.
//
//   LOAD_PASSWORDS="first|second" FILL_DB=<database name> node scripts/demo/year-2026.js           the year
//   LOAD_PASSWORDS="first|second" FILL_DB=<database name> node scripts/demo/year-2026.js --close   results and graduation
//
// Everything written is TEST DATA and much of it cannot be deleted (lesson records, class history). Take a backup first.
// Passwords come from the environment and are never saved. FILL_DB must repeat the database name, so it cannot run by
// accident; it refuses to run in production. A person who still has the temporary password (the second one) chooses a
// password at the first sign-in, as the website requires: a random one, held only in memory. At the end (also after a
// failure) the Super Admin gives those accounts the temporary password again, so they are left as they were found.
const crypto = require('crypto');
const path = require('path');
const ExcelJS = require('exceljs');
const ROOT = path.join(__dirname, '..', '..');
require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });

const passwords = String(process.env.LOAD_PASSWORDS || '').split('|').filter(Boolean);
if (passwords.length !== 2) { console.error('Set LOAD_PASSWORDS="staff password|temporary password of teachers".'); process.exit(1); }
if (process.env.NODE_ENV === 'production' || !process.env.FILL_DB || process.env.FILL_DB !== process.env.DATABASE_NAME) {
  console.error('This writes test data. Set FILL_DB to the development database named in .env.'); process.exit(1);
}
const YEAR = 2026;
const CLOSE = process.argv.includes('--close');
// Nothing leaves this computer: no SMS, no phone alerts, no live-update service.
Object.assign(process.env, { PUSH_ALERTS: 'off', SMS_PROVIDER: '', NEON_REALTIME_URL: '', NEON_REALTIME_SECRET: '', API_RATE_LIMIT: '10000000', UPLOAD_RATE_LIMIT: '10000000' });

// The website refuses old lessons and tests that start in the past, so this process alone pretends it is the day being
// taught. Only "new Date()" moves; Date.now() stays real, so sign-ins keep working.
const RealDate = Date;
let shift = 0;
global.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + shift); }
};
const at = (day, time = '07:00') => { shift = new RealDate(`${day}T${time}:00+03:00`).getTime() - RealDate.now(); };

// ---------- a small website client ----------
let base; let db;
const jars = new Map(); const good = new Map();
async function signIn(u) {
  const order = good.has(u.username) ? [good.get(u.username)] : u.role === 'teacher' ? [...passwords].reverse() : passwords;
  for (const password of order) {
    const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ username: u.username, password, remember: true }) });
    if (!r.ok) continue;
    const j = await r.json().catch(() => ({}));
    jars.set(u.username, r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '));
    good.set(u.username, password);
    if (j.mustChangePassword) { // the first sign-in: choose a password, as the website asks
      const own = crypto.randomBytes(18).toString('base64url');
      await api(u, 'POST', '/api/auth/change-password', { currentPassword: password, newPassword: own });
      good.set(u.username, own); changed.set(u.username, u);
    }
    return;
  }
  throw new Error(`Cannot sign in as ${u.username}`);
}
const changed = new Map();

// The Super Admin (a main or an extra role) gives a temporary password, as on the Staff page.
async function superAdmin() {
  const u = await db('users as u').where('u.active', true).where((q) => q.where('u.role', 'super')
    .orWhereExists(db('user_roles as r').whereRaw("r.user_id = u.id and r.role = 'super' and r.active"))).first('u.id', 'u.username', 'u.role');
  if (!u) throw new Error('There is no Super Admin.');
  const who = { ...u, role: 'super' };
  await signIn(who);
  if (u.role !== 'super') await api(who, 'POST', '/api/me/role', { role: 'super' });
  return who;
}
const temporary = (sup, id) => api(sup, 'POST', `/api/users/${id}/reset-password`, { password: passwords[1] });
async function restore() {
  if (!changed.size) return;
  const sup = await superAdmin();
  for (const u of changed.values()) await soft('give the temporary password again', () => temporary(sup, u.id));
  console.log(`${changed.size} accounts have the temporary password again and choose their own at the first sign-in.`);
  changed.clear();
}
async function api(u, method, url, body, { raw, headers = {}, binary } = {}, again = false) {
  if (!jars.has(u.username)) await signIn(u);
  const r = await fetch(base + url, { method, headers: { Cookie: jars.get(u.username), Origin: base, ...(raw ? { 'Content-Type': 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: raw || (body ? JSON.stringify(body) : undefined) });
  if (r.status === 401 && !again) { jars.delete(u.username); return api(u, method, url, body, { raw, headers, binary }, true); }
  if (binary && r.ok) return Buffer.from(await r.arrayBuffer());
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(`${u.username} ${method} ${url}: ${r.status} ${j.error || ''}`); e.status = r.status; e.reason = j.error; throw e; }
  return j;
}
const skipped = new Map();
const soft = async (what, fn) => { try { return await fn(); } catch (e) { const k = `${what}: ${e.reason || e.message}`; if (!skipped.has(k)) console.log(`   ! ${k}  [${e.message.slice(0, 160)}]`); skipped.set(k, (skipped.get(k) || 0) + 1); return null; } };
async function pool(list, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) await fn(list[i++]); })); }

// ---------- dates ----------
const addDays = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// ---------- repeatable "random" numbers ----------
function rnd(...keys) { let h = 2166136261; for (const ch of keys.join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; }
const markFor = (studentId, subjectId, title, progress) => Math.max(4, Math.min(99, Math.round(
  30 + rnd('able', studentId) * 48 + (rnd('subject', studentId, subjectId) - 0.5) * 18 + (rnd('day', studentId, subjectId, title) - 0.5) * 20 + progress * 8)));

// A plain one-page PDF used as the lesson summary.
const summaryPdf = (teacher) => Buffer.from(`%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 120] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length 90 >> stream
BT /F1 12 Tf 20 70 Td (TEST DATA - lesson summary of ${teacher.replace(/[^A-Za-z .]/g, '')}) Tj ET
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R >>
%%EOF
`);

// The exams of each school. The primary calendar already names its "Set" examinations: the same names and weeks.
const exam = (term, name, from, to, cards = false) => ({ term, name, from, to, cards, set: {} });
const PRIMARY_EXAMS = [
  exam(1, 'Set 1 Examination', '2026-02-16', '2026-02-20'), exam(1, 'Set 2 Examination', '2026-05-11', '2026-05-15', true),
  exam(2, 'Set 3 Examination', '2026-08-24', '2026-08-28'), exam(2, 'Annual Examination', '2026-11-09', '2026-11-13', true),
];
const SECONDARY_EXAMS = [
  exam(1, 'Mid-term test', '2026-03-16', '2026-03-20'), exam(1, 'Terminal Examination', '2026-05-18', '2026-05-22', true),
  exam(2, 'Mid-term test', '2026-08-31', '2026-09-04'), exam(2, 'Annual Examination', '2026-11-09', '2026-11-13', true),
];
const TERMS = [
  { term: 1, opensOn: '2026-01-12', closesOn: '2026-06-05', breakFrom: '2026-03-27', breakTo: '2026-04-07' },
  { term: 2, opensOn: '2026-07-06', closesOn: '2026-12-11', breakFrom: '2026-09-07', breakTo: '2026-09-14' },
];
// The holidays that move with the moon or with Easter (the fixed ones come from the website's "national holidays").
const MOVING = [['2026-03-20', 'Eid al-Fitr'], ['2026-04-03', 'Good Friday'], ['2026-04-06', 'Easter Monday'], ['2026-05-27', 'Eid al-Hajj'], ['2026-08-26', 'Maulid']];
const WEEKLY = { pre: ['P4', 'P7'], boys: ['F2', 'F4'], girls: ['F2', 'F4'] };
const POSTS = {
  pre: [['Head Boy', 1, 'boys'], ['Head Girl', 1, 'girls'], ['Games Prefect', 2, 'any'], ['Health Prefect', 2, 'any']],
  boys: [['Head Prefect', 1, 'boys'], ['Academic Prefect', 1, 'boys'], ['Discipline Prefect', 2, 'boys'], ['Games Prefect', 2, 'boys']],
  girls: [['Head Girl', 1, 'girls'], ['Academic Prefect', 1, 'girls'], ['Discipline Prefect', 2, 'girls'], ['Games Prefect', 2, 'girls']],
};
const STAND = { pre: ['P5', 'P6'], boys: ['F3'], girls: ['F3'] };
const LAST_WEEK = '2026-11-23';

async function start() {
  const app = require(path.join(ROOT, 'src', 'server'));
  db = require(path.join(ROOT, 'src', 'db'));
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
  console.log(`Database: ${db.client.config.connection.database}`);
  return server;
}
const staff = () => db('users').where({ active: true }).select('id', 'username', 'full_name', 'role', 'school_id').orderBy('id');
async function schoolList(users) {
  const out = [];
  for (const s of await db('schools').where({ active: true }).orderBy('id').select('id', 'code', 'short_name')) {
    const of = (role) => users.find((u) => u.school_id === s.id && u.role === role);
    const exams = (s.code === 'pre' ? PRIMARY_EXAMS : SECONDARY_EXAMS).map((x) => ({ ...x, set: null }));
    out.push({ ...s, of, acad: of('acad'), head: of('head'), secondary: s.code !== 'pre', exams });
  }
  return out;
}

// The pupils elect their prefects: the Head Master makes the posts and the election, types the paper count and approves.
async function elections(s) {
  const posts = [];
  for (const [i, [name, seats, sex]] of POSTS[s.code].entries()) {
    const made = await soft('prefect post', () => api(s.head, 'POST', '/api/prefects/posts', { schoolId: s.id, name, seats, sex, sn: i + 1 }));
    if (made) posts.push({ id: made.id, name, seats, sex });
  }
  const e = await soft('election', () => api(s.head, 'POST', '/api/prefects/elections', { schoolId: s.id, title: `Prefect elections ${YEAR}`, heldOn: '2026-02-06', year: YEAR, term: 1 }));
  if (!e || !posts.length) return;
  const pupils = await db('students as x').join('classes as c', 'c.id', 'x.class_id').where({ 'x.school_id': s.id, 'x.status': 'active' }).whereIn('c.level', STAND[s.code]).select('x.id', 'x.sex');
  pupils.sort((a, b) => rnd('stand', a.id) - rnd('stand', b.id));
  const standing = new Set();
  for (const p of posts) {
    let n = 0;
    for (const x of pupils) {
      if (n >= p.seats + 2) break;
      if (standing.has(x.id) || (p.sex === 'boys' && x.sex !== 'M') || (p.sex === 'girls' && x.sex !== 'F')) continue;
      if (await soft('candidate', () => api(s.head, 'POST', `/api/prefects/elections/${e.id}/candidates`, { schoolId: s.id, postId: p.id, studentId: x.id }))) { standing.add(x.id); n++; }
    }
  }
  const view = await api(s.head, 'GET', `/api/prefects/elections/${e.id}?school=${s.id}`);
  const voters = Math.max(100, pupils.length);
  const votes = {}; const place = new Map();
  for (const k of view.candidates) { const n = place.get(k.postId) || 0; place.set(k.postId, n + 1); votes[k.id] = Math.round(voters * 0.6) - n * 17 - Math.floor(rnd('vote', k.id) * 9); }
  await soft('count votes', () => api(s.head, 'POST', `/api/prefects/elections/${e.id}/votes`, { schoolId: s.id, voters, spoilt: 3, votes, count: true }));
  const done = await soft('approve prefects', () => api(s.head, 'POST', `/api/prefects/elections/${e.id}/approve`, { schoolId: s.id, approve: true }));
  console.log(`   ${s.code}: ${view.candidates.length} candidates, ${done?.prefects || 0} prefects elected and approved by the Head Master`);
}

// Results of the year: who passes, who repeats, who graduates; the Head Master closes the year.
async function closeYear() {
  const server = await start();
  at('2026-12-04', '10:00');
  const schools = await schoolList(await staff());
  for (const s of schools) await girlsAcademic(s);
  for (const s of schools) {
    const view = await api(s.acad, 'GET', `/api/years/${YEAR}/decisions?school=${s.id}`);
    const average = new Map((await db('academic_exam_marks as m').join('academic_exam_papers as p', 'p.id', 'm.paper_id').where({ 'p.school_id': s.id, 'p.year': YEAR }).where('m.absent', false)
      .groupBy('m.student_id').select('m.student_id', db.raw('avg(m.percent) as a'))).map((r) => [r.student_id, Number(r.a)]));
    const decisions = view.levels.flatMap((l) => l.students.map((x) => ({ studentId: x.id,
      decision: !l.next ? 'graduate' : l.level !== 'PP1' && l.level !== 'PP2' && average.has(x.id) && average.get(x.id) < 38 ? 'repeat' : 'promote' })));
    for (let i = 0; i < decisions.length; i += 2000) await api(s.acad, 'PUT', `/api/years/${YEAR}/decisions?school=${s.id}`, { schoolId: s.id, decisions: decisions.slice(i, i + 2000) });
    const r = await api(s.head, 'POST', `/api/years/${YEAR}/close?school=${s.id}`, { schoolId: s.id });
    console.log(`   ${s.code}: year ${YEAR} closed. ${r.promote} promoted, ${r.repeat} repeat, ${r.graduate} graduated`);
  }
  await restore();
  server.close(); await db.destroy(); process.exit(0);
}

// What must be there before the year can be taught.
async function prepare() {
  // The website only creates later years, and 2027 was created first: put 2026 before it, here only.
  for (const s of await db('schools').where({ active: true }).select('id')) {
    if (await db('academic_years').where({ school_id: s.id, year: YEAR }).first('id')) continue;
    const open = await db('academic_years').where({ school_id: s.id, status: 'current' }).first();
    await db.transaction(async (trx) => {
      if (open) await trx('academic_years').where({ id: open.id }).update({ status: 'planned' });
      await trx('academic_years').insert({ school_id: s.id, year: YEAR, status: 'current', opened_by: open?.opened_by });
    });
  }
  // The pupils were typed in this December: count them in their class from January, so their progress shows.
  const moved = await db.raw(`update student_class_history h set from_date = '${YEAR}-01-01' from students s
    where s.id = h.student_id and s.status = 'active' and h.to_date is null and h.from_date > '${YEAR}-01-01'
    and not exists (select 1 from student_class_history o where o.student_id = h.student_id and o.id <> h.id)`);
  console.log(`   2026 opened as the school year; ${moved.rowCount} pupils counted in their class from January`);
}

// Girls Secondary has no Academic Master: its School Admin adds one, with the same temporary password as the teachers.
const DEMO = 'demo.academic.girls';
async function girlsAcademic(s) {
  const have = s.of('acad');
  if (have && have.username !== DEMO) return;
  let u = have;
  if (!u) {
    const made = await api(s.of('sadmin'), 'POST', '/api/users', { fullName: 'Demo Academic Master', role: 'acad', username: DEMO, phone: '0700000026', schoolId: s.id });
    u = { id: made.user.id, username: DEMO, role: 'acad', school_id: s.id, full_name: made.user.fullName };
    console.log(`   girls: added the account ${DEMO} (there was no Academic Master)`);
  }
  await temporary(await superAdmin(), u.id);
  jars.delete(DEMO); good.delete(DEMO);
  s.acad = u;
}

async function main() {
  const server = await start();
  const { runWeekly } = require(path.join(ROOT, 'src', 'routes', 'exam-sets'));
  at('2026-01-09');
  console.log('Getting ready ...');
  await prepare();
  let users = await staff();
  const schools = await schoolList(users);
  for (const s of schools) await girlsAcademic(s);
  users = await staff();
  const byId = new Map(users.map((u) => [u.id, u]));

  console.log('Head Master: terms, holidays, tests and exams on the school calendar; the Assistant Director approves it ...');
  const approver = users.find((u) => u.role === 'adirector');
  for (const s of schools) {
    for (const t of TERMS) await soft('term', () => api(s.head, 'POST', '/api/calendar/terms', { schoolId: s.id, year: YEAR, ...t }));
    await soft('national holidays', () => api(s.head, 'POST', '/api/calendar/events/national', { schoolId: s.id, year: YEAR }));
    const event = (body) => soft('calendar event', () => api(s.head, 'POST', '/api/calendar/events', { schoolId: s.id, category: 'academic', audience: ['students', 'teachers', 'parents'], notify: false, ...body }));
    for (const [day, title] of MOVING) await event({ title, category: 'holiday', startsOn: day, endsOn: day, audience: [] });
    for (const x of s.exams) await event({ title: x.name, startsOn: x.from, endsOn: x.to, term: x.term });
    await event({ title: 'Prefect elections', startsOn: '2026-02-06', endsOn: '2026-02-06', term: 1 });
    await event({ title: `Weekly test (${WEEKLY[s.code].join(', ')})`, startsOn: '2026-06-05', term: null, levels: WEEKLY[s.code], recurrence: 'weekly', until: '2026-11-27' });
    await event({ title: 'Graduation', startsOn: '2026-11-27', endsOn: '2026-11-27', term: 2 });
    await soft('weekly tests plan', () => api(s.acad, 'PUT', '/api/exam-sets/weekly', { schoolId: s.id, year: YEAR, levels: WEEKLY[s.code], weekday: 5, startsOn: '2026-06-01', endsOn: '2026-11-27' }));
    await soft('send calendar', () => api(s.head, 'POST', '/api/calendar/submit', { schoolId: s.id, year: YEAR }));
    await soft('approve calendar', () => api(approver, 'POST', '/api/calendar/approve', { schoolId: s.id, year: YEAR }));
  }

  console.log('Academic Master: classes, teachers, subjects, curriculum; who teaches what; timetables ...');
  for (const s of schools) {
    // Classes that have no teacher for a subject get one, with the Excel of "Who teaches what".
    const file = await api(s.acad, 'GET', `/api/class-subjects/allocation.xlsx?school=${s.id}`, null, { binary: true });
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(file);
    const ws = wb.getWorksheet('Who teaches what');
    const teachers = users.filter((u) => u.school_id === s.id && u.role === 'teacher');
    const load = new Map(teachers.map((t) => [t.username, 0]));
    let head = null; const blank = [];
    ws.eachRow((row) => {
      const cells = [1, 2, 3, 4].map((i) => String(row.getCell(i).text || ''));
      if (!head) { if (cells[1] === 'Subject') head = row.number; return; }
      if (!cells[1]) return;
      // No teacher, or an account that no longer teaches (a switched-off one): the subject needs a teacher.
      if (load.has(cells[3])) load.set(cells[3], load.get(cells[3]) + 1); else { row.getCell(3).value = ''; blank.push(row); }
    });
    for (const row of blank) { const [name] = [...load].sort((a, b) => a[1] - b[1])[0]; row.getCell(4).value = name; load.set(name, load.get(name) + 1); }
    if (blank.length) await api(s.acad, 'POST', `/api/class-subjects/allocation?school=${s.id}`, null, { raw: Buffer.from(await wb.xlsx.writeBuffer()) });

    s.classes = (await db('classes as c').where({ 'c.school_id': s.id, 'c.active': true })
      .whereExists(db('students as x').whereRaw("x.class_id = c.id and x.status = 'active'"))
      .whereExists(db('class_subjects as cs').whereRaw('cs.class_id = c.id and cs.active')).select('c.id', 'c.level', 'c.short_name', 'c.stream'));
    // The Academic Master opens each class: its subjects, their teachers and the syllabus of the curriculum.
    for (const c of s.classes) {
      const view = await api(s.acad, 'GET', `/api/class-subjects/class/${c.id}`);
      const no = view.subjects.filter((x) => !x.syllabus).map((x) => x.shortName);
      console.log(`   ${s.code} ${[c.short_name, c.stream].filter(Boolean).join(' ')}: ${view.subjects.length} subjects, ${view.class.curriculumLabel}${no.length ? `, no syllabus: ${no.join(' ')}` : ''}`);
    }
    for (const term of [1, 2]) {
      const g = await api(s.acad, 'POST', '/api/timetable/generate', { schoolId: s.id, year: YEAR, term, classIds: s.classes.map((c) => c.id), days: 5 });
      await api(s.acad, 'PUT', '/api/timetable/grid', { schoolId: s.id, year: YEAR, term, force: true, grids: g.grids });
    }
    s.entries = await db('academic_timetable_entries').where({ school_id: s.id, year: YEAR }).whereNotNull('teacher_id').whereNotNull('subject_id')
      .whereIn('class_id', s.classes.map((c) => c.id)).select('class_id', 'subject_id', 'teacher_id', 'term', 'day', 'period');
    s.terms = await db('school_terms').where({ school_id: s.id, year: YEAR }).select('term', db.raw('opens_on::text o'), db.raw('closes_on::text c'), db.raw('break_from::text bf'), db.raw('break_to::text bt'));
    s.holidays = [...await db('school_holidays').where({ school_id: s.id, year: YEAR }).select(db.raw('from_date::text f'), db.raw('to_date::text t')),
      ...await db('school_events').where({ school_id: s.id, year: YEAR, category: 'holiday' }).select(db.raw('starts_on::text f'), db.raw('ends_on::text t'))];
    console.log(`   ${s.code}: ${s.classes.length} classes, ${blank.length} subjects given a teacher, ${s.entries.length} timetable lessons`);
  }
  const isOpen = (s, day) => {
    const t = s.terms.find((x) => day >= x.o && day <= x.c);
    if (!t || (t.bf && day >= t.bf && day <= t.bt) || s.holidays.some((h) => day >= h.f && day <= h.t)) return null;
    return t;
  };

  const files = new Map(); const topics = new Map(); const count = new Map();
  const planned = new Map(); // lessons a class-subject gets in the year
  for (const s of schools) for (const e of s.entries) planned.set(`${e.class_id}|${e.subject_id}`, (planned.get(`${e.class_id}|${e.subject_id}`) || 0) + (e.term === 1 ? 18 : 17));
  let lessons = 0; let marks = 0; let papersDone = 0; let cards = 0;

  async function writeLessons(s, monday) {
    const todo = new Map(); // teacher -> lessons of the week
    for (let d = 0; d < 5; d++) {
      const day = addDays(monday, d); const t = isOpen(s, day); if (!t) continue;
      for (const e of s.entries.filter((x) => x.term === t.term && x.day === d + 1)) { if (!todo.has(e.teacher_id)) todo.set(e.teacher_id, []); todo.get(e.teacher_id).push({ ...e, date: day }); }
    }
    await pool([...todo], 8, async ([teacherId, list]) => {
      const u = byId.get(teacherId); if (!u) return;
      if (!files.has(u.id)) {
        const f = await soft('summary file', () => api(u, 'POST', '/api/teaching/files', null, { raw: summaryPdf(u.full_name), headers: { 'X-File-Name': 'test-data-summary.pdf' } }));
        files.set(u.id, f?.id || null);
      }
      for (const l of list) {
        const pair = `${l.class_id}|${l.subject_id}`;
        const roll = rnd('lesson', pair, l.date, l.period);
        if (roll < 0.05) continue; // a few lessons are never written up, as in a real school
        if (!topics.has(pair)) { const r = await soft('topics', () => api(u, 'GET', `/api/teaching/class/${l.class_id}/subject/${l.subject_id}`)); topics.set(pair, r?.topics || []); }
        const n = (count.get(pair) || 0) + 1; count.set(pair, n);
        const list2 = topics.get(pair);
        const per = Math.max(1, Math.floor((planned.get(pair) || 40) / Math.max(1, list2.length || 12)));
        const index = Math.floor((n - 1) / per);
        const body = { classId: l.class_id, subjectId: l.subject_id, day: l.date, period: l.period };
        if (roll < 0.07) Object.assign(body, { kinds: ['absent', 'homework'], absentReason: 'Sick (test data)' });
        else {
          const extra = roll > 0.9 ? ['quiz'] : roll > 0.82 ? ['homework'] : roll > 0.78 ? ['discussion'] : [];
          body.kinds = ['taught', ...extra]; body.fileId = files.get(u.id);
          body.understanding = Math.round(55 + rnd('u', pair, l.date) * 40);
          const topic = list2[Math.min(index, list2.length - 1)];
          if (topic) { body.topicId = topic.id; body.topicDone = n % per === 0 && index < list2.length; }
          else { body.mainTopic = `Topic ${index + 1} (test data)`; body.subTopic = `Lesson ${((n - 1) % per) + 1}`; }
        }
        if (await soft('lesson', () => api(u, 'POST', '/api/teaching/lessons', body))) lessons++;
      }
    });
  }

  // Teachers type and send the marks; the Academic Master checks; the Head Master releases.
  async function markSet(s, setId, name, progress) {
    const papers = await db('academic_exam_papers').where({ exam_set_id: setId }).select('id', 'teacher_id', 'subject_id');
    await pool(papers, 6, async (p) => {
      const u = byId.get(p.teacher_id); const who = u?.role === 'teacher' ? u : s.acad;
      const sheet = await soft('marks sheet', () => api(who, 'GET', `/api/academic/papers/${p.id}/marks`));
      if (!sheet || !sheet.students.length) return;
      const rows = sheet.students.map((x) => (rnd('abs', x.id, name) < 0.015 ? { studentId: x.id, absent: true } : { studentId: x.id, marks: { 1: markFor(x.id, p.subject_id, name, progress) } }));
      for (let i = 0; i < rows.length; i += 400) if (!await soft('marks', () => api(who, 'PUT', `/api/academic/papers/${p.id}/marks`, { rows: rows.slice(i, i + 400) }))) return;
      marks += rows.length;
      if (!await soft('send marks', () => api(who, 'POST', `/api/academic/papers/${p.id}/submit`, {}))) return;
      papersDone++;
      await soft('check marks', () => api(s.acad, 'POST', `/api/academic/papers/${p.id}/review`, { approve: true }));
    });
    await soft('release', () => api(s.head, 'POST', `/api/exam-sets/${setId}/release`, {}));
  }

  async function reportCards(s, term) {
    if (s.secondary) {
      for (const level of [...new Set(s.classes.map((c) => c.level))]) {
        const made = await soft('report cards', () => api(s.acad, 'POST', '/api/secondary-cards/generate', { schoolId: s.id, level, year: YEAR, term }));
        if (made && await soft('release cards', () => api(s.head, 'POST', '/api/secondary-cards/release', { schoolId: s.id, level, year: YEAR, term }))) cards += made.cards;
      }
    } else {
      for (const c of s.classes) {
        if (!await soft('report cards', () => api(s.acad, 'POST', '/api/academic/report-cards/generate', { schoolId: s.id, classId: c.id, year: YEAR, term }))) continue;
        await soft('release cards', () => api(s.head, 'POST', '/api/academic/report-cards/release', { schoolId: s.id, classId: c.id, year: YEAR, term }));
      }
    }
  }

  for (let monday = '2026-01-12'; monday <= LAST_WEEK; monday = addDays(monday, 7)) {
    at(monday);
    await runWeekly(monday);
    for (const s of schools) {
      for (const x of s.exams.filter((e) => e.from === monday)) {
        await soft('school exam', () => api(s.acad, 'POST', '/api/teaching/tests', { title: x.name, kind: 'exam', startDay: x.from, endDay: x.to, note: 'Test data' }));
        for (const c of s.classes) {
          const subs = await db('class_subjects').where({ class_id: c.id, active: true }).orderBy('subject_id').pluck('subject_id');
          for (const [i, subjectId] of subs.entries()) {
            await soft('exam timetable', () => api(s.acad, 'POST', '/api/academic/exam-timetable', { schoolId: s.id, classId: c.id, subjectId, year: YEAR, term: x.term, title: x.name,
              examDate: addDays(x.from, Math.floor(i / 3) % 5), startsAt: ['08:00', '10:30', '14:00'][i % 3], endsAt: ['10:00', '12:30', '16:00'][i % 3] }));
          }
        }
        x.set = (await soft('exam', () => api(s.acad, 'POST', '/api/exam-sets', { schoolId: s.id, year: YEAR, term: x.term, name: x.name, startsOn: x.from, endsOn: x.to, classIds: s.classes.map((c) => c.id) })))?.id;
      }
    }
    at(addDays(monday, 4), '16:00');
    if (monday === '2026-02-02') { console.log('Prefect elections ...'); for (const s of schools) await elections(s); }
    for (const s of schools) await writeLessons(s, monday);
    const progress = Math.max(0, Math.min(1, (Date.parse(monday) - Date.parse('2026-01-12')) / (320 * 864e5)));
    for (const s of schools) {
      for (const x of s.exams.filter((e) => e.from === monday && e.set)) {
        await markSet(s, x.set, x.name, progress);
        if (x.cards) await reportCards(s, x.term);
      }
      // The weekly test of the candidate classes.
      for (const w of await db('exam_sets').where({ school_id: s.id, year: YEAR }).whereNotNull('weekly_plan_id').whereRaw('week_of = ?', [monday]).select('id', 'name')) {
        await markSet(s, w.id, w.name, progress);
      }
    }
    console.log(`   week of ${monday}: ${lessons} lessons, ${marks} marks, ${cards} secondary cards so far`);
  }

  await restore();
  console.log(`\nDone: ${lessons} lessons written, ${papersDone} exam papers marked (${marks} marks).`);
  for (const [k, n] of [...skipped].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`   not done ${n}x  ${k}`);
  server.close(); await db.destroy(); process.exit(0);
}

(CLOSE ? closeYear() : main()).catch(async (e) => {
  console.error('STOPPED:', e.message);
  await restore().catch((x) => console.error('Could not give the temporary passwords back:', x.message));
  process.exit(1);
});
