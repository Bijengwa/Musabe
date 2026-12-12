// Academic progress pages (2026-12-08), read only, from what the school already writes:
// - Year progress (/year): the school year term by term: exams done and released, the average mark, attendance at the
//   roll call, report cards released, syllabus covered; then each class level.
// - Class progress (/classes): each class of a term: average, grades, attendance, syllabus covered; one class subject by
//   subject and pupil by pupil (with position).
// - Students to watch (/watch): pupils who need help now: low average, several subjects below 40%, a fall of 10 points or
//   more from the term before, poor attendance or days absent without permission. A teacher sees the classes he/she teaches.
// Marks counted: exam papers sent by the teacher (submitted, checked or released; a checked paper is still "submitted"). Not yet released ones are shown as such.
const express = require('express');
const db = require('../db');
const { HttpError } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES } = require('../auth/roles');
const { sendExcel } = require('../lib/excel');
const { levelOf } = require('../lib/levels');
const teaching = require('./teaching');

const router = express.Router();
router.use(requireAuth);

const TZ = 'Africa/Dar_es_Salaam';
const COUNTED = ['submitted', 'released'];
const LOW = 40;          // below this a mark or an average is weak (grade E, as in academic.js)
const FALL = 10;         // points lost from the term before
const ATTEND = 80;       // percent of roll calls present (or late)
const ABSENT = 3;        // absent without permission
const CASES = 3;         // discipline cases in the term (or one serious / major)
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const r1 = (n) => Math.round(n * 10) / 10;
const PG = require('../lib/primary-grade');
const grade = (pct, mins) => PG.gradeWith(pct, mins);   // the school's primary grading (lib/primary-grade.js)
const classLabel = (c) => [c.short_name || c.name, c.stream].filter(Boolean).join(' ');
const intIn = (v, lo, hi, what) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new HttpError(400, `${what} is not valid.`); return n; };

async function schoolOf(req) {
  if (ROLES[req.user.role]?.scope !== 'all') return req.user.school_id;
  const id = Number(req.query.school);
  if (!id) throw new HttpError(400, 'Choose a school first (top of the page).');
  if (!(await db('schools').where({ id }).first('id'))) throw new HttpError(404, 'School not found.');
  return id;
}

// The term asked for, or today's; its first and last day (school calendar, else January-June / July-December).
async function periodOf(req, schoolId) {
  let year; let term;
  if (req.query.year && req.query.term) { year = intIn(req.query.year, 2000, 2100, 'Year'); term = intIn(req.query.term, 1, 2, 'Term'); } else {
    const t = await teaching.helpers.termOf(schoolId, today()); year = t.year; term = t.term;
  }
  return rangeOf(schoolId, year, term);
}
async function rangeOf(schoolId, year, term) {
  const row = await db('school_terms').where({ school_id: schoolId, year, term }).first(db.raw('opens_on::text as f'), db.raw('closes_on::text as t'));
  return { year, term, from: row?.f || `${year}-${term === 1 ? '01-01' : '07-01'}`, to: row?.t || `${year}-${term === 1 ? '06-30' : '12-31'}`, fromCalendar: !!row };
}
const before = (p) => (p.term === 2 ? { year: p.year, term: 1 } : { year: p.year - 1, term: 2 });

// The classes a person may look at here: all of the school, or (a teacher) only those he/she teaches.
async function classesFor(user, schoolId) {
  const q = db('classes as c').where({ 'c.school_id': schoolId, 'c.active': true }).select('c.id', 'c.level', 'c.name', 'c.short_name', 'c.stream').orderBy('c.level').orderBy('c.stream');
  if (user.role === 'teacher') q.whereIn('c.id', db('class_subjects').where({ teacher_id: user.id, active: true }).select('class_id'));
  return q;
}

