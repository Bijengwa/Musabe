// Year progress, class progress, students to watch, question bank, support plans, school announcements.
// Primary and secondary use the same screens. A question is saved only when it is tagged to at least one syllabus topic.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES } = require('../auth/roles');
const { yearOrCurrent } = require('../lib/academic-year');
const { pulse } = require('../lib/parents');

const router = express.Router();
router.use(requireAuth);

const clean = (v, max) => String(v ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, max);
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
function schoolOf(req, fromBody) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(fromBody ? req.body?.schoolId : req.query.school) || 0;
  if (!id) throw new HttpError(400, 'Choose a school.');
  return id;
}
const yearOf = (schoolId, v) => yearOrCurrent(db, schoolId, v);
const termOf = (v) => {
  const t = Number(v) || 1;
  if (t !== 1 && t !== 2) throw new HttpError(400, 'Musabe has two terms.');
  return t;
};

router.get('/year', requirePage('year'), async (req, res) => {
  const school = schoolOf(req);
  const year = await yearOf(school, req.query.year);
  const lessons = await db('lesson_records as l').join('classes as c', 'c.id', 'l.class_id')
    .where('c.school_id', school).whereRaw('extract(year from l.day) = ?', [year])
    .groupBy('l.term').select('l.term', db.raw('count(*)::int as n'));
  const papers = await db('academic_exam_papers').where({ school_id: school, year, status: 'released' })
    .groupBy('term').select('term', db.raw('count(*)::int as n'));
  const averages = await db('academic_exam_marks as m').join('academic_exam_papers as p', 'p.id', 'm.paper_id')
    .where({ 'p.school_id': school, 'p.year': year, 'p.status': 'released' })
    .groupBy('p.term').select('p.term', db.raw('round(avg(m.percent))::int as average'), db.raw('count(distinct m.student_id)::int as students'));
  const plans = await db('support_plans').where({ school_id: school, status: 'open' }).count({ n: '*' }).first();
  const byTerm = (rows, key) => Object.fromEntries(rows.map((r) => [r.term, r[key] ?? r.n]));
  const terms = [1, 2].map((term) => ({
    term, lessons: byTerm(lessons, 'n')[term] || 0, papers: byTerm(papers, 'n')[term] || 0,
    average: byTerm(averages, 'average')[term] ?? null, studentsWithMarks: byTerm(averages, 'students')[term] || 0,
  }));
  res.json({ year, terms, supportOpen: Number(plans.n) });
});

router.get('/classes', requirePage('classes'), async (req, res) => {
  const school = schoolOf(req);
  const year = await yearOf(school, req.query.year);
  const term = termOf(req.query.term);
  const classes = await db('classes').where({ school_id: school, active: true }).orderBy('short_name').orderBy('stream')
    .select('id', 'level', 'short_name', 'name', 'stream');
  const students = await db('students').where({ school_id: school, status: 'active' }).groupBy('class_id').select('class_id', db.raw('count(*)::int as n'));
  const marks = await db('academic_exam_marks as m').join('academic_exam_papers as p', 'p.id', 'm.paper_id')
    .where({ 'p.school_id': school, 'p.year': year, 'p.term': term, 'p.status': 'released' })
    .groupBy('p.class_id').select('p.class_id', db.raw('round(avg(m.percent))::int as average'), db.raw('count(distinct p.id)::int as papers'));
  const lessons = await db('lesson_records').where({ term }).whereRaw('extract(year from day) = ?', [year])
    .groupBy('class_id').select('class_id', db.raw('count(*)::int as n'));
  const S = Object.fromEntries(students.map((r) => [r.class_id, r.n]));
  const M = Object.fromEntries(marks.map((r) => [r.class_id, r]));
  const L = Object.fromEntries(lessons.map((r) => [r.class_id, r.n]));
  res.json({ year, term, classes: classes.map((c) => ({
    id: c.id, level: c.level, name: [c.short_name || c.name, c.stream].filter(Boolean).join(' '),
    students: S[c.id] || 0, average: M[c.id]?.average ?? null, papers: M[c.id]?.papers || 0, lessons: L[c.id] || 0,
  })) });
});

