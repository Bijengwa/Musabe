// The school year (2026-11-29, changed 2026-12-03): the SUPER ADMIN creates the year, early, for every school at once (it needs no terms).
// The Head Master of each school then writes the school calendar, and the Head Master closes the year after the end-of-year exams,
// once it is known who passes to the next class and who repeats. Until a year is opened, nothing of it is official.
//
// - Create (Super Admin): the year is made for all schools. A school with no open year gets it open; a school whose year is still open
//   gets it as 'planned', and it becomes the open year when that school closes the old one. One open year at a time in a school.
// - Decisions: the Academic Master (or the Head Master) marks each student: promote, repeat or graduate. A student of the last
//   level of a school (P7, F4) graduates; every other student promotes to the next level or repeats.
// - Close: the Head Master closes the year. Every student must have a decision. The system then moves the promoted students to
//   the next level (same stream when it exists), keeps the repeaters where they are, and marks graduates as left school.
//   Nothing is erased: the class history of each student (student_class_history) keeps every class.
// - Reopen: only the Super Admin, with a written reason. Students already moved stay where they are.
// Everyone who works in a school can see the years of that school and whether each is open or closed; the data inside a year is
// still seen only through the pages and rights each person already has.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth } = require('../auth/session');
const { ROLES, pageAccess } = require('../auth/roles');
const { publish } = require('../realtime');
const D = require('../lib/duty');
const { nextLevel, levelsFor } = require('../lib/levels');
const { destination } = require('../lib/academic-year');
const { terminalOf } = require('../lib/curriculum');

const router = express.Router();
router.use(requireAuth);

const DECISIONS = { promote: 'Promote', repeat: 'Repeat', graduate: 'Graduate' };
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const isCloser = (u) => u.role === 'head';
const isCreator = (u) => u.role === 'super';
const isDecider = (u) => ['acad', 'head'].includes(u.role);   // (2026-12-03: not the Super Admin; the class teachers join when class teachers are built)
const label = (c) => [c.short_name || c.name, c.stream].filter(Boolean).join(' ');
const yearOf = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 2000 || n > 2100) throw new HttpError(400, 'Choose a valid year.'); return n; };

async function schoolOf(req) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(req.query.school ?? req.body?.schoolId);
  if (!id) throw new HttpError(400, 'Choose a school first (top of the page).');
  const s = await db('schools').where({ id }).first('id');
  if (!s) throw new HttpError(404, 'School not found.');
  return id;
}
const schoolCode = async (schoolId) => (await db('schools').where({ id: schoolId }).first('code'))?.code || null;

async function yearRow(schoolId, year) {
  const r = await db('academic_years').where({ school_id: schoolId, year }).first();
  if (!r) throw new HttpError(404, `The year ${year} has not been opened.`);
  return r;
}

// GET /api/years?school= — the years of a school and where each stands.
router.get('/', async (req, res) => {
  const schoolId = await schoolOf(req);
  const rows = await db('academic_years as y').leftJoin('users as o', 'o.id', 'y.opened_by').leftJoin('users as c', 'c.id', 'y.closed_by').where('y.school_id', schoolId).orderBy('y.year', 'desc')
    .select('y.year', 'y.status', 'y.opened_at', 'y.closed_at', 'o.full_name as openedBy', 'c.full_name as closedBy');
  const today = D.today();
  // The year the school will probably open next: the calendar year, or the next one from November.
  const latest = rows.length ? rows[0].year : null;
  const guess = Number(today.slice(0, 4)) + (Number(today.slice(5, 7)) >= 11 ? 1 : 0);
  const suggest = latest && latest >= guess ? latest + 1 : guess;
  const open = rows.find((r) => r.status === 'current') || null;
  let progress = null;
  if (open) {
    const [{ n: total }] = await db('students').where({ school_id: schoolId, status: 'active' }).whereNotNull('class_id').count('* as n');
    const [{ n: decided }] = await db('year_decisions as d').join('students as s', 's.id', 'd.student_id')
      .where({ 'd.school_id': schoolId, 'd.year': open.year, 's.status': 'active' }).whereRaw('d.from_class_id = s.class_id').count('* as n');
    progress = { students: Number(total), decided: Number(decided) };
  }
  res.json({ schoolId, today, years: rows.map((r) => ({ year: r.year, status: r.status, openedAt: r.opened_at, openedBy: r.openedBy, closedAt: r.closed_at, closedBy: r.closedBy })),
    suggest: { year: suggest }, open: open ? { year: open.year, ...progress } : null,
    canCreate: isCreator(req.user), canClose: isCloser(req.user), canDecide: isDecider(req.user), canReopen: req.user.role === 'super', canEditCalendar: ['head', 'sadmin'].includes(req.user.role) });
});

