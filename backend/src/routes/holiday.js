// Holiday packages (2026-12-08). See migration 079.
// - The Academic Master makes the package of a holiday (title, the day it is given out, the day the work comes back).
// - Each subject teacher writes the work for his/her own class and subject (typed, and/or a PDF / Word file), says the
//   marks it is out of, and sends it. The Academic Master approves it or returns it with a note (his/her own work is
//   approved when sent).
// - The Academic Master gives the package out: only approved work goes, and each pupil's parents are told in the
//   parents app. The work can be printed class by class (a booklet).
// - When the pupils come back, the teacher ticks who brought the work back and writes the marks (decimals allowed).
//   The Academic Master closes the package when marking is finished; then nothing changes. Excel of the marks.
// Who may read: the Academic Master and the leaders who only look (Head, Director, Assistant Director, Manager,
// Super Admin) see every work, file and mark list of their school. A subject teacher, and anyone else who teaches
// (Discipline Master, Second Master, or a Librarian, School Store-keeper or Patron who has been given a class),
// sees only their own unpublished work and the marks of the work they teach. Approved work (ready to go out) may
// be read by anyone with this page. Nothing is deleted: a package is cancelled while a draft, a work is withdrawn with a reason.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES, pageAccess } = require('../auth/roles');
const { sendExcel } = require('../lib/excel');
const { notice } = require('../lib/parents');
const { uploadLimit } = require('../lib/guard');
const { checkSummaryFile, safeName } = require('../lib/docfile');

const router = express.Router();
router.use(requireAuth);

const TZ = 'Africa/Dar_es_Salaam';
const STATUS = { draft: 'Being prepared', given: 'Given out', closed: 'Closed', cancelled: 'Cancelled' };
const WORK = { draft: 'Draft', sent: 'Sent to the Academic Master', approved: 'Approved', returned: 'Returned to the teacher', withdrawn: 'Withdrawn' };
const OFFICE = ['acad'];
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const clean = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const intOf = (v, what) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new HttpError(400, `${what} is not valid.`); return n; };
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const isOffice = (u) => OFFICE.includes(u.role) && pageAccess(u.role, 'holiday') === 'f';
const canWrite = (u) => pageAccess(u.role, 'holiday') === 'f';
const classLabel = (c) => [c.short_name || c.c_name || c.name, c.stream].filter(Boolean).join(' ');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dmy = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const num = (v) => (v == null ? null : Number(v));
// A mark or "out of": a number with at most 2 decimals.
const markOf = (v, what, max = 1000) => {
  if (v === '' || v == null) return null;
  const s = String(v).trim().replace(',', '.');
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(s)) throw new HttpError(400, `${what}: write a number, with at most 2 decimals (e.g. 7.5).`);
  const n = Number(s);
  if (n > max) throw new HttpError(400, `${what}: at most ${max}.`);
  return n;
};

async function schoolOf(req, wanted) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(wanted);
  if (!id) throw new HttpError(400, 'Choose a school first (top of the page).');
  if (!(await db('schools').where({ id }).first('id'))) throw new HttpError(404, 'School not found.');
  return id;
}
const must = (req) => { if (!isOffice(req.user)) throw new HttpError(403, 'Only the Academic Master does this.'); };
// Leaders who review or oversee a package. Everyone else with the page writes only the classes they teach.
const OVERSEE = ['acad', 'head', 'super', 'director', 'adirector', 'manager'];
const oversees = (u) => OVERSEE.includes(u.role) && !!pageAccess(u.role, 'holiday');
const ownsWork = (u, w) => w.teacher_id === u.id;
// Own work at any stage, or work the Academic Master has already approved.
const maySeeWork = (u, w) => oversees(u) || ownsWork(u, w) || w.status === 'approved';
// Pupil names, admission numbers, marks and comments.
const maySeeMarks = (u, w) => oversees(u) || ownsWork(u, w);

// The class / subject pairs a person teaches in a school.
const myPairs = (userId, schoolId) => db('class_subjects as cs').join('classes as c', 'c.id', 'cs.class_id').join('academic_subjects as s', 's.id', 'cs.subject_id')
  .where({ 'cs.teacher_id': userId, 'cs.active': true, 'c.school_id': schoolId, 'c.active': true })
  .select('cs.class_id', 'cs.subject_id', 'c.level', 'c.name as c_name', 'c.short_name', 'c.stream', 's.name as subject').orderBy('c.level').orderBy('c.stream').orderBy('s.name');
// Every pair of the school with its teacher.
const allPairs = (schoolId) => db('class_subjects as cs').join('classes as c', 'c.id', 'cs.class_id').join('academic_subjects as s', 's.id', 'cs.subject_id')
  .leftJoin('users as u', 'u.id', 'cs.teacher_id').where({ 'cs.active': true, 'c.school_id': schoolId, 'c.active': true })
  .select('cs.class_id', 'cs.subject_id', 'cs.teacher_id', 'c.level', 'c.name as c_name', 'c.short_name', 'c.stream', 's.name as subject', 'u.full_name as teacher')
  .orderBy('c.level').orderBy('c.stream').orderBy('s.name');

