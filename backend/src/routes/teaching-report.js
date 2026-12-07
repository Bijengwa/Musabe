// Teaching report (2026-12-08): what a teacher did in a chosen period (from a day to a day), to download (Excel) or print.
// From the lesson records the teachers write (My teaching), the timetable and the syllabus covered:
// - one teacher: each class and subject (lessons on the timetable, lessons written, taught, absences, topics finished in
//   the period, the syllabus covered so far, how well the class understood), every lesson, the absences, the topics finished;
// - the whole school (Academic progress): each teacher, each class subject, all absences.
// Who: a teacher downloads his/her own (My teaching); the Academic Master, Head Master, offices and HR (Academic progress)
// any teacher's and the school's.
// Lessons expected = school days of the period (term dates of the school calendar, not in the break or a holiday)
// x the teacher's periods on the timetable of that term. Without term dates it is not known.
const express = require('express');
const db = require('../db');
const { HttpError } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES } = require('../auth/roles');
const { sendExcel } = require('../lib/excel');
const D = require('../lib/duty');
const T = require('./teaching').helpers;

const router = express.Router();
router.use(requireAuth);

const MAX_DAYS = 400;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dmy = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : null);
const avg = (list) => (list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null);
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const FORMATS = ['json', 'xlsx', 'html'];

async function schoolOf(req) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(req.query.school);
  if (!id) throw new HttpError(400, 'Choose a school first (top of the page).');
  if (!(await db('schools').where({ id }).first('id'))) throw new HttpError(404, 'School not found.');
  return id;
}

// The period asked for (?from=&to=), or this term from its first day to today.
async function periodOf(req, schoolId) {
  const today = D.today();
  let { from, to } = req.query;
  if (from || to) {
    if (!D.isDate(from) || !D.isDate(to)) throw new HttpError(400, 'Choose the first and the last day of the report.');
    if (from > to) throw new HttpError(400, 'The first day is after the last day.');
    if (D.addDays(from, MAX_DAYS) < to) throw new HttpError(400, `Choose at most ${MAX_DAYS} days.`);
  } else {
    const t = await T.termOf(schoolId, today);
    from = t.opensOn || `${t.year}-${t.term === 1 ? '01-01' : '07-01'}`;
    to = t.closesOn && t.closesOn < today ? t.closesOn : today;
    if (from > to) from = to;
  }
  return { from, to };
}

// Terms of the school calendar that touch the period, with their school days inside the period.
async function schoolDays(schoolId, { from, to }) {
  const terms = await db('school_terms').where({ school_id: schoolId }).where('opens_on', '<=', to).where('closes_on', '>=', from)
    .select('year', 'term', ...T.TERM_COLS).orderBy('opens_on');
  const out = [];
  for (const t of terms) {
    const days = (await T.teachingDays(schoolId, { ...t, fromCalendar: true }, to)).filter((d) => d >= from);
    out.push({ year: t.year, term: t.term, days });
  }
  return out;
}
// Timetable periods a teacher (or every teacher) should have taught in the period, by class and subject.
async function expectedOf(schoolId, terms, teacherId) {
  const by = new Map();   // `${teacher}:${class}:${subject}` -> n
  if (!terms.length) return null;
  for (const t of terms) {
    if (!t.days.length) continue;
    const q = db('academic_timetable_entries').where({ school_id: schoolId, year: t.year, term: t.term }).whereNotNull('teacher_id').select('teacher_id', 'class_id', 'subject_id', 'day');
    if (teacherId) q.where('teacher_id', teacherId);
    const ent = await q;
    const perDay = new Map();
    for (const d of t.days) { const w = T.dayName(d); perDay.set(w, (perDay.get(w) || 0) + 1); }
    for (const e of ent) {
      const n = perDay.get(e.day) || 0;
      if (!n) continue;
      const k = `${e.teacher_id}:${e.class_id}:${e.subject_id}`;
      by.set(k, (by.get(k) || 0) + n);
    }
  }
  return by;
}

const lessonCols = (q) => q.select('r.id', 'r.teacher_id', 'r.class_id', 'r.subject_id', 'r.kind', 'r.also', 'r.title', 'r.main_topic', 'r.sub_topic', 'r.understanding', 'r.topic_done',
  'r.absent_reason', 'r.period', db.raw('r.day::text as day'), 'st.text as topic', 'st.no as topic_no');

