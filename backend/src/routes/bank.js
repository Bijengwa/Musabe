// Question bank (2026-12-08). See migration 076.
// - Teachers write questions for the subjects they teach and send them; the Academic Master approves or sends back (with a
//   note), edits, retires. The Academic Master's own questions are approved when saved. The Head Master looks.
// - Approved questions of the school are seen by every teacher; drafts only by the writer and the Academic Master.
// - Papers: a test put together from approved questions, in parts; printed with or without answers. The Academic Master can
//   make an exam paper (for marks) from it on the Teaching & Academics page: one part = one question.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES, pageAccess } = require('../auth/roles');
const { publish } = require('../realtime');
const { levelsFor, levelOf } = require('../lib/levels');
const subjectsRouter = require('./class-subjects');

const router = express.Router();
router.use(requireAuth);

const KINDS = { choice: 'Multiple choice', truefalse: 'True or false', fill: 'Fill in the blank', short: 'Short answer', long: 'Long answer' };
const LEVELS = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const LETTERS = ['A', 'B', 'C', 'D', 'E'];
const CHECKERS = ['acad'];
const clean = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const one = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const intOf = (v, what) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new HttpError(400, `${what} is not valid.`); return n; };
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const isChecker = (u) => CHECKERS.includes(u.role);
const canWrite = (u) => pageAccess(u.role, 'bank') === 'f';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx', 'xxi', 'xxii', 'xxiii', 'xxiv', 'xxv', 'xxvi', 'xxvii', 'xxviii', 'xxix', 'xxx'];
const r2 = (n) => Math.round(n * 100) / 100;

async function schoolOf(req, wanted) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(wanted);
  if (!id) throw new HttpError(400, 'Choose a school first (top of the page).');
  return id;
}
// Subjects this person may write questions for: all of the school (Academic Master), else the ones he/she teaches.
async function writableSubjects(user, schoolId) {
  if (isChecker(user)) return null;   // all
  const rows = await db('class_subjects as cs').join('classes as c', 'c.id', 'cs.class_id').where({ 'cs.teacher_id': user.id, 'cs.active': true, 'c.school_id': schoolId }).distinct('cs.subject_id', 'c.level');
  return rows;
}

const qOut = (q, user) => ({ id: q.id, schoolId: q.school_id, subjectId: q.subject_id, subject: q.subject, level: q.level, levelName: levelOf(q.level)?.name || q.level,
  topicId: q.topic_id, topic: q.topic_id ? [q.topic_no, q.topic_name].filter(Boolean).join(' ') : q.topic_text, kind: q.kind, kindLabel: KINDS[q.kind], text: q.text, options: q.options || null,
  answer: q.answer, marks: Number(q.marks), difficulty: q.difficulty, status: q.status, by: q.by_name, mine: q.created_by === user.id, checkedBy: q.checked_name, checkNote: q.check_note,
  usedIn: Number(q.used_in || 0), createdAt: q.created_at });

const usedIn = db.raw(`(SELECT count(*) FROM bank_papers p, jsonb_array_elements(p.parts) part WHERE p.archived = false AND p.school_id = q.school_id AND part->'items' @> to_jsonb(q.id))::int as used_in`);
const baseQuery = () => db('bank_questions as q').join('academic_subjects as s', 's.id', 'q.subject_id').join('users as u', 'u.id', 'q.created_by').leftJoin('users as k', 'k.id', 'q.checked_by')
  .leftJoin('syllabus_topics as t', 't.id', 'q.topic_id').select('q.*', 's.name as subject', 'u.full_name as by_name', 'k.full_name as checked_name', 't.no as topic_no', db.raw('coalesce(t.text, t.main_text) as topic_name'), usedIn);
// What a person sees: approved questions of the school; his/her own; the Academic Master and the Head see all but retired unless asked.
function visible(q, user) {
  if (isChecker(user) || user.role === 'head' || allSchools(user)) return q;
  return q.where((w) => w.where('q.status', 'approved').orWhere('q.created_by', user.id));
}

