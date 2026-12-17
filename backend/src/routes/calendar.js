// School calendar (2026-11-24): the Head Master writes the terms, declares holidays, and makes the program
// (the "June program") for the classes that stay at school during a holiday.
// Terms can be corrected; every change is audited with the old dates.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { publish } = require('../realtime');
const parents = require('../lib/calendar-parents');
const { WRITERS, APPROVER, clean, isDate, isTime, allSchools, schoolOf, writer, D, changed, approvalOf, submitYear } = require('../lib/calendar-core');
const { checkXlsx } = require('../lib/excel');
const { uploadLimit } = require('../lib/guard');
const { buildTemplate, readCalendar } = require('../lib/calendar-excel');
const { yearOrCurrent } = require('../lib/academic-year');

const router = express.Router();
router.use(requireAuth);

router.use(require('./calendar-events'));   // events, their files, and the feed the four views read
router.use(require('./calendar-import'));   // filling it from Excel
router.use(require('./calendar-comments')); // the Assistant Director's comments

router.get('/', requirePage('calendar'), async (req, res) => {
  const school = schoolOf(req.user, req.query.school);
  const year = await yearOrCurrent(db, school, req.query.year);
  const terms = await db('school_terms').where({ school_id: school, year }).orderBy('term')
    .select('id', 'term', D('opens_on', 'opensOn'), D('closes_on', 'closesOn'), D('break_from', 'breakFrom'), D('break_to', 'breakTo'), 'study_days as studyDays', 'source_note as sourceNote', 'verified');
  const holidays = await db('school_holidays as h').leftJoin('holiday_programs as p', 'p.holiday_id', 'h.id').where({ 'h.school_id': school, 'h.year': year }).orderBy('h.from_date')
    .select('h.id', 'h.name', D('h.from_date', 'fromDate'), D('h.to_date', 'toDate'), 'p.id as programId', 'p.status as programStatus', 'p.title as programTitle');
  const classes = await db('holiday_program_classes as pc').join('classes as c', 'c.id', 'pc.class_id').whereIn('pc.program_id', holidays.map((h) => h.programId).filter(Boolean)).select('pc.program_id', 'c.short_name', 'c.stream');
  const hm = await db('users').where({ school_id: school, role: 'head', active: true }).first('full_name');
  // Exam windows come from the exam timetable the Academic Master makes. Nobody types them here.
  const ex = await db('academic_exam_timetable as e').join('classes as c', 'c.id', 'e.class_id').where({ 'e.school_id': school, 'e.year': year })
    .select('e.term', 'e.title', D('e.exam_date', 'd'), 'c.short_name', 'c.stream');
  const exams = [];
  for (const r of ex) {
    let x = exams.find((y) => y.term === r.term && y.title === r.title);
    if (!x) exams.push(x = { term: r.term, title: r.title, from: r.d, to: r.d, classes: [] });
    if (r.d < x.from) x.from = r.d; if (r.d > x.to) x.to = r.d;
    const c = [r.short_name, r.stream].filter(Boolean).join(' '); if (!x.classes.includes(c)) x.classes.push(c);
  }
  const approval = await approvalOf(school, year);
  res.json({ year, terms, exams, approval, canApprove: req.user.role === APPROVER, headMaster: hm?.full_name || null, canWrite: WRITERS.includes(req.user.role),
    holidays: holidays.map((h) => ({ ...h, classes: classes.filter((c) => c.program_id === h.programId).map((c) => [c.short_name, c.stream].filter(Boolean).join(' ')) })) });
});