router.get('/watch', requirePage('watch'), async (req, res) => {
  const school = schoolOf(req);
  const year = await yearOf(school, req.query.year);
  const term = termOf(req.query.term);
  const low = await db('academic_exam_marks as m').join('academic_exam_papers as p', 'p.id', 'm.paper_id')
    .join('students as s', 's.id', 'm.student_id').leftJoin('classes as c', 'c.id', 's.class_id')
    .where({ 'p.school_id': school, 'p.year': year, 'p.term': term, 'p.status': 'released', 's.status': 'active' })
    .groupBy('s.id', 's.full_name', 's.admission_no', 'c.short_name', 'c.stream')
    .havingRaw('avg(m.percent) < 50')
    .select('s.id', 's.full_name', 's.admission_no', 'c.short_name', 'c.stream', db.raw('round(avg(m.percent))::int as average'));
  const absent = await db('roll_call_marks as m').join('roll_calls as r', 'r.id', 'm.roll_call_id').join('students as s', 's.id', 'm.student_id')
    .leftJoin('classes as c', 'c.id', 's.class_id')
    .where('s.school_id', school).where('s.status', 'active').where('m.status', 'A')
    .whereRaw("r.day > current_date - interval '21 days'")
    .groupBy('s.id', 's.full_name', 's.admission_no', 'c.short_name', 'c.stream')
    .havingRaw('count(*) >= 3')
    .select('s.id', 's.full_name', 's.admission_no', 'c.short_name', 'c.stream', db.raw('count(*)::int as days'));
  const label = (r) => [r.short_name, r.stream].filter(Boolean).join(' ');
  res.json({
    year, term,
    low: low.map((r) => ({ id: r.id, name: r.full_name, admissionNo: r.admission_no, className: label(r), average: r.average, why: 'Average below 50' })),
    absent: absent.map((r) => ({ id: r.id, name: r.full_name, admissionNo: r.admission_no, className: label(r), days: r.days, why: `Absent ${r.days} times in 21 days` })),
  });
});

const PLAN_WRITERS = ['acad', 'disc', 'head', 'super', 'second'];
router.get('/support', requirePage('support'), async (req, res) => {
  const school = schoolOf(req);
  const rows = await db('support_plans as p').join('students as s', 's.id', 'p.student_id').leftJoin('classes as c', 'c.id', 's.class_id')
    .where('p.school_id', school).orderByRaw("p.status = 'open' desc").orderBy('p.id', 'desc').limit(300)
    .select('p.*', 's.full_name', 's.admission_no', 'c.short_name', 'c.stream');
  res.json({ canWrite: PLAN_WRITERS.includes(req.user.role), plans: rows.map((p) => ({
    id: p.id, studentId: p.student_id, name: p.full_name, admissionNo: p.admission_no,
    className: [p.short_name, p.stream].filter(Boolean).join(' '), concern: p.problem || p.concern, plan: p.goal || p.plan,
    reviewOn: p.review_on, status: p.status === 'closed' ? 'done' : p.status,
  })) });
});
router.post('/support', requirePage('support', 'f'), async (req, res) => {
  if (!PLAN_WRITERS.includes(req.user.role)) throw new HttpError(403, 'The Academic Master, Discipline Master or Head writes a support plan.');
  const school = schoolOf(req, true);
  const studentId = Number(req.body?.studentId) || 0;
  const student = await db('students').where({ id: studentId, school_id: school, status: 'active' }).first('id', 'full_name');
  if (!student) throw new HttpError(400, 'Choose a student of this school.');
  const concern = clean(req.body?.concern, 200);
  const plan = clean(req.body?.plan, 2000);
  if (concern.length < 3 || plan.length < 3) throw new HttpError(400, 'Write what the concern is and what the school will do.');
  const review = /^\d{4}-\d{2}-\d{2}$/.test(req.body?.reviewOn || '') ? req.body.reviewOn : new Date().toISOString().slice(0, 10);
  const [row] = await db('support_plans').insert({
    school_id: school, student_id: student.id, class_id: (await db('students').where({ id: student.id }).first('class_id'))?.class_id || null,
    reasons: JSON.stringify(['other']), problem: concern, goal: plan, actions: plan, lead_id: req.user.id, helpers: JSON.stringify([]),
    starts_on: new Date().toISOString().slice(0, 10), review_on: review, created_by: req.user.id,
  }).returning('id');
  await audit(req, 'support.open', `Support plan for ${student.full_name}: ${concern}`, { schoolId: school, detail: { planId: row.id, studentId: student.id } });
  res.status(201).json({ id: row.id });
});
router.post('/support/:id/close', requirePage('support', 'f'), async (req, res) => {
  if (!PLAN_WRITERS.includes(req.user.role)) throw new HttpError(403, 'The Academic Master, Discipline Master or Head closes a support plan.');
  const school = allSchools(req.user) ? undefined : req.user.school_id;
  const q = db('support_plans').where({ id: Number(req.params.id) || 0, status: 'open' });
  if (school) q.where({ school_id: school });
  const n = await q.update({ status: 'closed', outcome: 'met', closed_by: req.user.id, closed_at: db.fn.now() });
  if (!n) throw new HttpError(404, 'Open support plan not found.');
  res.json({ ok: true });
});