router.get('/meta', requirePage('bank'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const school = await db('schools').where({ id: schoolId }).first('code');
  if (!school) throw new HttpError(404, 'School not found.');
  const subjects = await db('academic_subjects').where({ school_id: schoolId, active: true }).orderBy('sn').orderBy('name').select('id', 'name');
  const mine = await writableSubjects(req.user, schoolId);
  const counts = await db('bank_questions').where({ school_id: schoolId, status: 'approved' }).groupBy('subject_id').select('subject_id', db.raw('count(*)::int as n'));
  const waiting = await db('bank_questions').where({ school_id: schoolId, status: 'waiting' }).count('* as n').first();
  res.json({ subjects: subjects.map((s) => ({ id: s.id, name: s.name, approved: counts.find((c) => c.subject_id === s.id)?.n || 0, canWrite: canWrite(req.user) && (mine === null || mine.some((m) => m.subject_id === s.id)) })),
    levels: levelsFor(school.code).map((l) => ({ key: l.key, name: l.name })), mineLevels: mine ? mine.map((m) => ({ subjectId: m.subject_id, level: m.level })) : null,
    kinds: KINDS, difficulty: LEVELS, canWrite: canWrite(req.user), canCheck: isChecker(req.user), waiting: Number(waiting.n) });
});

router.get('/topics', requirePage('bank'), async (req, res) => {
  const s = await db('academic_subjects').where({ id: intOf(req.query.subject, 'Subject') }).first();
  if (!s || (!allSchools(req.user) && s.school_id !== req.user.school_id)) throw new HttpError(404, 'Subject not found.');
  const level = one(req.query.level, 10);
  const { topics } = await subjectsRouter.topicsFor(s, level);
  res.json({ topics: topics.map((t) => ({ id: t.id, label: [t.no, t.text || t.main_text].filter(Boolean).join(' ').slice(0, 200) })) });
});

router.get('/questions', requirePage('bank'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const q = visible(baseQuery().where('q.school_id', schoolId), req.user);
  if (req.query.subject) q.where('q.subject_id', Number(req.query.subject));
  if (req.query.level) q.where('q.level', one(req.query.level, 10));
  if (req.query.topic) q.where('q.topic_id', Number(req.query.topic));
  if (KINDS[req.query.kind]) q.where('q.kind', req.query.kind);
  if (LEVELS[req.query.difficulty]) q.where('q.difficulty', req.query.difficulty);
  if (['draft', 'waiting', 'returned', 'approved', 'retired'].includes(req.query.status)) q.where('q.status', req.query.status); else q.whereNot('q.status', 'retired');
  if (req.query.mine) q.where('q.created_by', req.user.id);
  if (req.query.q) { const t = `%${one(req.query.q, 80)}%`; q.where((w) => w.whereILike('q.text', t).orWhereILike('q.topic_text', t)); }
  const rows = await q.orderByRaw("CASE q.status WHEN 'waiting' THEN 0 WHEN 'returned' THEN 1 WHEN 'draft' THEN 2 ELSE 3 END").orderBy('q.id', 'desc').limit(500);
  res.json({ questions: rows.map((x) => qOut(x, req.user)), more: rows.length === 500 });
});

// Validate a question from the form.
async function readQuestion(req, b, schoolId, old) {
  const subjectId = intOf(b.subjectId ?? old?.subject_id, 'Subject');
  const subject = await db('academic_subjects').where({ id: subjectId, school_id: schoolId }).first();
  if (!subject) throw new HttpError(400, 'Choose a subject of this school.');
  const school = await db('schools').where({ id: schoolId }).first('code');
  const level = one(b.level ?? old?.level, 10);
  if (!levelsFor(school.code).some((l) => l.key === level)) throw new HttpError(400, 'Choose a class level of this school.');
  const mine = await writableSubjects(req.user, schoolId);
  if (mine && !mine.some((m) => m.subject_id === subjectId)) throw new HttpError(403, 'You write questions only for the subjects you teach.');
  let topicId = b.topicId ? intOf(b.topicId, 'Topic') : null;
  if (topicId) {
    const { topics } = await subjectsRouter.topicsFor(subject, level);
    if (!topics.some((t) => t.id === topicId)) throw new HttpError(400, 'This topic is not in the syllabus of this subject and class.');
  }
  const topicText = topicId ? null : (one(b.topic, 200) || null);
  const kind = KINDS[b.kind] ? b.kind : null;
  if (!kind) throw new HttpError(400, 'Choose the kind of question.');
  const text = clean(b.text, 4000);
  if (text.length < 5) throw new HttpError(400, 'Write the question.');
  let options = null; let answer = clean(b.answer, 4000) || null;
  if (kind === 'choice') {
    options = (Array.isArray(b.options) ? b.options : []).map((o) => one(o, 300)).filter(Boolean);
    if (options.length < 2 || options.length > 5) throw new HttpError(400, 'A multiple choice question has 2 to 5 answers (A to E).');
    answer = String(answer || '').toUpperCase();
    if (!LETTERS.slice(0, options.length).includes(answer)) throw new HttpError(400, `Choose the right answer: ${LETTERS.slice(0, options.length).join(', ')}.`);
  } else if (kind === 'truefalse') {
    answer = String(answer || '').toUpperCase();
    if (!['TRUE', 'FALSE'].includes(answer)) throw new HttpError(400, 'Choose the right answer: true or false.');
  }
  const marks = Number(String(b.marks ?? '').replace(',', '.'));
  if (!Number.isFinite(marks) || marks <= 0 || marks > 100 || Math.abs(marks * 100 - Math.round(marks * 100)) > 1e-6) throw new HttpError(400, 'Marks are above 0, at most 100, with at most 2 decimals.');
  const difficulty = LEVELS[b.difficulty] ? b.difficulty : 'medium';
  return { subject_id: subjectId, level, topic_id: topicId, topic_text: topicText, kind, text, options: options ? JSON.stringify(options) : null, answer, marks: r2(marks), difficulty };
}
const short = (t) => (t.length > 60 ? `${t.slice(0, 57)}...` : t);