// Public holidays of Tanzania (2026-12-04). The fixed ones repeat every year. The Islamic ones move with the moon, so they are listed for 2027 only and the Head Master confirms them.
const FIXED = [['01-01', "New Year's Day"], ['01-12', 'Zanzibar Revolution Day'], ['04-07', 'Karume Day'], ['04-26', 'Union Day'], ['05-01', 'Labour Day'], ['07-07', 'Saba Saba'], ['08-08', 'Nane Nane (Farmers Day)'], ['10-14', 'Mwalimu Nyerere Day'], ['12-09', 'Independence Day'], ['12-25', 'Christmas Day'], ['12-26', 'Boxing Day']];
const MOVING = { 2027: [['03-09', 'Eid al-Fitr'], ['03-10', 'Eid al-Fitr holiday'], ['03-26', 'Good Friday'], ['03-29', 'Easter Monday'], ['05-16', 'Eid al-Hajj'], ['08-15', 'Maulid (Prophet Muhammad birthday)']] };
router.post('/events/national', requirePage('calendar', 'f'), async (req, res) => {
  writer(req);
  const school = schoolOf(req.user, req.body?.schoolId);
  const year = Number(req.body?.year);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new HttpError(400, 'Type the year.');
  const list = [...FIXED, ...(MOVING[year] || [])].map(([md, title]) => ({ title, day: `${year}-${md}` })).sort((a, b) => (a.day < b.day ? -1 : 1));
  let added = 0;
  await db.transaction(async (trx) => {
    for (const h of list) {
      const have = await trx('school_events').where({ school_id: school, category: 'holiday', title: h.title }).whereRaw('starts_on = ?', [h.day]).first('id');
      if (have) continue;
      const moon = /Eid|Maulid|Good Friday|Easter/.test(h.title);
      await trx('school_events').insert({ school_id: school, year, title: h.title, category: 'holiday', starts_on: h.day, ends_on: h.day, audience: [], levels: [], notify: false, note: moon && /Eid|Maulid/.test(h.title) ? 'The day follows the moon. Confirm when the government announces it.' : null, created_by: req.user.id });
      added++;
    }
    if (added) await changed(school, year, trx);
    await audit(req, 'event.national', `Public holidays ${year} added: ${added}`, { schoolId: school }, trx);
  });
  publish({ topics: ['calendar'], schoolId: school }, db);
  res.json({ added, movingKnown: !!MOVING[year] });
});

const yearIn = (b) => { const y = Number(b?.year); if (!Number.isInteger(y) || y < 2020 || y > 2100) throw new HttpError(400, 'Type the year.'); return y; };

router.post('/submit', requirePage('calendar', 'f'), async (req, res) => {
  writer(req);
  const school = schoolOf(req.user, req.body?.schoolId);
  const year = yearIn(req.body);
  await db.transaction((trx) => submitYear(req, school, year, trx));
  publish({ topics: ['calendar'], schoolId: school }, db);
  res.json({ ok: true });
});

// The Assistant Director approves, or sends it back with the reason.
const decide = (status) => async (req, res) => {
  if (req.user.role !== APPROVER) throw new HttpError(403, 'The Assistant Director approves the school calendar.');
  const school = schoolOf(req.user, req.body?.schoolId);
  const year = yearIn(req.body);
  const note = status === 'returned' ? clean(req.body?.note, 500) : null;
  if (status === 'returned' && note.length < 5) throw new HttpError(400, 'Write what must be corrected.');
  await db.transaction(async (trx) => {
    // submittedAt is what the approver was looking at: a calendar changed and sent again since then must be read again.
    const q = trx('school_calendar_approvals').where({ school_id: school, year, status: 'submitted' });
    if (req.body?.submittedAt) q.whereRaw("date_trunc('milliseconds', submitted_at) = ?::timestamptz", [new Date(req.body.submittedAt)]);
    const done = await q.update({ status, note, decided_by: req.user.id, decided_at: trx.fn.now() });
    if (!done) throw new HttpError(409, 'The calendar changed or is not waiting for approval. Look at it again.');
    if (status === 'approved') {
      // The copy parents see, and what to tell them about it.
      const { snapshot: before } = await trx('school_calendar_approvals').where({ school_id: school, year }).first('snapshot');
      const after = await parents.snapshot(trx, school, year);
      await trx('school_calendar_approvals').where({ school_id: school, year }).update({ snapshot: JSON.stringify(after), snapshot_at: trx.fn.now() });
      await parents.announce(trx, { schoolId: school, year, before, after });
    }
    await audit(req, status === 'approved' ? 'calendar.approve' : 'calendar.return', status === 'approved' ? `School calendar ${year} approved` : `School calendar ${year} sent back: ${note}`, { schoolId: school, detail: { year } }, trx);
  });
  publish({ topics: ['calendar'], schoolId: school }, db);
  res.json({ ok: true });
};
router.post('/approve', requirePage('calendar'), decide('approved'));
router.post('/return', requirePage('calendar'), decide('returned'));