// POST /api/years { year } — Super Admin only. Makes the year for every school (no terms needed).
router.post('/', async (req, res) => {
  if (!isCreator(req.user)) throw new HttpError(403, 'Only the Super Admin creates the school year.');
  const year = yearOf(req.body?.year);
  const schools = await db('schools').select('id', 'short_name');
  if (!schools.length) throw new HttpError(409, 'There is no school yet.');
  const made = [];
  await db.transaction(async (trx) => {
    for (const sc of schools) {
      if (await trx('academic_years').where({ school_id: sc.id, year }).first('id')) continue;
      const later = await trx('academic_years').where({ school_id: sc.id }).where('year', '>', year).first('year');
      if (later) throw new HttpError(409, `${sc.short_name} already has the year ${later.year}. Create years in order.`);
      const open = await trx('academic_years').where({ school_id: sc.id, status: 'current' }).first('year');
      const status = open ? 'planned' : 'current';
      await trx('academic_years').insert({ school_id: sc.id, year, status, opened_by: req.user.id });
      await trx('school_year_log').insert({ school_id: sc.id, year, action: 'create', by: req.user.id });
      await audit(req, 'year.create', `The school year ${year} was created (${status})`, { schoolId: sc.id, detail: { year, status } }, trx);
      made.push({ school: sc.short_name, status });
    }
  });
  if (!made.length) throw new HttpError(409, `The year ${year} already exists in every school.`);
  publish({ topics: ['year', 'teaching', 'academic', 'calendar'] });
  res.status(201).json({ ok: true, year, schools: made });
});

// GET /api/years/:year/decisions?school= — who is promoted, who repeats, class by class.
router.get('/:year/decisions', async (req, res) => {
  if (!isDecider(req.user)) throw new HttpError(403, 'Only the Academic Master and the Head Master see the promotion decisions.');
  const schoolId = await schoolOf(req);
  const year = yearOf(req.params.year);
  const y = await yearRow(schoolId, year);
  const code = await schoolCode(schoolId);
  const students = await db('students as s').join('classes as c', 'c.id', 's.class_id').where({ 's.school_id': schoolId, 's.status': 'active' })
    .leftJoin('year_decisions as d', function j() { this.on('d.student_id', 's.id').andOn(db.raw('d.year = ?', [year])).andOn('d.from_class_id', 's.class_id'); })
    .select('s.id', 's.full_name', 's.admission_no', 's.sex', 'c.id as class_id', 'c.level', 'c.short_name', 'c.name as class_name', 'c.stream', 'd.decision')
    .orderBy('c.level').orderBy('c.stream').orderBy('s.full_name');
  const groups = new Map();
  let noLevel = 0;
  for (const s of students) {
    if (!s.level) { noLevel++; continue; }
    if (!groups.has(s.level)) groups.set(s.level, { level: s.level, next: nextLevel(code, s.level), students: [] });
    groups.get(s.level).students.push({ id: s.id, name: s.full_name, admissionNo: s.admission_no, sex: s.sex, className: label(s), decision: s.decision || null });
  }
  const levels = [...groups.values()].sort((a, b) => a.level.localeCompare(b.level, undefined, { numeric: true })).map((g) => ({
    ...g, counts: { promote: g.students.filter((x) => x.decision === 'promote').length, repeat: g.students.filter((x) => x.decision === 'repeat').length,
      graduate: g.students.filter((x) => x.decision === 'graduate').length, pending: g.students.filter((x) => !x.decision).length } }));
  res.json({ year, status: y.status, canWrite: isDecider(req.user) && y.status === 'current', canClose: isCloser(req.user) && y.status === 'current', noLevel, levels });
});