router.post('/questions', requirePage('bank', 'f'), async (req, res) => {
  const schoolId = await schoolOf(req, req.body?.schoolId);
  const v = await readQuestion(req, req.body || {}, schoolId);
  const status = isChecker(req.user) ? 'approved' : (req.body?.send ? 'waiting' : 'draft');
  const [row] = await db('bank_questions').insert({ ...v, school_id: schoolId, status, created_by: req.user.id, ...(status === 'approved' ? { checked_by: req.user.id, checked_at: db.fn.now() } : {}) }).returning('id');
  await audit(req, status === 'waiting' ? 'bank.send' : 'bank.question', `Question ${row.id} (${KINDS[v.kind]}, ${v.marks} marks) ${status === 'waiting' ? 'sent for checking' : status}: ${short(v.text)}`, { schoolId, detail: { bankQuestionId: row.id } });
  publish({ topics: ['bank'], schoolId }, db);
  res.status(201).json({ id: row.id, status });
});

router.put('/questions/:id', requirePage('bank', 'f'), async (req, res) => {
  const old = await db('bank_questions').where({ id: intOf(req.params.id, 'Question') }).first();
  if (!old || (!allSchools(req.user) && old.school_id !== req.user.school_id)) throw new HttpError(404, 'Question not found.');
  const own = old.created_by === req.user.id && ['draft', 'returned'].includes(old.status);
  if (!own && !(isChecker(req.user) && old.status !== 'retired')) throw new HttpError(403, old.created_by === req.user.id ? 'This question was sent or approved: the Academic Master changes it now.' : 'Only the writer (before sending) or the Academic Master changes a question.');
  const v = await readQuestion(req, req.body || {}, old.school_id, old);
  const send = !isChecker(req.user) && req.body?.send;
  await db('bank_questions').where({ id: old.id }).update({ ...v, updated_by: req.user.id, updated_at: db.fn.now(), ...(send ? { status: 'waiting' } : {}) });
  await audit(req, send ? 'bank.send' : 'bank.edit', `Question ${old.id} ${send ? 'changed and sent for checking' : 'changed'}: ${short(v.text)}${Number(old.marks) !== v.marks ? ` (marks ${Number(old.marks)} to ${v.marks})` : ''}`, { schoolId: old.school_id, detail: { bankQuestionId: old.id, userId: old.created_by } });
  publish({ topics: ['bank'], schoolId: old.school_id }, db);
  res.json({ ok: true });
});

async function move(req, id, from, to, action, sum, extra = {}) {
  const old = await db('bank_questions').where({ id: intOf(id, 'Question') }).first();
  if (!old || (!allSchools(req.user) && old.school_id !== req.user.school_id)) throw new HttpError(404, 'Question not found.');
  if (!from.includes(old.status)) throw new HttpError(409, `This question is ${old.status}.`);
  await db('bank_questions').where({ id: old.id }).update({ status: to, ...extra });
  await audit(req, action, `Question ${old.id} ${sum}: ${short(old.text)}`, { schoolId: old.school_id, detail: { bankQuestionId: old.id, userId: old.created_by } });
  publish({ topics: ['bank'], schoolId: old.school_id }, db);
  return old;
}