// Each pupil's marks of a term: by subject (average of the papers), the overall average (of the subject averages).
async function marksOf(schoolId, year, term, classIds) {
  if (!classIds.length) return { by: new Map(), papers: [] };
  const papers = await db('academic_exam_papers as p').join('academic_subjects as s', 's.id', 'p.subject_id').where({ 'p.school_id': schoolId, 'p.year': year, 'p.term': term })
    .whereIn('p.class_id', classIds).select('p.id', 'p.class_id', 'p.subject_id', 'p.status', 'p.title', 's.name as subject');
  const counted = papers.filter((p) => COUNTED.includes(p.status));
  const rows = counted.length ? await db('academic_exam_marks').whereIn('paper_id', counted.map((p) => p.id)).whereNotNull('percent').select('paper_id', 'student_id', 'percent') : [];
  const P = new Map(counted.map((p) => [p.id, p]));
  const by = new Map();
  for (const m of rows) {
    const p = P.get(m.paper_id);
    const st = by.get(m.student_id) || { subjects: new Map() };
    const sb = st.subjects.get(p.subject_id) || { name: p.subject, sum: 0, n: 0 };
    sb.sum += Number(m.percent); sb.n += 1; st.subjects.set(p.subject_id, sb); by.set(m.student_id, st);
  }
  for (const st of by.values()) {
    const avgs = [...st.subjects.values()].map((x) => x.sum / x.n);
    st.avg = r1(avgs.reduce((a, b) => a + b, 0) / avgs.length);
    st.weak = [...st.subjects.values()].filter((x) => x.sum / x.n < LOW).map((x) => `${x.name} ${Math.round(x.sum / x.n)}%`);
  }
  return { by, papers };
}

// Roll call of each pupil between two days: present (P or late L) out of all marks; A = absent without permission.
async function attendanceOf(schoolId, from, to, classIds) {
  if (!classIds.length) return new Map();
  const rows = await db('roll_call_marks as k').join('roll_calls as r', 'r.id', 'k.roll_call_id').where('r.school_id', schoolId).whereBetween('r.day', [from, to]).whereIn('r.class_id', classIds)
    .groupBy('k.student_id').select('k.student_id', db.raw('count(*)::int as n'), db.raw("count(*) FILTER (WHERE k.status IN ('P','L'))::int as here"), db.raw("count(*) FILTER (WHERE k.status = 'A')::int as absent"));
  return new Map(rows.map((x) => [x.student_id, { n: x.n, here: x.here, absent: x.absent, pct: x.n ? Math.round((x.here / x.n) * 100) : null }]));
}

async function pupilsOf(schoolId, classIds, q) {
  if (!classIds.length) return [];
  const x = db('students').where({ school_id: schoolId, status: 'active' }).whereIn('class_id', classIds).select('id', 'full_name', 'admission_no', 'class_id', 'sex').orderBy('full_name');
  if (q) x.whereILike('full_name', `%${String(q).trim().slice(0, 60)}%`);
  return x;
}

const avgOf = (list) => (list.length ? r1(list.reduce((a, b) => a + b, 0) / list.length) : null);
const gradesOf = (avgs, mins) => { const g = { A: 0, B: 0, C: 0, D: 0, E: 0 }; for (const a of avgs) g[grade(a, mins)] += 1; return g; };
const papersSummary = (papers) => ({ total: papers.length, counted: papers.filter((p) => COUNTED.includes(p.status)).length, released: papers.filter((p) => p.status === 'released').length,
  waiting: papers.filter((p) => p.status === 'submitted').length });

