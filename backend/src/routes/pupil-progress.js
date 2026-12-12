// Pupil progress (2026-12-08): every pupil's marks through the year, exam by exam and subject by subject.
// - The list of a class: each school exam, the average of the weekly tests, the year average, the change from the exam
//   before, the position and what needs attention.
// - One pupil: the line through the year beside the class, and each subject.
// A Subject Teacher sees only the classes and subjects he/she teaches; the school leaders and offices see every subject.
// Marks counted: papers sent by the teacher (submitted or released). A pupil is listed in the class where the marks of that
// year were written, so last year stays readable after pupils move up or finish school.
const express = require('express');
const db = require('../db');
const { HttpError } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES } = require('../auth/roles');
const { sendExcel } = require('../lib/excel');
const PG = require('../lib/primary-grade');
const S = require('../lib/secondary');

const router = express.Router();
router.use(requireAuth);

const COUNTED = ['submitted', 'released'];
const FALL = 10;
const r1 = (n) => Math.round(n * 10) / 10;
const mean = (a) => (a.length ? r1(a.reduce((x, y) => x + y, 0) / a.length) : null);
const classLabel = (c) => [c.short_name || c.name, c.stream].filter(Boolean).join(' ');

async function schoolOf(req) {
  if (ROLES[req.user.role]?.scope !== 'all') return req.user.school_id;
  const id = Number(req.query.school);
  if (!id) throw new HttpError(400, 'Choose a school first (top of the page).');
  if (!(await db('schools').where({ id }).first('id'))) throw new HttpError(404, 'School not found.');
  return id;
}

// Grading of the school, and the mark under which a pupil is weak.
async function gradingOf(schoolId) {
  const school = await db('schools').where({ id: schoolId }).first('code');
  if (school.code === 'pre') { const mins = await PG.minsOf(schoolId); return { low: mins.D, of: (v) => PG.gradeWith(v, mins) }; }
  const scale = await S.scaleOf(schoolId);
  return { low: scale.grades[scale.grades.length - 2].min, of: (v) => scale.grades.find((g) => v >= g.min)?.grade };
}

// The papers of a year this person may see.
function papersQuery(user, schoolId, year) {
  const q = db('academic_exam_papers as p').where({ 'p.school_id': schoolId, 'p.year': year }).whereIn('p.status', COUNTED);
  if (user.role === 'teacher') {
    q.where((w) => w.where('p.teacher_id', user.id).orWhereExists(db('class_subjects as cs')
      .whereRaw('cs.class_id = p.class_id and cs.subject_id = p.subject_id and cs.active and cs.teacher_id = ?', [user.id])));
  }
  return q;
}

// The year asked for, else the newest year that has marks.
async function yearOf(req, schoolId) {
  const years = (await db('academic_exam_papers').where({ school_id: schoolId }).whereIn('status', COUNTED).distinct('year').orderBy('year', 'desc')).map((x) => x.year);
  const asked = Number(req.query.year);
  const year = Number.isInteger(asked) && asked >= 2000 && asked <= 2100 ? asked : years[0] || new Date().getFullYear();
  return { year, years: [...new Set([year, ...years])].sort((a, b) => b - a) };
}

// Every mark of one class in a year, with the exams in date order.
async function classMarks(user, schoolId, year, classId) {
  const papers = await papersQuery(user, schoolId, year).where('p.class_id', classId)
    .join('academic_subjects as s', 's.id', 'p.subject_id').leftJoin('exam_sets as e', 'e.id', 'p.exam_set_id')
    .select('p.id', 'p.subject_id', 'p.term', 'p.title', 'p.status', 'p.exam_set_id', 's.name as subject', 'e.name as set_name', 'e.weekly_plan_id',
      db.raw('coalesce(e.starts_on, p.exam_date)::text as day'));
  const exams = new Map();
  for (const p of papers) {
    p.key = p.exam_set_id ? `s${p.exam_set_id}` : `t${p.term}-${p.title}`;
    if (!exams.has(p.key)) exams.set(p.key, { key: p.key, name: p.set_name || p.title, term: p.term, day: p.day, weekly: !!p.weekly_plan_id });
  }
  const list = [...exams.values()].sort((a, b) => a.term - b.term || String(a.day).localeCompare(String(b.day)) || a.name.localeCompare(b.name));
  const rows = papers.length ? await db('academic_exam_marks').whereIn('paper_id', papers.map((p) => p.id)).whereNotNull('percent').where('absent', false).select('paper_id', 'student_id', 'percent') : [];
  const P = new Map(papers.map((p) => [p.id, p]));
  const marks = new Map(); // pupil -> [{ key, subjectId, v }]
  for (const m of rows) {
    const p = P.get(m.paper_id);
    if (!marks.has(m.student_id)) marks.set(m.student_id, []);
    marks.get(m.student_id).push({ key: p.key, subjectId: p.subject_id, v: Number(m.percent) });
  }
  const subjects = [...new Map(papers.map((p) => [p.subject_id, { id: p.subject_id, name: p.subject }])).values()].sort((a, b) => a.name.localeCompare(b.name));
  return { exams: list, marks, subjects, papers };
}

