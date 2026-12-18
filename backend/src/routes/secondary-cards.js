// Secondary report cards (2026-12-08), Form One to Form Four. See migration 082 and lib/secondary.js.
// - The Academic Master makes the cards of a whole form (all its streams) for a term, from the released exam papers:
//   each subject is the average of its released papers. Grade, points, division (best 7), positions, attendance.
//   Made again as often as needed while not released (the remarks stay).
// - Remarks: the Academic Master writes the class teacher's remark, the Head Master his/her own.
// - The Head Master approves and releases the cards of the form: the parents are told in the parents app. A released
//   card is never changed or deleted.
// - The grading (secondary_grade_scales) starts as the NECTA CSEE scheme; the Academic or Head Master can change it.
// - Print: one card per A4 page, a whole stream or one student.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES } = require('../auth/roles');
const S = require('../lib/secondary');

const router = express.Router();
router.use(requireAuth);

const MAKERS = ['acad'];
const APPROVERS = ['head'];
const VIEWERS = ['acad', 'head', 'second', 'disc', 'sadmin', 'super', 'director', 'adirector', 'manager'];
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const intOf = (v, what, min = 1, max = 2147483647) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${what} is not valid.`); return n; };
const classLabel = (c) => [c.short_name || c.name, c.stream].filter(Boolean).join(' ');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dmy = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' }) : '');
const FORM = { F1: 'FORM ONE', F2: 'FORM TWO', F3: 'FORM THREE', F4: 'FORM FOUR', F5: 'FORM FIVE', F6: 'FORM SIX' };

const view = (req, res, next) => (VIEWERS.includes(req.user.role) ? next() : next(new HttpError(403, 'Secondary report cards are for the Academic Master, the Head Master and the school leaders.')));
async function schoolOf(req, wanted) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(wanted);
  if (!id) throw new HttpError(400, 'Choose a school first (top of the page).');
  if (!(await db('schools').where({ id }).first('id'))) throw new HttpError(404, 'School not found.');
  return id;
}
const termOf = (b) => ({ year: intOf(b.year, 'Year', 2000, 2100), term: intOf(b.term, 'Term', 1, 2) });
const levelOf = (v) => { const l = String(v || ''); if (!S.LEVELS.includes(l)) throw new HttpError(400, 'Choose a form (Form One to Form Four).'); return l; };

// ---------- Grading ----------
router.get('/scale', requirePage('academics'), view, async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  res.json({ ...(await S.scaleOf(schoolId)), canEdit: [...MAKERS, ...APPROVERS].includes(req.user.role) });
});
router.put('/scale', requirePage('academics'), view, async (req, res) => {
  if (![...MAKERS, ...APPROVERS].includes(req.user.role)) throw new HttpError(403, 'The Academic Master or the Head Master changes the grading.');
  const schoolId = await schoolOf(req, req.body.schoolId);
  let s;
  try { s = S.checkScale(req.body); } catch (e) { throw new HttpError(400, e.message); }
  await db('secondary_grade_scales').insert({ school_id: schoolId, grades: JSON.stringify(s.grades), divisions: JSON.stringify(s.divisions), best_of: s.bestOf, updated_by: req.user.id, updated_at: db.fn.now() })
    .onConflict('school_id').merge();
  await audit(req, 'seccard.scale', `Secondary grading changed: ${s.grades.map((g) => `${g.grade} from ${g.min}`).join(', ')}; best ${s.bestOf} subjects`, { schoolId });
  res.json({ ok: true });
});

// ---------- The forms and their cards ----------
router.get('/meta', requirePage('academics'), view, async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const classes = await db('classes').where({ school_id: schoolId, active: true }).whereIn('level', S.LEVELS).orderBy('level').orderBy('stream').select('id', 'level', 'name', 'short_name', 'stream');
  const levels = [...new Set(classes.map((c) => c.level))].map((l) => ({ level: l, label: FORM[l], classes: classes.filter((c) => c.level === l).map((c) => ({ id: c.id, label: classLabel(c) })) }));
  res.json({ levels, canMake: MAKERS.includes(req.user.role), canRelease: APPROVERS.includes(req.user.role) });
});

const cardBase = () => db('secondary_report_cards as r').join('students as s', 's.id', 'r.student_id').join('classes as c', 'c.id', 'r.class_id')
  .leftJoin('users as k', 'k.id', 'r.checked_by').leftJoin('users as a', 'a.id', 'r.released_by')
  .select('r.*', 's.full_name', 's.admission_no', 's.sex', 'c.level', 'c.name', 'c.short_name', 'c.stream', 'k.full_name as checker', 'a.full_name as approver');
const cardOut = (r) => ({ id: r.id, studentId: r.student_id, student: r.full_name, admissionNo: r.admission_no, sex: r.sex, classId: r.class_id, className: classLabel(r), form: FORM[r.level] || r.level,
  year: r.year, term: r.term, subjects: r.subjects, average: Number(r.average), grade: r.grade, points: r.points, division: r.division, subjectsCount: r.subjects_count,
  position: r.position, outOf: r.out_of, formPosition: r.form_position, formOutOf: r.form_out_of, daysPresent: r.days_present, daysOpen: r.days_open,
  teacherRemark: r.teacher_remark || '', headRemark: r.head_remark || '', status: r.status, checkedBy: r.checker, checkedAt: r.checked_at, approvedBy: r.approver, releasedAt: r.released_at, scale: r.scale });

// GET /?school&level&year&term — the cards of a form, with a summary (divisions, grades by subject).
router.get('/', requirePage('academics'), view, async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const level = levelOf(req.query.level);
  const { year, term } = termOf(req.query);
  const rows = await cardBase().where({ 'r.school_id': schoolId, 'c.level': level, 'r.year': year, 'r.term': term }).orderBy('r.form_position').orderBy('s.full_name');
  const cards = rows.map(cardOut);
  const divisions = {}; for (const c of cards) { const k = c.division ?? 'Incomplete'; divisions[k] = (divisions[k] || 0) + 1; }
  const released = await db('academic_exam_papers as p').join('classes as c', 'c.id', 'p.class_id').where({ 'p.school_id': schoolId, 'c.level': level, 'p.year': year, 'p.term': term })
    .select('p.status').count('* as n').groupBy('p.status');
  res.json({ cards, divisions, papers: Object.fromEntries(released.map((x) => [x.status, Number(x.n)])),
    status: !cards.length ? 'none' : cards.every((c) => c.status === 'released') ? 'released' : cards.some((c) => c.status === 'released') ? 'part' : 'ready' });
});

// POST /generate { schoolId, level, year, term } — the Academic Master makes (or makes again) the cards of a form.
router.post('/generate', requirePage('academics'), view, async (req, res) => {
  if (!MAKERS.includes(req.user.role)) throw new HttpError(403, 'The Academic Master makes and checks the report cards.');
  const schoolId = await schoolOf(req, req.body.schoolId);
  const level = levelOf(req.body.level);
  const { year, term } = termOf(req.body);
  const out = await db.transaction(async (trx) => {
    const { scale, cards, papers } = await S.build({ schoolId, level, year, term }, trx);
    if (!papers.length) throw new HttpError(409, `No released exam papers for ${FORM[level]}, term ${term} ${year}. The Head Master releases the results first.`);
    if (!cards.length) throw new HttpError(409, 'No marks for the students of this form.');
    const released = new Set(await trx('secondary_report_cards').where({ year, term, status: 'released' }).whereIn('student_id', cards.map((c) => c.studentId)).pluck('student_id'));
    if (released.size) throw new HttpError(409, `${released.size} card(s) of this form were released already: they cannot be made again.`);
    for (const c of cards) {
      const row = { school_id: schoolId, class_id: c.classId, student_id: c.studentId, year, term, subjects: JSON.stringify(c.subjects), average: c.average, subjects_count: c.subjects.length,
        points: c.points, division: c.division, grade: c.grade, position: c.position, out_of: c.outOf, form_position: c.formPosition, form_out_of: c.formOutOf,
        days_present: c.daysPresent, days_open: c.daysOpen, scale: JSON.stringify(scale), status: 'ready', checked_by: req.user.id, checked_at: trx.fn.now(), updated_at: trx.fn.now() };
      await trx('secondary_report_cards').insert(row).onConflict(['student_id', 'year', 'term'])
        .merge(['school_id', 'class_id', 'subjects', 'average', 'subjects_count', 'points', 'division', 'grade', 'position', 'out_of', 'form_position', 'form_out_of', 'days_present', 'days_open', 'scale', 'checked_by', 'checked_at', 'updated_at']);
    }
    await audit(req, 'seccard.generate', `Secondary report cards made for ${FORM[level]}, term ${term} ${year}: ${cards.length} students`, { schoolId, detail: { level, year, term } }, trx);
    return cards.length;
  });
  res.json({ ok: true, cards: out });
});

// PUT /:id/remarks { teacherRemark } (Academic Master) or { headRemark } (Head Master), while not released.
router.put('/:id/remarks', requirePage('academics'), view, async (req, res) => {
  const c = await db('secondary_report_cards').where({ id: intOf(req.params.id, 'Report card') }).first();
  if (!c || (!allSchools(req.user) && c.school_id !== req.user.school_id)) throw new HttpError(404, 'Report card not found.');
  if (c.status === 'released') throw new HttpError(409, 'This card was released: it cannot be changed.');
  const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 400);
  const row = {};
  if (MAKERS.includes(req.user.role) && req.body.teacherRemark !== undefined) row.teacher_remark = clean(req.body.teacherRemark) || null;
  if (APPROVERS.includes(req.user.role) && req.body.headRemark !== undefined) row.head_remark = clean(req.body.headRemark) || null;
  if (!Object.keys(row).length) throw new HttpError(403, 'The Academic Master writes the class teacher\'s remark; the Head Master his or her own.');
  await db('secondary_report_cards').where({ id: c.id }).update({ ...row, updated_at: db.fn.now() });
  res.json({ ok: true });
});

// POST /release { schoolId, level, year, term } — the Head Master approves and releases the cards of a form.
router.post('/release', requirePage('academics'), view, async (req, res) => {
  if (!APPROVERS.includes(req.user.role)) throw new HttpError(403, 'Only the Head Master approves and releases report cards.');
  const schoolId = await schoolOf(req, req.body.schoolId);
  const level = levelOf(req.body.level);
  const { year, term } = termOf(req.body);
  const n = await db.transaction(async (trx) => {
    const cards = await trx('secondary_report_cards as r').join('classes as c', 'c.id', 'r.class_id').where({ 'r.school_id': schoolId, 'c.level': level, 'r.year': year, 'r.term': term, 'r.status': 'ready' })
      .select('r.id', 'r.student_id', 'r.division', 'r.average');
    if (!cards.length) throw new HttpError(409, 'No report cards ready for this form. The Academic Master makes them first.');
    await trx('secondary_report_cards').whereIn('id', cards.map((c) => c.id)).update({ status: 'released', released_by: req.user.id, released_at: trx.fn.now(), updated_at: trx.fn.now() });
    await trx.batchInsert('parent_notices', cards.map((c) => ({ student_id: c.student_id, school_id: schoolId, kind: 'report', title: `Report card: term ${term} ${year}`,
      body: `The term ${term} ${year} report card is out: average ${Number(c.average).toFixed(1)}%${c.division ? `, division ${c.division}` : ''}. See it in the parents app or collect it at the school.`, ref: `SRC${c.id}` })), 500);
    if (cards.length) require('../lib/parents').pulse(schoolId, trx);
    await audit(req, 'seccard.release', `Secondary report cards released: ${FORM[level]}, term ${term} ${year}, ${cards.length} students`, { schoolId, detail: { level, year, term } }, trx);
    return cards.length;
  });
  res.json({ ok: true, released: n });
});

// ---------- Print ----------
// GET /print.html?school&level&year&term[&class][&id] — one card per page.
router.get('/print.html', requirePage('academics'), view, async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const q = cardBase().where('r.school_id', schoolId);
  if (req.query.id) q.where('r.id', intOf(req.query.id, 'Report card'));
  else {
    const { year, term } = termOf(req.query);
    q.where({ 'c.level': levelOf(req.query.level), 'r.year': year, 'r.term': term });
    if (req.query.class) q.where('r.class_id', intOf(req.query.class, 'Class'));
  }
  const rows = await q.orderBy('c.stream').orderBy('r.position').orderBy('s.full_name');
  if (!rows.length) throw new HttpError(404, 'No report card to print.');
  const school = await db('schools').where({ id: schoolId }).first('name', 'receipt_title', 'receipt_contact');
  const { year, term } = rows[0];
  const next = await db('school_terms').where({ school_id: schoolId }).where((w) => w.where({ year, term: term + 1 }).orWhere({ year: year + 1, term: 1 })).orderBy('year').orderBy('term').first('opens_on');
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").set('X-Content-Type-Options', 'nosniff').type('html')
    .send(printHtml(rows.map(cardOut), school, next?.opens_on));
});

function printHtml(cards, school, nextOpens) {
  const one = (c) => {
    const scale = c.scale || S.DEFAULT;
    const subj = c.subjects.map((s, i) => `<tr><td class="n">${i + 1}</td><td>${esc(s.subject)}${s.code ? ` <span class="code">${esc(s.code)}</span>` : ''}</td><td class="c">${Number(s.percent).toFixed(1)}</td><td class="c"><b>${esc(s.grade)}</b></td><td class="c">${s.points}</td>
      <td class="c">${s.position ? `${s.position}/${s.outOf}` : ''}</td><td>${esc(s.remark)}</td><td class="t">${esc(s.teacher)}</td></tr>`).join('');
    const key = scale.grades.map((g, i) => { const up = i ? scale.grades[i - 1].min : null; return `${esc(g.grade)} ${i === 0 ? `${g.min}–100` : g.min === 0 ? `below ${up}` : `${g.min}–${up - 1}`}`; }).join(' · ');
    const divKey = scale.divisions.map((d, i) => `${esc(d.division)}: ${i ? scale.divisions[i - 1].max + 1 : scale.bestOf}–${d.max}`).join(' · ');
    return `<section class="card">
