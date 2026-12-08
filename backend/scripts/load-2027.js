// Load the 2027 test data through the app itself, as the staff who do each job (2026-12-08).
// Every step is done by the right person through the normal pages' API, so the activity log shows who did what, and
// the same rules apply as when staff do it by hand:
//   1. Head Master of each secondary school: terms 2027 (the same days as the primary school).
//   2. Head Master of each school: the June holiday, and the June program for the candidate classes (P4 and P7 at the
//      primary school, F2 and F4 at the secondary schools). The teacher adds the days of the program later.
//   3. Head Master: the graduation of Form Four at each secondary school (PP2 and P7 graduate at the primary school's
//      ceremony, already in its calendar).
//   4. Academic Master: weekly tests of the candidate classes, every Friday from June.
//   5. School Admin of the boys school: the boys' class lists (docs/imports/boys-students-import-2027.xlsx).
//   6. Finance Manager: the fees of 2027 from docs/jan 2027.docx (scripts/data/fees-2027.json); the Manager approves.
//   7. Bursar of each school: the B-SMART control numbers and payments (docs/crdb control numbers); the Accountant approves.
//   8. Accountant: a random debt of 2026 ("DENI 2026") for about one child in three. FOR TESTING ONLY.
// Each step looks first and skips what is already there, so the script can run again.
//
// Run (from backend):  node scripts/load-2027.js --db <database> [--steps 1,2,3]
//   Staff passwords to try are read from the environment: LOAD_PASSWORDS="first|second". They are never printed.
//   The script refuses musabe_db unless --real is given too.
const path = require('path');
const fs = require('fs');

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const dbName = opt('--db');
if (!dbName) { console.error('Give the database: --db <name>'); process.exit(1); }
if (dbName === 'musabe_db' && !args.includes('--real')) { console.error('This is the real database. Add --real if you mean it.'); process.exit(1); }
const steps = new Set((opt('--steps') || '1,2,3,4,5,6,7,8').split(',').map(Number));
const passwords = String(process.env.LOAD_PASSWORDS || '').split('|').filter(Boolean);
if (!passwords.length) { console.error('Set LOAD_PASSWORDS (staff passwords, separated by |).'); process.exit(1); }

process.env.DATABASE_NAME = dbName;
process.env.API_RATE_LIMIT = '100000';
process.env.PUSH_ALERTS = 'off';
const app = require('../src/server');
const db = require('../src/db');

const YEAR = 2027;
const DOCS = path.join(__dirname, '..', '..', 'docs');
const CANDIDATES = { pre: ['P4', 'P7'], boys: ['F2', 'F4'], girls: ['F2', 'F4'] };
const log = (...a) => console.log(...a);