// ---------- Students to watch ----------
async function watchList(req) {
  const schoolId = await schoolOf(req);
  const p = await periodOf(req, schoolId);
  let classes = await classesFor(req.user, schoolId);
  if (req.query.class) classes = classes.filter((c) => c.id === Number(req.query.class));
  if (req.query.level) classes = classes.filter((c) => c.level === req.query.level);
  const ids = classes.map((c) => c.id);
  const b = before(p);
  const [pupils, now, prev, att] = await Promise.all([pupilsOf(schoolId, ids, req.query.q), marksOf(schoolId, p.year, p.term, ids), marksOf(schoolId, b.year, b.term, ids),
    attendanceOf(schoolId, p.from, p.to < today() ? p.to : today(), ids)]);
  // Last term's marks may be in the pupil's old class: look them up by pupil, in any class of the school.
  const prevAll = prev.by.size ? prev : await marksOf(schoolId, b.year, b.term, (await db('classes').where({ school_id: schoolId }).select('id')).map((c) => c.id));
  const C = new Map(classes.map((c) => [c.id, c]));
  // Discipline cases of the term (not dismissed): one serious or major case, or 3 or more cases.
  const cases = new Map();
  if (pupils.length) {
    for (const d of await db('discipline_cases').whereIn('student_id', pupils.map((s) => s.id)).whereNot('status', 'dismissed').whereBetween('happened_on', [p.from, p.to]).select('student_id', 'severity')) {
      const x = cases.get(d.student_id) || { n: 0, heavy: 0 }; x.n += 1; if (d.severity !== 'minor') x.heavy += 1; cases.set(d.student_id, x);
    }
  }
  const out = [];
  for (const s of pupils) {
    const m = now.by.get(s.id); const was = prevAll.by.get(s.id); const a = att.get(s.id);
    const why = [];
    if (m && m.avg < LOW) why.push({ kind: 'low', text: `Average ${m.avg}%` });
    if (m && m.weak.length >= 2) why.push({ kind: 'subjects', text: `Below ${LOW}% in ${m.weak.length} subjects: ${m.weak.join(', ')}` });
    if (m && was && was.avg - m.avg >= FALL) why.push({ kind: 'fall', text: `Fell from ${was.avg}% to ${m.avg}%` });
    if (a && a.n >= 5 && a.pct < ATTEND) why.push({ kind: 'attendance', text: `Present at ${a.pct}% of roll calls (${a.here} of ${a.n})` });
    if (a && a.absent >= ABSENT) why.push({ kind: 'absent', text: `Absent ${a.absent} times without permission` });
    const dc = cases.get(s.id);
    if (dc && (dc.heavy || dc.n >= CASES)) why.push({ kind: 'discipline', text: `${dc.n} discipline case${dc.n > 1 ? 's' : ''}${dc.heavy ? ` (${dc.heavy} serious)` : ''}` });
    if (!why.length) continue;
    const c = C.get(s.class_id);
    out.push({ id: s.id, name: s.full_name, admissionNo: s.admission_no, sex: s.sex, classId: s.class_id, class: classLabel(c), level: c.level,
      avg: m?.avg ?? null, before: was?.avg ?? null, attendance: a?.pct ?? null, absent: a?.absent ?? 0, why, weight: why.length + (m && m.avg < LOW ? 1 : 0) });
  }
  out.sort((x, y) => y.weight - x.weight || (x.avg ?? 101) - (y.avg ?? 101) || x.name.localeCompare(y.name));
  // Pupils who already have an open support plan.
  if (out.length) {
    const open = new Map((await db('support_plans').where({ status: 'open' }).whereIn('student_id', out.map((s) => s.id)).select('id', 'student_id')).map((r) => [r.student_id, r.id]));
    for (const s of out) s.planId = open.get(s.id) || null;
  }
  return { p, classes, out, papers: papersSummary(now.papers), pupils: pupils.length };
}

router.get('/watch', requirePage('watch'), async (req, res) => {
  const { p, classes, out, papers, pupils } = await watchList(req);
  const count = (k) => out.filter((s) => s.why.some((w) => w.kind === k)).length;
  res.json({ period: p, rules: { low: LOW, fall: FALL, attendance: ATTEND, absent: ABSENT, cases: CASES }, papers, pupils,
    classes: classes.map((c) => ({ id: c.id, level: c.level, label: classLabel(c) })), levels: [...new Set(classes.map((c) => c.level))].map((l) => ({ key: l, name: levelOf(l)?.name || l })),
    counts: { all: out.length, low: count('low'), subjects: count('subjects'), fall: count('fall'), attendance: count('attendance'), absent: count('absent'), discipline: count('discipline') },
    students: out.slice(0, 1000), mineOnly: req.user.role === 'teacher' });
});