// One teacher's report.
async function teacherReport(schoolId, teacherId, period) {
  const u = await db('users').where({ id: teacherId }).first('id', 'full_name', 'school_id', 'role');
  const extra = u && u.school_id !== schoolId ? await db('user_roles').where({ user_id: teacherId, school_id: schoolId, active: true }).first('id') : null;
  if (!u || (u.school_id !== schoolId && !extra)) throw new HttpError(404, 'Teacher not found.');
  const [school, pairs, terms] = await Promise.all([db('schools').where({ id: schoolId }).first('name'), T.mine(teacherId, schoolId), schoolDays(schoolId, period)]);
  const [cov, expected, lessons] = await Promise.all([
    T.coverageOf(pairs), expectedOf(schoolId, terms, teacherId),
    lessonCols(T.standing(db('lesson_records as r').leftJoin('syllabus_topics as st', 'st.id', 'r.topic_id')
      .where({ 'r.teacher_id': teacherId, 'r.school_id': schoolId }).whereBetween('r.day', [period.from, period.to]))).orderBy('r.day').orderBy('r.period').orderBy('r.id'),
  ]);
  const finished = pairs.length ? await db('topic_coverage as tc').join('syllabus_topics as st', 'st.id', 'tc.topic_id')
    .whereIn('tc.class_id', [...new Set(pairs.map((p) => p.class_id))]).whereBetween('tc.done_on', [period.from, period.to])
    .select('tc.class_id', 'tc.subject_id', 'st.no', 'st.text', db.raw('tc.done_on::text as day')).orderBy('tc.done_on') : [];
  // Classes and subjects: the ones given now, plus any other that has lessons in the period (moved since).
  const extraPairs = [...new Map(lessons.filter((l) => !pairs.some((p) => p.class_id === l.class_id && p.subject_id === l.subject_id)).map((l) => [`${l.class_id}:${l.subject_id}`, l])).values()];
  const names = extraPairs.length ? await db('classes as c').crossJoin('academic_subjects as s').whereIn('c.id', extraPairs.map((l) => l.class_id)).whereIn('s.id', extraPairs.map((l) => l.subject_id))
    .select('c.id as class_id', 's.id as subject_id', 'c.short_name', 'c.name as class_name', 'c.stream', 'c.level', 's.name as subject') : [];
  const all = [...pairs.map((p) => ({ ...p, given: true })), ...extraPairs.map((l) => ({ ...names.find((n) => n.class_id === l.class_id && n.subject_id === l.subject_id), given: false }))].filter((p) => p.class_id);
  const rows = all.map((p) => {
    const mineL = lessons.filter((l) => l.class_id === p.class_id && l.subject_id === p.subject_id);
    const absent = mineL.filter((l) => l.kind === 'absent').length;
    const c = cov.get(`${p.class_id}:${p.subject_id}`);
    const exp = expected ? (expected.get(`${teacherId}:${p.class_id}:${p.subject_id}`) || 0) : null;
    return { className: T.pairLabel(p), subject: p.subject, given: p.given, expected: exp, written: mineL.length, taught: mineL.length - absent, absent,
      compliance: exp ? pct(mineL.length, exp) : null, finished: finished.filter((f) => f.class_id === p.class_id && f.subject_id === p.subject_id).length,
      topics: c?.total ?? null, topicsDone: c?.done ?? null, coverage: c?.total ? pct(c.done, c.total) : null,
      understanding: avg(mineL.filter((l) => l.understanding != null).map((l) => l.understanding)), last: mineL.length ? mineL[mineL.length - 1].day : null };
  });
  const L = new Map(all.map((p) => [`${p.class_id}:${p.subject_id}`, p]));
  const lessonRows = lessons.map((l) => { const p = L.get(`${l.class_id}:${l.subject_id}`) || {};
    return { day: l.day, period: l.period, className: p.class_id ? T.pairLabel(p) : '', subject: p.subject || '', what: T.kindsText(l.kind, l.also),
      topic: l.topic ? [l.topic_no, l.topic].filter(Boolean).join(' ') : [l.main_topic, l.sub_topic].filter(Boolean).join(': ') || l.title || '',
      finished: l.topic_done ? 'Yes' : '', understanding: l.understanding, absentReason: l.absent_reason || '', absent: l.kind === 'absent' }; });
  const sum = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const expAll = expected ? sum('expected') : null;
  return { school: school?.name || '', teacher: u.full_name, period, calendar: terms.length > 0, classes: rows, lessons: lessonRows,
    finished: finished.map((f) => { const p = L.get(`${f.class_id}:${f.subject_id}`) || {}; return { day: f.day, className: p.class_id ? T.pairLabel(p) : '', subject: p.subject || '', topic: [f.no, f.text].filter(Boolean).join(' ') }; }),
    totals: { expected: expAll, written: sum('written'), taught: sum('taught'), absent: sum('absent'), compliance: expAll ? pct(sum('written'), expAll) : null, finished: finished.length,
      understanding: avg(lessons.filter((l) => l.understanding != null).map((l) => l.understanding)) } };
}

