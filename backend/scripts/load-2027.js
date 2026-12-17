// Load the 2027 data through the website, as the staff who do each job (2026-12-08).
// This script is only a fast pair of hands on the web pages: it opens no database and no server of its own. It signs in
// on the website with each person's own account and sends exactly what that person's page sends, with the website's own
// address as Origin, so every rule of the pages applies (who may do what, checks of the input, approval by a second
// person, the activity log).
//   1. Head Master of each secondary school: terms 2027 (the same days as the primary school).
//   2. Head Master of each school: the June holiday, and the June program for the candidate classes (P4 and P7 at the
//      primary school, F2 and F4 at the secondary schools). The teachers add the days of the program later.
//   3. Head Master: the graduation of Form Four at each secondary school (PP2 and P7 graduate at the primary school's
//      ceremony, already in its calendar).
//   4. Academic Master (or Head Master): weekly tests of the candidate classes, every Friday from June.
//   5. School Admin of the boys school: the boys' class lists (docs/imports/boys-students-import-2027.xlsx).
//   6. Primary school: the real pupils from the B-SMART student details (Bursar uploads, Accountant approves). The
//      Academic Master first takes the streams off P3 and P6 and makes them again after (the system shares the pupils).
//   7. Finance Manager: the fees of 2027 from docs/jan 2027.docx (scripts/data/fees-2027.json); the Manager approves.
//   8. Bursar of each school: the B-SMART control numbers and payments (docs/crdb control numbers); the Accountant approves.
//   9. Accountant: a random debt of 2026 ("DENI 2026") for about one child in three. FOR TESTING ONLY.
//  10. Test data out (the owner asked, 2026-12-08), nothing is deleted: the School Admin of the primary school marks the
//      made-up pupils as left school; the Super Admin switches off the test accounts and the test schools.
//  11. Secondary schools: the usual O-level subjects, and the subject teachers shared out evenly as a starting point
//      (the Academic Master corrects them). The Academic Master, or the Super Admin where there is none.
//  12. The Super Admin gives the teachers named in --reset-list a temporary password (env RESET_PASSWORD) that they must
//      change at their first sign-in.
// Each step first looks at the page and skips what is already there, so the script can run again.
// Order of work: 10, 1-9, 11, 12.
//
// Run (from backend):  node scripts/load-2027.js --site http://localhost:5190 --manager <username> [--steps 1,2,3]
//   --site      the address of the staff website (https, or http only on this computer)
//   --manager   a Manager's username: the Staff page tells the script who holds each role
//   Passwords to try are read from the environment, LOAD_PASSWORDS="first|second". They are never printed or saved.
const path = require('path');
const fs = require('fs');

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const site = String(opt('--site') || '').replace(/\/$/, '');
const managerName = opt('--manager');
let url;
try { url = new URL(site); } catch { url = null; }
if (!url || !(url.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(url.hostname))) {
  console.error('Give the website: --site https://staff.musabeschools.ac.tz (http only for localhost).'); process.exit(1);
}
if (!managerName) { console.error('Give a Manager\'s username: --manager <username>.'); process.exit(1); }
const steps = new Set((opt('--steps') || '10,1,2,3,4,5,6,7,8,9,11,12').split(',').map(Number));
const resetList = opt('--reset-list') ? fs.readFileSync(opt('--reset-list'), 'utf8').split(/\r?\n/).map((x) => x.trim()).filter(Boolean) : [];
const passwords = String(process.env.LOAD_PASSWORDS || '').split('|').filter(Boolean);
if (!passwords.length) { console.error('Set LOAD_PASSWORDS (staff passwords, separated by |).'); process.exit(1); }

const YEAR = 2027;
const DOCS = path.join(__dirname, '..', '..', 'docs');
const CANDIDATES = { pre: ['P4', 'P7'], boys: ['F2', 'F4'], girls: ['F2', 'F4'] };
const STREAMS = { P3: ['BLUE', 'PINK'], P6: ['BLUE', 'GREEN'] }; // the primary school's streams, made again after the real pupils load
const log = (...a) => console.log(...a);
const TEST_ACCOUNT = /^(test\.|pg_)/;
const FAKE_PUPIL = /^(MSB-|TEST2-|MS-99-)/;