// Write or correct one term.
router.post('/terms', requirePage('calendar', 'f'), async (req, res) => {
  writer(req);
  const school = schoolOf(req.user, req.body?.schoolId);
  const b = req.body || {};
  const year = Number(b.year), term = Number(b.term);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new HttpError(400, 'Type the year.');
  if (![1, 2].includes(term)) throw new HttpError(400, 'There are two terms a year: Term 1 or Term 2.');
  if (!isDate(b.opensOn) || !isDate(b.closesOn)) throw new HttpError(400, 'Choose the day the term opens and the day it closes.');
  if (b.closesOn <= b.opensOn) throw new HttpError(400, 'The term must close after it opens.');
  const hasBreak = !!(b.breakFrom || b.breakTo);
  if (hasBreak && (!isDate(b.breakFrom) || !isDate(b.breakTo) || b.breakTo < b.breakFrom || b.breakFrom < b.opensOn || b.breakTo > b.closesOn)) throw new HttpError(400, 'The short break must be inside the term, with the first day before the last.');
  const studyDays = b.studyDays === '' || b.studyDays == null ? null : Number(b.studyDays);
  if (studyDays != null && (!Number.isInteger(studyDays) || studyDays < 1 || studyDays > 300)) throw new HttpError(400, 'Study days must be a whole number.');
  await db.transaction(async (trx) => {
    const old = await trx('school_terms').where({ school_id: school, year, term }).first();
    const row = { school_id: school, year, term, opens_on: b.opensOn, closes_on: b.closesOn, break_from: hasBreak ? b.breakFrom : null, break_to: hasBreak ? b.breakTo : null, study_days: studyDays, set_by: req.user.id, set_at: trx.fn.now(), verified: true, source_note: null };
    const other = await trx('school_terms').where({ school_id: school, year }).whereNot({ term }).select('term', D('opens_on', 'o'), D('closes_on', 'c'));
    for (const o of other) if (b.opensOn <= o.c && b.closesOn >= o.o) throw new HttpError(409, `This overlaps term ${o.term}.`);
    if (old) await trx('school_terms').where({ id: old.id }).update(row); else await trx('school_terms').insert(row);
    await changed(school, year, trx);
    await audit(req, old ? 'term.change' : 'term.set', `Term ${term} ${year}: opens ${b.opensOn}, closes ${b.closesOn}${old ? ` (before: ${old.opens_on.toISOString().slice(0, 10)} to ${old.closes_on.toISOString().slice(0, 10)})` : ''}`, { schoolId: school, detail: { year, term } }, trx);
  });
  publish({ topics: ['calendar'], schoolId: school }, db);
  res.json({ ok: true });
});

// Declare a holiday. The Head Master can then make the program for those who stay.
router.post('/holidays', requirePage('calendar', 'f'), async (req, res) => {
  writer(req);
  const school = schoolOf(req.user, req.body?.schoolId);
  const b = req.body || {};
  const name = clean(b.name, 80);
  if (name.length < 3) throw new HttpError(400, 'Write the name of the holiday, like "June holiday".');
  if (!isDate(b.fromDate) || !isDate(b.toDate) || b.toDate < b.fromDate) throw new HttpError(400, 'Choose the first and the last day of the holiday.');
  let id;
  try {
    [{ id }] = await db('school_holidays').insert({ school_id: school, year: Number(b.fromDate.slice(0, 4)), name, from_date: b.fromDate, to_date: b.toDate, declared_by: req.user.id }).returning('id');
  } catch (e) { if (e.code === '23505') throw new HttpError(409, 'A holiday starting on this day is already declared.'); throw e; }
  await changed(school, Number(b.fromDate.slice(0, 4)));
  await audit(req, 'holiday.declare', `Holiday declared: ${name}, ${b.fromDate} to ${b.toDate}`, { schoolId: school, detail: { holidayId: id } });
  publish({ topics: ['calendar'], schoolId: school }, db);
  res.status(201).json({ id });
});