// The whole school: each teacher, each class subject, every absence.
async function schoolReport(schoolId, period) {
  const [school, terms] = await Promise.all([db('schools').where({ id: schoolId }).first('name'), schoolDays(schoolId, period)]);
  const pairs = await db('class_subjects as cs').join('classes as c', 'c.id', 'cs.class_id').join('users as u', 'u.id', 'cs.teacher_id').join('academic_subjects as s', 's.id', 'cs.subject_id')
    .where({ 'c.school_id': schoolId, 'cs.active': true, 'c.active': true })
    .select('u.id as uid', 'u.full_name', 'u.role', 'cs.class_id', 'cs.subject_id', 'c.level', 'c.short_name', 'c.name as class_name', 'c.stream', 's.name as subject', 's.syllabus_ref', 's.syllabus_parts')
    .orderBy('c.level').orderBy('c.stream').orderBy('s.sn');
  const [cov, expected, lessons] = await Promise.all([
    T.coverageOf(pairs), expectedOf(schoolId, terms, null),
    T.standing(db('lesson_records as r').join('users as u', 'u.id', 'r.teacher_id').join('classes as c', 'c.id', 'r.class_id').join('academic_subjects as s', 's.id', 'r.subject_id')
      .where('r.school_id', schoolId).whereBetween('r.day', [period.from, period.to]))
      .select('r.teacher_id', 'r.class_id', 'r.subject_id', 'r.kind', 'r.also', 'r.understanding', 'r.absent_reason', 'r.period', db.raw('r.day::text as day'),
        'u.full_name as teacher', 'c.short_name', 'c.name as class_name', 'c.stream', 's.name as subject').orderBy('r.day'),
  ]);
  const finished = pairs.length ? await db('topic_coverage').whereIn('class_id', [...new Set(pairs.map((p) => p.class_id))]).whereBetween('done_on', [period.from, period.to]).select('class_id', 'subject_id') : [];
  const fin = (p) => finished.filter((f) => f.class_id === p.class_id && f.subject_id === p.subject_id).length;
  const people = new Map();
  for (const p of pairs) { if (!people.has(p.uid)) people.set(p.uid, { id: p.uid, name: p.full_name, role: ROLES[p.role]?.label || p.role, pairs: [] }); people.get(p.uid).pairs.push(p); }
  const teachers = [...people.values()].map((x) => {
    const mineL = lessons.filter((l) => l.teacher_id === x.id); const absent = mineL.filter((l) => l.kind === 'absent').length;
    const exp = expected ? [...expected.entries()].filter(([k]) => k.startsWith(`${x.id}:`)).reduce((a, [, n]) => a + n, 0) : null;
    let total = 0; let done = 0; let f = 0;
    for (const p of x.pairs) { const c = cov.get(`${p.class_id}:${p.subject_id}`); total += c.total; done += c.done; f += fin(p); }
    return { name: x.name, role: x.role, classes: x.pairs.length, expected: exp, written: mineL.length, taught: mineL.length - absent, absent, compliance: exp ? pct(mineL.length, exp) : null,
      finished: f, coverage: total ? pct(done, total) : null, understanding: avg(mineL.filter((l) => l.understanding != null).map((l) => l.understanding)) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const classes = pairs.map((p) => {
    const mineL = lessons.filter((l) => l.class_id === p.class_id && l.subject_id === p.subject_id); const c = cov.get(`${p.class_id}:${p.subject_id}`);
    const exp = expected ? (expected.get(`${p.uid}:${p.class_id}:${p.subject_id}`) || 0) : null;
    return { className: T.pairLabel(p), subject: p.subject, teacher: p.full_name, expected: exp, written: mineL.length, absent: mineL.filter((l) => l.kind === 'absent').length,
      finished: fin(p), topics: c.total, topicsDone: c.done, coverage: c.total ? pct(c.done, c.total) : null };
  });
  const absences = lessons.filter((l) => l.kind === 'absent').map((l) => ({ day: l.day, period: l.period, teacher: l.teacher, className: T.pairLabel(l), subject: l.subject, reason: l.absent_reason || '', left: T.kindsText(l.kind, l.also).replace(/^I was absent( \+ )?/, '') }));
  const sum = (k) => teachers.reduce((a, r) => a + (r[k] || 0), 0);
  return { school: school?.name || '', period, calendar: terms.length > 0, teachers, classes, absences,
    totals: { teachers: teachers.length, expected: expected ? sum('expected') : null, written: sum('written'), absent: sum('absent'), compliance: expected ? pct(sum('written'), sum('expected')) : null, finished: finished.length } };
}

const NOTE = 'Lessons expected: school days of the period (term dates of the school calendar, without the break and holidays) x the periods on the timetable. Absences are lessons the teacher wrote "I was absent".';
const n = (v) => (v == null ? '—' : v);
const p100 = (v) => (v == null ? '—' : `${v}%`);
const nameFor = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

async function sendTeacher(res, r, format) {
  if (format === 'json') return res.json(r);
  const title = `${r.teacher}: teaching report ${dmy(r.period.from)} to ${dmy(r.period.to)}`;
  if (format === 'xlsx') {
    return sendExcel(res, `teaching-report-${nameFor(r.teacher)}-${r.period.from}-to-${r.period.to}`, [
      { name: 'Classes', title, columns: [
        { header: 'Class', key: 'className', width: 14 }, { header: 'Subject', key: 'subject', width: 22 }, { header: 'Lessons on the timetable', key: 'expected', type: 'int', width: 13 },
        { header: 'Lessons written', key: 'written', type: 'int', width: 11 }, { header: 'Written %', key: 'compliance', type: 'int', width: 10 }, { header: 'Taught', key: 'taught', type: 'int', width: 9 },
        { header: 'Absent', key: 'absent', type: 'int', width: 9 }, { header: 'Topics finished in the period', key: 'finished', type: 'int', width: 14 },
        { header: 'Syllabus topics done (all)', key: 'topicsDone', type: 'int', width: 12 }, { header: 'Syllabus topics', key: 'topics', type: 'int', width: 10 }, { header: 'Syllabus %', key: 'coverage', type: 'int', width: 10 },
        { header: 'Understanding % (average)', key: 'understanding', type: 'int', width: 13 }, { header: 'Last lesson', key: 'last', width: 12 }, { header: 'Still given', key: 'given', width: 10 },
      ], rows: [...r.classes.map((c) => ({ ...c, given: c.given ? 'Yes' : 'No (moved)' })), { className: 'TOTAL', ...r.totals }], notes: [NOTE] },
      { name: 'Lessons', title, columns: [
        { header: 'Day', key: 'day', width: 12 }, { header: 'Period', key: 'period', type: 'int', width: 8 }, { header: 'Class', key: 'className', width: 14 }, { header: 'Subject', key: 'subject', width: 22 },
        { header: 'What was done', key: 'what', width: 30 }, { header: 'Topic', key: 'topic', width: 40 }, { header: 'Topic finished', key: 'finished', width: 9 },
        { header: 'Understanding %', key: 'understanding', type: 'int', width: 13 }, { header: 'Reason absent', key: 'absentReason', width: 30 },
      ], rows: r.lessons },
      { name: 'Topics finished', title, columns: [{ header: 'Day', key: 'day', width: 12 }, { header: 'Class', key: 'className', width: 14 }, { header: 'Subject', key: 'subject', width: 22 }, { header: 'Topic', key: 'topic', width: 60 }], rows: r.finished },
    ]);
  }
  const absent = r.lessons.filter((l) => l.absent);
  return sendHtml(res, title, r.school, `<h2>TEACHING REPORT</h2><div class="sub"><b>${esc(r.teacher)}</b> · ${esc(dmy(r.period.from))} to ${esc(dmy(r.period.to))}</div>`, `
<div class="kp"><div><b>${n(r.totals.written)}</b><span>lessons written${r.totals.expected != null ? ` of ${r.totals.expected} on the timetable (${p100(r.totals.compliance)})` : ''}</span></div>
<div><b>${r.totals.absent}</b><span>absent</span></div><div><b>${r.totals.finished}</b><span>topics finished</span></div><div><b>${p100(r.totals.understanding)}</b><span>understanding (average)</span></div></div>
${r.calendar ? '' : '<p class="warn">The term dates are not in the school calendar for this period, so the lessons on the timetable cannot be counted.</p>'}
<h3>Classes and subjects</h3>${table(['Class', 'Subject', 'On the timetable', 'Written', 'Absent', 'Topics finished', 'Syllabus done', 'Understanding'],
    r.classes.map((c) => [c.className + (c.given ? '' : ' (moved)'), c.subject, n(c.expected), `${c.written}${c.compliance != null ? ` (${c.compliance}%)` : ''}`, c.absent, c.finished, c.topics ? `${c.topicsDone} of ${c.topics} (${c.coverage}%)` : 'No syllabus', p100(c.understanding)]), [2, 3, 4, 5, 7])}
<h3>Absences (${absent.length})</h3>${absent.length ? table(['Day', 'Class', 'Subject', 'Reason', 'Work left'], absent.map((l) => [dmy(l.day), l.className, l.subject, l.absentReason, l.what.replace(/^I was absent( \+ )?/, '') || '—'])) : '<p>None.</p>'}
<h3>Topics finished (${r.finished.length})</h3>${r.finished.length ? table(['Day', 'Class', 'Subject', 'Topic'], r.finished.map((f) => [dmy(f.day), f.className, f.subject, f.topic])) : '<p>None in this period.</p>'}
<h3>Lessons (${r.lessons.length})</h3>${r.lessons.length ? table(['Day', 'Class', 'Subject', 'What was done', 'Topic', 'Underst.'], r.lessons.map((l) => [dmy(l.day), l.className, l.subject, l.what, l.absentReason || l.topic || '—', p100(l.understanding)]), [5], 'small') : '<p>No lesson written in this period.</p>'}
<p class="note">${esc(NOTE)}</p>
<div class="sign"><div>Teacher</div><div>Academic Master / Mistress</div><div>Head Master / Mistress</div></div>`);
}

async function sendSchool(res, r, format) {
  if (format === 'json') return res.json(r);
  const title = `Teaching report ${dmy(r.period.from)} to ${dmy(r.period.to)}`;
  if (format === 'xlsx') {
    return sendExcel(res, `teaching-report-school-${r.period.from}-to-${r.period.to}`, [
      { name: 'Teachers', title, columns: [
        { header: 'Teacher', key: 'name', width: 28 }, { header: 'Post', key: 'role', width: 18 }, { header: 'Class subjects', key: 'classes', type: 'int', width: 10 },
        { header: 'Lessons on the timetable', key: 'expected', type: 'int', width: 13 }, { header: 'Lessons written', key: 'written', type: 'int', width: 11 }, { header: 'Written %', key: 'compliance', type: 'int', width: 10 },
        { header: 'Taught', key: 'taught', type: 'int', width: 9 }, { header: 'Absent', key: 'absent', type: 'int', width: 9 }, { header: 'Topics finished in the period', key: 'finished', type: 'int', width: 14 },
        { header: 'Syllabus % (all)', key: 'coverage', type: 'int', width: 11 }, { header: 'Understanding % (average)', key: 'understanding', type: 'int', width: 13 },
      ], rows: [...r.teachers, { name: 'TOTAL', ...r.totals, classes: null }], notes: [NOTE] },
      { name: 'Classes', title, columns: [
        { header: 'Class', key: 'className', width: 14 }, { header: 'Subject', key: 'subject', width: 22 }, { header: 'Teacher', key: 'teacher', width: 26 },
        { header: 'Lessons on the timetable', key: 'expected', type: 'int', width: 13 }, { header: 'Lessons written', key: 'written', type: 'int', width: 11 }, { header: 'Absent', key: 'absent', type: 'int', width: 9 },
        { header: 'Topics finished in the period', key: 'finished', type: 'int', width: 14 }, { header: 'Syllabus topics done (all)', key: 'topicsDone', type: 'int', width: 12 },
        { header: 'Syllabus topics', key: 'topics', type: 'int', width: 10 }, { header: 'Syllabus %', key: 'coverage', type: 'int', width: 10 },
      ], rows: r.classes },
      { name: 'Absences', title, columns: [
        { header: 'Day', key: 'day', width: 12 }, { header: 'Period', key: 'period', type: 'int', width: 8 }, { header: 'Teacher', key: 'teacher', width: 26 }, { header: 'Class', key: 'className', width: 14 },
        { header: 'Subject', key: 'subject', width: 22 }, { header: 'Reason', key: 'reason', width: 36 }, { header: 'Work left for the class', key: 'left', width: 26 },
      ], rows: r.absences },
    ]);
  }
  return sendHtml(res, title, r.school, `<h2>TEACHING REPORT</h2><div class="sub">${esc(dmy(r.period.from))} to ${esc(dmy(r.period.to))}</div>`, `
<div class="kp"><div><b>${r.totals.teachers}</b><span>teachers</span></div><div><b>${r.totals.written}</b><span>lessons written${r.totals.expected != null ? ` of ${r.totals.expected} (${p100(r.totals.compliance)})` : ''}</span></div>
<div><b>${r.totals.absent}</b><span>absences</span></div><div><b>${r.totals.finished}</b><span>topics finished</span></div></div>
${r.calendar ? '' : '<p class="warn">The term dates are not in the school calendar for this period, so the lessons on the timetable cannot be counted.</p>'}
<h3>Teachers</h3>${table(['Teacher', 'On the timetable', 'Written', 'Absent', 'Topics finished', 'Syllabus (all)', 'Understanding'],
    r.teachers.map((t) => [t.name, n(t.expected), `${t.written}${t.compliance != null ? ` (${t.compliance}%)` : ''}`, t.absent, t.finished, p100(t.coverage), p100(t.understanding)]), [1, 2, 3, 4, 5, 6])}
<h3>Absences (${r.absences.length})</h3>${r.absences.length ? table(['Day', 'Teacher', 'Class', 'Subject', 'Reason'], r.absences.map((a) => [dmy(a.day), a.teacher, a.className, a.subject, a.reason]), [], 'small') : '<p>None.</p>'}
<p class="note">${esc(NOTE)} The class by class list is in the Excel file.</p>
<div class="sign"><div>Academic Master / Mistress</div><div>Head Master / Mistress</div><div>Date</div></div>`);
}

function table(head, rows, nums = [], cls = '') {
  return `<table class="${cls}"><thead><tr>${head.map((h, i) => `<th${nums.includes(i) ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${nums.includes(i) ? ' class="n"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
function sendHtml(res, title, school, head, body) {
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").set('X-Content-Type-Options', 'nosniff').type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:13px/1.45 Arial,sans-serif;color:#000;max-width:980px;margin:20px auto;padding:0 18px}header{text-align:center;border-bottom:2px solid #000;margin-bottom:12px;padding-bottom:6px}header h1{font-size:17px;margin:0}h2{font-size:15px;margin:2px 0}.sub{font-size:13px}
h3{font-size:14px;margin:18px 0 6px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #000;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eee}.n{text-align:right}table.small{font-size:11.5px}
.kp{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:8px 0}.kp div{border:1px solid #000;padding:6px 8px}.kp b{display:block;font-size:17px}.kp span{font-size:11.5px}.warn{border:1px solid #000;padding:6px 8px;background:#f3f3f3}
.note{font-size:11px;margin-top:14px}.sign{display:grid;grid-template-columns:1fr 1fr 1fr;gap:24px;margin-top:40px}.sign div{border-top:1px solid #000;padding-top:4px;font-size:12px}tr{page-break-inside:avoid}@media print{body{margin:0}}</style></head><body>
<header><h1>${esc(school)}</h1>${head}<div class="sub" style="font-size:11px">Printed ${esc(dmy(D.today()))}</div></header>${body}</body></html>`);
}

const formatOf = (req) => { const f = String(req.query.format || 'json'); if (!FORMATS.includes(f)) throw new HttpError(400, 'Choose Excel or print.'); return f; };

// My own report (My teaching).
router.get('/me', requirePage('teaching'), async (req, res) => {
  const schoolId = req.user.school_id;
  if (!schoolId) throw new HttpError(400, 'This report is for teachers of a school.');
  const format = formatOf(req);
  await sendTeacher(res, await teacherReport(schoolId, req.user.id, await periodOf(req, schoolId)), format);
});
// One teacher (Academic progress).
router.get('/teacher/:id', requirePage('acadprogress'), async (req, res) => {
  const schoolId = await schoolOf(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'Teacher is not valid.');
  const format = formatOf(req);
  await sendTeacher(res, await teacherReport(schoolId, id, await periodOf(req, schoolId)), format);
});
// The whole school (Academic progress).
router.get('/school', requirePage('acadprogress'), async (req, res) => {
  const schoolId = await schoolOf(req);
  const format = formatOf(req);
  await sendSchool(res, await schoolReport(schoolId, await periodOf(req, schoolId)), format);
});

module.exports = router;
