// Teachers' daily work and the Academic progress view (2026-11-24).
// - A teacher sees ONLY the classes and subjects given to him/her (class_subjects.teacher_id). Whoever holds a post
//   (Academic, Discipline, Second Master) and still teaches uses the same page for his/her own lessons. The Head Master
//   does not teach and has no "My teaching" page.
// - After every lesson the teacher writes what was done (lesson_records) and may mark a syllabus topic as done.
//   Records are never changed or deleted: a wrong one is corrected by a new record.
// - The Academic Master decides a test for one class level (all streams) of the school (school_tests).
// - "Academic progress" (oversight): the Academic Master, Head Master, offices and HR read the school's progress
//   from the start of the term, and each teacher's work (lessons written vs lessons on the timetable, absences,
//   syllabus covered).
// Two terms a year only.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES, pageAccess } = require('../auth/roles');
const { publish } = require('../realtime');
const D = require('../lib/duty');
const { uploadLimit } = require('../lib/guard');
const { checkSummaryFile, safeName } = require('../lib/docfile');
const subjectsRouter = require('./class-subjects');

const router = express.Router();
router.use(requireAuth);

const KINDS = { taught: 'Taught a topic', quiz: 'Gave a quiz', discussion: 'Discussion', test: 'Test', revision: 'Revision', practical: 'Practical', homework: 'Homework / exercise', absent: 'I was absent' };

// More than one thing can be done in a lesson (2026-11-29). Rules from the owner:
// - Test stands alone (a whole lesson).
// - A teacher who was absent can leave the class work that needs no teacher (quiz, discussion, homework), nothing else.
// - Taught a topic goes with quiz, discussion, homework, revision and practical.
const LEFT_WORK = ['quiz', 'discussion', 'homework'];
const ORDER = ['absent', 'test', 'taught', 'quiz', 'discussion', 'revision', 'practical', 'homework'];
function resolveKinds(b) {
  const raw = Array.isArray(b.kinds) ? b.kinds : b.kind ? [b.kind] : [];
  const list = [...new Set(raw.map((x) => String(x)))];
  if (!list.length) throw new HttpError(400, 'Choose what happened in the lesson.');
  if (list.some((x) => !KINDS[x])) throw new HttpError(400, 'One of the choices is not known.');
  if (list.includes('test') && list.length > 1) throw new HttpError(400, 'A test stands alone. Untick the other choices or untick Test.');
  if (list.includes('absent') && list.some((x) => x !== 'absent' && !LEFT_WORK.includes(x)))
    throw new HttpError(400, 'When you were absent you can only leave a quiz, a discussion or homework for the class. A topic, revision, a practical or a test needs you in the room.');
  list.sort((a, c) => ORDER.indexOf(a) - ORDER.indexOf(c));
  return { kind: list[0], also: list.slice(1), all: list };
}
const kindsText = (kind, also) => [kind, ...(also || [])].map((x) => KINDS[x]).join(' + ');
const clean = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const int = (v, min, max, name) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name} is not valid.`); return n; };
const label = (c) => [c.short_name || c.name, c.stream].filter(Boolean).join(' ');
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const dayName = (day) => { const w = new Date(`${day}T00:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; }; // 1 Monday ... 7 Sunday
const TERM_COLS = [db.raw('opens_on::text as "opensOn"'), db.raw('closes_on::text as "closesOn"'), db.raw('break_from::text as "breakFrom"'), db.raw('break_to::text as "breakTo"')];

async function schoolOf(req) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(req.query.school ?? req.body?.schoolId);
  if (!id) throw new HttpError(400, 'Choose a school first (top of the page).');
  if (!(await db('schools').where({ id }).first('id'))) throw new HttpError(404, 'School not found.');
  return id;
}

// The term a day belongs to. From the school calendar (the Head Master writes it); without it, January-June is term 1
// and July-December term 2.
async function termOf(schoolId, day) {
  const year = Number(day.slice(0, 4));
  const rows = await db('school_terms').where({ school_id: schoolId, year }).orderBy('term').select('term', ...TERM_COLS);
  const inside = rows.find((t) => day >= t.opensOn && day <= t.closesOn);
  if (inside) return { year, ...inside, fromCalendar: true };
  const next = rows.find((t) => t.opensOn > day);
  if (next) return { year, ...next, fromCalendar: true, notOpen: true };
  const last = rows[rows.length - 1];
  if (last) return { year, ...last, fromCalendar: true, over: true };
  return { year, term: Number(day.slice(5, 7)) <= 6 ? 1 : 2, fromCalendar: false };
}

// The term shown: today's, or the year and term asked for (?year=&term=) to look at an earlier or later term.
async function periodOf(req, schoolId) {
  let t = await termOf(schoolId, D.today());
  if (req.query.year && req.query.term) {
    const y = int(req.query.year, 2000, 2100, 'Year'); const n = int(req.query.term, 1, 2, 'Term');
    const rows = await db('school_terms').where({ school_id: schoolId, year: y, term: n }).select(...TERM_COLS);
    t = { year: y, term: n, ...(rows[0] || {}), fromCalendar: !!rows[0] };
  }
  return t;
}

// Days of a term when lessons were expected (Monday-Friday, not in the short break, not in a declared holiday).
async function teachingDays(schoolId, t, upTo) {
  if (!t.fromCalendar) return [];
  const holidays = await db('school_holidays').where({ school_id: schoolId, year: t.year }).select(db.raw('from_date::text as f'), db.raw('to_date::text as t'));
  const out = [];
  let d = t.opensOn;
  const end = upTo < t.closesOn ? upTo : t.closesOn;
  for (let n = 0; d <= end && n < 220; n++, d = D.addDays(d, 1)) {
    if (dayName(d) > 5) continue;
    if (t.breakFrom && d >= t.breakFrom && d <= t.breakTo) continue;
    if (holidays.some((h) => d >= h.f && d <= h.t)) continue;
    out.push(d);
  }
  return out;
}

// What this person teaches: class + subject pairs given to him/her.
async function mine(userId, schoolId) {
  return db('class_subjects as cs').join('classes as c', 'c.id', 'cs.class_id').join('academic_subjects as s', 's.id', 'cs.subject_id')
    .where({ 'cs.teacher_id': userId, 'cs.active': true, 'c.school_id': schoolId, 'c.active': true })
    .select('cs.class_id', 'cs.subject_id', 'c.level', 'c.name as class_name', 'c.short_name', 'c.stream', 's.name as subject', 's.syllabus_ref', 's.syllabus_parts')
    .orderBy('c.level').orderBy('c.stream').orderBy('s.sn');
}
const topicsOfPair = async (a) => (await subjectsRouter.topicsFor({ syllabus_ref: a.syllabus_ref, syllabus_parts: a.syllabus_parts }, a.level)).topics;
const pairLabel = (p) => label({ short_name: p.short_name, name: p.class_name, stream: p.stream });

