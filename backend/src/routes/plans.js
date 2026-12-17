// Topic plans (2026-11-30): where a subject has no syllabus, the teacher writes the topics (main topic, sub topic, periods),
// sends them to the Academic Master, and when approved they become the syllabus of the subject.
//   draft -> submitted -> approved (the syllabus is built)   or   submitted -> returned (with a note) -> draft again
// After approval the teacher cannot change the topics. The Academic Master can add more.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth } = require('../auth/session');
const { pageAccess } = require('../auth/roles');
const { publish } = require('../realtime');
const { sendExcel, readRows } = require('../lib/excel');
const { uploadLimit } = require('../lib/guard');
const subjectsRouter = require('./class-subjects');

const router = express.Router();
router.use(requireAuth);

const MAX_ROWS = 400;
const clean = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const isAcad = (u) => pageAccess(u.role, 'acadprogress') === 'f';
const schoolOf = (req) => { if (!req.user.school_id) throw new HttpError(400, 'This page is for the staff of a school.'); return req.user.school_id; };

// Rows from the screen or from Excel. A row with no main topic takes the one above it (so a sub topic can be written under its main topic).
function cleanRows(input) {
  if (!Array.isArray(input)) throw new HttpError(400, 'Write at least one topic.');
  const out = []; let last = '';
  input.slice(0, MAX_ROWS + 1).forEach((r, i) => {
    let main = clean(r?.main, 120); const sub = clean(r?.sub, 160);
    const p = r?.periods === '' || r?.periods == null ? null : Number(r.periods);
    if (!main && !sub && p == null) return;
    if (!main) main = last;
    if (!main) throw new HttpError(400, `Row ${i + 1}: write the main topic.`);
    if (p != null && (!Number.isInteger(p) || p < 0 || p > 200)) throw new HttpError(400, `Row ${i + 1}: periods must be a whole number.`);
    last = main;
    out.push({ main, sub, periods: p });
  });
  if (!out.length) throw new HttpError(400, 'Write at least one topic.');
  if (out.length > MAX_ROWS) throw new HttpError(400, `Put at most ${MAX_ROWS} lines in one plan.`);
  return out;
}

async function loadSubject(req) {
  const schoolId = schoolOf(req);
  const id = Number(req.params.subjectId);
  const s = Number.isInteger(id) && id > 0 ? await db('academic_subjects').where({ id, school_id: schoolId }).first() : null;
  if (!s || !s.level) throw new HttpError(404, 'This subject was not found.');
  const teaches = !!(await db('class_subjects').where({ subject_id: s.id, teacher_id: req.user.id, active: true }).first('id'));
  const acad = isAcad(req.user);
  const view = acad || teaches || !!pageAccess(req.user.role, 'acadprogress');
  if (!view) throw new HttpError(403, 'You do not teach this subject.');
  return { s, schoolId, teaches, acad };
}

const levelKey = (lv) => (['BABY', 'PP1', 'PP2'].includes(lv) ? 'PP' : lv);

// Template for the teacher: Main topic, Sub topic, Periods.
router.get('/template.xlsx', async (req, res) => {
  await sendExcel(res, 'musabe-topic-plan', [{
    name: 'Topics', title: 'Musabe Schools: topics I will teach',
    columns: [{ header: 'Main topic', key: 'main', width: 34 }, { header: 'Sub topic', key: 'sub', width: 40 }, { header: 'Periods', key: 'periods', width: 10 }],
    rows: [{ main: 'Parts of a computer', sub: 'Input devices', periods: 2 }, { main: 'Parts of a computer', sub: 'Output devices', periods: 2 }, { main: 'Using the keyboard', sub: 'Typing the home row', periods: 3 }],
    notes: ['Write one line for each sub topic. A main topic can be written once, then left empty on the next lines.', 'Periods is optional. Delete the example lines before you upload.'],
  }]);
});