// One request as the page sends it.
async function call(who, method, p, body, file) {
  const headers = { Origin: url.origin, Accept: 'application/json', Cookie: who.cookie };
  if (file) Object.assign(headers, { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) });
  else if (body !== undefined) headers['Content-Type'] = 'application/json';
  let r;
  for (let tries = 0; ; tries++) {
    r = await fetch(site + p, { method, headers, body: file ? file.data : body !== undefined ? JSON.stringify(body) : undefined, redirect: 'error' });
    if (r.status !== 429 || tries >= 3) break;
    log('   (the website asks to slow down: waiting a minute)');
    await new Promise((done) => setTimeout(done, 61000));
  }
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
}
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${r.json?.error || r.text.slice(0, 200)}`); return r.json; };
const get = async (who, p) => ok(await call(who, 'GET', p), `GET ${p}`);

async function signIn(username) {
  for (const pw of passwords) {
    const r = await fetch(`${site}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url.origin }, body: JSON.stringify({ username, password: pw }) });
    if (r.ok) {
      const j = await r.json();
      if (j.mustChangePassword) throw new Error(`${username} must choose a new password on the website first.`);
      return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    }
    if (r.status === 429) throw new Error('Too many sign-in tries from this computer: wait 15 minutes.');
  }
  return null;
}
let staff = [];
const people = new Map();
// The first active person with one of these roles (in this school) who can sign in.
async function as(roles, schoolId) {
  for (const role of [].concat(roles)) {
    const key = `${role}|${schoolId ?? ''}`;
    if (people.has(key)) return people.get(key);
    for (const u of staff.filter((x) => x.role === role && x.active && !TEST_ACCOUNT.test(x.username) && (!schoolId || x.schoolId === schoolId))) {
      const cookie = await signIn(u.username);
      if (cookie) { const who = { ...u, cookie }; people.set(key, who); return who; }
    }
  }
  throw new Error(`Nobody who is ${[].concat(roles).join(' or ')}${schoolId ? ` in school ${schoolId}` : ''} could sign in with the passwords given.`);
}
// The Super Admin: a person whose main role, or an extra role, is Super Admin.
async function asSuper() {
  if (people.has('super')) return people.get('super');
  for (const u of staff.filter((x) => x.active && (x.role === 'super' || x.extraRoles.some((r) => r.role === 'super')))) {
    const cookie = await signIn(u.username);
    if (!cookie) continue;
    const who = { ...u, cookie };
    if (u.role !== 'super') ok(await call(who, 'POST', '/api/me/role', { role: 'super' }), 'work as Super Admin');
    people.set('super', who);
    return who;
  }
  throw new Error('No Super Admin could sign in with the passwords given.');
}
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
const day = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