// Records still standing (not replaced by a correction).
const standing = (q, alias = 'r') => q.whereNotExists(db('lesson_records as x').whereRaw(`x.correction_of = ${alias}.id`).select(db.raw('1')));

async function coverageOf(pairs) {
  const out = new Map();
  if (!pairs.length) return out;
  const done = await db('topic_coverage').whereIn('class_id', [...new Set(pairs.map((p) => p.class_id))]).select('class_id', 'subject_id', 'topic_id');
  for (const p of pairs) {
    const topics = await topicsOfPair(p);
    const ids = new Set(topics.map((t) => t.id));
    const d = done.filter((x) => x.class_id === p.class_id && x.subject_id === p.subject_id && ids.has(x.topic_id));
    out.set(`${p.class_id}:${p.subject_id}`, { total: topics.length, done: d.length, doneIds: new Set(d.map((x) => x.topic_id)), topics });
  }
  return out;
}

// ---------- My teaching: the home of a teacher ----------
// GET /api/teaching/me
router.get('/me', requirePage('teaching'), async (req, res) => {
  const schoolId = req.user.school_id;
  if (!schoolId) throw new HttpError(400, 'This page is for teachers of a school.');
  const day = D.today();
  const t = await termOf(schoolId, day);
  const pairs = await mine(req.user.id, schoolId);
  const cov = await coverageOf(pairs);
  const counts = pairs.length ? await db('students').whereIn('class_id', pairs.map((p) => p.class_id)).where({ status: 'active' }).groupBy('class_id').select('class_id').count('* as n') : [];
  const nBy = new Map(counts.map((c) => [c.class_id, Number(c.n)]));
  const last = pairs.length ? await standing(db('lesson_records as r').where({ teacher_id: req.user.id, year: t.year, term: t.term }).groupBy('class_id', 'subject_id').select('class_id', 'subject_id').select(db.raw('max(day)::text as day'))) : [];
  const lastBy = new Map(last.map((l) => [`${l.class_id}:${l.subject_id}`, l.day]));
  const others = pairs.length ? await db('class_subjects as cs').join('academic_subjects as s', 's.id', 'cs.subject_id').leftJoin('users as u', 'u.id', 'cs.teacher_id')
    .whereIn('cs.class_id', pairs.map((p) => p.class_id)).where('cs.active', true).select('cs.class_id', 's.name as subject', 's.sn', 'u.full_name as teacher', 'u.id as teacher_id').orderBy('s.sn') : [];
  const assignments = pairs.map((p) => {
    const c = cov.get(`${p.class_id}:${p.subject_id}`);
    return { classId: p.class_id, subjectId: p.subject_id, className: pairLabel(p), level: p.level, subject: p.subject,
      students: nBy.get(p.class_id) || 0, topics: c.total, topicsDone: c.done, percent: c.total ? Math.round((c.done / c.total) * 100) : null,
      lastLesson: lastBy.get(`${p.class_id}:${p.subject_id}`) || null };
  });
  // Who teaches the other subjects of my classes.
  const classes = [...new Map(pairs.map((p) => [p.class_id, p])).values()].map((p) => ({
    classId: p.class_id, className: pairLabel(p), level: p.level, students: nBy.get(p.class_id) || 0,
    mySubjects: pairs.filter((x) => x.class_id === p.class_id).map((x) => x.subject),
    team: others.filter((o) => o.class_id === p.class_id).map((o) => ({ subject: o.subject, teacher: o.teacher || null, me: o.teacher_id === req.user.id })),
  }));
  // Timetable of today, and lessons of the last 7 days that were not written up.
  const ent = await db('academic_timetable_entries as e').join('classes as c', 'c.id', 'e.class_id').join('academic_subjects as s', 's.id', 'e.subject_id')
    .where({ 'e.school_id': schoolId, 'e.teacher_id': req.user.id, 'e.year': t.year, 'e.term': t.term })
    .select('e.class_id', 'e.subject_id', 'e.day', 'e.period', 'e.room', 'c.short_name', 'c.name as class_name', 'c.stream', 's.name as subject').orderBy('e.period');
  const from = D.addDays(day, -7);
  const written = await standing(db('lesson_records as r').where({ teacher_id: req.user.id }).where('day', '>=', from).where('day', '<=', day))
    .select('class_id', 'subject_id', 'period', db.raw('day::text as day'));
  const isWritten = (e, d) => written.some((w) => w.day === d && w.class_id === e.class_id && w.subject_id === e.subject_id && (w.period == null || w.period === e.period));
  const open = await teachingDays(schoolId, t, day);
  const isOpen = (d) => (t.fromCalendar ? open.includes(d) : dayName(d) <= 5);
  const lessonOf = (e, d) => ({ day: d, period: e.period, room: e.room, classId: e.class_id, subjectId: e.subject_id, className: pairLabel(e), subject: e.subject, written: isWritten(e, d) });
  const todayLessons = isOpen(day) ? ent.filter((e) => e.day === dayName(day)).map((e) => lessonOf(e, day)) : [];
  const missing = [];
  for (let n = 1; n <= 7; n++) { const d = D.addDays(day, -n); if (!isOpen(d)) continue; for (const e of ent.filter((x) => x.day === dayName(d))) if (!isWritten(e, d)) missing.push(lessonOf(e, d)); }
  // My lessons so far this term.
  const recs = await standing(db('lesson_records as r').where({ teacher_id: req.user.id, year: t.year, term: t.term })).select('kind').count('* as n').groupBy('kind');
  const byKind = Object.fromEntries(recs.map((r) => [r.kind, Number(r.n)]));
  const months = await standing(db('lesson_records as r').where({ teacher_id: req.user.id, year: t.year, term: t.term })).select(db.raw("to_char(day,'YYYY-MM') as month")).count('* as n').groupBy('month').orderBy('month');
  const levels = [...new Set(pairs.map((p) => p.level))];
  const tests = levels.length ? await db('school_tests').where({ school_id: schoolId, active: true }).whereIn('level', levels).where(db.raw('COALESCE(end_day, test_day) >= ?', [D.addDays(day, -7)]))
    .select('id', 'level', 'title', 'subject_id', 'kind', 'note', db.raw('test_day::text as day'), db.raw('COALESCE(end_day, test_day)::text as "endDay"')).orderBy('test_day') : [];
  res.json({ today: day, term: { year: t.year, term: t.term, opensOn: t.opensOn || null, closesOn: t.closesOn || null, fromCalendar: !!t.fromCalendar, notOpen: !!t.notOpen, over: !!t.over },
    teaches: pairs.length > 0, assignments, classes, todayLessons, missing, kinds: KINDS,
    progress: { lessons: Object.values(byKind).reduce((a, b) => a + b, 0), byKind, months: months.map((m) => ({ month: m.month, n: Number(m.n) })),
      topicsDone: assignments.reduce((a, x) => a + x.topicsDone, 0), topics: assignments.reduce((a, x) => a + x.topics, 0) },
    tests: tests.filter((x) => !x.subject_id || pairs.some((p) => p.level === x.level && p.subject_id === x.subject_id)).map((x) => ({ id: x.id, level: x.level, title: x.title, kind: x.kind, day: x.day, endDay: x.endDay, note: x.note })) });
});