router.get('/watch/export.xlsx', requirePage('watch'), async (req, res) => {
  const { p, out } = await watchList(req);
  await sendExcel(res, `musabe-students-to-watch-${p.year}-term${p.term}`, [{ name: 'Students to watch', title: `Students to watch, term ${p.term} ${p.year}`, columns: [
    { header: 'Student', key: 'name', width: 30 }, { header: 'Adm. no', key: 'admissionNo', width: 12 }, { header: 'Class', key: 'class', width: 14 },
    { header: 'Average %', key: 'avg', type: 'mark', width: 11 }, { header: 'Term before %', key: 'before', type: 'mark', width: 12 }, { header: 'Attendance %', key: 'attendance', type: 'int', width: 12 },
    { header: 'Absent (no permission)', key: 'absent', type: 'int', width: 12 }, { header: 'Why', key: 'why', width: 70 }],
  rows: out.map((s) => ({ ...s, why: s.why.map((w) => w.text).join('; ') })) }]);
});

// ---------- Class progress ----------
async function coverageByClass(classIds) {
  if (!classIds.length) return new Map();
  const pairs = await db('class_subjects as cs').join('classes as c', 'c.id', 'cs.class_id').join('academic_subjects as s', 's.id', 'cs.subject_id').leftJoin('users as u', 'u.id', 'cs.teacher_id')
    .whereIn('cs.class_id', classIds).where('cs.active', true)
    .select('cs.class_id', 'cs.subject_id', 'c.level', 's.name as subject', 's.syllabus_ref', 's.syllabus_parts', 'u.full_name as teacher');
  const cov = await teaching.helpers.coverageOf(pairs);
  const out = new Map();
  for (const x of pairs) {
    const c = cov.get(`${x.class_id}:${x.subject_id}`) || { total: 0, done: 0 };
    const o = out.get(x.class_id) || { total: 0, done: 0, subjects: [] };
    o.total += c.total; o.done += c.done; o.subjects.push({ subjectId: x.subject_id, subject: x.subject, teacher: x.teacher, topics: c.total, done: c.done, pct: c.total ? Math.round((c.done / c.total) * 100) : null });
    out.set(x.class_id, o);
  }
  return out;
}

router.get('/classes', requirePage('classes'), async (req, res) => {
  const schoolId = await schoolOf(req); const mins = await PG.minsOf(schoolId);
  const p = await periodOf(req, schoolId);
  const classes = await classesFor(req.user, schoolId);
  const ids = classes.map((c) => c.id);
  const [pupils, marks, att, cov] = await Promise.all([pupilsOf(schoolId, ids), marksOf(schoolId, p.year, p.term, ids), attendanceOf(schoolId, p.from, p.to < today() ? p.to : today(), ids), coverageByClass(ids)]);
  const rows = classes.map((c) => {
    const kids = pupils.filter((s) => s.class_id === c.id);
    const avgs = kids.map((s) => marks.by.get(s.id)?.avg).filter((a) => a != null);
    const at = kids.map((s) => att.get(s.id)).filter(Boolean);
    const n = at.reduce((a, x) => a + x.n, 0); const here = at.reduce((a, x) => a + x.here, 0);
    const cv = cov.get(c.id);
    const papers = marks.papers.filter((x) => x.class_id === c.id);
    return { id: c.id, level: c.level, levelName: levelOf(c.level)?.name || c.level, label: classLabel(c), pupils: kids.length, withMarks: avgs.length, avg: avgOf(avgs), grades: gradesOf(avgs, mins),
      weak: avgs.filter((a) => a < LOW).length, attendance: n ? Math.round((here / n) * 100) : null, coverage: cv?.total ? Math.round((cv.done / cv.total) * 100) : null, papers: papersSummary(papers) };
  });
  res.json({ period: p, classes: rows, totals: { pupils: pupils.length, avg: avgOf(rows.filter((r) => r.avg != null).flatMap((r) => Array(r.withMarks).fill(r.avg))), papers: papersSummary(marks.papers) } });
});