const pkgBase = () => db('holiday_packages as h').join('users as u', 'u.id', 'h.created_by').leftJoin('users as g', 'g.id', 'h.given_by').leftJoin('users as z', 'z.id', 'h.closed_by')
  .select('h.*', db.raw('h.given_on::text as given_t'), db.raw('h.due_on::text as due_t'), 'u.full_name as by_name', 'g.full_name as giver', 'z.full_name as closer');
const pkgOut = (h) => ({ id: h.id, schoolId: h.school_id, title: h.title, year: h.year, term: h.term, givenOn: h.given_t, dueOn: h.due_t, note: h.note, status: h.status, statusLabel: STATUS[h.status],
  createdBy: h.by_name, givenBy: h.giver, givenAt: h.given_at, closedBy: h.closer, closedAt: h.closed_at, cancelReason: h.cancel_reason });
async function pkgFor(req, id, wanted) {
  const h = await pkgBase().where('h.id', intOf(id, 'Package')).first();
  if (!h) throw new HttpError(404, 'Holiday package not found.');
  if (!allSchools(req.user) && h.school_id !== req.user.school_id) throw new HttpError(404, 'Holiday package not found.');
  if (allSchools(req.user) && wanted && Number(wanted) !== h.school_id) throw new HttpError(404, 'Holiday package not found.');
  return h;
}
const workBase = () => db('holiday_works as w').join('classes as c', 'c.id', 'w.class_id').join('academic_subjects as s', 's.id', 'w.subject_id').join('users as t', 't.id', 'w.teacher_id')
  .leftJoin('users as r', 'r.id', 'w.reviewed_by').leftJoin('holiday_files as f', 'f.id', 'w.file_id')
  .select('w.*', 'c.name as c_name', 'c.short_name', 'c.stream', 'c.level', 's.name as subject', 't.full_name as teacher', 'r.full_name as reviewer', 'f.file_name', 'f.size as file_size');
const workOut = (w, user, h) => ({
  id: w.id, packageId: w.package_id, classId: w.class_id, className: classLabel(w), level: w.level, subjectId: w.subject_id, subject: w.subject, teacherId: w.teacher_id, teacher: w.teacher,
  instructions: w.instructions, fileId: w.file_id, fileName: w.file_name, fileSize: w.file_size, outOf: num(w.out_of), status: w.status, statusLabel: WORK[w.status],
  reviewNote: w.review_note, reviewer: w.reviewer, reviewedAt: w.reviewed_at, updatedAt: w.updated_at || w.created_at,
  canEdit: h.status === 'draft' && ['draft', 'returned', 'sent'].includes(w.status) && (w.teacher_id === user.id || isOffice(user)),
  canReview: h.status === 'draft' && w.status === 'sent' && isOffice(user),
  canWithdraw: h.status === 'draft' && w.status !== 'withdrawn' && (w.teacher_id === user.id || isOffice(user)),
  canMark: h.status === 'given' && w.status === 'approved' && (w.teacher_id === user.id || isOffice(user)),
  canSeeMarks: maySeeMarks(user, w),
});
async function workFor(req, id) {
  const w = await workBase().where('w.id', intOf(id, 'Work')).first();
  if (!w) throw new HttpError(404, 'Holiday work not found.');
  const h = await pkgFor(req, w.package_id);
  return { w, h };
}
// Pupils of a class now (active), for marks.
const pupilsOf = (classId) => db('students').where({ class_id: classId, status: 'active' }).orderBy('full_name').select('id', 'full_name', 'admission_no', 'sex');