// Topics written in lessons (main topic, sub topic), grouped: for a subject that has no syllabus, this is its topic list (2026-11-29).
async function ownTopics(query) {
  const rows = await standing(query).whereNotNull('r.main_topic').whereNot('r.kind', 'absent')
    .select('r.class_id', 'r.main_topic', 'r.sub_topic', 'r.understanding', db.raw('r.day::text as day')).orderBy('r.day');
  const mains = new Map();
  const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
  for (const r of rows) {
    const mk = r.main_topic.trim().toLowerCase();
    const m = mains.get(mk) || { main: r.main_topic.trim(), lessons: 0, last: null, us: [], classIds: new Set(), subs: new Map() };
    mains.set(mk, m);
    m.lessons++; m.last = r.day; m.classIds.add(r.class_id); if (r.understanding != null) m.us.push(r.understanding);
    if (r.sub_topic) {
      const sk = r.sub_topic.trim().toLowerCase();
      const x = m.subs.get(sk) || { sub: r.sub_topic.trim(), lessons: 0, last: null, us: [], classIds: new Set() };
      m.subs.set(sk, x);
      x.lessons++; x.last = r.day; x.classIds.add(r.class_id); if (r.understanding != null) x.us.push(r.understanding);
    }
  }
  return [...mains.values()].map((m) => ({ main: m.main, lessons: m.lessons, last: m.last, understanding: avg(m.us), classIds: [...m.classIds],
    subs: [...m.subs.values()].map((x) => ({ sub: x.sub, lessons: x.lessons, last: x.last, understanding: avg(x.us), classIds: [...x.classIds] })) }));
}

// GET /api/teaching/class/:classId/subject/:subjectId — my students of this class and the syllabus with done topics.
router.get('/class/:classId/subject/:subjectId', requirePage('teaching'), async (req, res) => {
  const classId = int(req.params.classId, 1, 2147483647, 'Class'); const subjectId = int(req.params.subjectId, 1, 2147483647, 'Subject');
  const p = (await mine(req.user.id, req.user.school_id)).find((x) => x.class_id === classId && x.subject_id === subjectId);
  if (!p) throw new HttpError(404, 'You do not teach this subject in this class.');
  const c = (await coverageOf([p])).get(`${classId}:${subjectId}`);
  const students = await db('students').where({ class_id: classId, status: 'active' }).orderBy('full_name').select('id', 'admission_no', 'full_name', 'sex');
  const recent = await standing(db('lesson_records as r').leftJoin('syllabus_topics as t', 't.id', 'r.topic_id').where({ 'r.teacher_id': req.user.id, 'r.class_id': classId, 'r.subject_id': subjectId }))
    .select('r.id', 'r.kind', 'r.also', 'r.file_id', 'r.title', 'r.understanding', 'r.topic_done', 'r.absent_reason', 'r.period', db.raw('r.day::text as day'), 't.text as topic').orderBy('r.day', 'desc').orderBy('r.id', 'desc').limit(40);
  const own = await ownTopics(db('lesson_records as r').where({ 'r.class_id': classId, 'r.subject_id': subjectId }));
  res.json({ className: pairLabel(p), subject: p.subject, students, own,
    topics: c.topics.map((t) => ({ id: t.id, no: t.no, main: t.main_text, text: t.text, periods: t.periods, done: c.doneIds.has(t.id) })), done: c.done, total: c.total,
    lessons: recent.map((r) => ({ id: r.id, kind: r.kind, kindLabel: kindsText(r.kind, r.also), fileId: r.file_id || null, title: r.title, topic: r.topic || r.title, done: r.topic_done, understanding: r.understanding, absentReason: r.absent_reason, day: r.day, period: r.period })) });
});