router.get('/classes/:id', requirePage('classes'), async (req, res) => {
  const schoolId = await schoolOf(req); const mins = await PG.minsOf(schoolId);
  const p = await periodOf(req, schoolId);
  const c = (await classesFor(req.user, schoolId)).find((x) => x.id === Number(req.params.id));
  if (!c) throw new HttpError(404, 'Class not found.');
  const b = before(p);
  const [pupils, marks, prev, att, cov] = await Promise.all([pupilsOf(schoolId, [c.id]), marksOf(schoolId, p.year, p.term, [c.id]), marksOf(schoolId, b.year, b.term, (await db('classes').where({ school_id: schoolId }).select('id')).map((x) => x.id)),
    attendanceOf(schoolId, p.from, p.to < today() ? p.to : today(), [c.id]), coverageByClass([c.id])]);
  const ranked = pupils.map((s) => { const m = marks.by.get(s.id); const a = att.get(s.id); const w = prev.by.get(s.id);
    return { id: s.id, name: s.full_name, admissionNo: s.admission_no, sex: s.sex, avg: m?.avg ?? null, grade: m ? grade(m.avg, mins) : null, before: w?.avg ?? null, weak: m?.weak || [],
      subjects: m ? Object.fromEntries([...m.subjects.entries()].map(([k, x]) => [k, r1(x.sum / x.n)])) : {}, attendance: a?.pct ?? null, absent: a?.absent ?? 0 }; })
    .sort((x, y) => (y.avg ?? -1) - (x.avg ?? -1) || x.name.localeCompare(y.name));
  let pos = 0; let last = null;
  ranked.forEach((r, i) => { if (r.avg == null) return; if (r.avg !== last) { pos = i + 1; last = r.avg; } r.position = pos; });
  const subjectIds = new Set([...(cov.get(c.id)?.subjects || []).map((x) => x.subjectId), ...marks.papers.map((x) => x.subject_id)]);
  const subjects = [...subjectIds].map((sid) => {
    const cv = (cov.get(c.id)?.subjects || []).find((x) => x.subjectId === sid);
    const vals = ranked.map((r) => r.subjects[sid]).filter((v) => v != null);
    const papers = marks.papers.filter((x) => x.subject_id === sid);
    return { id: sid, name: cv?.subject || papers[0]?.subject || '', teacher: cv?.teacher || null, avg: avgOf(vals), grades: gradesOf(vals, mins), weak: vals.filter((v) => v < LOW).length,
      topics: cv?.topics ?? null, topicsDone: cv?.done ?? null, coverage: cv?.pct ?? null, papers: papersSummary(papers) };
  }).sort((x, y) => x.name.localeCompare(y.name));
  res.json({ period: p, class: { id: c.id, label: classLabel(c), level: c.level, levelName: levelOf(c.level)?.name || c.level }, subjects, pupils: ranked, withMarks: ranked.filter((r) => r.avg != null).length });
});