// ---------- Meta ----------
router.get('/meta', requirePage('holiday'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const d = today();
  const terms = await db('school_terms').where({ school_id: schoolId }).orderBy('year').orderBy('term')
    .select('year', 'term', db.raw('opens_on::text as opens'), db.raw('closes_on::text as closes'));
  // The next holiday: after the term that is open now (or the next one to close).
  const cur = terms.find((t) => t.opens <= d && t.closes >= d) || terms.find((t) => t.closes >= d);
  const next = cur ? terms.find((t) => t.opens > cur.closes) : null;
  const y = Number(d.slice(0, 4)); const fallbackTerm = Number(d.slice(5, 7)) <= 6 ? 1 : 2;
  const suggest = cur
    ? { year: cur.year, term: cur.term, givenOn: cur.closes, dueOn: next?.opens || addDays(cur.closes, cur.term === 2 ? 40 : 28) }
    : { year: y, term: fallbackTerm, givenOn: d, dueOn: addDays(d, 28) };
  suggest.fromCalendar = !!cur;
  suggest.title = `${new Date(`${suggest.givenOn}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })} holiday ${suggest.year}`;
  const mine = canWrite(req.user) ? await myPairs(req.user.id, schoolId) : [];
  res.json({ today: d, status: STATUS, work: WORK, office: isOffice(req.user), canWrite: canWrite(req.user), suggest,
    mine: mine.map((p) => ({ classId: p.class_id, subjectId: p.subject_id, className: classLabel(p), subject: p.subject })) });
});

// ---------- Packages ----------
router.get('/', requirePage('holiday'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const rows = await pkgBase().where('h.school_id', schoolId).orderBy('h.given_on', 'desc').orderBy('h.id', 'desc');
  const ids = rows.map((h) => h.id);
  const works = ids.length ? await db('holiday_works').whereIn('package_id', ids).whereNot('status', 'withdrawn').groupBy('package_id', 'status').select('package_id', 'status', db.raw('count(*)::int as n')) : [];
  const marks = ids.length ? await db('holiday_marks as m').join('holiday_works as w', 'w.id', 'm.work_id').whereIn('w.package_id', ids).where('w.status', 'approved')
    .modify((q) => { if (!oversees(req.user)) q.where('w.teacher_id', req.user.id); })
    .groupBy('w.package_id').select('w.package_id', db.raw('count(*) filter (where m.returned)::int as back'), db.raw('count(m.mark)::int as marked')) : [];
  const mineIds = new Set((await db('holiday_works').whereIn('package_id', ids.length ? ids : [0]).where({ teacher_id: req.user.id }).whereNot('status', 'withdrawn').pluck('package_id')));
  res.json({ packages: rows.map((h) => {
    const c = Object.fromEntries(works.filter((x) => x.package_id === h.id).map((x) => [x.status, x.n]));
    const m = marks.find((x) => x.package_id === h.id);
    return { ...pkgOut(h), works: Object.values(c).reduce((a, b) => a + b, 0), approved: c.approved || 0, waiting: c.sent || 0, back: m?.back || 0, marked: m?.marked || 0, mine: mineIds.has(h.id) };
  }) });
});

const pkgFields = (body, old = {}) => {
  const title = clean(body.title ?? old.title, 120);
  if (title.length < 3) throw new HttpError(400, 'Write the title (for example December holiday 2026).');
  const year = Number(body.year ?? old.year); const term = Number(body.term ?? old.term);
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || ![1, 2].includes(term)) throw new HttpError(400, 'Choose the year and the term the holiday comes after.');
  const givenOn = String(body.givenOn ?? old.given_t ?? ''); const dueOn = String(body.dueOn ?? old.due_t ?? '');
  if (!isDate(givenOn)) throw new HttpError(400, 'Choose the day the work is given out.');
  if (!isDate(dueOn) || dueOn <= givenOn) throw new HttpError(400, 'Choose the day the work comes back (after the day it is given out).');
  if (dueOn > addDays(givenOn, 120)) throw new HttpError(400, 'A holiday is at most 120 days.');
  return { title, year, term, given_on: givenOn, due_on: dueOn, note: clean(body.note ?? old.note, 1000) || null };
};

router.post('/', requirePage('holiday', 'f'), async (req, res) => {
  must(req);
  const schoolId = await schoolOf(req, req.body.schoolId);
  const f = pkgFields(req.body);
  if (f.given_on < addDays(today(), -60)) throw new HttpError(400, 'The day it is given out is too far back.');
  const [row] = await db('holiday_packages').insert({ school_id: schoolId, ...f, created_by: req.user.id }).returning('id')
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, `There is already a holiday package after term ${f.term} of ${f.year}.`); throw e; });
  await audit(req, 'hpack.new', `Holiday package started: ${f.title}`, { schoolId, detail: { packageId: row.id } });
  res.status(201).json({ id: row.id });
});

router.put('/:id', requirePage('holiday', 'f'), async (req, res) => {
  must(req);
  const h = await pkgFor(req, req.params.id, req.body.schoolId);
  if (!['draft', 'given'].includes(h.status)) throw new HttpError(409, 'This package is finished.');
  const f = pkgFields(req.body, h);
  if (h.status === 'given' && (f.year !== h.year || f.term !== h.term || f.given_on !== h.given_t)) throw new HttpError(409, 'The package is given out: only the title, the day it comes back and the note can change.');
  await db('holiday_packages').where({ id: h.id }).update(f)
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, `There is already a holiday package after term ${f.term} of ${f.year}.`); throw e; });
  const said = [f.title !== h.title && `title ${f.title}`, f.due_on !== h.due_t && `back on ${dmy(f.due_on)}`, f.given_on !== h.given_t && `given on ${dmy(f.given_on)}`].filter(Boolean);
  await audit(req, 'hpack.package', `Holiday package changed: ${h.title}${said.length ? ` (${said.join(', ')})` : ''}`, { schoolId: h.school_id, detail: { packageId: h.id } });
  res.json({ ok: true });
});

// Give out: only approved work; the parents of each pupil in those classes are told.
router.post('/:id/give', requirePage('holiday', 'f'), async (req, res) => {
  must(req);
  const h = await pkgFor(req, req.params.id, req.body.schoolId);
  if (h.status !== 'draft') throw new HttpError(409, 'This package is not being prepared.');
  const works = await workBase().where('w.package_id', h.id).whereNot('w.status', 'withdrawn');
  const ok = works.filter((w) => w.status === 'approved');
  if (!ok.length) throw new HttpError(400, 'Approve at least one work first.');
  const notReady = works.length - ok.length;
  if (notReady && req.body.leaveOut !== true) throw new HttpError(409, `${notReady} work${notReady > 1 ? 's are' : ' is'} not approved yet. Approve them, or give out without them.`);
  const byClass = new Map();
  for (const w of ok) byClass.set(w.class_id, [...(byClass.get(w.class_id) || []), w.subject]);
  let told = 0;
  await db.transaction(async (trx) => {
    for (const w of works.filter((x) => x.status !== 'approved')) {
      await trx('holiday_works').where({ id: w.id }).update({ status: 'withdrawn', review_note: 'Not approved when the package was given out.', reviewed_by: req.user.id, reviewed_at: trx.fn.now() });
    }
    await trx('holiday_packages').where({ id: h.id }).update({ status: 'given', given_by: req.user.id, given_at: trx.fn.now() });
    for (const [classId, subjects] of byClass) {
      const pupils = await trx('students').where({ class_id: classId, status: 'active' }).select('id');
      const body = `Holiday work in ${subjects.length} subject${subjects.length > 1 ? 's' : ''}: ${subjects.sort().join(', ')}. Bring it back on ${dmy(h.due_t)}.${h.note ? ` ${h.note}` : ''}`;
      for (const p of pupils) { await notice(trx, { studentId: p.id, schoolId: h.school_id, kind: 'holiday', title: h.title, body, ref: `HP${h.id}` }); told += 1; }
    }
    await audit(req, 'hpack.give', `Holiday package given out: ${h.title} (${ok.length} works, ${byClass.size} classes)`, { schoolId: h.school_id, detail: { packageId: h.id, userIds: [...new Set(ok.map((w) => w.teacher_id))] } }, trx);
  });
  res.json({ ok: true, works: ok.length, classes: byClass.size, pupils: told });
});

router.post('/:id/close', requirePage('holiday', 'f'), async (req, res) => {
  must(req);
  const h = await pkgFor(req, req.params.id, req.body.schoolId);
  if (h.status !== 'given') throw new HttpError(409, 'Only a package that is given out can be closed.');
  await db('holiday_packages').where({ id: h.id }).update({ status: 'closed', closed_by: req.user.id, closed_at: db.fn.now() });
  await audit(req, 'hpack.close', `Holiday package closed: ${h.title}`, { schoolId: h.school_id, detail: { packageId: h.id } });
  res.json({ ok: true });
});

router.post('/:id/cancel', requirePage('holiday', 'f'), async (req, res) => {
  must(req);
  const h = await pkgFor(req, req.params.id, req.body.schoolId);
  if (h.status !== 'draft') throw new HttpError(409, 'Only a package still being prepared can be cancelled.');
  const reason = clean(req.body.reason, 300);
  if (reason.length < 3) throw new HttpError(400, 'Write why it is cancelled.');
  await db('holiday_packages').where({ id: h.id }).update({ status: 'cancelled', cancel_reason: reason });
  await audit(req, 'hpack.cancel', `Holiday package cancelled: ${h.title}`, { schoolId: h.school_id, detail: { packageId: h.id } });
  res.json({ ok: true });
});

// One package: its works, what is missing, and (when given out) how the marking goes.
router.get('/:id', requirePage('holiday'), async (req, res) => {
  const h = await pkgFor(req, req.params.id, req.query.school);
  const works = await workBase().where('w.package_id', h.id).orderBy('c.level').orderBy('c.stream').orderBy('s.name');
  const live = works.filter((w) => w.status !== 'withdrawn');
  const ids = live.map((w) => w.id);
  const marks = ids.length ? await db('holiday_marks').whereIn('work_id', ids).groupBy('work_id')
    .select('work_id', db.raw('count(*) filter (where returned)::int as back'), db.raw('count(mark)::int as marked'), db.raw('avg(mark)::float as avg')) : [];
  const sizes = live.length ? await db('students').whereIn('class_id', [...new Set(live.map((w) => w.class_id))]).where({ status: 'active' }).groupBy('class_id').select('class_id', db.raw('count(*)::int as n')) : [];
  const pairs = isOffice(req.user) || !canWrite(req.user) ? await allPairs(h.school_id) : (await myPairs(req.user.id, h.school_id)).map((p) => ({ ...p, teacher_id: req.user.id }));
  const have = new Set(live.map((w) => `${w.class_id}:${w.subject_id}`));
  const missing = h.status === 'draft' ? pairs.filter((p) => !have.has(`${p.class_id}:${p.subject_id}`)).map((p) => ({ classId: p.class_id, className: classLabel(p), subjectId: p.subject_id, subject: p.subject, teacher: p.teacher || null,
    canAdd: canWrite(req.user) && (isOffice(req.user) || p.teacher_id === req.user.id) })) : [];
  const printable = (w) => maySeeWork(req.user, w) && (h.status === 'draft' ? ['approved', 'sent', 'draft', 'returned'].includes(w.status) : w.status === 'approved');
  const classes = [...new Map(live.filter(printable).map((w) => [w.class_id, { id: w.class_id, label: classLabel(w), level: w.level }])).values()];
  res.json({ package: pkgOut(h), office: isOffice(req.user), canEdit: isOffice(req.user) && ['draft', 'given'].includes(h.status),
    canExportMarks: oversees(req.user) || works.some((w) => w.status === 'approved' && w.teacher_id === req.user.id),
    works: works.map((w) => {
      const see = maySeeWork(req.user, w); const seeMarks = maySeeMarks(req.user, w);
      const shown = see ? w : { ...w, instructions: null, file_id: null, file_name: null, file_size: null, review_note: null };
      const m = marks.find((x) => x.work_id === w.id);
      return { ...workOut(shown, req.user, h), pupils: seeMarks ? (sizes.find((x) => x.class_id === w.class_id)?.n || 0) : null,
        back: seeMarks ? (m?.back || 0) : null, marked: seeMarks ? (m?.marked || 0) : null, average: seeMarks && m?.avg != null ? Math.round(m.avg * 100) / 100 : null };
    }),
    missing, classes });
});

// ---------- Files (PDF / Word) ----------
router.post('/files', requirePage('holiday', 'f'), uploadLimit, express.raw({ type: () => true, limit: '2mb' }), async (req, res) => {
  const schoolId = req.user.school_id;
  if (!schoolId) throw new HttpError(400, 'Files are added by the staff of a school.');
  let name = '';
  try { name = decodeURIComponent(String(req.get('x-file-name') || '')); } catch { name = ''; }
  let info;
  try { info = checkSummaryFile(Buffer.isBuffer(req.body) ? req.body : null, name); } catch (e) {
    throw new HttpError(e.status || 400, String(e.message).replace('Choose the summary file', 'Choose the file').replace('(a summary of one lesson is small)', '').replace(/summary/g, 'work'));
  }
  const same = await db('holiday_files').where({ school_id: schoolId, created_by: req.user.id, sha256: info.sha256 }).first('id', 'file_name');
  if (same) return res.json({ id: same.id, name: same.file_name, size: info.size });
  const [r] = await db('holiday_files').insert({ school_id: schoolId, file_name: safeName(name, info.ext), mime: info.mime, size: info.size, sha256: info.sha256, data: req.body, created_by: req.user.id }).returning(['id', 'file_name']);
  await audit(req, 'hpack.file', `Holiday work file ${r.file_name} (${Math.round(info.size / 1024)} KB)`, { schoolId, detail: { fileId: r.id } });
  res.status(201).json({ id: r.id, name: r.file_name, size: info.size });
});

const sendFile = (res, f) => {
  res.set({ 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename="${safeName(f.file_name, f.mime === 'application/pdf' ? 'pdf' : 'docx')}"`,
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'", 'Cache-Control': 'private, no-store', 'Content-Length': String(f.data.length) });
  res.end(f.data);
};
router.get('/files/:fid', requirePage('holiday'), async (req, res) => {
  const f = await db('holiday_files').where({ id: intOf(req.params.fid, 'File') }).first();
  if (!f || (!allSchools(req.user) && f.school_id !== req.user.school_id)) throw new HttpError(404, 'File not found.');
  if (oversees(req.user) || f.created_by === req.user.id) return sendFile(res, f);
  const linked = await db('holiday_works').where({ file_id: f.id }).select('teacher_id', 'status');
  if (linked.some((w) => maySeeWork(req.user, w))) return sendFile(res, f);
  throw new HttpError(403, 'This file is not approved yet, and it is not your work.');
});
router.sendFile = sendFile;