async function holiday(req) {
  const h = await db('school_holidays').where({ id: Number(req.params.id) || 0 }).first();
  if (!h || (!allSchools(req.user) && h.school_id !== req.user.school_id)) throw new HttpError(404, 'Holiday not found.');
  return h;
}
const ds = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

// Change the dates of a holiday (2026-12-04): picked on the calendar. Not allowed once the program is published.
router.put('/holidays/:id', requirePage('calendar', 'f'), async (req, res) => {
  writer(req);
  const h = await holiday(req);
  const b = req.body || {};
  if (!isDate(b.fromDate) || !isDate(b.toDate) || b.toDate < b.fromDate) throw new HttpError(400, 'Choose the first and the last day of the holiday.');
  const p = await db('holiday_programs').where({ holiday_id: h.id }).first('status');
  if (p?.status === 'published') throw new HttpError(409, 'The program is already published, so the holiday days are fixed.');
  try { await db('school_holidays').where({ id: h.id }).update({ from_date: b.fromDate, to_date: b.toDate, year: Number(b.fromDate.slice(0, 4)) }); }
  catch (e) { if (e.code === '23505') throw new HttpError(409, 'A holiday starting on this day is already declared.'); throw e; }
  await changed(h.school_id, [h.year, Number(b.fromDate.slice(0, 4))]);
  await audit(req, 'holiday.change', `Holiday ${h.name} moved to ${b.fromDate} - ${b.toDate} (before: ${ds(h.from_date)} - ${ds(h.to_date)})`, { schoolId: h.school_id, detail: { holidayId: h.id } });
  publish({ topics: ['calendar'], schoolId: h.school_id }, db);
  res.json({ ok: true });
});

router.get('/holidays/:id', requirePage('calendar'), async (req, res) => {
  const h = await holiday(req);
  const p = await db('holiday_programs').where({ holiday_id: h.id }).first();
  const classes = p ? await db('holiday_program_classes as pc').join('classes as c', 'c.id', 'pc.class_id').where('pc.program_id', p.id).select('c.id', 'c.short_name', 'c.stream') : [];
  const items = p ? await db('holiday_program_items as i').leftJoin('classes as c', 'c.id', 'i.class_id').leftJoin('users as u', 'u.id', 'i.teacher_id').where('i.program_id', p.id).orderBy('i.day').orderBy('i.start_time')
    .select('i.id', D('i.day', 'day'), 'i.start_time as start', 'i.end_time as end', 'i.activity', 'i.place', 'c.short_name', 'c.stream', 'u.full_name as teacher', 'i.class_id as classId') : [];
  const stay = p ? await db('students as s').join('holiday_program_classes as pc', 'pc.class_id', 's.class_id').where('pc.program_id', p.id).where('s.status', 'active').count({ n: '*' }).first().catch(() => ({ n: null })) : { n: null };
  res.json({ holiday: { id: h.id, name: h.name, fromDate: ds(h.from_date), toDate: ds(h.to_date) },
    program: p ? { id: p.id, title: p.title, note: p.note, status: p.status } : null,
    classes: classes.map((c) => ({ id: c.id, name: [c.short_name, c.stream].filter(Boolean).join(' ') })), students: stay.n == null ? null : Number(stay.n),
    items: items.map((i) => ({ id: i.id, day: i.day, start: i.start, end: i.end, activity: i.activity, place: i.place, className: [i.short_name, i.stream].filter(Boolean).join(' ') || 'All who stay', teacher: i.teacher })),
    canWrite: WRITERS.includes(req.user.role) });
});