router.post('/questions/:id/send', requirePage('bank', 'f'), async (req, res) => {
  const old = await db('bank_questions').where({ id: intOf(req.params.id, 'Question') }).first('created_by');
  if (!old || old.created_by !== req.user.id) throw new HttpError(404, 'Question not found.');
  await move(req, req.params.id, ['draft', 'returned'], 'waiting', 'bank.send', 'sent for checking');
  res.json({ ok: true });
});

router.post('/questions/:id/check', requirePage('bank', 'f'), async (req, res) => {
  if (!isChecker(req.user)) throw new HttpError(403, 'The Academic Master checks the questions.');
  const approve = req.body?.approve === true;
  const note = one(req.body?.note, 300) || null;
  if (!approve && (!note || note.length < 3)) throw new HttpError(400, 'Write what the teacher must change.');
  await move(req, req.params.id, ['waiting'], approve ? 'approved' : 'returned', approve ? 'bank.approve' : 'bank.return', approve ? 'approved' : `sent back: ${note}`,
    { checked_by: req.user.id, checked_at: db.fn.now(), check_note: note });
  res.json({ ok: true });
});

router.post('/questions/:id/retire', requirePage('bank', 'f'), async (req, res) => {
  if (!isChecker(req.user)) throw new HttpError(403, 'The Academic Master retires questions.');
  const note = one(req.body?.note, 300);
  if (note.length < 3) throw new HttpError(400, 'Write why the question is retired.');
  await move(req, req.params.id, ['draft', 'waiting', 'returned', 'approved'], 'retired', 'bank.retire', `retired: ${note}`, { check_note: note, checked_by: req.user.id, checked_at: db.fn.now() });
  res.json({ ok: true });
});

// ---------- Papers ----------
const paperOut = (p, user) => ({ id: p.id, title: p.title, subjectId: p.subject_id, subject: p.subject, level: p.level, levelName: levelOf(p.level)?.name || p.level, minutes: p.minutes,
  instructions: p.instructions, parts: p.parts, archived: p.archived, by: p.by_name, mine: p.created_by === user.id, createdAt: p.created_at,
  items: p.parts.reduce((a, x) => a + x.items.length, 0) });
const paperQuery = () => db('bank_papers as p').join('academic_subjects as s', 's.id', 'p.subject_id').join('users as u', 'u.id', 'p.created_by').select('p.*', 's.name as subject', 'u.full_name as by_name');
async function paperFor(req, id) {
  const p = await paperQuery().where('p.id', intOf(id, 'Paper')).first();
  if (!p || (!allSchools(req.user) && p.school_id !== req.user.school_id)) throw new HttpError(404, 'Paper not found.');
  if (!isChecker(req.user) && req.user.role !== 'head' && !allSchools(req.user) && p.created_by !== req.user.id) throw new HttpError(404, 'Paper not found.');
  return p;
}

async function readPaper(req, b, schoolId) {
  const subjectId = intOf(b.subjectId, 'Subject');
  const subject = await db('academic_subjects').where({ id: subjectId, school_id: schoolId }).first('id');
  if (!subject) throw new HttpError(400, 'Choose a subject of this school.');
  const level = one(b.level, 10);
  const title = one(b.title, 160);
  if (title.length < 3) throw new HttpError(400, 'Write the title of the paper, e.g. MONTHLY TEST MARCH.');
  const minutes = b.minutes ? Number(b.minutes) : null;
  if (minutes != null && (!Number.isInteger(minutes) || minutes < 5 || minutes > 600)) throw new HttpError(400, 'Time is 5 to 600 minutes.');
  const parts = (Array.isArray(b.parts) ? b.parts : []).map((x) => ({ heading: one(x.heading, 200), items: (Array.isArray(x.items) ? x.items : []).map(Number).filter((n) => Number.isInteger(n) && n > 0) })).filter((x) => x.items.length);
  if (!parts.length) throw new HttpError(400, 'Add at least one question.');
  if (parts.length > 30) throw new HttpError(400, 'At most 30 parts (questions of an exam paper).');
  const ids = parts.flatMap((x) => x.items);
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'A question is in the paper twice.');
  if (ids.length > 200) throw new HttpError(400, 'At most 200 questions in a paper.');
  const found = await db('bank_questions').whereIn('id', ids).where({ school_id: schoolId, subject_id: subjectId, status: 'approved' }).select('id');
  if (found.length !== ids.length) throw new HttpError(400, 'Only approved questions of this subject go into a paper.');
  parts.forEach((x, i) => { if (!x.heading) x.heading = `Question ${i + 1}`; });
  return { subject_id: subjectId, level, title: title.toUpperCase(), minutes, instructions: clean(b.instructions, 2000) || null, parts: JSON.stringify(parts) };
}