// ---------- Works ----------
async function workFields(req, schoolId, w = null) {
  const instructions = clean(req.body.instructions ?? w?.instructions, 8000) || null;
  let fileId = req.body.fileId === undefined ? (w?.file_id ?? null) : req.body.fileId === null ? null : intOf(req.body.fileId, 'File');
  if (fileId && fileId !== w?.file_id && !(await db('holiday_files').where({ id: fileId, school_id: schoolId, created_by: req.user.id }).first('id'))) throw new HttpError(400, 'The file was not found. Upload it again.');
  if (!fileId) fileId = null;
  if (!instructions && !fileId) throw new HttpError(400, 'Type the work, or upload it as a file (PDF or Word).');
  if (instructions && instructions.length < 10 && !fileId) throw new HttpError(400, 'Write the work in full (what the pupils must do).');
  const outOf = req.body.outOf === undefined ? num(w?.out_of) : markOf(req.body.outOf, 'Marks out of');
  if (outOf === 0) throw new HttpError(400, 'Marks out of: more than 0, or leave it empty.');
  return { instructions, file_id: fileId, out_of: outOf };
}

router.post('/:id/works', requirePage('holiday', 'f'), async (req, res) => {
  const h = await pkgFor(req, req.params.id, req.body.schoolId);
  if (h.status !== 'draft') throw new HttpError(409, 'Work is added only while the package is being prepared.');
  const classId = intOf(req.body.classId, 'Class'); const subjectId = intOf(req.body.subjectId, 'Subject');
  const pair = await db('class_subjects as cs').join('classes as c', 'c.id', 'cs.class_id').join('academic_subjects as s', 's.id', 'cs.subject_id')
    .where({ 'cs.class_id': classId, 'cs.subject_id': subjectId, 'cs.active': true, 'c.school_id': h.school_id }).first('cs.teacher_id', 's.name as subject', 'c.name as c_name', 'c.short_name', 'c.stream');
  if (!pair) throw new HttpError(404, 'This class does not have this subject.');
  if (!isOffice(req.user) && pair.teacher_id !== req.user.id) throw new HttpError(403, 'You can write holiday work only for the classes and subjects you teach.');
  const f = await workFields(req, h.school_id);
  const send = req.body.send === true;
  const status = send ? (isOffice(req.user) ? 'approved' : 'sent') : 'draft';
  const [row] = await db('holiday_works').insert({ package_id: h.id, class_id: classId, subject_id: subjectId, teacher_id: pair.teacher_id || req.user.id, ...f, status,
    ...(status === 'approved' ? { reviewed_by: req.user.id, reviewed_at: db.fn.now() } : {}) }).returning('id')
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, `There is already holiday work for ${pair.subject}, ${classLabel(pair)}.`); throw e; });
  await audit(req, send && status === 'sent' ? 'hpack.work_send' : 'hpack.work', `Holiday work ${WORK[status].toLowerCase()}: ${pair.subject}, ${classLabel(pair)} (${h.title})`, { schoolId: h.school_id, detail: { packageId: h.id, workId: row.id } });
  res.status(201).json({ id: row.id, status });
});