<header><h1>${esc(school?.receipt_title || school?.name)}</h1><div class="contact">${esc(school?.receipt_contact || '').replace(/\n/g, '<br>')}</div><h2>STUDENT'S PROGRESS REPORT</h2><div class="sub">TERM ${c.term} · ${c.year}</div></header>
<table class="who"><tr><td>Name: <b>${esc(c.student)}</b></td><td>Adm. no: <b>${esc(c.admissionNo)}</b></td></tr><tr><td>Class: <b>${esc(c.form)}${c.className.includes(' ') ? ` (${esc(c.className)})` : ''}</b></td><td>Sex: <b>${c.sex === 'F' ? 'Female' : c.sex === 'M' ? 'Male' : ''}</b></td></tr></table>
<table class="marks"><thead><tr><th>#</th><th>Subject</th><th>Marks %</th><th>Grade</th><th>Points</th><th>Position</th><th>Remark</th><th>Teacher</th></tr></thead><tbody>${subj}</tbody></table>
<table class="sum"><tr><td>Average<b>${c.average.toFixed(2)}%</b></td><td>Grade<b>${esc(c.grade)}</b></td><td>Points (best ${scale.bestOf})<b>${c.points ?? '—'}</b></td><td>Division<b>${c.division ?? 'Incomplete'}</b></td>
<td>Position in class<b>${c.position ?? '—'} / ${c.outOf ?? '—'}</b></td><td>Position in form<b>${c.formPosition ?? '—'} / ${c.formOutOf ?? '—'}</b></td></tr></table>
<p class="att">Attendance (morning roll call): ${c.daysOpen ? `<b>${c.daysPresent}</b> of <b>${c.daysOpen}</b> days` : 'not recorded'}</p>
<div class="rem"><div><b>Class teacher's remarks:</b> ${esc(c.teacherRemark) || '<span class="line"></span>'}</div><div><b>Head Master's remarks:</b> ${esc(c.headRemark) || '<span class="line"></span>'}</div></div>
<table class="sign"><tr><td>Checked by (Academic Master)<b>${esc(c.checkedBy || '')}</b></td><td>Approved by (Head Master)<b>${esc(c.approvedBy || '')}</b>${c.releasedAt ? `<i>${dmy(c.releasedAt)}</i>` : ''}</td><td>Parent's signature<b>&nbsp;</b></td></tr></table>
${nextOpens ? `<p class="next">The next term opens on <b>${dmy(nextOpens)}</b>.</p>` : ''}
<p class="key">Grades: ${key}. Division (points of the best ${scale.bestOf} subjects): ${divKey}.</p>
${c.status !== 'released' ? '<p class="draft">NOT YET APPROVED BY THE HEAD MASTER</p>' : ''}</section>`;
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Report cards</title><style>
body{font:12.5px/1.45 Arial,sans-serif;color:#000;margin:0;background:#eee}.card{background:#fff;width:190mm;min-height:270mm;margin:10px auto;padding:10mm;box-sizing:border-box;page-break-after:always}
header{text-align:center;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:8px}h1{font-size:18px;margin:0;letter-spacing:.03em}h2{font-size:15px;margin:6px 0 0}.contact{font-size:11px}.sub{font-weight:bold}
table{width:100%;border-collapse:collapse}.who td{padding:3px 0;width:50%}.marks{margin-top:8px}.marks th,.marks td{border:1px solid #000;padding:4px 5px}.marks th{background:#eee;font-size:11.5px}
.c{text-align:center}.n{width:18px;text-align:center}.t{font-size:11px}.code{color:#444;font-size:10.5px}
.sum{margin-top:8px}.sum td{border:1px solid #000;padding:5px;text-align:center;font-size:11px}.sum b{display:block;font-size:15px}
.att{margin:8px 0}.rem div{margin:8px 0}.line{display:inline-block;border-bottom:1px dotted #000;width:70%;height:12px}
.sign{margin-top:14px}.sign td{width:33%;padding:18px 6px 0;font-size:11px;border-top:0;vertical-align:bottom}.sign b{display:block;border-top:1px solid #000;margin-top:4px;padding-top:2px;min-height:14px}.sign i{font-size:10.5px}
.key{font-size:10.5px;color:#333;border-top:1px solid #999;padding-top:4px;margin-top:10px}.next{margin:8px 0}.draft{color:#a00;font-weight:bold;text-align:center}
@media print{body{background:#fff}.card{margin:0;width:auto;min-height:0;padding:0}@page{size:A4;margin:12mm}}
</style></head><body>${cards.map(one).join('')}</body></html>`;
}

module.exports = router;