router.get('/syllabus', requirePage('bank'), async (req, res) => {
  const level = clean(req.query.level, 10);
  const q = clean(req.query.q, 60).toLowerCase();
  const query = db('syllabus_topics as t').join('syllabi as s', 's.id', 't.syllabus_id').orderBy('t.level').orderBy('t.sn').limit(40);
  if (level) query.where('t.level', level);
  if (q) query.where((w) => w.whereRaw('lower(t.text) like ?', [`%${q}%`]).orWhereRaw('lower(t.main_text) like ?', [`%${q}%`]));
  const topics = await query.select('t.id', 't.level', 't.no', 't.text', 't.main_text', 's.title as syllabus');
  const items = topics.length ? await db('syllabus_items').whereIn('topic_id', topics.map((t) => t.id)).orderBy('sn').select('id', 'topic_id', 'text') : [];
  res.json({ topics: topics.map((t) => ({ id: t.id, level: t.level, no: t.no, text: t.text, main: t.main_text, syllabus: t.syllabus, items: items.filter((i) => i.topic_id === t.id).map((i) => ({ id: i.id, text: i.text })) })) });
});

router.get('/questions', requirePage('bank'), async (req, res) => {
  const school = schoolOf(req);
  const q = db('question_bank').where({ school_id: school, active: true }).orderBy('id', 'desc').limit(200);
  if (req.query.level) q.where({ level: clean(req.query.level, 10) });
  if (req.query.q) q.whereRaw('lower(stem) like ?', [`%${clean(req.query.q, 60).toLowerCase()}%`]);
  const rows = await q;
  const links = rows.length ? await db('question_topics as qt').join('syllabus_topics as t', 't.id', 'qt.topic_id').leftJoin('syllabus_items as i', 'i.id', 'qt.item_id')
    .whereIn('qt.question_id', rows.map((r) => r.id)).select('qt.question_id', 'qt.topic_id', 'qt.item_id', 't.no', 't.text as topic', 't.level', 'i.text as subtopic') : [];
  res.json({ questions: rows.map((r) => ({ id: r.id, level: r.level, subject: r.subject, stem: r.stem, kind: r.kind, marks: r.marks,
    topics: links.filter((l) => l.question_id === r.id).map((l) => ({ topicId: l.topic_id, itemId: l.item_id, no: l.no, topic: l.topic, subtopic: l.subtopic, level: l.level })) })) });
});

router.post('/questions', requirePage('bank', 'f'), async (req, res) => {
  const school = schoolOf(req, true);
  const stem = clean(req.body?.stem, 4000);
  const subject = clean(req.body?.subject, 80);
  const level = clean(req.body?.level, 10);
  const kind = ['short', 'long', 'choice', 'truefalse', 'other'].includes(req.body?.kind) ? req.body.kind : 'short';
  if (stem.length < 3 || subject.length < 2 || !level) throw new HttpError(400, 'Write the question, the subject and the class level.');
  const topics = Array.isArray(req.body?.topics) ? req.body.topics : [];
  if (!topics.length) throw new HttpError(400, 'Tag the question to at least one syllabus topic.');
  const ids = [...new Set(topics.map((t) => Number(t.topicId)).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) throw new HttpError(400, 'Tag the question to at least one syllabus topic.');
  const found = await db('syllabus_topics').whereIn('id', ids).select('id', 'level');
  if (found.length !== ids.length) throw new HttpError(400, 'One of the topics is not in the syllabus.');
  const itemIds = topics.map((t) => Number(t.itemId)).filter((n) => Number.isInteger(n) && n > 0);
  const items = itemIds.length ? await db('syllabus_items').whereIn('id', itemIds).select('id', 'topic_id') : [];
  const id = await db.transaction(async (trx) => {
    const [row] = await trx('question_bank').insert({ school_id: school, level, subject, stem, kind, marks: Number(req.body?.marks) || null, created_by: req.user.id }).returning('id');
    const links = [];
    const seen = new Set();
    for (const t of topics) {
      const topicId = Number(t.topicId);
      if (!ids.includes(topicId)) continue;
      const item = items.find((i) => i.id === Number(t.itemId) && i.topic_id === topicId);
      const key = `${topicId}:${item?.id || 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ question_id: row.id, topic_id: topicId, item_id: item?.id || null });
    }
    if (!links.length) throw new HttpError(400, 'Tag the question to at least one syllabus topic.');
    await trx('question_topics').insert(links);
    await audit(req, 'question.add', `Question bank: ${subject} ${level} (${links.length} topic${links.length === 1 ? '' : 's'})`, { schoolId: school, detail: { questionId: row.id } }, trx);
    return row.id;
  });
  res.status(201).json({ id });
});

const ANNOUNCERS = ['head', 'second', 'sadmin', 'super', 'director'];
router.post('/announcements', async (req, res) => {
  if (!ANNOUNCERS.includes(req.user.role)) throw new HttpError(403, 'The Head, Second Master, School Admin, Director or Super Admin sends a school announcement.');
  const school = schoolOf(req, true);
  const title = clean(req.body?.title, 120);
  const body = clean(req.body?.body, 500);
  if (title.length < 3 || body.length < 3) throw new HttpError(400, 'Write a title and the announcement.');
  await db('parent_notices').insert({ student_id: null, school_id: school, kind: 'announce', title, body, ref: null });
  pulse(school);
  await audit(req, 'announce', `Announcement to parents: ${title}`, { schoolId: school });
  res.status(201).json({ ok: true });
});

module.exports = router;