const group = (list, by) => { const g = new Map(); for (const x of list) { if (!g.has(x[by])) g.set(x[by], []); g.get(x[by]).push(x.v); } return g; };

// One pupil's summary from his/her marks (all subjects, or one).
function summary(mine, exams, grading) {
  const byExam = group(mine, 'key');
  const scores = Object.fromEntries([...byExam].map(([k, v]) => [k, mean(v)]));
  const bySubject = group(mine, 'subjectId');
  const avg = mean([...bySubject.values()].map((v) => v.reduce((a, b) => a + b, 0) / v.length));
  const main = exams.filter((e) => !e.weekly && scores[e.key] != null);
  const change = main.length > 1 ? r1(scores[main[main.length - 1].key] - scores[main[main.length - 2].key]) : null;
  const weekly = mean(exams.filter((e) => e.weekly && scores[e.key] != null).map((e) => scores[e.key]));
  const weak = [...bySubject].filter(([, v]) => v.reduce((a, b) => a + b, 0) / v.length < grading.low).map(([id]) => id);
  const flags = [];
  if (avg != null && avg < grading.low) flags.push({ kind: 'low', text: `Average below ${grading.low}%` });
  else if (weak.length) flags.push({ kind: 'weak', text: `Weak in ${weak.length} subject${weak.length > 1 ? 's' : ''}` });
  if (change != null && change <= -FALL) flags.push({ kind: 'fall', text: `Fell ${Math.abs(change)} points` });
  if (change != null && change >= FALL) flags.push({ kind: 'rise', text: `Rose ${change} points` });
  return { scores, avg, grade: avg == null ? null : grading.of(avg), change, weekly, weak, flags };
}

// Topic marks (2026-12-08): from the questions that carry a topic, this pupil beside the class, paper by paper.
async function topicMarks(paperIds, studentId) {
  if (!paperIds.length) return new Map();
  const questions = await db('academic_exam_questions').whereIn('paper_id', paperIds).whereNotNull('topic').where('topic', '<>', '').orderBy('sn').select('paper_id', 'sn', 'topic', 'max_marks');
  if (!questions.length) return new Map();
  const byPaper = new Map();
  for (const q of questions) { if (!byPaper.has(q.paper_id)) byPaper.set(q.paper_id, []); byPaper.get(q.paper_id).push(q); }
  const rows = await db('academic_exam_marks').whereIn('paper_id', [...byPaper.keys()]).where('absent', false).select('paper_id', 'student_id', 'question_marks');
  const out = new Map(); // paper -> topic -> { got, max, classGot, classMax }
  for (const m of rows) {
    for (const q of byPaper.get(m.paper_id)) {
      const v = m.question_marks?.[q.sn];
      if (v == null) continue;
      if (!out.has(m.paper_id)) out.set(m.paper_id, new Map());
      const topics = out.get(m.paper_id);
      if (!topics.has(q.topic)) topics.set(q.topic, { got: 0, max: 0, classGot: 0, classMax: 0 });
      const t = topics.get(q.topic);
      t.classGot += Number(v); t.classMax += Number(q.max_marks);
      if (m.student_id === studentId) { t.got += Number(v); t.max += Number(q.max_marks); }
    }
  }
  return out;
}
const share = (got, max) => (max ? r1((got / max) * 100) : null);
const topicsOut = (m) => [...(m || [])].map(([topic, t]) => ({ topic, mark: share(t.got, t.max), classAverage: share(t.classGot, t.classMax), got: r1(t.got), outOf: r1(t.max) }));

// The topics the pupil is still weak in: below the pass line the last time the topic was examined.
function weakTopicsOf(data, topics, low) {
  const order = new Map(data.exams.map((e, i) => [e.key, i]));
  const seen = new Map();
  for (const p of [...data.papers].sort((a, b) => order.get(a.key) - order.get(b.key))) {
    for (const t of topicsOut(topics.get(p.id))) {
      if (t.mark == null) continue;
      const id = `${p.subject_id}|${t.topic}`;
      const was = seen.get(id);
      seen.set(id, { subjectId: p.subject_id, subject: p.subject, topic: t.topic, mark: t.mark, classAverage: t.classAverage, exam: p.set_name || p.title, first: was ? was.first : t.mark, times: (was?.times || 0) + 1 });
    }
  }
  return [...seen.values()].filter((t) => t.mark < low).sort((a, b) => a.mark - b.mark);
}

