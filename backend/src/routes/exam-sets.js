// Exam sets & marks (2026-12-09). See migration 083.
// - The Academic Master (or the Head Master) names an exam of a term ("Terminal Exam") and chooses the classes. A paper
//   is made for every subject of each class (the subjects of that class in the exam timetable of the same name, when
//   there is one; else all the subjects the class takes), with the subject teacher, out of 100 until the teacher sets
//   the questions. More classes can be added while the set is open.
// - The board shows where each paper is: not started, marks being typed, sent, checked, released, sent back.
//   Teachers see only their own papers. Marks are typed on the "Exam marks" tab, as for any paper.
// - The Head Master releases every checked paper of the set at once; each parent gets one notice, not one per subject.
// - Results sheet: each pupil of a class with the marks of every subject of the set, total, average, grade and position
//   (secondary: points and division of the best subjects too). Excel and print.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES } = require('../auth/roles');
const { sendExcel } = require('../lib/excel');
const S = require('../lib/secondary');
const { rankOf } = require('../lib/timetable-defaults');

const router = express.Router();
router.use(requireAuth);

const MAKERS = ['acad', 'head'];
const LEADERS = ['acad', 'head', 'second', 'disc', 'super', 'director', 'adirector', 'manager'];
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const clean = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const intOf = (v, what, min = 1, max = 2147483647) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${what} is not valid.`); return n; };
const dateOf = (v, what) => { const d = clean(v, 10); if (!d) return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new HttpError(400, `${what} is not a date.`); return d; };
const label = (c) => [c.short_name || c.name, c.stream].filter(Boolean).join(' ');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;
const isSecondary = (level) => /^F\d$/.test(level || '');
// What a paper's stage is called on the board.
const stageOf = (p) => (p.status === 'released' ? 'released' : p.status === 'submitted' ? (p.checked_by ? 'checked' : 'sent') : p.status === 'revision' ? 'returned'
  : Number(p.typed) ? 'typing' : 'new');

async function schoolOf(req, wanted) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(wanted);
  if (!id) throw new HttpError(400, 'Choose a school first (top of the page).');
  if (!(await db('schools').where({ id }).first('id'))) throw new HttpError(404, 'School not found.');
  return id;
}
async function setOf(req, id) {
  const s = await db('exam_sets').where({ id: intOf(id, 'Exam') }).first();
  if (!s || (!allSchools(req.user) && s.school_id !== req.user.school_id)) throw new HttpError(404, 'Exam not found.');
  return s;
}
const setOut = (s) => ({ id: s.id, schoolId: s.school_id, year: s.year, term: s.term, name: s.name, startsOn: s.starts_on_t || null, endsOn: s.ends_on_t || null, status: s.status });
const setCols = ['*', db.raw('starts_on::text as starts_on_t'), db.raw('ends_on::text as ends_on_t')];

// Make the papers of some classes of a set. Returns how many were made.
async function makePapers(trx, set, classIds, userId) {
  const classes = await trx('classes').where({ school_id: set.school_id, active: true }).whereIn('id', classIds).select('id', 'level', 'name', 'short_name', 'stream');
  if (classes.length !== new Set(classIds).size) throw new HttpError(400, 'A class was not found in this school.');
  const tt = await trx('academic_exam_timetable').where({ school_id: set.school_id, year: set.year, term: set.term }).whereRaw('lower(title) = lower(?)', [set.name])
    .whereIn('class_id', classIds).select('id', 'class_id', 'subject_id');
  const taught = await trx('class_subjects').whereIn('class_id', classIds).where('active', true).select('class_id', 'subject_id', 'teacher_id');
  const have = new Set((await trx('academic_exam_papers').where({ exam_set_id: set.id }).select('class_id', 'subject_id')).map((p) => `${p.class_id}|${p.subject_id}`));
  let made = 0; const empty = []; const teachers = new Set();
  for (const c of classes) {
    const fromTt = tt.filter((x) => x.class_id === c.id);
    const subjects = [...new Set((fromTt.length ? fromTt : taught.filter((x) => x.class_id === c.id)).map((x) => x.subject_id))];
    if (!subjects.length) { empty.push(label(c)); continue; }
    for (const subjectId of subjects) {
      if (have.has(`${c.id}|${subjectId}`)) continue;
      const teacher = taught.find((x) => x.class_id === c.id && x.subject_id === subjectId)?.teacher_id || null;
      const [p] = await trx('academic_exam_papers').insert({ school_id: set.school_id, class_id: c.id, subject_id: subjectId, teacher_id: teacher, year: set.year, term: set.term,
        title: set.name, exam_date: set.starts_on || null, total_marks: 100, status: 'draft', created_by: userId, exam_set_id: set.id }).returning('id');
      await trx('academic_exam_questions').insert({ paper_id: p.id, sn: 1, name: 'Whole paper', max_marks: 100 });
      const slot = fromTt.find((x) => x.subject_id === subjectId);
      if (slot) await trx('academic_exam_timetable').where({ id: slot.id }).update({ paper_id: p.id });
      made += 1; if (teacher) teachers.add(teacher);
    }
  }
  if (!made && empty.length === classes.length) throw new HttpError(409, `No subjects for ${empty.join(', ')}. Give the classes their subjects first (Students → Classes → a class).`);
  return { made, empty, teachers: [...teachers] };
}

// ---------- Exams of a term ----------
router.get('/', requirePage('marks'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const year = intOf(req.query.year || new Date().getFullYear(), 'Year', 2000, 2100);
  const term = intOf(req.query.term || 1, 'Term', 1, 2);
  const sets = await db('exam_sets').where({ school_id: schoolId, year, term }).orderBy('id').select(setCols);
  const mine = req.user.role === 'teacher';
  const papers = sets.length ? await db('academic_exam_papers as p').whereIn('p.exam_set_id', sets.map((s) => s.id)).modify((q) => { if (mine) q.where('p.teacher_id', req.user.id); })
    .select('p.exam_set_id', 'p.class_id', 'p.status', 'p.checked_by', db.raw('(select count(*) from academic_exam_marks m where m.paper_id = p.id) as typed')) : [];
  const timetable = (await db('academic_exam_timetable').where({ school_id: schoolId, year, term }).distinct('title').orderBy('title')).map((x) => x.title)
    .filter((t) => !sets.some((s) => s.name.toLowerCase() === t.toLowerCase()));
  const classes = await db('classes').where({ school_id: schoolId, active: true }).select('id', 'level', 'name', 'short_name', 'stream');
  classes.sort((a, b) => rankOf(a.level) - rankOf(b.level) || String(a.stream || '').localeCompare(String(b.stream || '')));
  res.json({ year, term, canMake: MAKERS.includes(req.user.role), canRelease: req.user.role === 'head', timetableExams: timetable,
    classes: classes.map((c) => ({ id: c.id, level: c.level, label: label(c) })),
    sets: sets.map((s) => {
      const ps = papers.filter((p) => p.exam_set_id === s.id);
      const stages = {}; for (const p of ps) { const k = stageOf(p); stages[k] = (stages[k] || 0) + 1; }
      return { ...setOut(s), classes: new Set(ps.map((p) => p.class_id)).size, papers: ps.length, stages };
    }) });
});

// POST / { schoolId, year, term, name, startsOn, endsOn, classIds } — a new exam with its papers.
router.post('/', requirePage('marks'), async (req, res) => {
  if (!MAKERS.includes(req.user.role)) throw new HttpError(403, 'The Academic Master or the Head Master makes an exam.');
  const schoolId = await schoolOf(req, req.body.schoolId);
  const year = intOf(req.body.year, 'Year', 2000, 2100);
  const term = intOf(req.body.term, 'Term', 1, 2);
  const name = clean(req.body.name, 80);
  if (name.length < 3) throw new HttpError(400, 'Write the name of the exam, for example Terminal Exam.');
  const startsOn = dateOf(req.body.startsOn, 'The first day'); const endsOn = dateOf(req.body.endsOn, 'The last day');
  if (startsOn && endsOn && endsOn < startsOn) throw new HttpError(400, 'The last day is before the first day.');
  for (const d of [startsOn, endsOn]) if (d && Number(d.slice(0, 4)) !== year) throw new HttpError(400, `The days of the exam must be in ${year}.`);
  const classIds = [...new Set((Array.isArray(req.body.classIds) ? req.body.classIds : []).map((x) => intOf(x, 'Class')))];
  if (!classIds.length || classIds.length > 80) throw new HttpError(400, 'Choose the classes that sit the exam.');
  if (await db('exam_sets').where({ school_id: schoolId, year, term }).whereRaw('lower(name) = lower(?)', [name]).first('id')) throw new HttpError(409, `There is already an exam called ${name} in term ${term} ${year}.`);
  const out = await db.transaction(async (trx) => {
    const [set] = await trx('exam_sets').insert({ school_id: schoolId, year, term, name, starts_on: startsOn, ends_on: endsOn, created_by: req.user.id }).returning('*');
    const r = await makePapers(trx, set, classIds, req.user.id);
    await audit(req, 'examset.create', `Exam ${name} (term ${term} ${year}) made: ${r.made} papers for ${classIds.length} classes`, { schoolId, detail: { examSetId: set.id, userIds: r.teachers } }, trx);
    return { id: set.id, made: r.made, empty: r.empty };
  });
  res.status(201).json(out);
});

// ---------- Weekly tests of the candidate classes (migration 086) ----------
// The Academic Master (or the Head Master) sets, once a year, which classes sit a weekly test (for example P4, P7, F2,
// F4), on which day of the week, and from which day (June) to which day. Each week the system opens an exam set named
// "Weekly test 18 Jun" for those classes, with a paper for every subject and its subject teacher. The teachers set the
// questions and type the marks as for any exam; the Head Master releases them.
const WEEKDAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const todayTz = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dar_es_Salaam' }).format(new Date());
const addDays = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const mondayOf = (d) => { const dow = new Date(`${d}T12:00:00Z`).getUTCDay() || 7; return addDays(d, 1 - dow); };
const ymd = (v) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10));
const planOut = (p) => p && ({ id: p.id, schoolId: p.school_id, year: p.year, name: p.name, levels: p.levels, weekday: p.weekday, weekdayName: WEEKDAYS[p.weekday],
  startsOn: ymd(p.starts_on), endsOn: ymd(p.ends_on), active: p.active });

// Open the set of the week of `day` for one plan, if it is due and not made yet. Returns the new set id, or null.
async function weeklyFor(plan, day = todayTz()) {
  const monday = mondayOf(day);
  const testDay = addDays(monday, plan.weekday - 1);
  if (!plan.active || testDay < ymd(plan.starts_on) || testDay > ymd(plan.ends_on) || Number(testDay.slice(0, 4)) !== plan.year) return null;
  if (await db('exam_sets').where({ weekly_plan_id: plan.id, week_of: monday }).first('id')) return null;
  const classes = await db('classes').where({ school_id: plan.school_id, active: true }).whereIn('level', plan.levels).pluck('id');
  if (!classes.length) return null;
  // The term the test day is in; in a holiday (the June program) the term that came before it.
  const t = await db('school_terms').where({ school_id: plan.school_id, year: plan.year }).where('opens_on', '<=', testDay).orderBy('opens_on', 'desc').first('term');
  const term = t?.term === 2 ? 2 : (t ? 1 : (Number(testDay.slice(5, 7)) >= 7 ? 2 : 1));
  const name = `${plan.name} ${Number(testDay.slice(8, 10))} ${MONTHS[Number(testDay.slice(5, 7)) - 1]}`;
  const by = plan.updated_by || plan.created_by;
  return db.transaction(async (trx) => {
    if (await trx('exam_sets').where({ school_id: plan.school_id, year: plan.year, term }).whereRaw('lower(name) = lower(?)', [name]).first('id')) return null;
    const [set] = await trx('exam_sets').insert({ school_id: plan.school_id, year: plan.year, term, name, starts_on: testDay, ends_on: testDay, created_by: by,
      weekly_plan_id: plan.id, week_of: monday }).returning('*');
    const r = await makePapers(trx, set, classes, by);
    await audit({ user: { id: by }, ip: null }, 'examset.weekly', `${name} opened by the system: ${r.made} papers for ${classes.length} classes`,
      { schoolId: plan.school_id, userId: by, detail: { examSetId: set.id, userIds: r.teachers } }, trx);
    return set.id;
  });
}
// Every hour (see server.js): open this week's weekly test of every active plan.
async function runWeekly(day = todayTz()) {
  const plans = await db('weekly_test_plans').where({ active: true, year: Number(day.slice(0, 4)) });
  let made = 0;
  for (const p of plans) {
    try { if (await weeklyFor(p, day)) made += 1; } catch (e) { console.error(`Weekly test of school ${p.school_id}:`, e.message); }
  }
  return made;
}

// GET /weekly?school=&year= — the plan of the year, the class levels of the school and the weekly tests made.
router.get('/weekly', requirePage('marks'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const year = intOf(req.query.year || new Date().getFullYear(), 'Year', 2000, 2100);
  const plan = await db('weekly_test_plans').where({ school_id: schoolId, year }).first();
  const levels = (await db('classes').where({ school_id: schoolId, active: true }).distinct('level').pluck('level')).sort((a, b) => rankOf(a) - rankOf(b));
  const weeks = plan ? await db('exam_sets').where({ weekly_plan_id: plan.id }).orderBy('week_of', 'desc').select(setCols) : [];
  res.json({ year, plan: planOut(plan) || null, levels, weekdays: WEEKDAYS.slice(1), canMake: MAKERS.includes(req.user.role), weeks: weeks.map(setOut) });
});

// PUT /weekly { schoolId, year, levels, weekday, startsOn, endsOn, active } — set the weekly tests of the year.
router.put('/weekly', requirePage('marks'), async (req, res) => {
  if (!MAKERS.includes(req.user.role)) throw new HttpError(403, 'The Academic Master or the Head Master sets the weekly tests.');
  const schoolId = await schoolOf(req, req.body.schoolId);
  const year = intOf(req.body.year, 'Year', 2000, 2100);
  const have = new Set(await db('classes').where({ school_id: schoolId, active: true }).distinct('level').pluck('level'));
  const levels = [...new Set((Array.isArray(req.body.levels) ? req.body.levels : []).map((x) => clean(x, 10)))];
  if (!levels.length) throw new HttpError(400, 'Choose the classes that sit the weekly test (for example P4, P7, F2, F4).');
  const missing = levels.filter((l) => !have.has(l));
  if (missing.length) throw new HttpError(400, `This school has no class ${missing.join(', ')}.`);
  const weekday = intOf(req.body.weekday ?? 5, 'The day of the week', 1, 6);
  const startsOn = dateOf(req.body.startsOn, 'The first week'); const endsOn = dateOf(req.body.endsOn, 'The last week');
  if (!startsOn || !endsOn) throw new HttpError(400, 'Choose the first and the last week of the weekly tests.');
  if (endsOn < startsOn) throw new HttpError(400, 'The last week is before the first week.');
  if (Number(startsOn.slice(0, 4)) !== year || Number(endsOn.slice(0, 4)) !== year) throw new HttpError(400, `The weeks must be in ${year}.`);
  const active = req.body.active !== false;
  const name = clean(req.body.name, 40) || 'Weekly test';
  const row = { levels, weekday, starts_on: startsOn, ends_on: endsOn, active, name };
  const old = await db('weekly_test_plans').where({ school_id: schoolId, year }).first();
  const plan = old
    ? (await db('weekly_test_plans').where({ id: old.id }).update({ ...row, updated_by: req.user.id, updated_at: db.fn.now() }).returning('*'))[0]
    : (await db('weekly_test_plans').insert({ ...row, school_id: schoolId, year, created_by: req.user.id }).returning('*'))[0];
  await audit(req, 'examset.weekly_plan', `Weekly tests ${year}: ${levels.join(', ')} every ${WEEKDAYS[weekday]}, ${startsOn} to ${endsOn}${active ? '' : ' (stopped)'}`,
    { schoolId, detail: { planId: plan.id } });
  let made = null;
  try { made = await weeklyFor(plan); } catch (e) { made = null; console.error('Weekly test now:', e.message); }
  res.json({ plan: planOut(plan), madeThisWeek: Boolean(made) });
});

// POST /:id/classes { classIds } — more classes sit an open exam.
router.post('/:id/classes', requirePage('marks'), async (req, res) => {
  if (!MAKERS.includes(req.user.role)) throw new HttpError(403, 'The Academic Master or the Head Master changes an exam.');
  const set = await setOf(req, req.params.id);
  if (set.status !== 'open') throw new HttpError(409, 'This exam is closed.');
  const classIds = [...new Set((Array.isArray(req.body.classIds) ? req.body.classIds : []).map((x) => intOf(x, 'Class')))];
  if (!classIds.length || classIds.length > 80) throw new HttpError(400, 'Choose the classes to add.');
  const out = await db.transaction(async (trx) => {
    const r = await makePapers(trx, set, classIds, req.user.id);
    await audit(req, 'examset.classes', `Exam ${set.name}: ${r.made} papers added`, { schoolId: set.school_id, detail: { examSetId: set.id, userIds: r.teachers } }, trx);
    return { made: r.made, empty: r.empty };
  });
  res.json(out);
});

// POST /:id/close — no more papers; marks still go on as usual.
router.post('/:id/close', requirePage('marks'), async (req, res) => {
  if (!MAKERS.includes(req.user.role)) throw new HttpError(403, 'The Academic Master or the Head Master closes an exam.');
  const set = await setOf(req, req.params.id);
  if (set.status !== 'open') throw new HttpError(409, 'This exam is closed already.');
  await db('exam_sets').where({ id: set.id }).update({ status: 'closed', closed_by: req.user.id, closed_at: db.fn.now() });
  await audit(req, 'examset.close', `Exam ${set.name} closed`, { schoolId: set.school_id, detail: { examSetId: set.id } });
  res.json({ ok: true });
});

// GET /:id — the board: each class with its papers and their stage.
router.get('/:id', requirePage('marks'), async (req, res) => {
  const set = await db('exam_sets').where({ id: (await setOf(req, req.params.id)).id }).first(setCols);
  const q = db('academic_exam_papers as p').join('classes as c', 'c.id', 'p.class_id').join('academic_subjects as s', 's.id', 'p.subject_id').leftJoin('users as u', 'u.id', 'p.teacher_id')
    .where('p.exam_set_id', set.id)
    .select('p.id', 'p.class_id', 'p.subject_id', 'p.status', 'p.checked_by', 'p.total_marks', 'c.level', 'c.name', 'c.short_name', 'c.stream', 's.name as subject', 's.sn', 'u.full_name as teacher',
      db.raw('(select count(*) from academic_exam_marks m where m.paper_id = p.id) as typed'),
      db.raw("(select count(*) from students st where st.class_id = p.class_id and st.status = 'active') as pupils"));
  if (req.user.role === 'teacher') q.where('p.teacher_id', req.user.id);
  const rows = await q;
  const classes = new Map();
  for (const r of rows) {
    if (!classes.has(r.class_id)) classes.set(r.class_id, { id: r.class_id, level: r.level, label: label(r), papers: [] });
    classes.get(r.class_id).papers.push({ id: r.id, subjectId: r.subject_id, subject: r.subject, sn: r.sn ?? 999, teacher: r.teacher || null, stage: stageOf(r),
      // pupils of a released paper: those who sat it, not today's class
      typed: Number(r.typed), pupils: Number(r.status === 'released' ? r.typed : r.pupils), outOf: Number(r.total_marks) });
  }
  const list = [...classes.values()].sort((a, b) => rankOf(a.level) - rankOf(b.level) || a.label.localeCompare(b.label));
  for (const c of list) c.papers.sort((a, b) => a.sn - b.sn || a.subject.localeCompare(b.subject));
  const stages = {}; for (const r of rows) { const k = stageOf(r); stages[k] = (stages[k] || 0) + 1; }
  res.json({ set: setOut(set), classes: list, stages, canMake: MAKERS.includes(req.user.role) && set.status === 'open', canRelease: req.user.role === 'head', canResults: LEADERS.includes(req.user.role) });
});

// POST /:id/release — the Head Master releases every checked paper of the exam; one notice to each parent.
router.post('/:id/release', requirePage('marks'), async (req, res) => {
  if (req.user.role !== 'head') throw new HttpError(403, 'Only the Head Master approves and releases results.');
  const set = await setOf(req, req.params.id);
  const out = await db.transaction(async (trx) => {
    const papers = await trx('academic_exam_papers').where({ exam_set_id: set.id, status: 'submitted' }).whereNotNull('checked_by').select('id', 'class_id');
    if (!papers.length) throw new HttpError(409, 'No checked papers to release. The Academic Master checks the marks first.');
    await trx('academic_exam_papers').whereIn('id', papers.map((p) => p.id)).update({ status: 'released', released_by: req.user.id, released_at: trx.fn.now(), updated_at: trx.fn.now() });
    const pupils = await trx('academic_exam_marks').whereIn('paper_id', papers.map((p) => p.id)).distinct('student_id').pluck('student_id');
    const told = new Set(await trx('parent_notices').where({ ref: `EXS${set.id}` }).whereIn('student_id', pupils).pluck('student_id'));
    const notices = pupils.filter((id) => !told.has(id)).map((id) => ({ student_id: id, school_id: set.school_id, kind: 'report', title: `${set.name} results`,
      body: `The results of ${set.name} (term ${set.term} ${set.year}) are out. Ask the school for the results sheet.`, ref: `EXS${set.id}` }));
    if (notices.length) { await trx.batchInsert('parent_notices', notices, 500); require('../lib/parents').pulse(set.school_id, trx); }
    await audit(req, 'examset.release', `Exam ${set.name}: ${papers.length} papers released`, { schoolId: set.school_id, detail: { examSetId: set.id, papers: papers.map((p) => p.id) } }, trx);
    return { released: papers.length, told: notices.length };
  });
  res.json(out);
});

// ---------- Results sheet ----------
async function results(req) {
  if (!LEADERS.includes(req.user.role)) throw new HttpError(403, 'The results sheet is for the Academic Master, the Head Master and the school leaders.');
  const set = await setOf(req, req.params.id);
  const cls = await db('classes').where({ id: intOf(req.query.class, 'Class'), school_id: set.school_id }).first('id', 'level', 'name', 'short_name', 'stream');
  if (!cls) throw new HttpError(404, 'Class not found.');
  const papers = await db('academic_exam_papers as p').join('academic_subjects as s', 's.id', 'p.subject_id').where({ 'p.exam_set_id': set.id, 'p.class_id': cls.id })
    .select('p.id', 'p.subject_id', 'p.status', 'p.checked_by', 's.name as subject', 's.code', 's.sn').orderByRaw('coalesce(s.sn, 999), s.name');
  const marks = papers.length ? await db('academic_exam_marks').whereIn('paper_id', papers.map((p) => p.id)).select('paper_id', 'student_id', 'percent', 'absent') : [];
  const ids = [...new Set(marks.map((m) => m.student_id))];
  const over = papers.every((p) => p.status === 'released');   // all released: only those who sat, not today's class
  const pupils = await db('students').where((w) => (over ? w.whereIn('id', ids) : w.where({ class_id: cls.id, status: 'active' }).orWhereIn('id', ids))).select('id', 'full_name', 'admission_no', 'sex').orderBy('full_name');
  const secondary = isSecondary(cls.level);
  const scale = secondary ? await S.scaleOf(set.school_id) : null;
  const mins = secondary ? null : await require('../lib/primary-grade').minsOf(set.school_id);
  const gradeOf = (pct) => (secondary ? S.gradeOf(pct, scale) : { grade: require('../lib/primary-grade').gradeWith(pct, mins), points: null });
  const M = new Map(marks.map((m) => [`${m.paper_id}|${m.student_id}`, m]));
  const rows = pupils.map((st) => {
    const cells = papers.map((p) => {
      const m = M.get(`${p.id}|${st.id}`);
      if (!m) return null;
      if (m.absent) return { absent: true };
      const pct = r1(Number(m.percent)); const g = gradeOf(pct);
      return { percent: pct, grade: g.grade, points: g.points };
    });
    const got = cells.filter((c) => c && !c.absent);
    const total = r1(got.reduce((a, c) => a + c.percent, 0));
    const average = got.length ? r2(total / got.length) : null;
    const d = secondary && got.length ? S.divisionOf(got, scale) : { points: null, division: null };
    return { id: st.id, name: st.full_name, admissionNo: st.admission_no, sex: st.sex, cells, subjects: got.length, total, average,
      grade: average == null ? null : gradeOf(average).grade, points: d.points, division: d.division };
  });
  const ranked = rows.filter((r) => r.average != null);
  const pos = S.rank(ranked, (r) => r.average);
  for (const r of rows) r.position = pos.get(r) || null;
  rows.sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9) || a.name.localeCompare(b.name));
  const subjects = papers.map((p, i) => {
    const got = rows.map((r) => r.cells[i]).filter((c) => c && !c.absent);
    return { paperId: p.id, subject: p.subject, code: p.code || '', stage: stageOf({ ...p, typed: got.length }), average: got.length ? r1(got.reduce((a, c) => a + c.percent, 0) / got.length) : null };
  });
  const divisions = {}; if (secondary) for (const r of ranked) { const k = r.division ?? 'Incomplete'; divisions[k] = (divisions[k] || 0) + 1; }
  const school = await db('schools').where({ id: set.school_id }).first('name', 'receipt_title');
  return { set: setOut(set), class: { id: cls.id, label: label(cls), level: cls.level }, secondary, bestOf: scale?.bestOf || null, subjects, rows,
    classAverage: ranked.length ? r2(ranked.reduce((a, r) => a + r.average, 0) / ranked.length) : null, divisions, school: school?.receipt_title || school?.name || '' };
}

router.get('/:id/results', requirePage('marks'), async (req, res) => res.json(await results(req)));

router.get('/:id/results.xlsx', requirePage('marks'), async (req, res) => {
  const r = await results(req);
  const cellText = (c) => (!c ? '' : c.absent ? 'ABS' : c.percent);
  const columns = [{ header: 'Pos.', key: 'pos', type: 'int', width: 6 }, { header: 'Adm. no', key: 'adm', width: 14 }, { header: 'Student', key: 'name', width: 30 }, { header: 'Sex', key: 'sex', width: 5 },
    ...r.subjects.map((s, i) => ({ header: s.code || s.subject, key: `s${i}`, type: 'mark', width: 9 })),
    { header: 'Subjects', key: 'n', type: 'int', width: 9 }, { header: 'Total', key: 'total', type: 'mark', width: 9 }, { header: 'Average', key: 'avg', type: 'mark', width: 9 }, { header: 'Grade', key: 'grade', width: 7 },
    ...(r.secondary ? [{ header: 'Points', key: 'points', type: 'int', width: 8 }, { header: 'Division', key: 'div', width: 9 }] : [])];
  await sendExcel(res, `musabe-results-${r.set.name}-${r.class.label}`.replace(/[^\w-]+/g, '-'), [{ name: 'Results', title: `${r.school}: ${r.set.name}, term ${r.set.term} ${r.set.year}, ${r.class.label} (marks in %)`, columns,
    rows: r.rows.map((x) => ({ pos: x.position, adm: x.admissionNo, name: x.name, sex: x.sex, ...Object.fromEntries(x.cells.map((c, i) => [`s${i}`, cellText(c)])), n: x.subjects, total: x.total,
      avg: x.average, grade: x.grade || '', points: x.points, div: x.division || (x.average != null && r.secondary ? 'INC' : '') })) }]);
});

router.get('/:id/results/print.html', requirePage('marks'), async (req, res) => {
  const r = await results(req);
  const cell = (c) => (!c ? '<td class="c muted">–</td>' : c.absent ? '<td class="c muted">ABS</td>' : `<td class="c">${c.percent}<small>${esc(c.grade)}</small></td>`);
  const head = r.subjects.map((s) => `<th title="${esc(s.subject)}">${esc(s.code || s.subject)}${s.stage !== 'released' ? '<sup>*</sup>' : ''}</th>`).join('');
  const body = r.rows.map((x) => `<tr><td class="c">${x.position ?? ''}</td><td>${esc(x.name)}<small>${esc(x.admissionNo)}</small></td><td class="c">${esc(x.sex)}</td>${x.cells.map(cell).join('')}
    <td class="c">${x.total || ''}</td><td class="c"><b>${x.average ?? ''}</b></td><td class="c"><b>${esc(x.grade || '')}</b></td>${r.secondary ? `<td class="c">${x.points ?? ''}</td><td class="c"><b>${esc(x.division || (x.average != null ? 'INC' : ''))}</b></td>` : ''}</tr>`).join('');
  const avgRow = `<tr class="avg"><td></td><td colspan="2">Subject average</td>${r.subjects.map((s) => `<td class="c">${s.average ?? ''}</td>`).join('')}<td></td><td class="c"><b>${r.classAverage ?? ''}</b></td><td></td>${r.secondary ? '<td></td><td></td>' : ''}</tr>`;
  const divs = r.secondary ? Object.entries(r.divisions).map(([k, n]) => `Division ${esc(k)}: ${n}`).join(' · ') : '';
  const notFinal = r.subjects.some((s) => s.stage !== 'released');
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").set('X-Content-Type-Options', 'nosniff').type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Results ${esc(r.class.label)}</title><style>
body{font:11px/1.35 Arial,sans-serif;color:#000;margin:0;background:#eee}.sheet{background:#fff;margin:10px auto;padding:10mm;max-width:277mm;box-sizing:border-box}
h1{font-size:16px;margin:0;text-align:center}h2{font-size:13px;margin:4px 0 8px;text-align:center}table{width:100%;border-collapse:collapse}th,td{border:1px solid #000;padding:3px 4px;vertical-align:middle}
th{background:#eee;font-size:10.5px}.c{text-align:center}td small{display:block;font-size:9px;color:#444}.muted{color:#777}.avg td{background:#f4f4f4;font-weight:bold}.foot{margin-top:8px;font-size:10px}
sup{color:#a00}@media print{body{background:#fff}.sheet{margin:0;padding:0;max-width:none}@page{size:A4 landscape;margin:10mm}}
</style></head><body><div class="sheet"><h1>${esc(r.school)}</h1><h2>RESULTS: ${esc(r.set.name.toUpperCase())} · TERM ${r.set.term} ${r.set.year} · ${esc(r.class.label)}</h2>
<table><thead><tr><th>Pos.</th><th>Student</th><th>Sex</th>${head}<th>Total</th><th>Average</th><th>Grade</th>${r.secondary ? '<th>Points</th><th>Div.</th>' : ''}</tr></thead><tbody>${body}${avgRow}</tbody></table>
<p class="foot">Marks in percent. ABS = absent. ${r.secondary ? `Points and division from the best ${r.bestOf} subjects (INC = fewer subjects). ${divs}.` : ''}${notFinal ? ' <sup>*</sup> Not yet released by the Head Master: the marks may still change.' : ''}</p>
</div></body></html>`);
});

module.exports = router;
module.exports.runWeekly = runWeekly;
module.exports.weeklyFor = weeklyFor;