// Plans waiting for the Academic Master.
router.get('/pending', async (req, res) => {
  const schoolId = schoolOf(req);
  if (!pageAccess(req.user.role, 'acadprogress')) throw new HttpError(403, 'You cannot see this.');
  const rows = await db('subject_plans as p').join('academic_subjects as s', 's.id', 'p.subject_id').leftJoin('users as u', 'u.id', 'p.submitted_by')
    .where({ 'p.school_id': schoolId, 'p.status': 'submitted' }).orderBy('p.submitted_at')
    .select('p.subject_id', 'p.level', 's.name as subject', 'u.full_name as by', 'p.submitted_at', 'p.rows');
  res.json({ plans: rows.map((r) => ({ subjectId: r.subject_id, level: r.level, subject: r.subject, by: r.by, at: r.submitted_at, lines: (r.rows || []).length })) });
});

router.get('/:subjectId', async (req, res) => {
  const { s, schoolId, teaches, acad } = await loadSubject(req);
  const plan = await db('subject_plans').where({ school_id: schoolId, subject_id: s.id }).first();
  const hasSyllabus = !!s.syllabus_ref;
  const status = plan ? plan.status : hasSyllabus ? 'syllabus' : 'none';
  const mayWrite = (teaches || acad) && !hasSyllabus && ['none', 'draft', 'returned'].includes(status);
  let topics = [];
  if (hasSyllabus) topics = (await subjectsRouter.topicsFor(s, s.level)).topics.map((t) => ({ no: t.no, main: t.main_text, text: t.text, periods: t.periods }));
  const by = plan?.submitted_by ? (await db('users').where({ id: plan.submitted_by }).first('full_name'))?.full_name : null;
  res.json({ subject: { id: s.id, name: s.name, level: s.level }, status, rows: plan?.rows || [], note: plan?.note || null, submittedBy: by, submittedAt: plan?.submitted_at || null,
    canEdit: mayWrite, canSubmit: mayWrite && !acad, canApprove: acad && !hasSyllabus && status !== 'approved' || false, canReturn: acad && status === 'submitted',
    canAdd: acad && status === 'approved', topics });
});

// Read an Excel file into lines (nothing is saved).
router.post('/:subjectId/parse', uploadLimit, express.raw({ type: () => true, limit: '2mb' }), async (req, res) => {
  const { teaches, acad } = await loadSubject(req);
  if (!teaches && !acad) throw new HttpError(403, 'You cannot write topics for this subject.');
  const { rows: raw } = await readRows(req.body);
  const norm = (v) => String(v ?? '').toLowerCase().replace(/[^a-z]/g, '');
  let head = null; let col = { main: 0, sub: 1, periods: 2 };
  for (const r of raw.slice(0, 10)) {
    const m = {};
    r.cells.forEach((c, i) => { const k = norm(c); if (['maintopic', 'main', 'mada'].includes(k)) m.main ??= i; else if (['subtopic', 'sub', 'submada'].includes(k)) m.sub ??= i; else if (['periods', 'period', 'vipindi'].includes(k)) m.periods ??= i; });
    if (m.main !== undefined) { head = r.row; col = { main: m.main, sub: m.sub ?? m.main + 1, periods: m.periods ?? m.main + 2 }; break; }
  }
  const data = raw.filter((r) => head == null || r.row > head);
  const rows = data.map((r) => ({ main: r.cells[col.main] || '', sub: r.cells[col.sub] || '', periods: r.cells[col.periods] || '' }))
    .filter((r) => r.main || r.sub);
  if (!rows.length) throw new HttpError(400, 'No topics were found in this file. Use the template: Main topic, Sub topic, Periods.');
  if (rows.length > MAX_ROWS) throw new HttpError(400, `Put at most ${MAX_ROWS} lines in one file.`);
  res.json({ rows: rows.map((r) => ({ main: clean(r.main, 120), sub: clean(r.sub, 160), periods: /^\d+$/.test(String(r.periods).trim()) ? Number(r.periods) : '' })) });
});