router.get('/papers', requirePage('bank'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const q = paperQuery().where('p.school_id', schoolId).where('p.archived', !!req.query.archived);
  if (!isChecker(req.user) && req.user.role !== 'head' && !allSchools(req.user)) q.where('p.created_by', req.user.id);
  if (req.query.subject) q.where('p.subject_id', Number(req.query.subject));
  const rows = await q.orderBy('p.id', 'desc').limit(300);
  res.json({ papers: rows.map((p) => paperOut(p, req.user)) });
});

router.get('/papers/:id', requirePage('bank'), async (req, res) => {
  const p = await paperFor(req, req.params.id);
  const ids = p.parts.flatMap((x) => x.items);
  const qs = ids.length ? await baseQuery().whereIn('q.id', ids) : [];
  const Q = new Map(qs.map((x) => [x.id, qOut(x, req.user)]));
  const parts = p.parts.map((x, i) => { const items = x.items.map((id) => Q.get(id)).filter(Boolean); return { n: i + 1, heading: x.heading, items, marks: r2(items.reduce((a, q) => a + q.marks, 0)) }; });
  // The Academic Master may make an exam paper (for marks) from it: the classes of this level.
  const classes = isChecker(req.user) ? (await db('classes').where({ school_id: p.school_id, level: p.level, active: true }).orderBy('stream').select('id', 'short_name', 'name', 'stream'))
    .map((c) => ({ id: c.id, label: [c.short_name || c.name, c.stream].filter(Boolean).join(' ') })) : [];
  res.json({ paper: paperOut(p, req.user), parts, total: r2(parts.reduce((a, x) => a + x.marks, 0)), canEdit: p.created_by === req.user.id || isChecker(req.user), classes });
});

router.post('/papers', requirePage('bank', 'f'), async (req, res) => {
  const schoolId = await schoolOf(req, req.body?.schoolId);
  const v = await readPaper(req, req.body || {}, schoolId);
  const [row] = await db('bank_papers').insert({ ...v, school_id: schoolId, created_by: req.user.id }).returning('id');
  await audit(req, 'bank.paper', `Paper from the question bank: ${v.title}`, { schoolId, detail: { bankPaperId: row.id } });
  res.status(201).json({ id: row.id });
});

router.put('/papers/:id', requirePage('bank', 'f'), async (req, res) => {
  const p = await paperFor(req, req.params.id);
  if (p.created_by !== req.user.id && !isChecker(req.user)) throw new HttpError(403, 'Only the one who made the paper changes it.');
  if (req.body?.archived !== undefined && Object.keys(req.body).length === 1) {
    await db('bank_papers').where({ id: p.id }).update({ archived: !!req.body.archived, updated_at: db.fn.now() });
    return res.json({ ok: true });
  }
  const v = await readPaper(req, req.body || {}, p.school_id);
  await db('bank_papers').where({ id: p.id }).update({ ...v, updated_at: db.fn.now() });
  await audit(req, 'bank.paper', `Paper from the question bank changed: ${v.title}`, { schoolId: p.school_id, detail: { bankPaperId: p.id } });
  res.json({ ok: true });
});