router.put('/works/:wid', requirePage('holiday', 'f'), async (req, res) => {
  const { w, h } = await workFor(req, req.params.wid);
  if (!workOut(w, req.user, h).canEdit) throw new HttpError(403, h.status !== 'draft' ? 'The package is given out: the work cannot change.' : w.status === 'approved' ? 'This work is approved. Ask the Academic Master to return it first.' : 'You cannot change this work.');
  const f = await workFields(req, h.school_id, w);
  const send = req.body.send === true;
  const status = send ? (isOffice(req.user) ? 'approved' : 'sent') : (w.status === 'sent' ? 'draft' : w.status);
  await db('holiday_works').where({ id: w.id }).update({ ...f, status, updated_at: db.fn.now(), ...(status === 'approved' ? { reviewed_by: req.user.id, reviewed_at: db.fn.now(), review_note: null } : {}) });
  await audit(req, send && status === 'sent' ? 'hpack.work_send' : 'hpack.work', `Holiday work ${send ? WORK[status].toLowerCase() : 'changed'}: ${w.subject}, ${classLabel(w)} (${h.title})`, { schoolId: h.school_id, detail: { packageId: h.id, workId: w.id } });
  res.json({ ok: true, status });
});

router.post('/works/:wid/review', requirePage('holiday', 'f'), async (req, res) => {
  must(req);
  const { w, h } = await workFor(req, req.params.wid);
  if (h.status !== 'draft') throw new HttpError(409, 'The package is not being prepared.');
  const approve = req.body.approve === true;
  if (approve ? !['sent', 'returned', 'draft'].includes(w.status) : !['sent', 'approved'].includes(w.status)) throw new HttpError(409, `This work is ${WORK[w.status].toLowerCase()}.`);
  const note = clean(req.body.note, 1000);
  if (!approve && note.length < 3) throw new HttpError(400, 'Write what the teacher should change.');
  await db('holiday_works').where({ id: w.id }).update({ status: approve ? 'approved' : 'returned', review_note: note || null, reviewed_by: req.user.id, reviewed_at: db.fn.now() });
  await audit(req, approve ? 'hpack.work_approve' : 'hpack.work_return', `Holiday work ${approve ? 'approved' : 'returned'}: ${w.subject}, ${classLabel(w)}${note ? `: ${note}` : ''}`,
    { schoolId: h.school_id, detail: { packageId: h.id, workId: w.id, userId: w.teacher_id } });
  res.json({ ok: true });
});