let base;
const cookies = new Map();
async function call(who, method, url, body, raw) {
  const headers = { Cookie: who.cookie };
  if (raw) Object.assign(headers, { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(raw.name) });
  else if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + url, { method, headers, body: raw ? raw.data : body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
}
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${r.json?.error || r.text.slice(0, 200)}`); return r.json; };

// Sign in as the first active person with this role (in this school), trying each password.
async function as(role, schoolId) {
  const key = `${role}|${schoolId ?? ''}`;
  if (cookies.has(key)) return cookies.get(key);
  const users = await db('users').where({ role, active: true }).modify((q) => { if (schoolId) q.where({ school_id: schoolId }); }).orderBy('id').select('id', 'username', 'full_name');
  for (const u of users) {
    for (const pw of passwords) {
      const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u.username, password: pw }) });
      if (r.ok) {
        const who = { ...u, role, cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
        cookies.set(key, who);
        return who;
      }
    }
  }
  throw new Error(`Nobody with the role ${role}${schoolId ? ` in school ${schoolId}` : ''} could sign in with the passwords given.`);
}

// A simple repeatable random number (the same children get the same debts each run).
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

async function main(schools) {
  const S = Object.fromEntries(schools.map((s) => [s.code, s]));
  const secondary = [S.boys, S.girls];

  if (steps.has(1)) {
    log('1. Terms 2027');
    const terms = await db('school_terms').where({ school_id: S.pre.id, year: YEAR }).orderBy('term').select('term', db.raw('opens_on::text as o'), db.raw('closes_on::text as c'), db.raw('break_from::text as bf'), db.raw('break_to::text as bt'));
    if (!terms.length) throw new Error('The primary school has no terms for 2027 to copy.');
    for (const s of secondary) {
      const head = await as('head', s.id);
      for (const t of terms) {
        if (await db('school_terms').where({ school_id: s.id, year: YEAR, term: t.term }).first('id')) { log(`   ${s.code}: term ${t.term} is there`); continue; }
        ok(await call(head, 'POST', '/api/calendar/terms', { schoolId: s.id, year: YEAR, term: t.term, opensOn: t.o, closesOn: t.c, breakFrom: t.bf, breakTo: t.bt }), 'term');
        log(`   ${s.code}: term ${t.term} ${t.o} to ${t.c} (by ${head.full_name})`);
      }
    }
  }

  if (steps.has(2)) {
    log('2. June holiday and June program');
    for (const s of schools) {
      const head = await as('head', s.id);
      const terms = await db('school_terms').where({ school_id: s.id, year: YEAR }).orderBy('term').select(db.raw('closes_on::text as c'), db.raw('opens_on::text as o'));
      if (terms.length < 2) { log(`   ${s.code}: no terms, skipped`); continue; }
      const day = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
      const from = day(terms[0].c, 1); const to = day(terms[1].o, -1);
      let h = await db('school_holidays').where({ school_id: s.id, year: YEAR }).where('from_date', '<=', to).where('to_date', '>=', from).first('id');
      if (!h) h = ok(await call(head, 'POST', '/api/calendar/holidays', { schoolId: s.id, name: 'June holiday', fromDate: from, toDate: to }), 'holiday');
      const prog = await db('holiday_programs').where({ holiday_id: h.id }).first('id');
      if (prog) { log(`   ${s.code}: June program is there`); continue; }
      ok(await call(head, 'PUT', `/api/calendar/holidays/${h.id}/program`, { levels: CANDIDATES[s.code], title: 'June program',
        note: 'The candidate classes stay at school after the others go home, about one more week. The teachers set the days and the lessons.' }), 'program');
      log(`   ${s.code}: June holiday ${from} to ${to}; ${CANDIDATES[s.code].join(', ')} stay for the June program (by ${head.full_name})`);
    }
  }

  if (steps.has(3)) {
    log('3. Graduations');
    for (const s of secondary) {
      if (await db('school_events').where({ school_id: s.id, year: YEAR, category: 'ceremony' }).whereNull('cancelled_at').first('id')) { log(`   ${s.code}: a ceremony is there`); continue; }
      const head = await as('head', s.id);
      ok(await call(head, 'POST', '/api/calendar/events', { schoolId: s.id, title: 'Form Four Graduation (Mahafali)', category: 'ceremony', startsOn: '2027-10-02',
        startTime: '09:00', endTime: '15:00', audience: ['students', 'parents', 'teachers', 'staff'], levels: ['F4'], notify: true, remindDays: 7,
        note: 'Form Four graduation before the national examinations. Parents of Form Four are invited.' }), 'graduation');
      log(`   ${s.code}: Form Four graduation on 2 October 2027 (by ${head.full_name})`);
    }
  }

  if (steps.has(4)) {
    log('4. Weekly tests');
    for (const s of schools) {
      if (await db('weekly_test_plans').where({ school_id: s.id, year: YEAR }).first('id')) { log(`   ${s.code}: weekly tests are set`); continue; }
      const acad = await as('acad', s.id).catch(() => as('head', s.id)); // the Head Master if the Academic Master cannot sign in
      const r = await call(acad, 'PUT', '/api/exam-sets/weekly', { schoolId: s.id, year: YEAR, levels: CANDIDATES[s.code], weekday: 5, startsOn: '2027-06-01', endsOn: '2027-11-26' });
      if (r.status === 400 && /no class/.test(r.json?.error || '')) { log(`   ${s.code}: ${r.json.error}`); continue; }
      ok(r, 'weekly tests');
      log(`   ${s.code}: ${CANDIDATES[s.code].join(', ')} every Friday, 1 June to 26 November (by ${acad.full_name})`);
    }
  }

  if (steps.has(5)) {
    log('5. Boys class lists');
    const [{ n }] = await db('students').where({ school_id: S.boys.id }).count({ n: '*' });
    if (Number(n) > 0) log(`   boys: ${n} students are there`);
    else {
      const file = path.join(DOCS, 'imports', 'boys-students-import-2027.xlsx');
      const sadmin = await as('sadmin', S.boys.id);
      const up = ok(await call(sadmin, 'POST', `/api/students/imports?school=${S.boys.id}&class=many`, undefined, { name: path.basename(file), data: fs.readFileSync(file) }), 'upload');
      const r = ok(await call(sadmin, 'POST', `/api/students/imports/${up.id}/approve`, { skipMistakes: true, checkedShifted: true }), 'approve');
      log(`   boys: ${r.summary.new} new students (uploaded and saved by ${sadmin.full_name}); ${r.summary.leftOut.length} rows left out`);
      for (const l of r.summary.leftOut.slice(0, 5)) log(`      left out: row ${l.row} ${l.admissionNo} ${l.fullName}: ${l.reason}`);
    }
  }

  if (steps.has(6)) {
    log('6. Fees 2027');
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'fees-2027.json'), 'utf8'));
    const fm = await as('fm');
    const manager = await as('manager');
    for (const s of schools) {
      const levels = new Set((await db('classes').where({ school_id: s.id, active: true }).distinct('level').pluck('level')));
      let made = 0; let had = 0;
      for (const c of data.classes.filter((x) => levels.has(x.level))) {
        for (const l of c.lines) {
          const there = await db('fee_lines').where({ school_id: s.id, year: YEAR, term: l.part, level: c.level, residence: c.residence, name: l.name }).whereIn('status', ['draft', 'approved']).first('id');
          if (there) { had++; continue; }
          ok(await call(fm, 'POST', '/api/fees/structure', { schoolId: s.id, year: YEAR, term: l.part, level: c.level, residence: c.residence, name: l.name, amount: l.amount }), `fee ${c.level} ${l.name}`);
          made++;
        }
      }
      let approved = 0;
      if (await db('fee_lines').where({ school_id: s.id, year: YEAR, status: 'draft' }).first('id')) approved = ok(await call(manager, 'POST', '/api/fees/structure/approve', { schoolId: s.id, year: YEAR }), 'approve').approved;
      log(`   ${s.code}: ${made} fee lines written by ${fm.full_name}, ${had} already there, ${approved} approved by ${manager.full_name}`);
    }
  }

  if (steps.has(7)) {
    log('7. B-SMART control numbers and payments');
    const C = path.join(DOCS, 'crdb control numbers');
    const files = {
      pre: [['fees', 'musabe primary/FeeDetails 2026-2027.xlsx', '2026-2027'], ['fees', 'musabe primary/FeeDetails with the academic year 2027.xlsx', '2027'], ['payments', 'musabe primary/Payments made.xlsx', '2027']],
      boys: [['fees', 'boys report/FeeDetails_26_11_2026_04_42_17.xlsx', '2027'], ['payments', 'boys report/Payment_26_11_2026_04_43_21.xlsx', '2027']],
      girls: [['fees', 'Musabe girls control number report/FeeDetails_26_11_2026_02_21_58.xlsx', '2027'], ['payments', 'Musabe girls control number report/Payment_26_11_2026_02_22_49.xlsx', '2027']],
    };
    const acc = await as('acc');
    for (const s of schools) {
      const bursar = await as('bursar', s.id);
      for (const [kind, rel, academic] of files[s.code]) {
        const name = path.basename(rel).replace(/[^\w .()-]/g, '_');
        if (await db('bsmart_files').where({ school_id: s.id, file_name: name, status: 'approved' }).first('id')) { log(`   ${s.code}: ${name} is there`); continue; }
        const up = ok(await call(bursar, 'POST', `/api/bsmart/files?school=${s.id}&year=${YEAR}&academic=${encodeURIComponent(academic)}`, undefined, { name, data: fs.readFileSync(path.join(C, rel)) }), `upload ${name}`);
        if (up.kind !== kind) throw new Error(`${name} is a ${up.kind} report, expected ${kind}.`);
        const r = ok(await call(acc, 'POST', `/api/bsmart/files/${up.id}/approve`, {}), `approve ${name}`);
        log(`   ${s.code}: ${kind} ${name}: ${up.summary.rows} rows, ${up.summary.unmatched} not matched to a student; ${r.added} new, ${r.same} already there (by ${bursar.full_name}, approved by ${acc.full_name})`);
      }
    }
  }

  if (steps.has(7)) {
    // The primary school's B-SMART admission numbers (1256) are not its own (MSB-01-0058). The Bursar links each
    // B-SMART number to the pupil with the same name; a name found twice, or not at all, is left for the Bursar.
    const key = (n) => String(n || '').toUpperCase().replace(/[^A-Z ]/g, ' ').split(' ').filter(Boolean).sort().join(' ');
    for (const s of schools) {
      const open = await db('bsmart_bills').where({ school_id: s.id }).whereNull('student_id').distinct('bsmart_adm', 'student_name');
      if (!open.length) continue;
      const bursar = await as('bursar', s.id);
      const kids = await db('students').where({ school_id: s.id, status: 'active' }).whereNull('bsmart_adm').select('id', 'full_name');
      const byName = new Map();
      for (const k of kids) { const kk = key(k.full_name); byName.set(kk, byName.has(kk) ? null : k.id); }
      const names = new Map();
      for (const b of open) { const kk = key(b.student_name); names.set(kk, (names.get(kk) || 0) + 1); }
      let linked = 0; let left = 0; const done = new Set();
      for (const b of open) {
        const kk = key(b.student_name); const id = byName.get(kk);
        if (!id || names.get(kk) > 1 || done.has(b.bsmart_adm.toLowerCase()) || done.has(id)) { left++; continue; }
        const r = await call(bursar, 'POST', '/api/bsmart/link', { school: s.id, bsmartAdm: b.bsmart_adm, studentId: id });
        if (r.status === 200) { linked++; done.add(b.bsmart_adm.toLowerCase()); done.add(id); } else left++;
      }
      log(`   ${s.code}: ${linked} B-SMART numbers linked to pupils by name (by ${bursar.full_name}); ${left} left for the Bursar to link by hand`);
    }
  }

  if (steps.has(8)) {
    log('8. Random debts of 2026 (test data)');
    const acc = await as('acc');
    const random = rng(2026);
    for (const s of schools) {
      const kids = await db('students').where({ school_id: s.id, status: 'active' }).orderBy('id').select('id');
      const have = new Set(await db('fee_charges').where({ school_id: s.id, year: YEAR, name: 'DENI 2026', status: 'active' }).pluck('student_id'));
      let made = 0; let total = 0;
      for (const k of kids) {
        const pick = random(); const size = random();
        if (pick > 0.33 || have.has(k.id)) continue;
        const amount = Math.round((50000 + size * 750000) / 5000) * 5000;
        ok(await call(acc, 'POST', '/api/fees/charges', { studentId: k.id, year: YEAR, term: 1, name: 'DENI 2026', amount, note: 'Test data: fees of 2026 not paid' }), 'debt');
        made++; total += amount;
      }
      log(`   ${s.code}: ${made} children got a 2026 debt, TSh ${total.toLocaleString('en-GB')} in all (by ${acc.full_name})`);
    }
  }
}

const server = app.listen(0, '127.0.0.1', async () => {
  base = `http://127.0.0.1:${server.address().port}`;
  let code = 0;
  try {
    const conn = db.client.config.connection;
    log(`Database: ${conn.database || dbName}`);
    const schools = await db('schools').whereIn('code', ['pre', 'boys', 'girls']).orderBy('id').select('id', 'code', 'short_name');
    if (schools.length !== 3) throw new Error('The three schools (pre, boys, girls) were not found.');
    await main(schools);
    log('Done.');
  } catch (e) { console.error('STOPPED:', e.message); code = 1; }
  server.close(); await db.destroy(); process.exit(code);
});