async function savePlan(trx, req, s, schoolId, rows, status) {
  const cur = await trx('subject_plans').where({ school_id: schoolId, subject_id: s.id }).forUpdate().first();
  if (cur && !['draft', 'returned'].includes(cur.status)) throw new HttpError(409, cur.status === 'approved' ? 'This plan is already approved.' : 'This plan is with the Academic Master. Wait for the answer.');
  if (s.syllabus_ref) throw new HttpError(409, 'This subject already has a syllabus.');
  if (!cur) {
    await trx('subject_plans').insert({ school_id: schoolId, subject_id: s.id, level: s.level, status, rows: JSON.stringify(rows), created_by: req.user.id });
  } else {
    await trx('subject_plans').where({ id: cur.id }).update({ rows: JSON.stringify(rows), status, note: status === 'draft' ? cur.note : null, updated_at: trx.fn.now() });
  }
}

router.put('/:subjectId', async (req, res) => {
  const { s, schoolId, teaches, acad } = await loadSubject(req);
  if (!teaches && !acad) throw new HttpError(403, 'You cannot write topics for this subject.');
  const rows = cleanRows(req.body?.rows);
  await db.transaction((trx) => savePlan(trx, req, s, schoolId, rows, 'draft'));
  res.json({ ok: true, lines: rows.length });
});

router.post('/:subjectId/submit', async (req, res) => {
  const { s, schoolId, teaches, acad } = await loadSubject(req);
  if (!teaches && !acad) throw new HttpError(403, 'You cannot send topics for this subject.');
  const rows = cleanRows(req.body?.rows);
  await db.transaction(async (trx) => {
    await savePlan(trx, req, s, schoolId, rows, 'draft');
    await trx('subject_plans').where({ school_id: schoolId, subject_id: s.id }).update({ status: 'submitted', submitted_by: req.user.id, submitted_at: trx.fn.now(), note: null });
    await audit(req, 'plan.submit', `Topics of ${s.level} ${s.name} sent to the Academic Master (${rows.length} lines)`, { schoolId, detail: { subjectId: s.id } }, trx);
  });
  publish({ topics: ['teaching'], schoolId });
  res.json({ ok: true });
});

router.post('/:subjectId/return', async (req, res) => {
  const { s, schoolId, acad } = await loadSubject(req);
  if (!acad) throw new HttpError(403, 'Only the Academic Master answers a topic plan.');
  const note = clean(req.body?.note, 300);
  if (note.length < 3) throw new HttpError(400, 'Write what the teacher must change.');
  const n = await db('subject_plans').where({ school_id: schoolId, subject_id: s.id, status: 'submitted' }).update({ status: 'returned', note, decided_by: req.user.id, decided_at: db.fn.now(), updated_at: db.fn.now() });
  if (!n) throw new HttpError(409, 'This plan is not waiting for an answer.');
  await audit(req, 'plan.return', `Topics of ${s.level} ${s.name} returned: ${note}`, { schoolId, detail: { subjectId: s.id } });
  publish({ topics: ['teaching'], schoolId });
  res.json({ ok: true });
});

// Group lines into syllabus topics: main 1 → 1.1, 1.2 ...
function toTopics(rows, startMain = 0) {
  const mains = []; const idx = new Map();
  for (const r of rows) {
    const k = r.main.toLowerCase();
    if (!idx.has(k)) { idx.set(k, mains.length); mains.push({ main: r.main, subs: [] }); }
    mains[idx.get(k)].subs.push(r);
  }
  const out = [];
  mains.forEach((m, i) => {
    const no = startMain + i + 1;
    const subs = m.subs.filter((x) => x.sub);
    if (!subs.length) out.push({ main_no: String(no), main_text: m.main, no: String(no), text: m.main, periods: m.subs[0].periods });
    else subs.forEach((x, j) => out.push({ main_no: String(no), main_text: m.main, no: `${no}.${j + 1}`, text: x.sub, periods: x.periods }));
  });
  return out;
}