router.post('/works/:wid/withdraw', requirePage('holiday', 'f'), async (req, res) => {
  const { w, h } = await workFor(req, req.params.wid);
  if (!workOut(w, req.user, h).canWithdraw) throw new HttpError(403, 'You cannot withdraw this work.');
  const reason = clean(req.body.reason, 300);
  if (reason.length < 3) throw new HttpError(400, 'Write why it is withdrawn.');
  await db('holiday_works').where({ id: w.id }).update({ status: 'withdrawn', review_note: reason, reviewed_by: req.user.id, reviewed_at: db.fn.now() });
  await audit(req, 'hpack.work', `Holiday work withdrawn: ${w.subject}, ${classLabel(w)}: ${reason}`, { schoolId: h.school_id, detail: { packageId: h.id, workId: w.id, userId: w.teacher_id } });
  res.json({ ok: true });
});

// ---------- Marks ----------
router.get('/works/:wid/marks', requirePage('holiday'), async (req, res) => {
  const { w, h } = await workFor(req, req.params.wid);
  if (!maySeeMarks(req.user, w)) throw new HttpError(403, 'Only the teacher of this subject, the Academic Master, or a school leader can see these marks.');
  const [pupils, marks] = await Promise.all([pupilsOf(w.class_id), db('holiday_marks as m').join('users as u', 'u.id', 'm.updated_by').where('m.work_id', w.id).select('m.*', 'u.full_name as by_name')]);
  const by = new Map(marks.map((m) => [m.student_id, m]));
  // A pupil who has left the class but has a mark still shows.
  const gone = marks.filter((m) => !pupils.some((p) => p.id === m.student_id)).map((m) => m.student_id);
  const extra = gone.length ? await db('students').whereIn('id', gone).select('id', 'full_name', 'admission_no', 'sex') : [];
  res.json({ work: workOut(w, req.user, h), package: pkgOut(h), pupils: [...pupils, ...extra].map((p) => { const m = by.get(p.id); return { id: p.id, name: p.full_name, admissionNo: p.admission_no, sex: p.sex,
    inClass: pupils.some((x) => x.id === p.id), returned: !!m?.returned, mark: m?.mark == null ? null : Number(m.mark), comment: m?.comment || '', by: m?.by_name || null, at: m?.updated_at || null }; }) });
});