// PUT /api/years/:year/decisions { decisions: [{ studentId, decision: 'promote'|'repeat'|'graduate'|null }] }
router.put('/:year/decisions', async (req, res) => {
  if (!isDecider(req.user)) throw new HttpError(403, 'The Academic Master or the Head Master decides who is promoted.');
  const schoolId = await schoolOf(req);
  const year = yearOf(req.params.year);
  const y = await yearRow(schoolId, year);
  if (y.status !== 'current') throw new HttpError(409, `The year ${year} is closed.`);
  const list = Array.isArray(req.body?.decisions) ? req.body.decisions : [];
  if (!list.length) throw new HttpError(400, 'Nothing to save.');
  if (list.length > 3000) throw new HttpError(400, 'Too many students at once.');
  const code = await schoolCode(schoolId);
  const ids = [...new Set(list.map((x) => Number(x.studentId)).filter(Number.isInteger))];
  const studs = await db('students as s').join('classes as c', 'c.id', 's.class_id').where('s.school_id', schoolId).where('s.status', 'active').whereIn('s.id', ids).select('s.id', 's.class_id', 'c.level');
  const by = new Map(studs.map((s) => [s.id, s]));
  const rows = []; const clear = [];
  for (const x of list) {
    const s = by.get(Number(x.studentId));
    if (!s) throw new HttpError(404, 'A student was not found in a class of this school. Reload the page.');
    if (x.decision == null || x.decision === '') { clear.push(s.id); continue; }
    if (!DECISIONS[x.decision]) throw new HttpError(400, 'Choose promote, repeat or graduate.');
    const next = nextLevel(code, s.level);
    const last = !!terminalOf(code, year, s.level) || !next;
    if (x.decision === 'promote' && last) throw new HttpError(400, `${s.level} is the last class of this year: students graduate, they are not promoted.`);
    if (x.decision === 'graduate' && !last) throw new HttpError(400, `${s.level} is not the last class: students are promoted or repeat.`);
    rows.push({ school_id: schoolId, year, student_id: s.id, from_class_id: s.class_id, decision: x.decision, set_by: req.user.id, set_at: db.fn.now() });
  }
  await db.transaction(async (trx) => {
    if (rows.length) await trx('year_decisions').insert(rows).onConflict(['school_id', 'year', 'student_id']).merge();
    if (clear.length) await trx('year_decisions').where({ school_id: schoolId, year }).whereIn('student_id', clear).delete();
    await audit(req, 'year.decide', `Year ${year}: ${rows.length} decision${rows.length === 1 ? '' : 's'} saved${clear.length ? `, ${clear.length} cleared` : ''}`, { schoolId, detail: { year } }, trx);
  });
  publish({ topics: ['year'], schoolId });
  res.json({ ok: true, saved: rows.length, cleared: clear.length });
});