// POST /api/teaching/lessons — write what was done in a lesson.
router.post('/lessons', requirePage('teaching', 'f'), async (req, res) => {
  const schoolId = req.user.school_id; const b = req.body || {};
  if (!schoolId) throw new HttpError(400, 'This page is for teachers of a school.');
  const classId = int(b.classId, 1, 2147483647, 'Class'); const subjectId = int(b.subjectId, 1, 2147483647, 'Subject');
  const pair = (await mine(req.user.id, schoolId)).find((x) => x.class_id === classId && x.subject_id === subjectId);
  if (!pair) throw new HttpError(403, 'You can write only the lessons of the classes and subjects given to you.');
  const { kind, also, all } = resolveKinds(b);
  const today = D.today(); const day = b.day ? String(b.day) : today;
  if (!D.isDate(day)) throw new HttpError(400, 'Choose a valid day.');
  if (day > today) throw new HttpError(400, 'A lesson that has not been taught cannot be written.');
  if (day < D.addDays(today, -14)) throw new HttpError(400, 'A lesson older than 14 days cannot be written. Ask the Academic Master.');
  const t = await termOf(schoolId, day);
  const period = b.period == null || b.period === '' ? null : int(b.period, 1, 14, 'Period');
  const mainTopic = kind === 'absent' ? null : clean(b.mainTopic, 120) || null; const subTopic = kind === 'absent' ? null : clean(b.subTopic, 160) || null;
  if (subTopic && !mainTopic) throw new HttpError(400, 'Write the main topic as well as the sub topic.');
  const title = (mainTopic ? (subTopic ? `${mainTopic}: ${subTopic}` : mainTopic) : clean(b.title, 200)) || null; const reason = clean(b.absentReason, 200) || null;
  if (kind === 'absent' && !reason) throw new HttpError(400, 'Write why you were absent (sick, permission, meeting ...).');
  let topicId = null;
  if (b.topicId) {
    topicId = int(b.topicId, 1, 2147483647, 'Topic');
    if (!(await topicsOfPair(pair)).some((x) => x.id === topicId)) throw new HttpError(400, 'This topic is not in the syllabus of this subject and class.');
  }
  // A subject with no syllabus (for example ICT): the teacher writes the topic in a few words, so the work is still known.
  if (kind !== 'absent' && !topicId && !(await topicsOfPair(pair)).length && (mainTopic || '').length < 3) throw new HttpError(400, 'This subject has no syllabus topics yet. Write the main topic you taught, in a few words.');
  // The summary of what was taught is a file (PDF or Word), uploaded first (POST /teaching/files).
  let fileId = null;
  if (b.fileId) {
    fileId = int(b.fileId, 1, 2147483647, 'Summary file');
    if (!(await db('lesson_files').where({ id: fileId, teacher_id: req.user.id, school_id: schoolId }).first('id'))) throw new HttpError(400, 'The summary file was not found. Upload it again.');
  }
  if (all.includes('taught') && !fileId) throw new HttpError(400, 'Upload the summary of what you taught (PDF or Word file).');
  const done = b.topicDone === true && kind !== 'absent';
  if (done && !topicId) throw new HttpError(400, 'Choose the topic you finished.');
  const understanding = b.understanding == null || b.understanding === '' ? null : (() => { const n = Number(b.understanding); if (!Number.isInteger(n) || n < 0 || n > 100) throw new HttpError(400, 'Understanding must be a whole number from 0 to 100.'); return n; })();
  let testId = null;
  if (b.schoolTestId) {
    testId = int(b.schoolTestId, 1, 2147483647, 'Test');
    const st = await db('school_tests').where({ id: testId, school_id: schoolId, active: true }).first();
    if (!st || st.level !== pair.level) throw new HttpError(400, 'This test is not for this class.');
  }
  const correctionOf = b.correctionOf ? int(b.correctionOf, 1, 2147483647, 'Record') : null;
  if (correctionOf) {
    const old = await db('lesson_records').where({ id: correctionOf, teacher_id: req.user.id }).first('id');
    if (!old) throw new HttpError(404, 'The record to correct was not found.');
  } else if (period) {
    const dup = await standing(db('lesson_records as r').where({ teacher_id: req.user.id, class_id: classId, subject_id: subjectId, day, period })).first('r.id');
    if (dup) throw new HttpError(409, 'This lesson is already written. Open it and correct it.');
  }
  const row = await db.transaction(async (trx) => {
    const [r] = await trx('lesson_records').insert({ school_id: schoolId, teacher_id: req.user.id, class_id: classId, subject_id: subjectId, day, period, term: t.term, year: t.year, kind, also,
      topic_id: topicId, topic_done: done, title, main_topic: mainTopic, sub_topic: subTopic, understanding, absent_reason: kind === 'absent' ? reason : null, school_test_id: testId, correction_of: correctionOf, file_id: fileId }).returning('*');
    if (done) await trx('topic_coverage').insert({ class_id: classId, subject_id: subjectId, topic_id: topicId, lesson_id: r.id, done_by: req.user.id, done_on: day }).onConflict(['class_id', 'subject_id', 'topic_id']).ignore();
    return r;
  });
  await audit(req, 'lesson.write', `${pair.subject}, ${pairLabel(pair)}: ${kindsText(kind, also)}${done ? ' (topic done)' : ''}`, { schoolId, detail: { lessonId: row.id, kind, also, day } });
  publish({ topics: ['teaching'], schoolId });
  res.status(201).json({ id: row.id });
});

// ---------- Summary files of lessons ----------
// POST /api/teaching/files (the raw file; name in the X-File-Name header). Only PDF and Word (.docx), checked in lib/docfile.js.
router.post('/files', requirePage('teaching', 'f'), uploadLimit, express.raw({ type: () => true, limit: '2mb' }), async (req, res) => {
  const schoolId = req.user.school_id;
  if (!schoolId) throw new HttpError(400, 'This page is for teachers of a school.');
  let name = '';
  try { name = decodeURIComponent(String(req.get('x-file-name') || '')); } catch { name = ''; }
  const info = checkSummaryFile(Buffer.isBuffer(req.body) ? req.body : null, name);
  const same = await db('lesson_files').where({ teacher_id: req.user.id, sha256: info.sha256 }).first('id', 'file_name');
  if (same) return res.json({ id: same.id, name: same.file_name, size: info.size });
  const [r] = await db('lesson_files').insert({ school_id: schoolId, teacher_id: req.user.id, file_name: safeName(name, info.ext), mime: info.mime, size: info.size, sha256: info.sha256, data: req.body }).returning(['id', 'file_name']);
  await audit(req, 'lesson.file', `Summary file ${r.file_name} (${Math.round(info.size / 1024)} KB)`, { schoolId, detail: { fileId: r.id } });
  res.status(201).json({ id: r.id, name: r.file_name, size: info.size });
});