router.put('/works/:wid/marks', requirePage('holiday', 'f'), async (req, res) => {
  const { w, h } = await workFor(req, req.params.wid);
  if (!workOut(w, req.user, h).canMark) throw new HttpError(403, h.status === 'closed' ? 'The package is closed: marks cannot change.' : h.status !== 'given' ? 'Marks are written after the package is given out.' : 'Only the teacher of this subject or the Academic Master writes these marks.');
  const rows = Array.isArray(req.body.marks) ? req.body.marks : [];
  if (!rows.length || rows.length > 300) throw new HttpError(400, 'Nothing to save.');
  const allowed = new Set((await pupilsOf(w.class_id)).map((p) => p.id));
  for (const id of await db('holiday_marks').where({ work_id: w.id }).pluck('student_id')) allowed.add(id);
  const outOf = num(w.out_of);
  const clean2 = rows.map((r) => {
    const studentId = intOf(r.studentId, 'Pupil');
    if (!allowed.has(studentId)) throw new HttpError(400, 'A pupil is not in this class.');
    const returned = r.returned === true;
    const mark = returned ? markOf(r.mark, 'Mark', outOf ?? 1000) : null;
    if (!returned && r.mark !== '' && r.mark != null) throw new HttpError(400, 'A pupil who did not bring the work back has no mark.');
    return { studentId, returned, mark, comment: clean(r.comment, 200) || null };
  });
  const old = new Map((await db('holiday_marks').where({ work_id: w.id }).select('student_id', 'returned', 'mark', 'comment')).map((m) => [m.student_id, m]));
  const changed = clean2.filter((r) => { const o = old.get(r.studentId); return !o ? (r.returned || r.comment) : o.returned !== r.returned || num(o.mark) !== r.mark || (o.comment || null) !== r.comment; });
  if (!changed.length) return res.json({ ok: true, changed: 0 });
  await db.transaction(async (trx) => {
    for (const r of changed) {
      await trx('holiday_marks').insert({ work_id: w.id, student_id: r.studentId, returned: r.returned, mark: r.mark, comment: r.comment, updated_by: req.user.id, updated_at: trx.fn.now() })
        .onConflict(['work_id', 'student_id']).merge(['returned', 'mark', 'comment', 'updated_by', 'updated_at']);
    }
    const fixes = changed.filter((r) => old.get(r.studentId)?.mark != null && num(old.get(r.studentId).mark) !== r.mark).length;
    await audit(req, 'hpack.marks', `Holiday marks: ${w.subject}, ${classLabel(w)}: ${changed.length} pupil${changed.length > 1 ? 's' : ''}${fixes ? `, ${fixes} mark${fixes > 1 ? 's' : ''} changed` : ''}`, { schoolId: h.school_id,
      detail: { packageId: h.id, workId: w.id, changes: changed.map((r) => ({ s: r.studentId, from: old.get(r.studentId) ? { r: old.get(r.studentId).returned, m: num(old.get(r.studentId).mark) } : null, to: { r: r.returned, m: r.mark } })) } }, trx);
  });
  res.json({ ok: true, changed: changed.length });
});