function rankBy(list) {
  const sorted = [...list].sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1) || a.name.localeCompare(b.name));
  let pos = 0; let last = null;
  sorted.forEach((r, i) => { if (r.avg == null) return; if (r.avg !== last) { pos = i + 1; last = r.avg; } r.position = pos; });
  return sorted;
}

async function classList(req) {
  const schoolId = await schoolOf(req);
  const { year, years } = await yearOf(req, schoolId);
  const grading = await gradingOf(schoolId);
  let ids = (await papersQuery(req.user, schoolId, year).distinct('p.class_id')).map((x) => x.class_id);
  if (!ids.length && req.user.role === 'teacher') ids = (await db('class_subjects').where({ teacher_id: req.user.id, active: true }).distinct('class_id')).map((x) => x.class_id);
  const q = db('classes').where({ school_id: schoolId }).orderBy('level').orderBy('stream').select('id', 'level', 'name', 'short_name', 'stream');
  if (ids.length || req.user.role === 'teacher') q.whereIn('id', ids); else q.where({ active: true });
  const classes = (await q).map((c) => ({ id: c.id, label: classLabel(c) }));
  const classId = classes.find((c) => c.id === Number(req.query.class))?.id || classes[0]?.id || null;
  const base = { schoolId, year, years, classes, classId, low: grading.low, exams: [], subjects: [], pupils: [], classAverage: {}, subjectId: null };
  if (!classId) return base;
  const data = await classMarks(req.user, schoolId, year, classId);
  const subjectId = data.subjects.find((s) => s.id === Number(req.query.subject))?.id || null;
  const pupilIds = [...data.marks.keys()];
  const people = await db('students').where({ school_id: schoolId })
    .modify((x) => (pupilIds.length ? x.whereIn('id', pupilIds) : x.where({ class_id: classId, status: 'active' })))
    .select('id', 'full_name', 'admission_no', 'sex', 'status');
  let pupils = people.map((s) => {
    const mine = (data.marks.get(s.id) || []).filter((m) => !subjectId || m.subjectId === subjectId);
    return { id: s.id, name: s.full_name, admissionNo: s.admission_no, sex: s.sex, left: s.status !== 'active', ...summary(mine, data.exams, grading) };
  });
  pupils = rankBy(pupils);
  const classAverage = Object.fromEntries(data.exams.map((e) => [e.key, mean(pupils.map((p) => p.scores[e.key]).filter((v) => v != null))]));
  const find = String(req.query.q || '').trim().toLowerCase().slice(0, 60);
  if (find) pupils = pupils.filter((p) => `${p.name} ${p.admissionNo}`.toLowerCase().includes(find));
  return { ...base, subjectId, exams: data.exams, subjects: data.subjects, pupils, classAverage };
}

router.get('/', requirePage('pupils'), async (req, res) => res.json(await classList(req)));

router.get('/export.xlsx', requirePage('pupils'), async (req, res) => {
  const d = await classList(req);
  const main = d.exams.filter((e) => !e.weekly);
  const label = d.classes.find((c) => c.id === d.classId)?.label || '';
  const subject = d.subjects.find((s) => s.id === d.subjectId)?.name || 'All subjects';
  await sendExcel(res, `pupil-progress-${d.year}`, [{ name: 'Progress', title: `Pupil progress ${d.year}: ${label}, ${subject} (%)`, columns: [
    { header: 'Position', key: 'position', width: 9 }, { header: 'Adm. no', key: 'admissionNo', width: 12 }, { header: 'Pupil', key: 'name', width: 32 },
    ...main.map((e) => ({ header: e.name, key: e.key, width: 16 })), { header: 'Weekly tests', key: 'weekly', width: 13 }, { header: 'Year average', key: 'avg', width: 13 },
    { header: 'Grade', key: 'grade', width: 7 }, { header: 'Change', key: 'change', width: 9 }, { header: 'To note', key: 'note', width: 34 }],
  rows: d.pupils.map((p) => ({ ...p, ...p.scores, note: p.flags.map((f) => f.text).join('; ') })) }]);
});