router.post('/:subjectId/approve', async (req, res) => {
  const { s, schoolId, acad } = await loadSubject(req);
  if (!acad) throw new HttpError(403, 'Only the Academic Master approves a topic plan.');
  if (s.syllabus_ref) throw new HttpError(409, 'This subject already has a syllabus.');
  await db.transaction(async (trx) => {
    let cur = await trx('subject_plans').where({ school_id: schoolId, subject_id: s.id }).forUpdate().first();
    if (cur?.status === 'approved') throw new HttpError(409, 'This plan is already approved.');
    const rows = req.body?.rows ? cleanRows(req.body.rows) : cur?.rows;
    if (!rows?.length) throw new HttpError(400, 'There are no topics to approve.');
    if (!cur) {
      [cur] = await trx('subject_plans').insert({ school_id: schoolId, subject_id: s.id, level: s.level, status: 'draft', rows: JSON.stringify(rows), created_by: req.user.id }).returning('*');
    }
    const ref = `S${s.id}`;
    if (await trx('syllabi').where({ ref }).first('id')) throw new HttpError(409, 'A syllabus with this code exists already. Ask the Super Admin.');
    const [sy] = await trx('syllabi').insert({ ref, title: `${s.name} ${s.level}: topics approved by the Academic Master`.slice(0, 160), curriculum: s.curriculum || 'new', source_file: 'Teacher plan' }).returning('id');
    const topics = toTopics(rows);
    await trx('syllabus_topics').insert(topics.map((t, i) => ({ syllabus_id: sy.id ?? sy, level: levelKey(s.level), sn: i + 1, ...t })));
    await trx('academic_subjects').where({ id: s.id }).update({ syllabus_ref: ref, syllabus_parts: JSON.stringify([]) });
    await trx('subject_plans').where({ id: cur.id }).update({ status: 'approved', rows: JSON.stringify(rows), note: null, decided_by: req.user.id, decided_at: trx.fn.now(), updated_at: trx.fn.now() });
    await audit(req, 'plan.approve', `Topics of ${s.level} ${s.name} approved: ${topics.length} topics are now the syllabus`, { schoolId, detail: { subjectId: s.id, topics: topics.length } }, trx);
  });
  publish({ topics: ['teaching'], schoolId });
  res.json({ ok: true });
});

// The Academic Master adds topics to an approved syllabus (nothing is removed: lessons may already point to a topic).
router.post('/:subjectId/add-topics', async (req, res) => {
  const { s, schoolId, acad } = await loadSubject(req);
  if (!acad) throw new HttpError(403, 'Only the Academic Master adds topics.');
  const add = cleanRows(req.body?.rows);
  await db.transaction(async (trx) => {
    const cur = await trx('subject_plans').where({ school_id: schoolId, subject_id: s.id, status: 'approved' }).forUpdate().first();
    if (!cur || s.syllabus_ref !== `S${s.id}`) throw new HttpError(409, 'Only a syllabus made from an approved plan can be added to here.');
    const sy = await trx('syllabi').where({ ref: s.syllabus_ref }).first('id');
    const have = await trx('syllabus_topics').where({ syllabus_id: sy.id, level: levelKey(s.level) }).orderBy('sn');
    let sn = have.reduce((m, t) => Math.max(m, t.sn), 0);
    const mainNo = new Map(); let maxMain = 0;
    for (const t of have) { mainNo.set((t.main_text || '').toLowerCase(), Number(t.main_no)); maxMain = Math.max(maxMain, Number(t.main_no) || 0); }
    const subCount = new Map(); for (const t of have) subCount.set(t.main_no, (subCount.get(t.main_no) || 0) + 1);
    const fresh = [];
    for (const r of add) {
      const k = r.main.toLowerCase();
      if (!mainNo.has(k)) mainNo.set(k, ++maxMain);
      const mn = String(mainNo.get(k));
      const j = (subCount.get(mn) || 0) + 1; subCount.set(mn, j);
      fresh.push({ syllabus_id: sy.id, level: levelKey(s.level), sn: ++sn, main_no: mn, main_text: r.main, no: r.sub ? `${mn}.${j}` : mn, text: r.sub || r.main, periods: r.periods });
    }
    await trx('syllabus_topics').insert(fresh);
    await trx('subject_plans').where({ id: cur.id }).update({ rows: JSON.stringify([...(cur.rows || []), ...add]), updated_at: trx.fn.now() });
    await audit(req, 'plan.add', `${fresh.length} topics added to ${s.level} ${s.name}`, { schoolId, detail: { subjectId: s.id } }, trx);
  });
  publish({ topics: ['teaching'], schoolId });
  res.json({ ok: true });
});

module.exports = router;