// ---------- Print (a class booklet) and Excel (marks) ----------
router.get('/:id/print.html', requirePage('holiday'), async (req, res) => {
  const h = await pkgFor(req, req.params.id, req.query.school);
  const classId = intOf(req.query.class, 'Class');
  const works = (await workBase().where({ 'w.package_id': h.id, 'w.class_id': classId }).whereIn('w.status', h.status === 'draft' ? ['approved', 'sent', 'draft', 'returned'] : ['approved']).orderBy('s.name'))
    .filter((w) => maySeeWork(req.user, w));
  if (!works.length) throw new HttpError(404, 'No holiday work for this class.');
  const school = await db('schools').where({ id: h.school_id }).first('name');
  const draft = h.status === 'draft';
  const body = works.map((w) => `<section><h3>${esc(w.subject)}${w.out_of ? ` <span class="m">(${Number(w.out_of)} marks)</span>` : ''}</h3><div class="t">Teacher: ${esc(w.teacher)}${draft && w.status !== 'approved' ? ` · <b>${esc(WORK[w.status])}</b>` : ''}</div>
    ${w.instructions ? `<div class="w">${esc(w.instructions)}</div>` : ''}${w.file_name ? `<p class="f">The work is in the file <b>${esc(w.file_name)}</b>, printed with this booklet.</p>` : ''}</section>`).join('');
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").set('X-Content-Type-Options', 'nosniff').type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(h.title)} ${esc(classLabel(works[0]))}</title>
<style>body{font:14px/1.55 Arial,sans-serif;color:#000;max-width:760px;margin:20px auto;padding:0 18px}header{text-align:center;border-bottom:2px solid #000;margin-bottom:12px;padding-bottom:6px}header h1{font-size:17px;margin:0}header h2{font-size:15px;margin:2px 0}
.who{display:grid;grid-template-columns:2fr 1fr;gap:16px;margin:10px 0 4px}.who div{border-bottom:1px solid #000;padding-top:14px;font-size:12px}h3{font-size:15px;margin:18px 0 2px;border-bottom:1px solid #999}.m{font-weight:normal;font-size:13px}.t{font-size:12px;color:#333}
.w{white-space:pre-wrap;margin-top:6px}.f{border:1px dashed #000;padding:4px 8px}.note{border:1px solid #000;padding:6px 10px;margin:10px 0}.draft{color:#a00;font-weight:bold;text-align:center}section{page-break-inside:avoid}@media print{body{margin:0}}</style></head><body>
<header><h1>${esc(school?.name)}</h1><h2>${esc(h.title).toUpperCase()}: HOLIDAY WORK</h2><div>Class ${esc(classLabel(works[0]))} · Given ${esc(dmy(h.given_t))} · Bring it back on <b>${esc(dmy(h.due_t))}</b></div></header>
${draft ? '<p class="draft">DRAFT: not yet given out</p>' : ''}<div class="who"><div>Pupil's name</div><div>Admission no.</div></div>${h.note ? `<div class="note">${esc(h.note)}</div>` : ''}${body}
<div class="who" style="margin-top:36px"><div>Parent's signature</div><div>Date</div></div></body></html>`);
});

router.get('/:id/export.xlsx', requirePage('holiday'), async (req, res) => {
  const h = await pkgFor(req, req.params.id, req.query.school);
  let works = await workBase().where('w.package_id', h.id).where('w.status', 'approved').orderBy('c.level').orderBy('c.stream').orderBy('s.name');
  if (!oversees(req.user)) works = works.filter((w) => w.teacher_id === req.user.id);
  if (!works.length) throw new HttpError(404, 'No approved holiday work in this package.');
  const marks = await db('holiday_marks').whereIn('work_id', works.map((w) => w.id)).select('work_id', 'student_id', 'returned', 'mark', 'comment');
  const sheets = [];
  for (const [classId, list] of [...works.reduce((m, w) => m.set(w.class_id, [...(m.get(w.class_id) || []), w]), new Map())]) {
    const ids = new Set(marks.filter((m) => list.some((w) => w.id === m.work_id)).map((m) => m.student_id));
    const now = await pupilsOf(classId);
    const extra = await db('students').whereIn('id', [...ids].filter((i) => !now.some((p) => p.id === i))).select('id', 'full_name', 'admission_no');
    const pupils = [...now, ...extra];
    const columns = [{ header: 'Pupil', key: 'name', width: 30 }, { header: 'Adm. no', key: 'adm', width: 14 }, ...list.map((w) => ({ header: `${w.subject}${w.out_of ? ` /${Number(w.out_of)}` : ''}`, key: `w${w.id}`, width: 14 })), { header: 'Brought back', key: 'back', width: 12 }];
    const rows = pupils.map((p) => {
      const r = { name: p.full_name, adm: p.admission_no, back: 0 };
      for (const w of list) { const m = marks.find((x) => x.work_id === w.id && x.student_id === p.id); r[`w${w.id}`] = !m || !m.returned ? 'Not back' : m.mark == null ? 'Back' : Number(m.mark); if (m?.returned) r.back += 1; }
      r.back = `${r.back} of ${list.length}`;
      return r;
    });
    sheets.push({ name: classLabel(list[0]).slice(0, 28) || `Class ${classId}`, title: `${h.title}: holiday work, ${classLabel(list[0])}`, columns, rows });
  }
  await sendExcel(res, `musabe-holiday-${h.year}-term${h.term}`, sheets);
});

module.exports = router;
