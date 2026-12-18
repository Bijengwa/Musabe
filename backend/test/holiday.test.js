// Holiday packages (2026-12-08). Needs TEST_DATABASE_URL (a migrated, seeded TEST database).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');
const { pageAccess } = require('../src/auth/roles');

const tag = `h${Date.now().toString(36)}`; const password = `Test-${tag}-9x`; const P = {}; let server; let port; let school; let cls; let sci; let eng; let kids;
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });
const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  [school] = await db('schools').insert({ code: `hs${tag}`.slice(0, 20), name: `Holiday School ${tag}`, short_name: `HS ${tag}`.slice(0, 60), receipt_prefix: `H${tag.slice(-3)}`.toUpperCase().slice(0, 4), active: true }).returning('*');
  for (const [key, role, sid] of [['acad', 'acad', school.id], ['head', 'head', school.id], ['teacher', 'teacher', school.id], ['teacher2', 'teacher', school.id], ['bursar', 'bursar', school.id],
    ['patron', 'patron', school.id], ['librarian', 'librarian', school.id], ['sstore', 'sstore', school.id], ['director', 'director', null]]) {
    const username = `hs_${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: sid, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: (r.headers['set-cookie'] || [])[0]?.split(';')[0] };
  }
  [cls] = await db('classes').insert({ school_id: school.id, level: 'P5', name: 'PRIMARY FIVE', short_name: 'P 5', stream: `H${tag}`.slice(0, 20), curriculum: 'new', created_by: P.head.id }).returning('*');
  [sci] = await db('academic_subjects').insert({ school_id: school.id, name: `Science ${tag}`, stage: 'primary', created_by: P.acad.id }).returning('*');
  [eng] = await db('academic_subjects').insert({ school_id: school.id, name: `English ${tag}`, stage: 'primary', created_by: P.acad.id }).returning('*');
  await db('class_subjects').insert([{ class_id: cls.id, subject_id: sci.id, teacher_id: P.teacher.id, created_by: P.acad.id }, { class_id: cls.id, subject_id: eng.id, teacher_id: P.teacher2.id, created_by: P.acad.id }]);
  kids = [];
  for (const n of ['Asha', 'Baraka', 'Chausiku']) kids.push((await db('students').insert({ school_id: school.id, class_id: cls.id, admission_no: `${n}${tag}`.slice(0, 20), first_name: n, last_name: 'T', full_name: `${n} T ${tag}`.toUpperCase(), sex: 'F', created_by: P.head.id, updated_by: P.head.id }).returning('*'))[0]);
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('holiday packages: teachers write, the Academic Master approves and gives out, parents told, marks, closed', { skip }, async () => {
  assert.equal((await as('bursar', 'GET', '/api/holiday/meta')).status, 403);
  const meta = (await as('teacher', 'GET', '/api/holiday/meta')).json;
  assert.equal(meta.office, false); assert.equal(meta.mine.length, 1, 'the teacher sees his/her own class and subject');
  const pk = { title: `December holiday ${tag}`, year: 2026, term: 2, givenOn: '2026-12-05', dueOn: '2027-01-12' };
  assert.equal((await as('teacher', 'POST', '/api/holiday', pk)).status, 403, 'only the Academic Master starts a package');
  assert.equal((await as('acad', 'POST', '/api/holiday', { ...pk, dueOn: '2026-12-01' })).status, 400);
  let r = await as('acad', 'POST', '/api/holiday', pk);
  assert.equal(r.status, 201, JSON.stringify(r.json)); const id = r.json.id;
  assert.equal((await as('acad', 'POST', '/api/holiday', pk)).status, 409, 'one package per holiday');

  // A file and the work
  r = await request({ port, method: 'POST', path: '/api/holiday/files', rawBody: pdf, cookie: P.teacher.cookie, headers: { 'X-File-Name': 'science work.pdf' } });
  assert.equal(r.status, 201, JSON.stringify(r.json)); const fileId = r.json.id;
  assert.equal((await request({ port, method: 'POST', path: '/api/holiday/files', rawBody: Buffer.from('MZ not a pdf'), cookie: P.teacher.cookie, headers: { 'X-File-Name': 'x.pdf' } })).status, 400);
  assert.equal((await as('teacher', 'POST', `/api/holiday/${id}/works`, { classId: cls.id, subjectId: eng.id, instructions: 'Write a composition about your village.' })).status, 403, 'not his/her subject');
  assert.equal((await as('teacher', 'POST', `/api/holiday/${id}/works`, { classId: cls.id, subjectId: sci.id })).status, 400, 'typed or a file');
  r = await as('teacher', 'POST', `/api/holiday/${id}/works`, { classId: cls.id, subjectId: sci.id, instructions: 'Answer the questions in the file. Draw a plant and name its parts.', fileId, outOf: '20', send: true });
  assert.equal(r.status, 201, JSON.stringify(r.json)); assert.equal(r.json.status, 'sent'); const w1 = r.json.id;
  r = await as('teacher2', 'POST', `/api/holiday/${id}/works`, { classId: cls.id, subjectId: eng.id, instructions: 'Write a composition about your village (two pages).', outOf: 10.5 });
  assert.equal(r.status, 201); const w2 = r.json.id;
  const told = async (who, text) => (await as(who, 'GET', '/api/notifications')).json.items.some((n) => n.summary.includes(text));
  assert.equal(await told('acad', sci.name), true, 'the Academic Master hears of work sent');

  // Review
  assert.equal((await as('teacher', 'POST', `/api/holiday/works/${w1}/review`, { approve: true })).status, 403);
  assert.equal((await as('acad', 'POST', `/api/holiday/works/${w1}/review`, { approve: false })).status, 400, 'a note is needed');
  assert.equal((await as('acad', 'POST', `/api/holiday/works/${w1}/review`, { approve: false, note: 'Add question numbers.' })).status, 200);
  assert.equal(await told('teacher', 'returned'), true);
  assert.equal((await as('teacher', 'PUT', `/api/holiday/works/${w1}`, { instructions: 'Answer questions 1 to 10 in the file. Draw a plant and name its parts.', send: true })).status, 200);
  assert.equal((await as('acad', 'POST', `/api/holiday/works/${w1}/review`, { approve: true })).status, 200);
  r = await as('teacher', 'GET', `/api/holiday/${id}`);
  assert.equal(r.json.works.length, 2); assert.equal(r.json.works.find((w) => w.id === w1).canEdit, false, 'approved work is fixed');
  assert.equal(r.json.missing.length, 0);

  // Give out: English is not approved yet
  assert.equal((await as('acad', 'POST', `/api/holiday/${id}/give`, {})).status, 409);
  assert.equal((await as('teacher', 'POST', `/api/holiday/works/${w1}/marks`, {})).status, 404);
  assert.equal((await as('acad', 'POST', `/api/holiday/works/${w2}/review`, { approve: true })).status, 200);
  r = await as('acad', 'POST', `/api/holiday/${id}/give`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.pupils, 3);
  const n = await db('parent_notices').where({ school_id: school.id, kind: 'holiday' }).select('body');
  assert.equal(n.length, 3); assert.match(n[0].body, /2 subjects/);
  assert.equal((await as('teacher', 'PUT', `/api/holiday/works/${w1}`, { instructions: 'Changed after the holiday started.' })).status, 403);

  // Print and Excel
  assert.equal((await request({ port, path: `/api/holiday/${id}/print.html?class=${cls.id}`, cookie: P.head.cookie })).status, 200);

  // Marks
  const m = (studentId, returned, mark, comment) => ({ studentId, returned, mark, comment });
  assert.equal((await as('teacher2', 'PUT', `/api/holiday/works/${w1}/marks`, { marks: [m(kids[0].id, true, 5)] })).status, 403, 'not his/her subject');
  assert.equal((await as('teacher', 'PUT', `/api/holiday/works/${w1}/marks`, { marks: [m(kids[0].id, true, 21)] })).status, 400, 'more than out of');
  assert.equal((await as('teacher', 'PUT', `/api/holiday/works/${w1}/marks`, { marks: [m(kids[0].id, false, 5)] })).status, 400, 'no mark without the work');
  assert.equal((await as('teacher', 'PUT', `/api/holiday/works/${w1}/marks`, { marks: [m(kids[0].id, true, 7.123)] })).status, 400, 'two decimals at most');
  r = await as('teacher', 'PUT', `/api/holiday/works/${w1}/marks`, { marks: [m(kids[0].id, true, '17.5', 'Good'), m(kids[1].id, true, null), m(kids[2].id, false, '')] });
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.changed, 2, 'a pupil left as not back with no comment is not a change');
  r = await as('teacher', 'GET', `/api/holiday/works/${w1}/marks`);
  assert.deepEqual(r.json.pupils.map((p) => [p.returned, p.mark]).sort(), [[false, null], [true, 17.5], [true, null]].sort());
  r = await as('acad', 'GET', `/api/holiday/${id}`);
  const sw = r.json.works.find((w) => w.id === w1); assert.equal(sw.back, 2); assert.equal(sw.marked, 1); assert.equal(sw.average, 17.5);
  assert.equal((await request({ port, path: `/api/holiday/${id}/export.xlsx`, cookie: P.acad.cookie, binary: true })).status, 200);

  // The parents app
  const phone = `07${Date.now().toString().slice(-8)}`;
  await db('student_guardians').insert({ student_id: kids[0].id, school_id: school.id, phone, full_name: 'MAMA TEST', relationship: 'mother', created_by: P.head.id });
  const [p] = await db('parents').insert({ phone }).returning('id');
  const token = crypto.randomBytes(32).toString('hex');
  await db('parent_sessions').insert({ id: crypto.createHash('sha256').update(token).digest('hex'), parent_id: p.id, expires_at: new Date(Date.now() + 3600000) });
  const get = (path) => request({ port, path, headers: { Authorization: `Bearer ${token}` } });
  r = await get(`/api/parent/children/${kids[0].id}/holiday`);
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.packages[0].works.length, 2);
  const s = r.json.packages[0].works.find((x) => x.file); assert.equal(s.mark, 17.5);
  assert.equal((await get(`/api/parent/children/${kids[0].id}/holiday/files/${s.file.id}`)).status, 200);
  assert.equal((await get(`/api/parent/children/${kids[1].id}/holiday`)).status, 404, 'not their child');

  // Close: nothing changes after
  assert.equal((await as('teacher', 'POST', `/api/holiday/${id}/close`, {})).status, 403);
  assert.equal((await as('acad', 'POST', `/api/holiday/${id}/close`, {})).status, 200);
  assert.equal((await as('teacher', 'PUT', `/api/holiday/works/${w1}/marks`, { marks: [m(kids[2].id, true, 3)] })).status, 403);
  await assert.rejects(db('holiday_packages').where({ id }).del(), /never deleted|permission denied/);
  await assert.rejects(db('holiday_works').where({ id: w1 }).del(), /never deleted|permission denied/);
  await assert.rejects(db('holiday_marks').where({ work_id: w1 }).del());
});

test('holiday page stays with people who teach; leaders only look', () => {
  for (const r of ['teacher', 'acad', 'disc', 'second', 'librarian', 'sstore', 'patron']) assert.equal(pageAccess(r, 'holiday'), 'f', r);
  for (const r of ['head', 'super', 'director', 'adirector', 'manager']) assert.equal(pageAccess(r, 'holiday'), 'v', r);
  assert.equal(pageAccess('bursar', 'holiday'), null);
  assert.equal(pageAccess('sadmin', 'holiday'), null);
});

test('holiday reads: unpublished work and marks stay with the owner, the Academic Master and the leaders', { skip }, async () => {
  const secret = `SCIUNPUB${tag}`;
  const other = `ENGDRAFT${tag}`;
  const pk = { title: `June holiday ${tag}`, year: 2031, term: 1, givenOn: '2031-06-08', dueOn: '2031-07-12' };
  let r = await as('acad', 'POST', '/api/holiday', pk);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const id = r.json.id;
  const ownPdf = Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog /Piece (${tag}) >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`, 'latin1');
  r = await request({ port, method: 'POST', path: '/api/holiday/files', rawBody: ownPdf, cookie: P.teacher.cookie, headers: { 'X-File-Name': 'science-secret.pdf' } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const fileId = r.json.id;
  r = await as('teacher', 'POST', `/api/holiday/${id}/works`, { classId: cls.id, subjectId: sci.id, instructions: `Answer every question in the file. ${secret}`, fileId, outOf: 20, send: true });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const w1 = r.json.id;
  r = await as('teacher2', 'POST', `/api/holiday/${id}/works`, { classId: cls.id, subjectId: eng.id, instructions: `Write two pages. ${other}`, outOf: 10 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const w2 = r.json.id;

  const bodyOf = async (who, wid) => (await as(who, 'GET', `/api/holiday/${id}`)).json.works.find((w) => w.id === wid);
  const mine = await bodyOf('teacher', w1);
  const hidden = await bodyOf('teacher', w2);
  assert.match(mine.instructions, new RegExp(secret));
  assert.equal(mine.fileId, fileId);
  assert.equal(mine.canSeeMarks, true);
  assert.equal(hidden.instructions, null, 'another teacher\'s draft instructions stay hidden');
  assert.equal(hidden.fileId, null);
  assert.equal(hidden.canSeeMarks, false);
  const engForOwner = await bodyOf('teacher2', w2);
  const sciForOther = await bodyOf('teacher2', w1);
  assert.match(engForOwner.instructions, new RegExp(other));
  assert.equal(sciForOther.instructions, null);
  assert.equal(sciForOther.fileId, null);

  const file = (who) => request({ port, path: `/api/holiday/files/${fileId}`, cookie: P[who].cookie });
  assert.equal((await file('teacher')).status, 200);
  for (const who of ['teacher2', 'patron', 'librarian', 'sstore']) assert.equal((await file(who)).status, 403, `${who} cannot download unpublished work`);
  for (const who of ['acad', 'head', 'director']) assert.equal((await file(who)).status, 200, who);
  assert.equal((await file('bursar')).status, 403);

  const marks = (who, wid = w1) => as(who, 'GET', `/api/holiday/works/${wid}/marks`);
  r = await marks('teacher');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.pupils.some((p) => p.name && p.admissionNo));
  for (const who of ['teacher2', 'patron', 'librarian', 'sstore']) assert.equal((await marks(who)).status, 403, `${who} cannot read another class's marks`);
  for (const who of ['acad', 'head', 'director']) {
    r = await marks(who);
    assert.equal(r.status, 200, who);
    assert.ok(r.json.pupils.some((p) => p.admissionNo));
  }

  const patronPkg = await as('patron', 'GET', `/api/holiday/${id}`);
  assert.deepEqual(patronPkg.json.classes, [], 'no booklet class when nothing here may be printed');
  assert.ok((await as('teacher', 'GET', `/api/holiday/${id}`)).json.classes.some((c) => c.id === cls.id));
  for (const who of ['patron', 'librarian', 'sstore']) {
    const row = await bodyOf(who, w1);
    const row2 = await bodyOf(who, w2);
    assert.equal(row.instructions, null, who);
    assert.equal(row.fileId, null, who);
    assert.equal(row2.instructions, null, who);
    assert.equal((await as(who, 'GET', '/api/holiday/meta')).status, 200, `${who} still opens the page to write work they teach`);
  }
  for (const who of ['acad', 'head', 'director']) {
    assert.match((await bodyOf(who, w1)).instructions, new RegExp(secret), who);
    assert.match((await bodyOf(who, w2)).instructions, new RegExp(other), who);
  }

  const booklet = (who) => request({ port, path: `/api/holiday/${id}/print.html?class=${cls.id}`, cookie: P[who].cookie });
  let page = await booklet('teacher');
  assert.equal(page.status, 200);
  assert.match(page.body, new RegExp(secret));
  assert.doesNotMatch(page.body, new RegExp(other));
  page = await booklet('teacher2');
  assert.match(page.body, new RegExp(other));
  assert.doesNotMatch(page.body, new RegExp(secret));
  assert.equal((await booklet('patron')).status, 404, 'no work this patron may print');
  page = await booklet('acad');
  assert.match(page.body, new RegExp(secret));
  assert.match(page.body, new RegExp(other));
  page = await booklet('head');
  assert.match(page.body, new RegExp(secret));

  assert.equal((await as('acad', 'POST', `/api/holiday/works/${w1}/review`, { approve: true })).status, 200);
  assert.match((await bodyOf('teacher2', w1)).instructions, new RegExp(secret), 'approved work may be read');
  assert.match((await bodyOf('teacher2', w2)).instructions, new RegExp(other), 'the owner still sees their own draft');
  assert.match((await bodyOf('patron', w1)).instructions, new RegExp(secret));
  assert.equal((await bodyOf('patron', w2)).instructions, null, 'the other draft is still unpublished');
  assert.equal((await file('patron')).status, 200, 'the approved file may be downloaded');
  assert.equal((await file('librarian')).status, 200);
  assert.equal((await marks('patron')).status, 403, 'approved work still hides another teacher\'s marks');
  assert.equal((await marks('librarian')).status, 403);
  assert.equal((await marks('sstore')).status, 403);
  assert.equal((await marks('teacher2')).status, 403);

  const ExcelJS = require('exceljs');
  const sheetText = async (who) => {
    const x = await request({ port, path: `/api/holiday/${id}/export.xlsx`, cookie: P[who].cookie, binary: true });
    if (x.status !== 200) return { status: x.status, text: '' };
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body);
    let text = '';
    wb.eachSheet((ws) => ws.eachRow((row) => { text += `${row.values.filter((v) => v != null && v !== '').join(' ')}\n`; }));
    return { status: 200, text };
  };
  const ownerX = await sheetText('teacher');
  assert.equal(ownerX.status, 200);
  assert.match(ownerX.text, new RegExp(sci.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(ownerX.text, new RegExp(eng.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(ownerX.text, new RegExp(kids[0].admission_no));
  for (const who of ['teacher2', 'patron', 'librarian', 'sstore']) assert.equal((await sheetText(who)).status, 404, `${who} has no approved work of their own`);
  for (const who of ['acad', 'head', 'director']) {
    const x = await sheetText(who);
    assert.equal(x.status, 200, who);
    assert.match(x.text, new RegExp(kids[0].admission_no));
    assert.match(x.text, new RegExp(sci.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  const [ownClass] = await db('classes').insert({ school_id: school.id, level: 'P4', name: 'PRIMARY FOUR', short_name: 'P 4', stream: `P${tag}`.slice(0, 20), curriculum: 'new', created_by: P.head.id }).returning('*');
  const [ownSubject] = await db('academic_subjects').insert({ school_id: school.id, name: `Boarding ${tag}`, stage: 'primary', created_by: P.acad.id }).returning('*');
  await db('class_subjects').insert({ class_id: ownClass.id, subject_id: ownSubject.id, teacher_id: P.patron.id, created_by: P.acad.id });
  const patronPdf = Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog /Patron (${tag}) >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`, 'latin1');
  r = await request({ port, method: 'POST', path: '/api/holiday/files', rawBody: patronPdf, cookie: P.patron.cookie, headers: { 'X-File-Name': 'boarding.pdf' } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const patronFile = r.json.id;
  r = await as('patron', 'POST', `/api/holiday/${id}/works`, { classId: ownClass.id, subjectId: ownSubject.id, instructions: `Boarding duties for the holiday ${tag}.`, fileId: patronFile, send: true });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal((await request({ port, path: `/api/holiday/files/${patronFile}`, cookie: P.patron.cookie })).status, 200);
  assert.equal((await as('patron', 'GET', `/api/holiday/works/${r.json.id}/marks`)).status, 200);
  assert.equal((await request({ port, path: `/api/holiday/files/${patronFile}`, cookie: P.teacher.cookie })).status, 403);
  assert.equal((await as('librarian', 'GET', `/api/holiday/works/${r.json.id}/marks`)).status, 403);
  assert.match((await bodyOf('acad', r.json.id)).instructions, /Boarding duties/);

  const reason = `PRIVATE${tag}`;
  assert.equal((await as('teacher2', 'POST', `/api/holiday/works/${w2}/withdraw`, { reason })).status, 200);
  assert.match((await bodyOf('teacher2', w2)).reviewNote, new RegExp(reason));
  assert.equal((await bodyOf('patron', w2)).reviewNote, null, 'a hidden withdrawn reason is omitted, not sent as text');
  assert.match((await bodyOf('acad', w2)).reviewNote, new RegExp(reason));
});