router.get('/classes/:id/export.xlsx', requirePage('classes'), async (req, res) => {
  const schoolId = await schoolOf(req); const mins = await PG.minsOf(schoolId);
  const c = (await classesFor(req.user, schoolId)).find((x) => x.id === Number(req.params.id));
  if (!c) throw new HttpError(404, 'Class not found.');
  const p = await periodOf(req, schoolId);
  const [pupils, marks, att] = await Promise.all([pupilsOf(schoolId, [c.id]), marksOf(schoolId, p.year, p.term, [c.id]), attendanceOf(schoolId, p.from, p.to, [c.id])]);
  const subj = [...new Map(marks.papers.map((x) => [x.subject_id, x.subject])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const rows = pupils.map((s) => { const m = marks.by.get(s.id); const a = att.get(s.id); const o = { name: s.full_name, adm: s.admission_no, avg: m?.avg ?? null, grade: m ? grade(m.avg, mins) : '', att: a?.pct ?? null };
    for (const [k] of subj) { const x = m?.subjects.get(k); o[`s${k}`] = x ? r1(x.sum / x.n) : null; } return o; }).sort((x, y) => (y.avg ?? -1) - (x.avg ?? -1));
  await sendExcel(res, `musabe-class-progress-${classLabel(c).replace(/\s+/g, '-')}-${p.year}-term${p.term}`, [{ name: 'Class progress', title: `${classLabel(c)}: term ${p.term} ${p.year}`, columns: [
    { header: 'Student', key: 'name', width: 30 }, { header: 'Adm. no', key: 'adm', width: 12 }, ...subj.map(([k, n]) => ({ header: n, key: `s${k}`, type: 'mark', width: 10 })),
    { header: 'Average %', key: 'avg', type: 'mark', width: 10 }, { header: 'Grade', key: 'grade', width: 7 }, { header: 'Attendance %', key: 'att', type: 'int', width: 11 }], rows }]);
});

// ---------- Year progress ----------
router.get('/year', requirePage('year'), async (req, res) => {
  const schoolId = await schoolOf(req); const mins = await PG.minsOf(schoolId);
  const now = await teaching.helpers.termOf(schoolId, today());
  const year = req.query.year ? intIn(req.query.year, 2000, 2100, 'Year') : now.year;
  const classes = await db('classes').where({ school_id: schoolId, active: true }).select('id', 'level', 'name', 'short_name', 'stream');
  const ids = classes.map((c) => c.id);
  const pupils = await pupilsOf(schoolId, ids);
  const t = today();
  const terms = [];
  for (const term of [1, 2]) {
    const r = await rangeOf(schoolId, year, term);
    const started = r.from <= t;
    const [marks, att, cards] = await Promise.all([marksOf(schoolId, year, term, ids), started ? attendanceOf(schoolId, r.from, r.to < t ? r.to : t, ids) : new Map(),
      db('academic_primary_report_cards').where({ school_id: schoolId, year, term }).select(db.raw("count(*) FILTER (WHERE status = 'released')::int as released"), db.raw('count(*)::int as made')).first()]);
    const avgs = pupils.map((s) => marks.by.get(s.id)?.avg).filter((a) => a != null);
    const at = [...att.values()]; const n = at.reduce((a, x) => a + x.n, 0); const here = at.reduce((a, x) => a + x.here, 0);
    const levels = [...new Set(classes.map((c) => c.level))].sort().map((lv) => {
      const kids = pupils.filter((s) => classes.find((c) => c.id === s.class_id)?.level === lv);
      const la = kids.map((s) => marks.by.get(s.id)?.avg).filter((a) => a != null);
      const lt = kids.map((s) => att.get(s.id)).filter(Boolean); const ln = lt.reduce((a, x) => a + x.n, 0);
      return { level: lv, name: levelOf(lv)?.name || lv, pupils: kids.length, avg: avgOf(la), weak: la.filter((a) => a < LOW).length, attendance: ln ? Math.round((lt.reduce((a, x) => a + x.here, 0) / ln) * 100) : null };
    });
    terms.push({ term, from: r.from, to: r.to, fromCalendar: r.fromCalendar, started, over: r.to < t, papers: papersSummary(marks.papers), avg: avgOf(avgs), grades: gradesOf(avgs, mins), withMarks: avgs.length,
      weak: avgs.filter((a) => a < LOW).length, attendance: n ? Math.round((here / n) * 100) : null, absent: at.reduce((a, x) => a + x.absent, 0), cards: { made: cards.made, released: cards.released }, levels });
  }
  // Attendance month by month (the whole year).
  const months = ids.length ? await db('roll_call_marks as k').join('roll_calls as r', 'r.id', 'k.roll_call_id').where('r.school_id', schoolId).whereRaw('extract(year from r.day) = ?', [year])
    .groupByRaw('extract(month from r.day)').select(db.raw('extract(month from r.day)::int as m'), db.raw('count(*)::int as n'), db.raw("count(*) FILTER (WHERE k.status IN ('P','L'))::int as here")).orderBy('m') : [];
  const cov = await coverageByClass(ids);
  const ct = [...cov.values()].reduce((a, x) => a + x.total, 0); const cd = [...cov.values()].reduce((a, x) => a + x.done, 0);
  const sy = await db('academic_years').where({ school_id: schoolId, year }).first();
  res.json({ year, schoolYear: sy ? { status: sy.status } : null, now: { year: now.year, term: now.term }, pupils: pupils.length, classes: classes.length, terms,
    months: months.map((m) => ({ month: m.m, pct: m.n ? Math.round((m.here / m.n) * 100) : null, n: m.n })), coverage: ct ? Math.round((cd / ct) * 100) : null, topics: ct, topicsDone: cd });
});

module.exports = router;