// Open the program: which classes stay (by level, like P4, P5, P6, P7).
router.put('/holidays/:id/program', requirePage('calendar', 'f'), async (req, res) => {
  writer(req);
  const h = await holiday(req);
  const levels = (Array.isArray(req.body?.levels) ? req.body.levels : []).map((x) => clean(x, 10).toUpperCase()).filter(Boolean);
  if (!levels.length) throw new HttpError(400, 'Choose the classes that stay at school.');
  const title = clean(req.body?.title, 120) || `${h.name} program`;
  const classes = await db('classes').where({ school_id: h.school_id }).whereIn(db.raw('upper(level)'), levels).select('id');
  if (!classes.length) throw new HttpError(400, 'No class of this school has these levels.');
  await db.transaction(async (trx) => {
    let p = await trx('holiday_programs').where({ holiday_id: h.id }).first();
    if (p && p.status === 'published') throw new HttpError(409, 'The program is already published. Ask for it to be reopened.');
    if (!p) [p] = await trx('holiday_programs').insert({ holiday_id: h.id, school_id: h.school_id, title, note: clean(req.body?.note, 500) || null, created_by: req.user.id }).returning('*');
    else await trx('holiday_programs').where({ id: p.id }).update({ title, note: clean(req.body?.note, 500) || null });
    await trx('holiday_program_classes').where({ program_id: p.id }).del();
    await trx('holiday_program_classes').insert(classes.map((c) => ({ program_id: p.id, class_id: c.id })));
    await changed(h.school_id, h.year, trx);
    await audit(req, 'holiday.program', `Program for ${h.name}: ${levels.join(', ')} stay at school`, { schoolId: h.school_id, detail: { holidayId: h.id, levels } }, trx);
  });
  publish({ topics: ['calendar'], schoolId: h.school_id }, db);
  res.json({ ok: true });
});

router.post('/holidays/:id/items', requirePage('calendar', 'f'), async (req, res) => {
  writer(req);
  const h = await holiday(req);
  const p = await db('holiday_programs').where({ holiday_id: h.id }).first();
  if (!p) throw new HttpError(409, 'Choose the classes that stay first.');
  if (p.status === 'published') throw new HttpError(409, 'The program is published.');
  const b = req.body || {};
  const activity = clean(b.activity, 160);
  if (activity.length < 3) throw new HttpError(400, 'Write the activity.');
  if (!isDate(b.day) || b.day < ds(h.from_date) || b.day > ds(h.to_date)) throw new HttpError(400, 'The day must be inside the holiday.');
  if (!isTime(b.start) || !isTime(b.end) || b.end <= b.start) throw new HttpError(400, 'Write the start and end time (like 08:00 and 10:00).');
  let classId = null;
  if (b.classId) { classId = Number(b.classId); if (!(await db('holiday_program_classes').where({ program_id: p.id, class_id: classId }).first())) throw new HttpError(400, 'This class is not in the program.'); }
  let teacherId = null;
  if (b.teacherId) { teacherId = Number(b.teacherId); if (!(await db('users').where({ id: teacherId, school_id: h.school_id, active: true }).first())) throw new HttpError(400, 'This teacher is not in the school.'); }
  const [{ id }] = await db('holiday_program_items').insert({ program_id: p.id, day: b.day, start_time: b.start, end_time: b.end, activity, class_id: classId, teacher_id: teacherId, place: clean(b.place, 80) || null, created_by: req.user.id }).returning('id');
  await changed(h.school_id, h.year);
  publish({ topics: ['calendar'], schoolId: h.school_id }, db);
  res.status(201).json({ id });
});

router.post('/holidays/:id/items/:item/remove', requirePage('calendar', 'f'), async (req, res) => {
  writer(req);
  const h = await holiday(req);
  const p = await db('holiday_programs').where({ holiday_id: h.id }).first();
  if (!p || p.status === 'published') throw new HttpError(409, 'The program is published.');
  const n = await db('holiday_program_items').where({ id: Number(req.params.item) || 0, program_id: p.id }).del();
  if (!n) throw new HttpError(404, 'Item not found.');
  await changed(h.school_id, h.year);
  res.json({ ok: true });
});