// The paper to print. ?answers=1 adds the right answers and the marking guide (for the teacher).
router.get('/papers/:id/print.html', requirePage('bank'), async (req, res) => {
  const p = await paperFor(req, req.params.id);
  const answers = !!req.query.answers;
  const ids = p.parts.flatMap((x) => x.items);
  const Q = new Map((await db('bank_questions').whereIn('id', ids)).map((x) => [x.id, x]));
  const school = await db('schools').where({ id: p.school_id }).first('name');
  const total = r2(ids.reduce((a, id) => a + Number(Q.get(id)?.marks || 0), 0));
  const mk = (n) => `${Number(n)} mark${Number(n) === 1 ? '' : 's'}`;
  const body = p.parts.map((part, i) => {
    const items = part.items.map((id) => Q.get(id)).filter(Boolean);
    const sum = r2(items.reduce((a, q) => a + Number(q.marks), 0));
    const one1 = items.length === 1;
    const li = items.map((q, j) => {
      const opts = q.kind === 'choice' ? `<ol class="opts">${(q.options || []).map((o, k) => `<li><b>${LETTERS[k]}.</b> ${esc(o)}</li>`).join('')}</ol>` : '';
      const tf = q.kind === 'truefalse' ? '<div class="tf">TRUE &nbsp; / &nbsp; FALSE</div>' : '';
      const space = !answers && ['short', 'long', 'fill'].includes(q.kind) ? `<div class="lines" style="height:${q.kind === 'long' ? 9 : q.kind === 'short' ? 3.5 : 1.6}em"></div>` : '';
      const ans = answers && q.answer ? `<div class="ans"><b>Answer:</b> ${esc(q.answer).replace(/\n/g, '<br>')}</div>` : '';
      return `<div class="q">${one1 ? '' : `<span class="no">(${ROMAN[j] || j + 1})</span>`}<div class="qt">${esc(q.text).replace(/\n/g, '<br>')}${one1 ? '' : ` <span class="mk">(${mk(q.marks)})</span>`}${opts}${tf}${space}${ans}</div></div>`;
    }).join('');
    return `<section><h3>${i + 1}. ${esc(part.heading)} <span class="mk">(${mk(sum)})</span></h3>${li}</section>`;
  }).join('');
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").set('X-Content-Type-Options', 'nosniff').type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(p.title)}</title>
<style>body{font:14px/1.5 "Times New Roman",serif;color:#000;max-width:760px;margin:20px auto;padding:0 18px}header{text-align:center;border-bottom:2px solid #000;margin-bottom:12px}header h1{font-size:17px;margin:0}header h2{font-size:15px;margin:2px 0}
.meta{display:flex;justify-content:space-between;font-weight:bold;margin:6px 0}.name{margin:10px 0;border-bottom:1px dotted #000;padding-bottom:4px}.ins{border:1px solid #000;padding:6px 10px;margin:8px 0}
h3{font-size:14.5px;margin:16px 0 6px}.q{display:flex;gap:8px;margin:4px 0 8px 12px;page-break-inside:avoid}.no{min-width:34px}.qt{flex:1}.mk{font-weight:normal;font-style:italic}.opts{list-style:none;padding:0;margin:4px 0 0 6px;display:grid;grid-template-columns:1fr 1fr;gap:2px 18px}
.tf{margin-top:4px}.lines{background:repeating-linear-gradient(transparent,transparent 1.5em,#999 1.5em,#999 calc(1.5em + 1px));margin-top:4px}.ans{margin-top:4px;padding:4px 8px;border-left:3px solid #000;background:#eee}
.key{color:#000;font-size:12px;text-align:center;margin-top:20px}@media print{body{margin:0}}</style></head><body>
<header><h1>${esc(school?.name)}</h1><h2>${esc(p.title)}</h2><div>${esc((await db('academic_subjects').where({ id: p.subject_id }).first('name'))?.name)} · ${esc(levelOf(p.level)?.name || p.level)}</div>
<div class="meta"><span>Time: ${p.minutes ? `${Math.floor(p.minutes / 60) ? `${Math.floor(p.minutes / 60)} hour${p.minutes >= 120 ? 's' : ''} ` : ''}${p.minutes % 60 ? `${p.minutes % 60} minutes` : ''}` : '______'}</span><span>Total: ${total} mark${total === 1 ? '' : 's'}</span></div></header>
${answers ? '<p class="ins"><b>MARKING GUIDE: for the teacher only.</b></p>' : '<div class="name">Name: ____________________________________ &nbsp; Class: __________ &nbsp; Number: ______</div>'}
${p.instructions ? `<div class="ins"><b>Instructions</b><br>${esc(p.instructions).replace(/\n/g, '<br>')}</div>` : ''}${body}<p class="key">End of the paper</p></body></html>`);
});

module.exports = router;
