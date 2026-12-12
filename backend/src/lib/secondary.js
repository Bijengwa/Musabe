// Secondary report cards (2026-12-08): the sums. See migration 082 and routes/secondary-cards.js.
// NECTA CSEE scheme by default; each school keeps its own copy (secondary_grade_scales) to change when NECTA does.
const db = require('../db');

const DEFAULT = {
  grades: [
    { grade: 'A', min: 75, points: 1, remark: 'Excellent' },
    { grade: 'B', min: 65, points: 2, remark: 'Very good' },
    { grade: 'C', min: 45, points: 3, remark: 'Good' },
    { grade: 'D', min: 30, points: 4, remark: 'Satisfactory' },
    { grade: 'F', min: 0, points: 5, remark: 'Fail' },
  ],
  divisions: [{ division: 'I', max: 17 }, { division: 'II', max: 21 }, { division: 'III', max: 25 }, { division: 'IV', max: 33 }, { division: '0', max: 35 }],
  bestOf: 7,
};
const LEVELS = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'];

async function scaleOf(schoolId, trx = db) {
  const s = await trx('secondary_grade_scales').where({ school_id: schoolId }).first();
  return s ? { grades: s.grades, divisions: s.divisions, bestOf: s.best_of } : DEFAULT;
}

// Check a scale sent from the form: grades from the highest; the last starts at 0; divisions in order of points.
function checkScale(b) {
  const grades = Array.isArray(b?.grades) ? b.grades : [];
  const divisions = Array.isArray(b?.divisions) ? b.divisions : [];
  const bestOf = Number(b?.bestOf);
  const bad = (m) => { const e = new Error(m); e.status = 400; throw e; };
  if (grades.length < 2 || grades.length > 12) bad('Write from 2 to 12 grades.');
  if (divisions.length < 1 || divisions.length > 8) bad('Write from 1 to 8 divisions.');
  if (!Number.isInteger(bestOf) || bestOf < 1 || bestOf > 15) bad('Subjects that count: from 1 to 15.');
  const g = grades.map((x) => ({ grade: String(x.grade || '').trim().toUpperCase().slice(0, 2), min: Number(x.min), points: Number(x.points), remark: String(x.remark || '').trim().slice(0, 30) }));
  g.forEach((x, i) => {
    if (!x.grade) bad('Every grade needs a letter.');
    if (!Number.isFinite(x.min) || x.min < 0 || x.min > 100) bad(`Grade ${x.grade}: the lowest mark is from 0 to 100.`);
    if (!Number.isInteger(x.points) || x.points < 0 || x.points > 20) bad(`Grade ${x.grade}: points are a whole number from 0 to 20.`);
    if (i && x.min >= g[i - 1].min) bad('Write the grades from the highest to the lowest mark.');
  });
  if (g[g.length - 1].min !== 0) bad('The lowest grade must start at 0.');
  if (new Set(g.map((x) => x.grade)).size !== g.length) bad('Each grade letter once only.');
  const d = divisions.map((x) => ({ division: String(x.division || '').trim().toUpperCase().slice(0, 4), max: Number(x.max) }));
  d.forEach((x, i) => {
    if (!x.division) bad('Every division needs a name.');
    if (!Number.isInteger(x.max) || x.max < 0 || x.max > 300) bad(`Division ${x.division}: the highest points is a whole number.`);
    if (i && x.max <= d[i - 1].max) bad('Write the divisions from the best (fewest points) to the last.');
  });
  return { grades: g, divisions: d, bestOf };
}

const round = (n, p = 2) => Math.round(n * 10 ** p) / 10 ** p;
const gradeOf = (pct, scale) => scale.grades.find((g) => pct >= g.min) || scale.grades[scale.grades.length - 1];
// Points of the best subjects and the division. Too few subjects: no division (incomplete).
function divisionOf(subjects, scale) {
  if (subjects.length < scale.bestOf) return { points: null, division: null };
  const points = subjects.map((s) => s.points).sort((a, b) => a - b).slice(0, scale.bestOf).reduce((a, b) => a + b, 0);
  const d = scale.divisions.find((x) => points <= x.max) || scale.divisions[scale.divisions.length - 1];
  return { points, division: d.division };
}
// Positions (1, 2, 2, 4 ...) by a value, highest first.
function rank(items, value) {
  const sorted = [...items].sort((a, b) => value(b) - value(a));
  const pos = new Map();
  sorted.forEach((x, i) => pos.set(x, i && value(x) === value(sorted[i - 1]) ? pos.get(sorted[i - 1]) : i + 1));
  return pos;
}

// The days of a term: the school calendar, else January-June / July-December.
async function termRange(schoolId, year, term, trx = db) {
  const t = await trx('school_terms').where({ school_id: schoolId, year, term }).first(db.raw('opens_on::text as f'), db.raw('closes_on::text as t'));
  return { from: t?.f || `${year}-${term === 1 ? '01-01' : '07-01'}`, to: t?.t || `${year}-${term === 1 ? '06-30' : '12-31'}` };
}