router.post('/holidays/:id/publish', requirePage('calendar', 'f'), async (req, res) => {
  writer(req);
  const h = await holiday(req);
  const p = await db('holiday_programs').where({ holiday_id: h.id }).first();
  if (!p) throw new HttpError(409, 'Choose the classes that stay first.');
  if (p.status === 'published') throw new HttpError(409, 'Already published.');
  if (!(await db('holiday_program_items').where({ program_id: p.id }).first())) throw new HttpError(400, 'Add at least one activity before you publish.');
  await db('holiday_programs').where({ id: p.id }).update({ status: 'published', published_by: req.user.id, published_at: db.fn.now() });
  await audit(req, 'holiday.publish', `Program published: ${p.title}`, { schoolId: h.school_id, detail: { holidayId: h.id } });
  publish({ topics: ['calendar'], schoolId: h.school_id }, db);
  res.json({ ok: true });
});

// ---- Excel: download the calendar of a year as a file to fill in, and upload it back (2026-12-03) ----
// The file has three sheets: Terms, Holidays, Program (the June program, day by day). See lib/calendar-excel.js.
// Upload has two steps: ?check=1 only reads the file and tells what it understood and what is wrong; the same upload without
// check saves it. Uploading again changes the same terms and holidays; it never makes copies.
router.get('/template.xlsx', requirePage('calendar'), async (req, res) => {
  const school = schoolOf(req.user, req.query.school);
  const year = await yearOrCurrent(db, school, req.query.year);
  const terms = await db('school_terms').where({ school_id: school, year }).orderBy('term')
    .select('year', 'term', D('opens_on', 'opens'), D('closes_on', 'closes'), D('break_from', 'breakFrom'), D('break_to', 'breakTo'), 'study_days as studyDays');
  const hol = await db('school_holidays as h').leftJoin('holiday_programs as p', 'p.holiday_id', 'h.id').where({ 'h.school_id': school, 'h.year': year }).orderBy('h.from_date')
    .select('h.id', 'h.name', D('h.from_date', 'from'), D('h.to_date', 'to'), 'p.id as programId');
  const pcs = await db('holiday_program_classes as pc').join('classes as c', 'c.id', 'pc.class_id').whereIn('pc.program_id', hol.map((h) => h.programId).filter(Boolean)).select('pc.program_id', 'c.level');
  const holidays = hol.map((h) => ({ name: h.name, from: h.from, to: h.to, levels: [...new Set(pcs.filter((c) => c.program_id === h.programId).map((c) => c.level))].join(', ') }));
  const rows = hol.some((h) => h.programId) ? await db('holiday_program_items as i').join('holiday_programs as p', 'p.id', 'i.program_id').join('school_holidays as h', 'h.id', 'p.holiday_id').leftJoin('classes as c', 'c.id', 'i.class_id')
    .whereIn('p.id', hol.map((h) => h.programId).filter(Boolean)).orderBy('i.day').orderBy('i.start_time')
    .select('h.name as holiday', D('i.day', 'day'), 'i.start_time as start', 'i.end_time as end', 'i.activity', 'i.place', 'c.short_name', 'c.stream') : [];
  const items = rows.map((r) => ({ holiday: r.holiday, day: r.day, start: String(r.start).slice(0, 5), end: String(r.end).slice(0, 5), activity: r.activity, place: r.place, className: [r.short_name, r.stream].filter(Boolean).join(' ') }));
  const wb = buildTemplate(require('exceljs'), year, { terms, holidays, items });
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="school-calendar-${year}.xlsx"` });
  await wb.xlsx.write(res);
  res.end();
});

const fmt = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
router.post('/excel', requirePage('calendar', 'f'), uploadLimit, express.raw({ type: () => true, limit: '3mb' }), async (req, res) => {
  writer(req);
  const school = schoolOf(req.user, req.query.school);
  const check = req.query.check === '1';
  const plan = await readCalendar(require('exceljs'), req.body, checkXlsx);
  const errors = [...plan.errors];
  const bad = (sheet, row, message) => errors.push({ sheet, row, message });

  // Terms: also against the terms already saved for the year.
  for (const t of plan.terms) {
    const others = await db('school_terms').where({ school_id: school, year: t.year }).whereNot({ term: t.term }).select('term', D('opens_on', 'o'), D('closes_on', 'c'));
    for (const o of others) if (!plan.terms.some((x) => x.year === t.year && x.term === o.term) && t.opens <= o.c && t.closes >= o.o) bad('Terms', t.row, `Term ${t.term} overlaps the saved term ${o.term}.`);
  }
  // Classes of the school, for "which classes stay" and the class of an activity.
  const classes = await db('classes').where({ school_id: school, active: true }).select('id', 'level', 'short_name', 'stream');
  const norm = (x) => String(x || '').toUpperCase().replace(/\s+/g, '');
  const labelOf = (c) => [c.short_name, c.stream].filter(Boolean).join(' ');
  for (const h of plan.holidays) {
    for (const l of h.levels) if (!classes.some((c) => norm(c.level) === norm(l) || norm(c.short_name) === norm(l))) bad('Holidays', h.row, `${h.name}: this school has no class "${l}".`);
  }
  // Holidays by name: the ones in the file, then the ones already saved for the same years.
  const years = [...new Set([...plan.holidays.map((h) => Number(h.from.slice(0, 4))), ...plan.items.map((i) => Number(i.day.slice(0, 4)))])];
  const saved = years.length ? await db('school_holidays').where({ school_id: school }).whereIn('year', years).select('id', 'name', 'year', D('from_date', 'from'), D('to_date', 'to')) : [];
  const holidayOf = (name) => plan.holidays.find((h) => h.name.toLowerCase() === name.toLowerCase()) || saved.find((h) => h.name.toLowerCase() === name.toLowerCase());
  const programLevels = (name) => { const h = plan.holidays.find((x) => x.name.toLowerCase() === name.toLowerCase()); return h ? h.levels : null; };
  for (const i of plan.items) {
    const h = holidayOf(i.holiday);
    if (!h) { bad('Program', i.row, `"${i.holiday}" is not in the Holidays sheet.`); continue; }
    if (i.day < h.from || i.day > h.to) bad('Program', i.row, `${fmt(i.day)} is outside ${h.name} (${fmt(h.from)} to ${fmt(h.to)}).`);
    const lv = programLevels(i.holiday);
    if (i.className) {
      const hit = classes.filter((c) => norm(labelOf(c)) === norm(i.className));
      if (hit.length !== 1) bad('Program', i.row, `Class "${i.className}" was not found. Write it like P7 Blue, or leave it empty for all who stay.`);
      else if (lv && lv.length && !lv.some((l) => norm(l) === norm(hit[0].level) || norm(l) === norm(hit[0].short_name))) bad('Program', i.row, `${i.className} is not one of the classes that stay in ${i.holiday}.`);
    }
    if (lv && !lv.length) bad('Program', i.row, `${i.holiday}: write the classes that stay in the Holidays sheet first.`);
  }
  for (const h of plan.holidays) {
    const s = saved.find((x) => x.from === h.from);
    if (s) { const p = await db('holiday_programs').where({ holiday_id: s.id, status: 'published' }).first('id'); if (p && (h.levels.length || plan.items.some((i) => i.holiday.toLowerCase() === h.name.toLowerCase()))) bad('Holidays', h.row, `${h.name}: the program is already published, so it cannot be changed here.`); }
  }

  const lines = [
    ...plan.terms.map((t) => `Term ${t.term} ${t.year}: opens ${fmt(t.opens)}, closes ${fmt(t.closes)}${t.breakFrom ? `, short break ${fmt(t.breakFrom)} to ${fmt(t.breakTo)}` : ''}${t.studyDays ? `, ${t.studyDays} study days` : ''}`),
    ...plan.holidays.map((h) => `${h.name}: ${fmt(h.from)} to ${fmt(h.to)}${h.levels.length ? `, ${h.levels.join(', ')} stay at school` : ', nobody stays'}${plan.items.filter((i) => i.holiday.toLowerCase() === h.name.toLowerCase()).length ? `, ${plan.items.filter((i) => i.holiday.toLowerCase() === h.name.toLowerCase()).length} activities` : ''}`),
  ];
  const summary = { terms: plan.terms.length, holidays: plan.holidays.length, activities: plan.items.length };
  if (errors.length || check) {
    errors.sort((a, b) => a.sheet.localeCompare(b.sheet) || a.row - b.row);
    return res.json({ ok: !errors.length, saved: false, summary, lines, errors });
  }
  if (!plan.terms.length && !plan.holidays.length && !plan.items.length) throw new HttpError(400, 'The file has no terms, holidays or activities. Fill it in and upload again.');

  await db.transaction(async (trx) => {
    await changed(school, [...plan.terms.map((t) => t.year), ...years], trx);
    for (const t of plan.terms) {
      const old = await trx('school_terms').where({ school_id: school, year: t.year, term: t.term }).first();
      const row = { school_id: school, year: t.year, term: t.term, opens_on: t.opens, closes_on: t.closes, break_from: t.breakFrom || null, break_to: t.breakTo || null, study_days: t.studyDays, set_by: req.user.id, set_at: trx.fn.now() };
      if (old) await trx('school_terms').where({ id: old.id }).update(row); else await trx('school_terms').insert(row);
      await audit(req, old ? 'term.change' : 'term.set', `Term ${t.term} ${t.year}: opens ${t.opens}, closes ${t.closes} (from Excel)${old ? ` (before: ${old.opens_on.toISOString().slice(0, 10)} to ${old.closes_on.toISOString().slice(0, 10)})` : ''}`, { schoolId: school, detail: { year: t.year, term: t.term } }, trx);
    }
    for (const h of plan.holidays) {
      let row = await trx('school_holidays').where({ school_id: school, from_date: h.from }).first();
      if (row) await trx('school_holidays').where({ id: row.id }).update({ name: h.name, to_date: h.to });
      else [row] = await trx('school_holidays').insert({ school_id: school, year: Number(h.from.slice(0, 4)), name: h.name, from_date: h.from, to_date: h.to, declared_by: req.user.id }).returning('*');
      await audit(req, 'holiday.declare', `Holiday declared: ${h.name}, ${h.from} to ${h.to} (from Excel)`, { schoolId: school, detail: { holidayId: row.id } }, trx);
      const mine = plan.items.filter((i) => i.holiday.toLowerCase() === h.name.toLowerCase());
      if (!h.levels.length && !mine.length) continue;
      let p = await trx('holiday_programs').where({ holiday_id: row.id }).first();
      if (!p) [p] = await trx('holiday_programs').insert({ holiday_id: row.id, school_id: school, title: `${h.name} program`, created_by: req.user.id }).returning('*');
      if (h.levels.length) {
        const ids = classes.filter((c) => h.levels.some((l) => norm(l) === norm(c.level) || norm(l) === norm(c.short_name))).map((c) => c.id);
        await trx('holiday_program_classes').where({ program_id: p.id }).del();
        if (ids.length) await trx('holiday_program_classes').insert(ids.map((id) => ({ program_id: p.id, class_id: id })));
      }
      if (mine.length) {
        const inProgram = await trx('holiday_program_classes').where({ program_id: p.id }).pluck('class_id');
        await trx('holiday_program_items').where({ program_id: p.id }).del();
        await trx('holiday_program_items').insert(mine.map((i) => ({ program_id: p.id, day: i.day, start_time: i.start, end_time: i.end, activity: i.activity, place: i.place || null,
          class_id: i.className ? (classes.find((c) => norm(labelOf(c)) === norm(i.className) && inProgram.includes(c.id))?.id ?? null) : null, created_by: req.user.id })));
      }
      await audit(req, 'holiday.program', `Program for ${h.name}: ${h.levels.join(', ') || 'classes as before'} stay, ${mine.length} activities (from Excel)`, { schoolId: school, detail: { holidayId: row.id } }, trx);
    }
  });
  publish({ topics: ['calendar'], schoolId: school }, db);
  res.json({ ok: true, saved: true, summary, lines, errors: [] });
});

module.exports = router;