async function main() {
  const manager = { username: managerName, cookie: await signIn(managerName) };
  if (!manager.cookie) throw new Error(`${managerName} could not sign in.`);
  staff = (await get(manager, '/api/users')).users.map((u) => ({ id: u.id, username: u.username, fullName: u.fullName, role: u.role, schoolId: u.schoolId ?? null, active: u.active, extraRoles: u.extraRoles || [] }));
  const schools = (await get(manager, '/api/schools')).schools.filter((s) => ['pre', 'boys', 'girls'].includes(s.code));
  if (schools.length !== 3) throw new Error('The three schools (pre, boys, girls) were not found.');
  const S = Object.fromEntries(schools.map((s) => [s.code, s]));
  const secondary = [S.boys, S.girls];
  log(`Website: ${url.origin}  (${staff.length} staff accounts)`);

  if (steps.has(10)) {
    log('10. Test data out');
    const sadmin = await as('sadmin', S.pre.id);
    const ids = (await get(sadmin, `/api/students?school=${S.pre.id}&status=active`)).students.filter((x) => FAKE_PUPIL.test(x.admissionNo)).map((x) => x.id);
    if (ids.length) { ok(await call(sadmin, 'POST', '/api/students/move', { ids, left: true }), 'mark left'); }
    log(`   pre: ${ids.length} made-up pupils marked as left school (by ${sadmin.fullName})`);
    const sup = await asSuper();
    const tests = staff.filter((x) => x.active && TEST_ACCOUNT.test(x.username));
    for (const u of tests) ok(await call(sup, 'PATCH', `/api/users/${u.id}`, { active: false }), `switch off ${u.username}`);
    log(`   ${tests.length} test accounts switched off (by ${sup.fullName} as Super Admin)`);
    const testSchools = (await get(sup, '/api/schools')).schools.filter((x) => x.active && /^Grade School /.test(x.name));
    for (const x of testSchools) ok(await call(sup, 'PATCH', `/api/schools/${x.id}`, { active: false }), `switch off ${x.name}`);
    log(`   ${testSchools.length} test schools switched off`);
  }

  if (steps.has(1)) {
    log('1. Terms 2027');
    const pre = await as('head', S.pre.id);
    const terms = (await get(pre, `/api/calendar?school=${S.pre.id}&year=${YEAR}`)).terms;
    if (!terms.length) throw new Error('The primary school has no terms for 2027 to copy.');
    for (const s of secondary) {
      const head = await as('head', s.id);
      const have = (await get(head, `/api/calendar?school=${s.id}&year=${YEAR}`)).terms.map((t) => t.term);
      for (const t of terms) {
        if (have.includes(t.term)) { log(`   ${s.code}: term ${t.term} is there`); continue; }
        ok(await call(head, 'POST', '/api/calendar/terms', { schoolId: s.id, year: YEAR, term: t.term, opensOn: t.opensOn, closesOn: t.closesOn, breakFrom: t.breakFrom, breakTo: t.breakTo }), 'term');
        log(`   ${s.code}: term ${t.term} ${t.opensOn} to ${t.closesOn} (by ${head.fullName})`);
      }
    }
  }

  if (steps.has(2)) {
    log('2. June holiday and June program');
    for (const s of schools) {
      const head = await as('head', s.id);
      const cal = await get(head, `/api/calendar?school=${s.id}&year=${YEAR}`);
      if (cal.terms.length < 2) { log(`   ${s.code}: no terms, skipped`); continue; }
      const from = day(cal.terms[0].closesOn, 1); const to = day(cal.terms[1].opensOn, -1);
      let h = cal.holidays.find((x) => x.fromDate <= to && x.toDate >= from);
      if (h?.programId) { log(`   ${s.code}: June program is there`); continue; }
      if (!h) h = ok(await call(head, 'POST', '/api/calendar/holidays', { schoolId: s.id, name: 'June holiday', fromDate: from, toDate: to }), 'holiday');
      ok(await call(head, 'PUT', `/api/calendar/holidays/${h.id}/program`, { levels: CANDIDATES[s.code], title: 'June program',
        note: 'The candidate classes stay at school after the others go home, about one more week. The teachers set the days and the lessons.' }), 'program');
      log(`   ${s.code}: June holiday ${from} to ${to}; ${CANDIDATES[s.code].join(', ')} stay for the June program (by ${head.fullName})`);
    }
  }

  if (steps.has(3)) {
    log('3. Graduations');
    for (const s of secondary) {
      const head = await as('head', s.id);
      const feed = await get(head, `/api/calendar/feed?school=${s.id}&year=${YEAR}`);
      if ((feed.events || []).some((e) => e.category === 'ceremony' && !e.cancelledAt && !e.cancelled_at)) { log(`   ${s.code}: a ceremony is there`); continue; }
      ok(await call(head, 'POST', '/api/calendar/events', { schoolId: s.id, title: 'Form Four Graduation (Mahafali)', category: 'ceremony', startsOn: '2027-10-02',
        startTime: '09:00', endTime: '15:00', audience: ['students', 'parents', 'teachers', 'staff'], levels: ['F4'], notify: true, remindDays: 7,
        note: 'Form Four graduation before the national examinations. Parents of Form Four are invited.' }), 'graduation');
      log(`   ${s.code}: Form Four graduation on 2 October 2027 (by ${head.fullName})`);
    }
  }

  if (steps.has(4)) {
    log('4. Weekly tests');
    for (const s of schools) {
      const acad = await as(['acad', 'head'], s.id);
      if ((await get(acad, `/api/exam-sets/weekly?school=${s.id}&year=${YEAR}`)).plan) { log(`   ${s.code}: weekly tests are set`); continue; }
      const r = await call(acad, 'PUT', '/api/exam-sets/weekly', { schoolId: s.id, year: YEAR, levels: CANDIDATES[s.code], weekday: 5, startsOn: '2027-06-01', endsOn: '2027-11-26' });
      if (r.status === 400 && /no class/.test(r.json?.error || '')) { log(`   ${s.code}: ${r.json.error}`); continue; }
      ok(r, 'weekly tests');
      log(`   ${s.code}: ${CANDIDATES[s.code].join(', ')} every Friday, 1 June to 26 November (by ${acad.fullName})`);
    }
  }

  if (steps.has(5)) {
    log('5. Boys class lists');
    const sadmin = await as('sadmin', S.boys.id);
    const n = (await get(sadmin, `/api/students?school=${S.boys.id}&status=all`)).students.length;
    if (n > 0) log(`   boys: ${n} students are there`);
    else {
      const file = path.join(DOCS, 'imports', 'boys-students-import-2027.xlsx');
      const up = ok(await call(sadmin, 'POST', `/api/students/imports?school=${S.boys.id}&class=many`, undefined, { name: path.basename(file), data: fs.readFileSync(file) }), 'upload');
      const r = ok(await call(sadmin, 'POST', `/api/students/imports/${up.id}/approve`, { skipMistakes: true, checkedShifted: true }), 'approve');
      log(`   boys: ${r.summary.new} new students (uploaded and saved by ${sadmin.fullName}); ${r.summary.leftOut.length} rows left out`);
      for (const l of r.summary.leftOut.slice(0, 5)) log(`      left out: row ${l.row} ${l.admissionNo} ${l.fullName}: ${l.reason}`);
    }
  }

  const C = path.join(DOCS, 'crdb control numbers');
  // Upload a B-SMART report as the Bursar and approve it as the Accountant, unless it is approved already.
  async function bsmart(s, kind, rel, academic) {
    const bursar = await as('bursar', s.id); const acc = await as('acc');
    const name = path.basename(rel).replace(/[^\w .()-]/g, '_');
    const files = (await get(bursar, `/api/bsmart/files?school=${s.id}`)).files;
    if (files.some((f) => f.fileName === name && f.status === 'approved')) { log(`   ${s.code}: ${name} is there`); return; }
    const up = ok(await call(bursar, 'POST', `/api/bsmart/files?school=${s.id}&year=${YEAR}&academic=${encodeURIComponent(academic)}`, undefined, { name, data: fs.readFileSync(path.join(C, rel)) }), `upload ${name}`);
    if (up.kind !== kind) throw new Error(`${name} is a ${up.kind} report, expected ${kind}.`);
    const r = ok(await call(acc, 'POST', `/api/bsmart/files/${up.id}/approve`, {}), `approve ${name}`);
    log(`   ${s.code}: ${kind} ${name}: ${up.summary.rows} rows; ${r.added} new, ${r.same} already there${r.left ? `, ${r.left} left out` : ''} (by ${bursar.fullName}, approved by ${acc.fullName})`);
  }

  if (steps.has(6)) {
    log('6. Primary pupils from B-SMART');
    const acad = await as('acad', S.pre.id);
    let classes = (await get(acad, `/api/students/classes?school=${S.pre.id}`)).classes;
    const real = classes.filter((c) => c.active).reduce((a, c) => a + c.students, 0);
    if (real === 0 && classes.some((c) => c.stream)) {
      ok(await call(acad, 'POST', '/api/class-streams/remove', { all: true, schoolId: S.pre.id }), 'remove streams');
      log(`   pre: streams taken off for now (by ${acad.fullName})`);
    }
    await bsmart(S.pre, 'students', 'musabe primary/StudentDetails with the academic year 2026-2027.xlsx', '2026-2027');
    await bsmart(S.pre, 'students', 'musabe primary/StudentDetails with the academic year 2027.xlsx', '2027');
    classes = (await get(acad, `/api/students/classes?school=${S.pre.id}`)).classes;
    for (const [level, names] of Object.entries(STREAMS)) {
      const base = classes.find((c) => c.level === level && !c.stream && c.active);
      if (!base || classes.some((c) => c.level === level && c.stream && c.active)) continue;
      const r = ok(await call(acad, 'POST', `/api/class-streams/${base.id}/streams`, { names }), `streams ${level}`);
      log(`   pre: ${level} shared into ${r.streams.map((x) => `${x.label} (${x.students})`).join(', ')} (by ${acad.fullName})`);
    }
  }

  if (steps.has(7)) {
    log('7. Fees 2027');
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'fees-2027.json'), 'utf8'));
    const fm = await as('fm'); const mgr = await as(['manager', 'director']);
    for (const s of schools) {
      const st = await get(fm, `/api/fees/structure?school=${s.id}&year=${YEAR}`);
      const levels = new Set(st.levels.map((l) => l.key));
      const have = new Set(st.lines.map((l) => `${l.term}|${l.level}|${l.residence}|${l.name}`));
      let made = 0; let had = 0;
      for (const c of data.classes.filter((x) => levels.has(x.level))) {
        for (const l of c.lines) {
          if (have.has(`${l.part}|${c.level}|${c.residence}|${l.name}`)) { had++; continue; }
          ok(await call(fm, 'POST', '/api/fees/structure', { schoolId: s.id, year: YEAR, term: l.part, level: c.level, residence: c.residence, name: l.name, amount: l.amount }), `fee ${c.level} ${l.name}`);
          made++;
        }
      }
      let approved = 0;
      if ((await get(mgr, `/api/fees/structure?school=${s.id}&year=${YEAR}`)).drafts) approved = ok(await call(mgr, 'POST', '/api/fees/structure/approve', { schoolId: s.id, year: YEAR }), 'approve').approved;
      log(`   ${s.code}: ${made} fee lines written by ${fm.fullName}, ${had} already there, ${approved} approved by ${mgr.fullName}`);
    }
  }

  if (steps.has(8)) {
    log('8. B-SMART control numbers and payments');
    const files = {
      pre: [['fees', 'musabe primary/FeeDetails 2026-2027.xlsx', '2026-2027'], ['fees', 'musabe primary/FeeDetails with the academic year 2027.xlsx', '2027'], ['payments', 'musabe primary/Payments made.xlsx', '2027']],
      boys: [['fees', 'boys report/FeeDetails_26_11_2026_04_42_17.xlsx', '2027'], ['payments', 'boys report/Payment_26_11_2026_04_43_21.xlsx', '2027']],
      girls: [['fees', 'Musabe girls control number report/FeeDetails_26_11_2026_02_21_58.xlsx', '2027'], ['payments', 'Musabe girls control number report/Payment_26_11_2026_02_22_49.xlsx', '2027']],
    };
    for (const s of schools) for (const [kind, rel, academic] of files[s.code]) await bsmart(s, kind, rel, academic);
  }

  if (steps.has(9)) {
    log('9. Random debts of 2026 (test data)');
    const acc = await as('acc');
    const random = rng(2026);
    for (const s of schools) {
      const rows = (await get(acc, `/api/fees/balances?school=${s.id}&year=${YEAR}`)).rows;
      let made = 0; let total = 0;
      for (const k of rows) {
        const pick = random(); const size = random();
        if (pick > 0.33 || k.charges > 0) continue;
        const amount = Math.round((50000 + size * 750000) / 5000) * 5000;
        ok(await call(acc, 'POST', '/api/fees/charges', { studentId: k.id, year: YEAR, term: 1, name: 'DENI 2026', amount, note: 'Test data: fees of 2026 not paid' }), 'debt');
        made++; total += amount;
      }
      log(`   ${s.code}: ${made} children got a 2026 debt, TSh ${total.toLocaleString('en-GB')} in all (by ${acc.fullName})`);
    }
  }

  if (steps.has(11)) {
    log('11. Secondary subjects and subject teachers');
    for (const s of secondary) {
      const who = staff.some((x) => x.role === 'acad' && x.active && x.schoolId === s.id && !TEST_ACCOUNT.test(x.username)) ? await as('acad', s.id) : await asSuper();
      const rows = (await get(who, `/api/class-subjects/allocation?school=${s.id}`)).rows;
      const teachers = (await get(who, `/api/class-subjects/teachers?school=${s.id}`)).teachers.filter((t) => t.role === 'Subject Teacher');
      const open = rows.filter((r) => !r.teacherId).sort((a, b) => a.subject.localeCompare(b.subject) || a.class.localeCompare(b.class));
      if (!teachers.length) { log(`   ${s.code}: no subject teachers`); continue; }
      // Evenly: neighbouring rows (the same subject in the next forms) go to the same teacher.
      for (const [i, r] of open.entries()) {
        const t = teachers[Math.floor((i * teachers.length) / open.length)];
        ok(await call(who, 'PUT', `/api/class-subjects/class/${r.classId}/teacher`, { subjectId: r.subjectId, teacherId: t.id }), `${r.class} ${r.subject}`);
      }
      log(`   ${s.code}: ${rows.length} class subjects; ${open.length} given to ${Math.min(teachers.length, open.length)} teachers (by ${who.fullName})`);
    }
  }

  if (steps.has(12) && resetList.length) {
    log('12. Temporary password for teachers who could not sign in');
    const password = process.env.RESET_PASSWORD;
    if (!password) throw new Error('Set RESET_PASSWORD.');
    const sup = await asSuper();
    let done = 0;
    for (const name of resetList) {
      const u = staff.find((x) => x.username === name && x.active && x.role === 'teacher');
      if (!u) { log(`   ${name}: not an active teacher, skipped`); continue; }
      ok(await call(sup, 'POST', `/api/users/${u.id}/reset-password`, { password }), `reset ${name}`);
      done++;
    }
    log(`   ${done} teachers have the temporary password and must choose their own at first sign-in (by ${sup.fullName} as Super Admin)`);
  }
}

main().then(() => log('Done.')).catch((e) => { console.error('STOPPED:', e.message); process.exit(1); });