// Work out the cards of a whole form (all its streams) from the released papers of the term.
async function build({ schoolId, level, year, term }, trx = db) {
  const scale = await scaleOf(schoolId, trx);
  const classes = await trx('classes').where({ school_id: schoolId, level, active: true }).select('id', 'name', 'short_name', 'stream');
  if (!classes.length) return { scale, classes, cards: [], papers: [] };
  const classIds = classes.map((c) => c.id);
  const papers = await trx('academic_exam_papers as p').join('academic_subjects as s', 's.id', 'p.subject_id').leftJoin('academic_subjects as ps', 'ps.id', 's.parent_id')
    .where({ 'p.school_id': schoolId, 'p.year': year, 'p.term': term, 'p.status': 'released' }).whereIn('p.class_id', classIds)
    .where((w) => w.whereNull('s.parent_id').orWhere('ps.on_report', true)).where((w) => w.whereNotNull('s.parent_id').orWhere('s.on_report', true))
    .select('p.id', 'p.class_id', 'p.title', db.raw('coalesce(s.parent_id, s.id) as subject_id'), db.raw('coalesce(ps.name, s.name) as subject'), db.raw('coalesce(ps.code, s.code) as code'), db.raw('coalesce(ps.sn, s.sn) as sn'));
  if (!papers.length) return { scale, classes, cards: [], papers };
  const marks = await trx('academic_exam_marks').whereIn('paper_id', papers.map((p) => p.id)).whereNotNull('percent').select('paper_id', 'student_id', 'percent');
  const students = await trx('students').whereIn('class_id', classIds).where({ school_id: schoolId, status: 'active' }).select('id', 'class_id');
  const teachers = await trx('class_subjects as cs').join('users as u', 'u.id', 'cs.teacher_id').whereIn('cs.class_id', classIds).where('cs.active', true)
    .select('cs.class_id', 'cs.subject_id', 'u.full_name');
  const P = new Map(papers.map((p) => [p.id, p]));
  const by = new Map();   // student -> subject -> { sum, n, papers }
  for (const m of marks) {
    const p = P.get(m.paper_id);
    const s = by.get(m.student_id) || new Map();
    const x = s.get(p.subject_id) || { sum: 0, n: 0, papers: [] };
    x.sum += Number(m.percent); x.n += 1; x.papers.push({ title: p.title, percent: Number(m.percent) });
    s.set(p.subject_id, x); by.set(m.student_id, s);
  }
  const subjectInfo = new Map(papers.map((p) => [p.subject_id, p]));
  const { from, to } = await termRange(schoolId, year, term, trx);
  const att = await trx('roll_call_marks as m').join('roll_calls as r', 'r.id', 'm.roll_call_id').whereIn('m.student_id', students.map((s) => s.id))
    .where('r.session', 'morning').whereBetween('r.day', [from, to]).groupBy('m.student_id')
    .select('m.student_id', db.raw("count(*) as open"), db.raw("count(*) filter (where m.status in ('P','L')) as present"));
  const A = new Map(att.map((a) => [a.student_id, a]));

  const cards = [];
  for (const st of students) {
    const subj = by.get(st.id);
    if (!subj) continue;
    const subjects = [...subj].map(([subjectId, x]) => {
      const info = subjectInfo.get(subjectId);
      const percent = round(x.sum / x.n, 1);
      const g = gradeOf(percent, scale);
      return { subjectId, subject: info.subject, code: info.code || '', sn: info.sn ?? 999, percent, grade: g.grade, points: g.points, remark: g.remark, papers: x.papers,
        teacher: teachers.find((t) => t.class_id === st.class_id && t.subject_id === subjectId)?.full_name || '' };
    }).sort((a, b) => a.sn - b.sn || a.subject.localeCompare(b.subject));
    const average = round(subjects.reduce((a, s) => a + s.percent, 0) / subjects.length, 2);
    const { points, division } = divisionOf(subjects, scale);
    const a = A.get(st.id);
    cards.push({ studentId: st.id, classId: st.class_id, subjects, average, grade: gradeOf(average, scale).grade, points, division,
      daysOpen: a ? Number(a.open) : null, daysPresent: a ? Number(a.present) : null });
  }
  // Positions: in the stream and in the whole form; in each subject within the stream.
  const formPos = rank(cards, (c) => c.average);
  for (const c of cards) { c.formPosition = formPos.get(c); c.formOutOf = cards.length; }
  for (const cls of classes) {
    const mine = cards.filter((c) => c.classId === cls.id);
    const pos = rank(mine, (c) => c.average);
    for (const c of mine) { c.position = pos.get(c); c.outOf = mine.length; }
    for (const subjectId of new Set(mine.flatMap((c) => c.subjects.map((s) => s.subjectId)))) {
      const rows = mine.map((c) => c.subjects.find((s) => s.subjectId === subjectId)).filter(Boolean);
      const sp = rank(rows, (s) => s.percent);
      for (const s of rows) { s.position = sp.get(s); s.outOf = rows.length; }
    }
  }
  for (const c of cards) for (const s of c.subjects) delete s.sn;
  return { scale, classes, cards, papers };
}

module.exports = { DEFAULT, LEVELS, scaleOf, checkScale, gradeOf, divisionOf, rank, termRange, build };