// POST /api/years/:year/close — the Head Master closes the year and the students move.
router.post('/:year/close', async (req, res) => {
  if (!isCloser(req.user)) throw new HttpError(403, 'The Head Master closes the school year.');
  const schoolId = await schoolOf(req);
  const year = yearOf(req.params.year);
  const y = await yearRow(schoolId, year);
  if (y.status !== 'current') throw new HttpError(409, `The year ${year} is already closed.`);
  const code = await schoolCode(schoolId);
  const studs = await db('students as s').join('classes as c', 'c.id', 's.class_id').where({ 's.school_id': schoolId, 's.status': 'active' })
    .leftJoin('year_decisions as d', function j() { this.on('d.student_id', 's.id').andOn(db.raw('d.year = ?', [year])).andOn('d.from_class_id', 's.class_id'); })
    .select('s.id', 's.full_name', 's.class_id', 'c.level', 'c.stream', 'd.decision');
  if (studs.some((s) => !s.level)) throw new HttpError(409, 'Some classes have no level. The Academic Master sets the level of each class (Students → Classes) first.');
  const missing = studs.filter((s) => !s.decision);
  if (missing.length) throw new HttpError(409, `${missing.length} student${missing.length === 1 ? ' has' : 's have'} no decision yet (for example ${missing.slice(0, 3).map((m) => m.full_name).join(', ')}). The Academic Master decides each one first.`);
  // The class each promoted student goes to: same stream in the next level when it exists, else the first class of that level.
  const classes = await db('classes').where({ school_id: schoolId, active: true }).whereNotNull('level').orderBy('stream').orderBy('id').select('id', 'level', 'stream', 'short_name', 'name', 'active');
  const levels = levelsFor(code);
  const moves = new Map(); const leaving = []; const enrol = [];
  for (const s of studs) {
    if (s.decision === 'repeat') { enrol.push({ student_id: s.id, class_id: s.class_id, result: 'repeated' }); continue; }
    const dest = destination(levels, classes, { level: s.level, stream: s.stream }, { schoolCode: code, year });
    const graduate = s.decision === 'graduate' || dest.decision === 'graduate';
    if (graduate) { leaving.push(s.id); enrol.push({ student_id: s.id, class_id: s.class_id, result: 'graduated' }); continue; }
    if (!dest.toClassId) throw new HttpError(409, `${s.full_name} is marked to move up but there is no class ${dest.missing || 'for the next level'}. Make it first, then close the year.`);
    if (!moves.has(dest.toClassId)) moves.set(dest.toClassId, []);
    moves.get(dest.toClassId).push(s.id);
    enrol.push({ student_id: s.id, class_id: s.class_id, result: 'promoted' });
  }
  // Count what really happens: a pupil marked "promote" in the last class this school runs (Form Four with no Form Five)
  // graduates, and is counted once, as graduated.
  const counts = { promote: enrol.filter((e) => e.result === 'promoted').length, repeat: enrol.filter((e) => e.result === 'repeated').length, graduate: leaving.length };
  await db.transaction(async (trx) => {
    for (const [classId, ids] of moves) await trx('students').whereIn('id', ids).update({ class_id: classId, updated_by: req.user.id, updated_at: trx.fn.now() });
    if (leaving.length) await trx('students').whereIn('id', leaving).update({ status: 'left', note: `Graduated ${year}`, updated_by: req.user.id, updated_at: trx.fn.now() });
    if (enrol.length) await trx('student_enrolments').insert(enrol.map((e) => ({ ...e, school_id: schoolId, academic_year_id: y.id }))).onConflict(['student_id', 'academic_year_id']).ignore();
    await trx('academic_years').where({ id: y.id }).update({ status: 'closed', closed_by: req.user.id, closed_at: trx.fn.now() });
    await trx('school_year_log').insert({ school_id: schoolId, year, action: 'close', by: req.user.id });
    // The next year, made early by the Super Admin, now becomes the open year of this school.
    const next = await trx('academic_years').where({ school_id: schoolId, status: 'planned' }).where('year', '>', year).orderBy('year').first();
    if (next) {
      await trx('academic_years').where({ id: next.id }).update({ status: 'current', opened_at: trx.fn.now() });
      await trx('school_year_log').insert({ school_id: schoolId, year: next.year, action: 'open', by: req.user.id });
    }
    await audit(req, 'year.close', `The school year ${year} was closed: ${counts.promote} promoted, ${counts.repeat} repeat, ${counts.graduate} graduated`, { schoolId, detail: { year, ...counts } }, trx);
  });
  publish({ topics: ['year', 'class', 'academic', 'teaching'], schoolId });
  res.json({ ok: true, year, ...counts });
});

// POST /api/years/:year/reopen { reason } — Super Admin only.
router.post('/:year/reopen', async (req, res) => {
  if (req.user.role !== 'super') throw new HttpError(403, 'Only the Super Admin reopens a closed year.');
  const schoolId = await schoolOf(req);
  const year = yearOf(req.params.year);
  const y = await yearRow(schoolId, year);
  if (y.status !== 'closed') throw new HttpError(409, `The year ${year} is not closed.`);
  const reason = String(req.body?.reason || '').trim().replace(/\s+/g, ' ').slice(0, 300);
  if (reason.length < 10) throw new HttpError(400, 'Write why the year is reopened (at least 10 letters).');
  const open = await db('academic_years').where({ school_id: schoolId, status: 'current' }).first('year');
  if (open) throw new HttpError(409, `The year ${open.year} is the current year. Close it first.`);
  await db.transaction(async (trx) => {
    await trx('academic_years').where({ id: y.id }).update({ status: 'current', closed_by: null, closed_at: null });
    await trx('school_year_log').insert({ school_id: schoolId, year, action: 'reopen', reason, by: req.user.id });
    await audit(req, 'year.reopen', `The school year ${year} was reopened: ${reason}`, { schoolId, detail: { year } }, trx);
  });
  publish({ topics: ['year'], schoolId });
  res.json({ ok: true });
});

module.exports = router;