// The pupil asked for, with the class in which his/her marks of the year were written.
async function pupilOf(req) {
  const schoolId = await schoolOf(req);
  const { year, years } = await yearOf(req, schoolId);
  const grading = await gradingOf(schoolId);
  const stu = await db('students').where({ id: Number(req.params.id) || 0, school_id: schoolId }).first('id', 'full_name', 'admission_no', 'sex', 'status', 'class_id', 'note');
  if (!stu) throw new HttpError(404, 'Pupil not found.');
  // The class with the most papers of this pupil in the year.
  const in_ = await papersQuery(req.user, schoolId, year).join('academic_exam_marks as m', 'm.paper_id', 'p.id').where('m.student_id', stu.id)
    .groupBy('p.class_id').orderByRaw('count(*) desc').select('p.class_id');
  const classId = in_[0]?.class_id || stu.class_id;
  if (req.user.role === 'teacher' && !in_.length && !(await db('class_subjects').where({ class_id: stu.class_id, teacher_id: req.user.id, active: true }).first('id'))) {
    throw new HttpError(404, 'Pupil not found in your classes.');
  }
  return { schoolId, year, years, grading, stu, classId };
}

// One exam of one pupil: every subject paper, with the topics of its questions.
router.get('/:id/exam', requirePage('pupils'), async (req, res) => {
  const { schoolId, year, grading, stu, classId } = await pupilOf(req);
  const data = await classMarks(req.user, schoolId, year, classId);
  const exam = data.exams.find((e) => e.key === req.query.exam);
  if (!exam) throw new HttpError(404, 'This exam has no marks for the class.');
  const papers = data.papers.filter((p) => p.key === exam.key);
  const [rows, topics] = await Promise.all([
    db('academic_exam_marks').whereIn('paper_id', papers.map((p) => p.id)).select('paper_id', 'student_id', 'percent', 'total', 'absent'),
    topicMarks(papers.map((p) => p.id), stu.id),
  ]);
  const out = papers.map((p) => {
    const all = rows.filter((m) => m.paper_id === p.id && !m.absent && m.percent != null);
    const mine = rows.find((m) => m.paper_id === p.id && m.student_id === stu.id);
    const mark = mine && !mine.absent && mine.percent != null ? r1(Number(mine.percent)) : null;
    return { paperId: p.id, subject: p.subject, mark, absent: !!mine?.absent, grade: mark == null ? null : grading.of(mark),
      classAverage: mean(all.map((m) => Number(m.percent))), position: mark == null ? null : all.filter((m) => Number(m.percent) > Number(mine.percent)).length + 1, of: all.length,
      topics: topicsOut(topics.get(p.id)) };
  }).filter((p) => p.mark != null || p.absent).sort((a, b) => a.subject.localeCompare(b.subject));
  res.json({ exam, low: grading.low, subjects: out, average: mean(out.map((p) => p.mark).filter((v) => v != null)) });
});

router.get('/:id', requirePage('pupils'), async (req, res) => {
  const { schoolId, year, years, grading, stu, classId } = await pupilOf(req);
  const data = await classMarks(req.user, schoolId, year, classId);
  const classes = new Map((await db('classes').whereIn('id', [classId, stu.class_id].filter(Boolean)).select('id', 'name', 'short_name', 'stream')).map((c) => [c.id, classLabel(c)]));
  const everyone = rankBy([...data.marks].map(([id, m]) => ({ id, name: String(id), ...summary(m, data.exams, grading) })));
  const me = everyone.find((x) => x.id === stu.id) || { ...summary([], data.exams, grading) };
  const mine = data.marks.get(stu.id) || [];
  const exams = data.exams.map((e) => {
    const all = everyone.map((x) => x.scores[e.key]).filter((v) => v != null);
    const v = me.scores[e.key] ?? null;
    return { ...e, mark: v, classAverage: mean(all), position: v == null ? null : all.filter((a) => a > v).length + 1, of: all.length };
  });
  const subjects = data.subjects.map((s) => {
    const one = summary(mine.filter((m) => m.subjectId === s.id), data.exams, grading);
    const classAvg = mean(everyone.map((x) => mean((data.marks.get(x.id) || []).filter((m) => m.subjectId === s.id).map((m) => m.v))).filter((v) => v != null));
    return { ...s, scores: one.scores, avg: one.avg, grade: one.grade, change: one.change, weekly: one.weekly, classAverage: classAvg };
  }).filter((s) => s.avg != null);
  const weakTopics = weakTopicsOf(data, await topicMarks(data.papers.map((p) => p.id), stu.id), grading.low);
  res.json({ year, years, low: grading.low, weakTopics,
    pupil: { id: stu.id, name: stu.full_name, admissionNo: stu.admission_no, sex: stu.sex, classThen: classes.get(classId) || '', classNow: stu.status === 'active' ? classes.get(stu.class_id) || '' : null,
      note: stu.status === 'active' ? null : stu.note },
    avg: me.avg, grade: me.grade, change: me.change, weekly: me.weekly, position: me.position || null, of: everyone.length, flags: me.flags, exams, subjects,
    ownSubjectsOnly: req.user.role === 'teacher' });
});

module.exports = router;