// GET /api/teaching/files/:id — only the teacher who wrote it, and the school's academic oversight. Always a download.
router.get('/files/:id', async (req, res) => {
  const f = await db('lesson_files').where({ id: int(req.params.id, 1, 2147483647, 'File') }).first();
  if (!f) throw new HttpError(404, 'File not found.');
  const own = f.teacher_id === req.user.id;
  const oversight = pageAccess(req.user.role, 'acadprogress') && (allSchools(req.user) || req.user.school_id === f.school_id);
  if (!own && !oversight) throw new HttpError(403, 'You cannot open this file.');
  res.set({ 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename="${safeName(f.file_name, f.mime === 'application/pdf' ? 'pdf' : 'docx')}"`,
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'", 'Cache-Control': 'private, no-store', 'Content-Length': String(f.data.length) });
  res.end(f.data);
});

// ---------- What one student has studied, stream by stream (2026-11-29) ----------
// The class a student sits in can change (moved to another stream). A topic counts as studied by the student when his/her
// stream covered it (marked done) on a day the student was in that stream. After a move the system tells:
//  - catch up: the new stream covered the topic before the student arrived, and the old stream had not covered it by the move day;
//  - will see again: the old stream covered it while the student was there, and the new stream has not covered it yet;
// A teacher can mark that one student has now covered a topic (student_topic_cover).
async function studentCoverage(schoolId, studentId, subjectId, t) {
  const stu = await db('students').where({ id: studentId, school_id: schoolId }).first('id', 'full_name', 'admission_no', 'class_id');
  if (!stu) throw new HttpError(404, 'Student not found.');
  const cls = await db('classes').where({ id: stu.class_id }).first('id', 'level', 'short_name', 'name', 'stream');
  const subj = await db('academic_subjects').where({ id: subjectId, level: cls?.level }).first('id', 'name', 'syllabus_ref', 'syllabus_parts');
  if (!cls || !subj) throw new HttpError(404, 'This subject is not taught in the class of this student.');
  const streams = await db('classes').where({ school_id: schoolId, level: cls.level }).select('id', 'short_name', 'name', 'stream');
  const ids = streams.map((c) => c.id);
  const from = t.opensOn || `${t.year}-01-01`; const to = t.closesOn || `${t.year}-12-31`;
  const hist = await db('student_class_history').where({ student_id: studentId }).whereIn('class_id', ids)
    .whereRaw('from_date <= ?', [to]).whereRaw('(to_date IS NULL OR to_date >= ?)', [from]).orderBy('from_date').orderBy('id')
    .select('class_id', db.raw('from_date::text as "from"'), db.raw('to_date::text as "to"'));
  const topics = (await topicsOfPair({ syllabus_ref: subj.syllabus_ref, syllabus_parts: subj.syllabus_parts, level: cls.level })).slice();
  const done = await db('topic_coverage').whereIn('class_id', ids).where({ subject_id: subjectId }).select('class_id', 'topic_id', db.raw('done_on::text as day'));
  const own = await db('student_topic_cover').where({ student_id: studentId, subject_id: subjectId }).select('topic_id', 'note', db.raw('day::text as day'));
  const name = (id) => { const c = streams.find((x) => x.id === id); return (label(c || {}) || '').replace(new RegExp(`^${cls.level}\\s*`), '').trim() || 'All'; };
  const seg = (h, day) => day >= h.from && (!h.to || day <= h.to);
  const rows = topics.map((tp) => {
    const covers = done.filter((d) => d.topic_id === tp.id);
    const studied = covers.find((d) => hist.some((h) => h.class_id === d.class_id && seg(h, d.day)));
    const cover = own.find((o) => o.topic_id === tp.id);
    let status = 'open';
    let where = null;
    if (studied) { status = 'studied'; where = name(studied.class_id); }
    else if (cover) { status = 'caught_up'; where = cover.note || null; }
    else if (covers.length) status = 'catch_up';   // covered by a stream, never while the student was in it
    return { id: tp.id, no: tp.no, text: tp.text, status, where, day: studied?.day || cover?.day || covers[0]?.day || null };
  });
  const moves = [];
  for (let i = 1; i < hist.length; i++) {
    if (hist[i].class_id === hist[i - 1].class_id) continue;
    const day = hist[i].from; const a = hist[i - 1].class_id; const b = hist[i].class_id;
    const doneBy = (cid, d) => new Set(done.filter((x) => x.class_id === cid && x.day <= d).map((x) => x.topic_id));
    const oldDone = doneBy(a, day); const newDone = doneBy(b, day);
    moves.push({ day, from: name(a), to: name(b), oldCovered: oldDone.size, newCovered: newDone.size, total: topics.length,
      behind: newDone.size > oldDone.size ? newDone.size - oldDone.size : 0, ahead: oldDone.size > newDone.size ? oldDone.size - newDone.size : 0,
      catchUp: topics.filter((tp) => newDone.has(tp.id) && !oldDone.has(tp.id)).map((tp) => ({ id: tp.id, no: tp.no, text: tp.text })),
      seeAgain: topics.filter((tp) => oldDone.has(tp.id) && !newDone.has(tp.id)).map((tp) => ({ id: tp.id, no: tp.no, text: tp.text })) });
  }
  return { student: { id: stu.id, name: stu.full_name, admissionNo: stu.admission_no, className: label(cls) }, subject: subj.name, term: { year: t.year, term: t.term },
    streams: hist.map((h) => ({ stream: name(h.class_id), from: h.from, to: h.to })), moves, topics: rows };
}

// GET /api/teaching/student/:studentId/subject/:subjectId — a teacher of this class and subject, or the academic oversight.
router.get('/student/:studentId/subject/:subjectId', async (req, res) => {
  const schoolId = req.user.school_id || await schoolOf(req);
  const studentId = int(req.params.studentId, 1, 2147483647, 'Student'); const subjectId = int(req.params.subjectId, 1, 2147483647, 'Subject');
  const oversight = pageAccess(req.user.role, 'acadprogress');
  if (!oversight) {
    if (!pageAccess(req.user.role, 'teaching')) throw new HttpError(403, 'Your account cannot see this.');
    const stu = await db('students').where({ id: studentId, school_id: schoolId }).first('class_id');
    if (!stu || !(await mine(req.user.id, schoolId)).some((p) => p.class_id === stu.class_id && p.subject_id === subjectId)) throw new HttpError(403, 'You do not teach this student this subject.');
  }
  res.json(await studentCoverage(schoolId, studentId, subjectId, await termOf(schoolId, D.today())));
});

// POST /api/teaching/student-cover { studentId, subjectId, topicId, note? } — the teacher shows that this student has covered the topic.
router.post('/student-cover', requirePage('teaching', 'f'), async (req, res) => {
  const schoolId = req.user.school_id; const b = req.body || {};
  if (!schoolId) throw new HttpError(400, 'This page is for teachers of a school.');
  const studentId = int(b.studentId, 1, 2147483647, 'Student'); const subjectId = int(b.subjectId, 1, 2147483647, 'Subject'); const topicId = int(b.topicId, 1, 2147483647, 'Topic');
  const stu = await db('students').where({ id: studentId, school_id: schoolId, status: 'active' }).first('id', 'class_id', 'full_name');
  const pair = stu && (await mine(req.user.id, schoolId)).find((p) => p.class_id === stu.class_id && p.subject_id === subjectId);
  if (!pair) throw new HttpError(403, 'You can only do this for a student you teach, in a subject given to you.');
  if (!(await topicsOfPair(pair)).some((x) => x.id === topicId)) throw new HttpError(400, 'This topic is not in the syllabus of this subject and class.');
  const note = clean(b.note, 200) || null;
  const ins = await db('student_topic_cover').insert({ school_id: schoolId, student_id: studentId, class_id: stu.class_id, subject_id: subjectId, topic_id: topicId, teacher_id: req.user.id, note, day: D.today() })
    .onConflict(['student_id', 'subject_id', 'topic_id']).ignore().returning('id');
  if (ins.length) await audit(req, 'student.cover', `${stu.full_name}: ${pair.subject}, topic covered one-to-one`, { schoolId, detail: { studentId, subjectId, topicId } });
  publish({ topics: ['teaching'], schoolId });
  res.status(ins.length ? 201 : 200).json({ ok: true, already: !ins.length });
});

// ---------- Tests decided for the whole school (Academic Master) ----------
// GET /api/teaching/tests?school=
// One test or exam = one group of rows (one per class level). Shows its dates, classes, timetable with invigilators
// (from the exam timetable, found by the same name) and the marks status (from the exam papers).
router.get('/tests', async (req, res) => {
  if (!pageAccess(req.user.role, 'teaching') && !pageAccess(req.user.role, 'acadprogress')) throw new HttpError(403, 'Your account cannot see the tests.');
  const schoolId = await schoolOf(req);
  const rows = await db('school_tests as t').leftJoin('users as u', 'u.id', 't.created_by').where('t.school_id', schoolId)
    .select('t.id', 't.level', 't.title', 't.note', 't.term', 't.year', 't.active', 't.kind', 't.group_id', 'u.full_name as by', db.raw('t.test_day::text as day'), db.raw('COALESCE(t.end_day, t.test_day)::text as "endDay"'))
    .orderBy('t.test_day', 'desc').orderBy('t.id', 'desc').limit(300);
  const classes = await db('classes').where({ school_id: schoolId, active: true }).select('id', 'level', 'short_name', 'name', 'stream');
  const logged = rows.length ? await standing(db('lesson_records as r').whereIn('r.school_test_id', rows.map((r) => r.id))).groupBy('r.school_test_id').select('r.school_test_id').count('* as n') : [];
  const titles = [...new Set(rows.map((r) => r.title))];
  const tt = titles.length ? await db('academic_exam_timetable as e').join('classes as c', 'c.id', 'e.class_id').join('academic_subjects as s', 's.id', 'e.subject_id')
    .where('e.school_id', schoolId).whereIn('e.title', titles)
    .select('e.title', 'e.year', 'e.term', 'c.level', 'e.invigilator_ids', 's.name as subject', db.raw("to_char(e.exam_date,'YYYY-MM-DD') as date"), db.raw("to_char(e.starts_at,'HH24:MI') as starts"), db.raw("to_char(e.ends_at,'HH24:MI') as ends"), 'e.class_id')
    .orderBy('e.exam_date').orderBy('e.starts_at') : [];
  const papers = titles.length ? await db('academic_exam_papers as p').join('classes as c', 'c.id', 'p.class_id').where('p.school_id', schoolId).whereIn('p.title', titles)
    .select('p.title', 'p.year', 'p.term', 'c.level', 'p.status') : [];
  const ids = [...new Set(tt.flatMap((l) => String(l.invigilator_ids || '').split(',').map(Number).filter(Boolean)))];
  const names = ids.length ? await db('users').whereIn('id', ids).select('id', 'full_name') : [];
  const nameOf = (id) => names.find((n) => n.id === id)?.full_name;
  const groups = new Map();
  for (const r of rows) {
    const key = r.group_id || `T${r.id}`;
    if (!groups.has(key)) groups.set(key, { id: key, title: r.title, kind: r.kind, note: r.note, term: r.term, year: r.year, active: r.active, day: r.day, endDay: r.endDay, by: r.by, levels: [], rowIds: [], written: 0 });
    const g = groups.get(key);
    g.levels.push(r.level); g.rowIds.push(r.id);
    g.written += Number(logged.find((l) => l.school_test_id === r.id)?.n || 0);
  }
  const out = [...groups.values()].map((g) => {
    const lv = g.levels;
    const lines = tt.filter((l) => l.title === g.title && l.year === g.year && l.term === g.term && lv.includes(l.level))
      .map((l) => ({ date: l.date, starts: l.starts, ends: l.ends, level: l.level, subject: l.subject, invigilators: String(l.invigilator_ids || '').split(',').map(Number).filter(Boolean).map(nameOf).filter(Boolean) }));
    const pp = papers.filter((p) => p.title === g.title && p.year === g.year && p.term === g.term && lv.includes(p.level));
    const marks = { papers: pp.length, released: pp.filter((p) => p.status === 'released').length, submitted: pp.filter((p) => p.status === 'submitted').length };
    return { ...g, rowIds: undefined, levels: lv.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      classes: classes.filter((c) => lv.includes(c.level)).map(label), timetable: lines, marks };
  });
  res.json({ tests: out, levels: [...new Set(classes.map((c) => c.level))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), canWrite: req.user.role === 'acad' });
});
// POST /api/teaching/tests { title, kind: 'test'|'exam', startDay, endDay, levels: [...], note } — Academic Master.
// An exam is for the whole school (every level). A test is for the chosen levels only.
router.post('/tests', requirePage('acadprogress', 'f'), async (req, res) => {
  if (req.user.role !== 'acad') throw new HttpError(403, 'Only the Academic Master / Mistress decides a test or exam for the school.');
  const schoolId = req.user.school_id; const b = req.body || {};
  const kind = b.kind === 'exam' ? 'exam' : 'test';
  const title = clean(b.title, 160);
  if (title.length < 3) throw new HttpError(400, `Write the name of the ${kind}.`);
  if (!D.isDate(b.startDay) || b.startDay < D.addDays(D.today(), -1)) throw new HttpError(400, 'Choose the start day (today or later).');
  const endDay = b.endDay || b.startDay;
  if (!D.isDate(endDay) || endDay < b.startDay) throw new HttpError(400, 'The end day cannot be before the start day.');
  const all = await db('classes').where({ school_id: schoolId, active: true }).distinct('level').pluck('level');
  if (!all.length) throw new HttpError(400, 'The school has no class yet.');
  const levels = kind === 'exam' ? all : [...new Set((Array.isArray(b.levels) ? b.levels : []).map((l) => clean(l, 10)))];
  if (!levels.length) throw new HttpError(400, 'Choose the classes that sit this test.');
  if (levels.some((l) => !all.includes(l))) throw new HttpError(400, 'One of the chosen classes does not exist in this school.');
  const t = await termOf(schoolId, b.startDay);
  const groupId = `G${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await db.transaction(async (trx) => {
    for (const level of levels) await trx('school_tests').insert({ school_id: schoolId, level, subject_id: null, title, kind, test_day: b.startDay, end_day: endDay, group_id: groupId, term: t.term, year: t.year, note: clean(b.note, 300) || null, created_by: req.user.id });
    await audit(req, 'test.decide', `${kind === 'exam' ? 'Exam' : 'Test'} "${title}": ${levels.join(', ')}, ${b.startDay} to ${endDay}`, { schoolId, detail: { groupId, levels, kind } }, trx);
  });
  publish({ topics: ['teaching'], schoolId });
  res.status(201).json({ id: groupId });
});
router.post('/tests/:id/cancel', requirePage('acadprogress', 'f'), async (req, res) => {
  if (req.user.role !== 'acad') throw new HttpError(403, 'Only the Academic Master / Mistress cancels a test or exam.');
  const key = clean(req.params.id, 40);
  const n = await db('school_tests').where({ school_id: req.user.school_id, active: true }).where((q) => q.where({ group_id: key }).orWhere(db.raw("'T' || id = ?", [key]))).update({ active: false });
  if (!n) throw new HttpError(404, 'Not found.');
  await audit(req, 'test.cancel', `Test or exam ${key} cancelled`, { schoolId: req.user.school_id });
  publish({ topics: ['teaching'], schoolId: req.user.school_id });
  res.json({ ok: true });
});

// ---------- Academic progress (oversight) ----------
// GET /api/teaching/oversight?school=&year=&term=
router.get('/oversight', requirePage('acadprogress'), async (req, res) => {
  const schoolId = await schoolOf(req);
  const today = D.today();
  let t = await termOf(schoolId, today);
  if (req.query.year && req.query.term) {
    const y = int(req.query.year, 2000, 2100, 'Year'); const n = int(req.query.term, 1, 2, 'Term');
    const rows = await db('school_terms').where({ school_id: schoolId, year: y, term: n }).select(...TERM_COLS);
    t = { year: y, term: n, ...(rows[0] || {}), fromCalendar: !!rows[0] };
  }
  const upTo = t.closesOn && t.closesOn < today ? t.closesOn : today;
  const days = await teachingDays(schoolId, t, upTo);
  const rowsT = await db('class_subjects as cs').join('classes as c', 'c.id', 'cs.class_id').join('users as u', 'u.id', 'cs.teacher_id').join('academic_subjects as s', 's.id', 'cs.subject_id')
    .where({ 'c.school_id': schoolId, 'cs.active': true, 'c.active': true }).select('u.id as uid', 'u.full_name', 'u.role', 'cs.class_id', 'cs.subject_id', 'c.level', 'c.short_name', 'c.name as class_name', 'c.stream', 's.name as subject', 's.syllabus_ref', 's.syllabus_parts');
  const cov = await coverageOf(rowsT);
  const ent = await db('academic_timetable_entries').where({ school_id: schoolId, year: t.year, term: t.term }).whereNotNull('teacher_id').select('teacher_id', 'day');
  const recs = await standing(db('lesson_records as r').where({ school_id: schoolId, year: t.year, term: t.term })).select('teacher_id', 'class_id', 'subject_id', 'kind', 'created_at', db.raw('day::text as day'), 'absent_reason');
  const duty = await db('duty_rosters').where({ school_id: schoolId, active: true }).whereBetween('week_start', [D.addDays(t.opensOn || `${t.year}-01-01`, -6), t.closesOn || `${t.year}-12-31`]).groupBy('user_id').select('user_id').count('* as n');
  const people = new Map();
  for (const x of rowsT) { if (!people.has(x.uid)) people.set(x.uid, { id: x.uid, name: x.full_name, role: ROLES[x.role]?.label || x.role, pairs: [] }); people.get(x.uid).pairs.push(x); }
  const list = [...people.values()].map((p) => {
    const expected = days.reduce((a, d) => a + ent.filter((e) => e.teacher_id === p.id && e.day === dayName(d)).length, 0);
    const mineRecs = recs.filter((r) => r.teacher_id === p.id);
    const absent = mineRecs.filter((r) => r.kind === 'absent'); const taught = mineRecs.length - absent.length;
    let total = 0; let done = 0;
    for (const x of p.pairs) { const c = cov.get(`${x.class_id}:${x.subject_id}`); total += c.total; done += c.done; }
    const lastAt = mineRecs.reduce((m, r) => (!m || r.created_at > m ? r.created_at : m), null);
    const compliance = expected ? Math.min(100, Math.round((mineRecs.length / expected) * 100)) : null;
    const flags = [];
    if (compliance != null && compliance < 70 && expected >= 5) flags.push('Lessons not written');
    if (absent.length >= 3) flags.push(`Absent ${absent.length} times`);
    if (expected >= 5 && !mineRecs.length) flags.push('No lesson written this term');
    return { id: p.id, name: p.name, role: p.role, classes: p.pairs.length, expected, written: mineRecs.length, taught, absent: absent.length,
      absentReasons: absent.slice(-3).map((a) => `${a.day}: ${a.absent_reason}`), compliance, topics: total, topicsDone: done, coverage: total ? Math.round((done / total) * 100) : null,
      lastWritten: lastAt, dutyWeeks: Number(duty.find((d) => d.user_id === p.id)?.n || 0), flags };
  }).sort((a, b) => (b.flags.length - a.flags.length) || a.name.localeCompare(b.name));
  const classRows = rowsT.map((x) => { const c = cov.get(`${x.class_id}:${x.subject_id}`); const lessons = recs.filter((r) => r.class_id === x.class_id && r.subject_id === x.subject_id);
    return { classId: x.class_id, subjectId: x.subject_id, teacherId: x.uid, className: pairLabel(x), level: x.level, subject: x.subject, teacher: x.full_name, topics: c.total, topicsDone: c.done,
      percent: c.total ? Math.round((c.done / c.total) * 100) : null, lessons: lessons.length, last: lessons.reduce((m, r) => (!m || r.day > m ? r.day : m), null) }; })
    .sort((a, b) => a.level.localeCompare(b.level) || a.className.localeCompare(b.className) || a.subject.localeCompare(b.subject));
  const expectedAll = list.reduce((a, x) => a + x.expected, 0); const writtenAll = list.reduce((a, x) => a + x.written, 0);
  const totTopics = list.reduce((a, x) => a + x.topics, 0); const totDone = list.reduce((a, x) => a + x.topicsDone, 0);
  const weeks = {};
  for (const r of recs) { const w = D.mondayOf(r.day); weeks[w] = (weeks[w] || 0) + 1; }
  res.json({ term: { year: t.year, term: t.term, opensOn: t.opensOn || null, closesOn: t.closesOn || null, fromCalendar: !!t.fromCalendar }, today,
    totals: { teachers: list.length, expected: expectedAll, written: writtenAll, compliance: expectedAll ? Math.min(100, Math.round((writtenAll / expectedAll) * 100)) : null,
      coverage: totTopics ? Math.round((totDone / totTopics) * 100) : null, absences: list.reduce((a, x) => a + x.absent, 0), flagged: list.filter((x) => x.flags.length).length },
    teachers: list, classes: classRows, weeks: Object.entries(weeks).sort().map(([week, n]) => ({ week, n })) });
});

// GET /api/teaching/oversight/class/:level/subject/:subjectId?school= — one subject of one class level (P6), stream by stream:
// who teaches it, syllabus done, and the lessons written (with the summary file). The Academic Master opens this from the class page.
router.get('/oversight/class/:level/subject/:subjectId', requirePage('acadprogress'), async (req, res) => {
  const schoolId = await schoolOf(req);
  const level = clean(req.params.level, 10); const subjectId = int(req.params.subjectId, 1, 2147483647, 'Subject');
  const t = await periodOf(req, schoolId);
  const subj = await db('academic_subjects').where({ id: subjectId, level }).first('id', 'name', 'syllabus_ref', 'syllabus_parts');
  const classRows = subj ? await db('classes').where({ school_id: schoolId, level, active: true }).orderBy('stream').select('id', 'level', 'short_name', 'name', 'stream') : [];
  const given = classRows.length ? await db('class_subjects as cs').leftJoin('users as u', 'u.id', 'cs.teacher_id').where({ 'cs.subject_id': subjectId, 'cs.active': true }).whereIn('cs.class_id', classRows.map((c) => c.id)).select('cs.class_id', 'u.full_name as teacher') : [];
  const pairs = classRows.map((c) => ({ class_id: c.id, subject_id: subjectId, level: c.level, short_name: c.short_name, class_name: c.name, stream: c.stream, subject: subj.name,
    syllabus_ref: subj.syllabus_ref, syllabus_parts: subj.syllabus_parts, teacher: given.find((g) => g.class_id === c.id)?.teacher || null }));
  if (!pairs.length) throw new HttpError(404, 'This class or subject was not found.');
  const cov = await coverageOf(pairs);
  const ids = pairs.map((x) => x.class_id);
  const recs = await standing(db('lesson_records as r').join('users as u', 'u.id', 'r.teacher_id').leftJoin('syllabus_topics as st', 'st.id', 'r.topic_id')
    .where({ 'r.school_id': schoolId, 'r.subject_id': subjectId, 'r.year': t.year, 'r.term': t.term }).whereIn('r.class_id', ids))
    .select('r.id', 'r.class_id', 'r.kind', 'r.also', 'r.file_id', 'r.title', 'r.understanding', 'r.topic_done', 'r.absent_reason', 'r.period', db.raw('r.day::text as day'), 'u.full_name as teacher', 'st.text as topic')
    .orderBy('r.day', 'desc').orderBy('r.id', 'desc').limit(200);
  const streams = pairs.map((x) => {
    const c = cov.get(`${x.class_id}:${x.subject_id}`); const mine = recs.filter((r) => r.class_id === x.class_id);
    const us = mine.filter((r) => r.understanding != null).map((r) => r.understanding);
    return { classId: x.class_id, stream: (pairLabel(x) || '').replace(new RegExp(`^${x.level}\\s*`), '').trim() || 'All', teacher: x.teacher || null, topics: c.total, done: c.done,
      percent: c.total ? Math.round((c.done / c.total) * 100) : null, lessons: mine.length, absences: mine.filter((r) => r.kind === 'absent').length,
      understanding: us.length ? Math.round(us.reduce((a, b) => a + b, 0) / us.length) : null, last: mine[0]?.day || null };
  });
  const base = cov.get(`${pairs[0].class_id}:${subjectId}`);
  const own = await ownTopics(db('lesson_records as r').where({ 'r.school_id': schoolId, 'r.subject_id': subjectId, 'r.year': t.year }).whereIn('r.class_id', ids));
  res.json({ level, subject: pairs[0].subject, term: { year: t.year, term: t.term }, streams, own,
    topics: base.topics.map((tp) => ({ id: tp.id, no: tp.no, text: tp.text, periods: tp.periods, doneIn: pairs.filter((x) => cov.get(`${x.class_id}:${x.subject_id}`).doneIds.has(tp.id)).map((x) => x.class_id) })),
    lessons: recs.map((r) => ({ id: r.id, classId: r.class_id, day: r.day, period: r.period, teacher: r.teacher, kindLabel: kindsText(r.kind, r.also), topic: r.topic || r.title, done: r.topic_done, understanding: r.understanding, absentReason: r.absent_reason, fileId: r.file_id || null })) });
});

// GET /api/teaching/oversight/teacher/:id — one teacher's work: lessons, absences and syllabus per class.
router.get('/oversight/teacher/:id', requirePage('acadprogress'), async (req, res) => {
  const schoolId = await schoolOf(req); const id = int(req.params.id, 1, 2147483647, 'Teacher');
  const u = await db('users').where({ id }).first('id', 'full_name', 'school_id');
  const extra = u && u.school_id !== schoolId ? await db('user_roles').where({ user_id: id, school_id: schoolId, active: true }).first('id') : null;
  if (!u || (u.school_id !== schoolId && !extra)) throw new HttpError(404, 'Teacher not found.');
  const t = await termOf(schoolId, D.today());
  const pairs = await mine(id, schoolId); const cov = await coverageOf(pairs);
  const lessons = await standing(db('lesson_records as r').join('classes as c', 'c.id', 'r.class_id').join('academic_subjects as s', 's.id', 'r.subject_id').leftJoin('syllabus_topics as st', 'st.id', 'r.topic_id').where({ 'r.teacher_id': id, 'r.year': t.year, 'r.term': t.term }))
    .select('r.id', 'r.kind', 'r.also', 'r.file_id', 'r.title', 'r.understanding', 'r.topic_done', 'r.absent_reason', 'r.period', db.raw('r.day::text as day'), 'c.short_name', 'c.name as class_name', 'c.stream', 's.name as subject', 'st.text as topic').orderBy('r.day', 'desc').orderBy('r.id', 'desc').limit(120);
  res.json({ name: u.full_name, term: { year: t.year, term: t.term },
    assignments: pairs.map((p) => { const c = cov.get(`${p.class_id}:${p.subject_id}`); return { className: pairLabel(p), subject: p.subject, topics: c.total, topicsDone: c.done, percent: c.total ? Math.round((c.done / c.total) * 100) : null }; }),
    lessons: lessons.map((r) => ({ id: r.id, day: r.day, period: r.period, className: label(r), subject: r.subject, kind: r.kind, kindLabel: kindsText(r.kind, r.also), fileId: r.file_id || null, title: r.title, topic: r.topic || r.title, done: r.topic_done, understanding: r.understanding, absentReason: r.absent_reason })) });
});

// Used by the progress pages (routes/progress.js).
router.helpers = { termOf, teachingDays, coverageOf, mine, standing, kindsText, pairLabel, dayName, TERM_COLS, KINDS };
module.exports = router;
