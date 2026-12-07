// Support plans (2026-12-08). See migration 077.
// - A plan is opened for one pupil who needs help (often from "Students to watch"): what the problem is, the goal, what
//   the school will do, what the parent is asked to do, the teacher in charge (lead), helpers and the next review date.
// - Its diary (notes) is written once and never changed: progress (better / same / worse), reviews, meetings or calls
//   with the parent, messages sent to the parents app, changes to the plan, the closing. Closed with an outcome.
// - Who: a teacher opens plans for pupils of the classes he/she teaches and sees those plans and the ones he/she is on;
//   the Academic Master, the Head Master and the Discipline Master see and run all plans of the school; leaders look.
//   The lead, the person who opened it and those three change, close it and write to the parent; anyone on it writes notes.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES, pageAccess } = require('../auth/roles');
const { sendExcel } = require('../lib/excel');
const { notice } = require('../lib/parents');

const router = express.Router();
router.use(requireAuth);

const TZ = 'Africa/Dar_es_Salaam';
const REASONS = { marks: 'Low marks', attendance: 'Attendance', behaviour: 'Behaviour', health: 'Health', home: 'Home / family', other: 'Other' };
const OUTCOMES = { met: 'Goal met', better: 'Better, not yet there', not_met: 'Goal not met', left: 'Left the school', mistake: 'Opened by mistake' };
const NOTES = { open: 'Plan opened', progress: 'Progress note', review: 'Review', meeting: 'Met / called the parent', parent: 'Message to the parents app', change: 'Plan changed', close: 'Plan closed' };
const TRENDS = { better: 'Better', same: 'The same', worse: 'Worse' };
const MANAGERS = ['acad', 'head', 'disc'];
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const clean = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const intOf = (v, what) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new HttpError(400, `${what} is not valid.`); return n; };
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const isManager = (u) => MANAGERS.includes(u.role);
const canWrite = (u) => pageAccess(u.role, 'support') === 'f';
const classLabel = (c) => [c.short_name || c.name, c.stream].filter(Boolean).join(' ');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// A date (YYYY-MM-DD) or a moment (Date) as "8 Dec 2026", in Tanzania time.
const dmy = (d) => {
  if (!d) return '';
  const o = { day: 'numeric', month: 'short', year: 'numeric' };
  return d instanceof Date ? d.toLocaleDateString('en-GB', { ...o, timeZone: TZ }) : new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });
};

async function schoolOf(req, wanted) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(wanted);
  if (!id) throw new HttpError(400, 'Choose a school first (top of the page).');
  if (!(await db('schools').where({ id }).first('id'))) throw new HttpError(404, 'School not found.');
  return id;
}
// Classes a teacher teaches (in a school).
const taughtBy = (userId) => db('class_subjects').where({ teacher_id: userId, active: true }).select('class_id');

// Staff of a school who may be the lead or a helper: anyone (main or extra role) who can open Support plans.
async function staffOf(schoolId) {
  const roles = Object.keys(ROLES).filter((r) => pageAccess(r, 'support') === 'f' && ROLES[r]?.scope !== 'all');
  const rows = await db('users').where({ school_id: schoolId, active: true }).whereIn('role', roles).select('id', 'full_name', 'role')
    .union((q) => q.select('u.id', 'u.full_name', 'r.role').from('user_roles as r').join('users as u', 'u.id', 'r.user_id')
      .where({ 'r.school_id': schoolId, 'r.active': true, 'u.active': true }).whereIn('r.role', roles));
  const seen = new Map();
  for (const u of rows) if (!seen.has(u.id)) seen.set(u.id, { id: u.id, name: u.full_name, role: ROLES[u.role]?.label || u.role });
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Plans this person sees: the whole school, or (a teacher) pupils of his/her classes and the plans he/she is on.
function visible(q, user) {
  if (user.role !== 'teacher') return q;
  return q.where((w) => w.whereIn('s.class_id', taughtBy(user.id)).orWhere('p.lead_id', user.id).orWhere('p.created_by', user.id)
    .orWhereRaw('p.helpers @> ?::jsonb', [JSON.stringify([user.id])]));
}
const base = () => db('support_plans as p').join('students as s', 's.id', 'p.student_id').leftJoin('classes as c', 'c.id', 's.class_id')
  .join('users as l', 'l.id', 'p.lead_id').join('users as o', 'o.id', 'p.created_by').leftJoin('users as k', 'k.id', 'p.closed_by')
  .select('p.*', 's.full_name as student', 's.admission_no', 's.sex', 's.status as student_status', 's.class_id as now_class_id', 'c.level', 'c.name as c_name', 'c.short_name', 'c.stream',
    'l.full_name as lead', 'o.full_name as opened_by', 'k.full_name as closed_name', db.raw('p.starts_on::text as starts_t'), db.raw('p.review_on::text as review_t'),
    db.raw('(SELECT max(n.created_at) FROM support_notes n WHERE n.plan_id = p.id) as last_note_at'),
    db.raw(`(SELECT n.trend FROM support_notes n WHERE n.plan_id = p.id AND n.trend IS NOT NULL ORDER BY n.id DESC LIMIT 1) as last_trend`),
    db.raw('(SELECT count(*) FROM support_notes n WHERE n.plan_id = p.id)::int as notes'));

const onPlan = (p, user) => p.lead_id === user.id || p.created_by === user.id || (p.helpers || []).includes(user.id);
const mayManage = (p, user) => p.status === 'open' && canWrite(user) && (isManager(user) || p.lead_id === user.id || p.created_by === user.id || allSchools(user));
const mayNote = (p, user) => p.status === 'open' && canWrite(user);
const planOut = (p, user, names = new Map()) => ({
  id: p.id, schoolId: p.school_id, studentId: p.student_id, student: p.student, admissionNo: p.admission_no, sex: p.sex, studentActive: p.student_status === 'active',
  classId: p.now_class_id, className: p.short_name || p.c_name ? classLabel({ name: p.c_name, short_name: p.short_name, stream: p.stream }) : '', level: p.level,
  reasons: p.reasons || [], reasonLabels: (p.reasons || []).map((r) => REASONS[r] || r), problem: p.problem, goal: p.goal, actions: p.actions, parentPart: p.parent_part,
  leadId: p.lead_id, lead: p.lead, helpers: (p.helpers || []).map((id) => ({ id, name: names.get(id) || '' })), openedBy: p.opened_by, openedAt: p.created_at,
  startsOn: p.starts_on, reviewOn: p.review_on, due: p.status === 'open' && p.review_on <= today(), status: p.status,
  outcome: p.outcome, outcomeLabel: OUTCOMES[p.outcome] || null, outcomeNote: p.outcome_note, closedBy: p.closed_name, closedAt: p.closed_at,
  lastNoteAt: p.last_note_at, lastTrend: p.last_trend, notes: p.notes, mine: onPlan(p, user), canManage: mayManage(p, user), canNote: mayNote(p, user),
});
async function helperNames(plans) {
  const ids = [...new Set(plans.flatMap((p) => p.helpers || []))];
  return new Map(ids.length ? (await db('users').whereIn('id', ids).select('id', 'full_name')).map((u) => [u.id, u.full_name]) : []);
}
// Dates as text (YYYY-MM-DD): pg gives a date column as a JS Date at local midnight.
const dates = (p) => ({ ...p, starts_on: p.starts_t, review_on: p.review_t });

async function planFor(req, id) {
  const p = await visible(base().where('p.id', intOf(id, 'Plan')), req.user).first();
  if (!p || (!allSchools(req.user) && p.school_id !== req.user.school_id)) throw new HttpError(404, 'Support plan not found.');
  return dates(p);
}
// The pupil, if this person may open a plan for him/her.
async function pupilFor(req, schoolId, studentId) {
  const q = db('students as s').where({ 's.id': intOf(studentId, 'Pupil'), 's.school_id': schoolId }).first('s.id', 's.full_name', 's.class_id', 's.status');
  const s = await q;
  if (!s) throw new HttpError(404, 'Pupil not found.');
  if (s.status !== 'active') throw new HttpError(400, 'This pupil is not active in the school.');
  if (req.user.role === 'teacher' && !(await db('class_subjects').where({ teacher_id: req.user.id, class_id: s.class_id, active: true }).first('id'))) {
    throw new HttpError(403, 'You can open a plan only for pupils of the classes you teach.');
  }
  return s;
}

// Body of a plan (open or change), checked.
async function fieldsOf(body, schoolId, { starts } = {}) {
  const reasons = [...new Set((Array.isArray(body.reasons) ? body.reasons : []).map(String))];
  if (!reasons.length || reasons.some((r) => !REASONS[r])) throw new HttpError(400, 'Choose why the pupil needs help.');
  const problem = clean(body.problem, 2000); const goal = clean(body.goal, 1000); const actions = clean(body.actions, 3000);
  if (problem.length < 10) throw new HttpError(400, 'Write the problem (what you see), at least a short sentence.');
  if (goal.length < 5) throw new HttpError(400, 'Write the goal: what should be better, and by when.');
  if (actions.length < 5) throw new HttpError(400, 'Write what the school will do.');
  const staff = await staffOf(schoolId);
  const S = new Set(staff.map((u) => u.id));
  const leadId = intOf(body.leadId, 'Teacher in charge');
  if (!S.has(leadId)) throw new HttpError(400, 'The teacher in charge must be a staff member of this school who works with support plans.');
  const helpers = [...new Set((Array.isArray(body.helpers) ? body.helpers : []).map(Number))].filter((id) => id !== leadId);
  if (helpers.length > 10) throw new HttpError(400, 'At most 10 helpers.');
  if (helpers.some((id) => !S.has(id))) throw new HttpError(400, 'A helper is not a staff member of this school.');
  const startsOn = starts || (body.startsOn ? String(body.startsOn) : today());
  if (!isDate(startsOn) || startsOn > addDays(today(), 31) || startsOn < addDays(today(), -366)) throw new HttpError(400, 'Choose a valid start date.');
  const reviewOn = String(body.reviewOn || '');
  if (!isDate(reviewOn)) throw new HttpError(400, 'Choose the date of the next review.');
  if (reviewOn < startsOn) throw new HttpError(400, 'The review date cannot be before the start date.');
  if (reviewOn > addDays(startsOn, 366)) throw new HttpError(400, 'Review the plan within one year.');
  return { reasons, problem, goal, actions, parent_part: clean(body.parentPart, 1000) || null, lead_id: leadId, helpers, starts_on: startsOn, review_on: reviewOn };
}
// Who hears about a plan (the bell): the people on it.
const peopleOf = (p) => [...new Set([p.lead_id, p.created_by, ...(p.helpers || [])])];

// Parents of the pupil who use the parents app.
const appParents = (studentId) => db('parents as pa').join('student_guardians as g', 'g.phone', 'pa.phone').where({ 'g.student_id': studentId, 'pa.active': true })
  .countDistinct('pa.id as n').first().then((r) => Number(r.n));
async function tellParent(trx, req, p, text) {
  const body = clean(text, 500);
  if (body.length < 10) throw new HttpError(400, 'Write the message to the parent.');
  await notice(trx, { studentId: p.student_id, schoolId: p.school_id, kind: 'support', title: `Support plan for ${p.student || 'your child'}`, body, ref: String(p.id) });
  await trx('support_notes').insert({ plan_id: p.id, kind: 'parent', text: body, created_by: req.user.id });
}

router.get('/meta', requirePage('support'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const classes = await (req.user.role === 'teacher' ? db('classes').whereIn('id', taughtBy(req.user.id)) : db('classes')).where({ school_id: schoolId, active: true })
    .orderBy('level').orderBy('stream').select('id', 'level', 'name', 'short_name', 'stream');
  res.json({ reasons: REASONS, outcomes: OUTCOMES, notes: NOTES, trends: TRENDS, staff: await staffOf(schoolId), today: today(),
    classes: classes.map((c) => ({ id: c.id, level: c.level, label: classLabel(c) })), canWrite: canWrite(req.user), isManager: isManager(req.user), me: req.user.id });
});

// Pupils one may open a plan for (search by name or admission number).
router.get('/pupils', requirePage('support', 'f'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const text = clean(req.query.q, 60);
  const one = req.query.id ? intOf(req.query.id, 'Pupil') : null;   // coming from Students to watch
  if (!one && text.length < 2) return res.json({ pupils: [] });
  let q = db('students as s').leftJoin('classes as c', 'c.id', 's.class_id').where({ 's.school_id': schoolId, 's.status': 'active' })
    .where((w) => (one ? w.where('s.id', one) : w.whereILike('s.full_name', `%${text}%`).orWhereILike('s.admission_no', `%${text}%`)))
    .select('s.id', 's.full_name', 's.admission_no', 's.class_id', 'c.name', 'c.short_name', 'c.stream',
      db.raw(`(SELECT p.id FROM support_plans p WHERE p.student_id = s.id AND p.status = 'open') as open_plan`)).orderBy('s.full_name').limit(20);
  if (req.user.role === 'teacher') q = q.whereIn('s.class_id', taughtBy(req.user.id));
  res.json({ pupils: (await q).map((s) => ({ id: s.id, name: s.full_name, admissionNo: s.admission_no, className: s.class_id ? classLabel(s) : '', openPlan: s.open_plan })) });
});

async function listOf(req) {
  const schoolId = await schoolOf(req, req.query.school);
  let q = visible(base().where('p.school_id', schoolId), req.user);
  const status = ['open', 'closed', 'all'].includes(req.query.status) ? req.query.status : 'open';
  if (status !== 'all') q = q.where('p.status', status);
  if (req.query.class) q = q.where('s.class_id', intOf(req.query.class, 'Class'));
  if (req.query.reason && REASONS[req.query.reason]) q = q.whereRaw('p.reasons @> ?::jsonb', [JSON.stringify([req.query.reason])]);
  if (req.query.mine === '1') q = q.where((w) => w.where('p.lead_id', req.user.id).orWhere('p.created_by', req.user.id).orWhereRaw('p.helpers @> ?::jsonb', [JSON.stringify([req.user.id])]));
  if (req.query.due === '1') q = q.where('p.status', 'open').where('p.review_on', '<=', today());
  const text = clean(req.query.q, 60);
  if (text) q = q.where((w) => w.whereILike('s.full_name', `%${text}%`).orWhereILike('s.admission_no', `%${text}%`));
  const rows = (await q.orderByRaw(`p.status = 'open' DESC, p.review_on, s.full_name`).limit(2000)).map(dates);
  return { schoolId, rows, names: await helperNames(rows) };
}

router.get('/', requirePage('support'), async (req, res) => {
  const { schoolId, rows, names } = await listOf(req);
  const all = await visible(base().where('p.school_id', schoolId), req.user).clearSelect().select('p.status', db.raw('p.review_on::text as review_on'), 'p.outcome', 'p.closed_at');
  const year = today().slice(0, 4);
  const closed = all.filter((p) => p.status === 'closed' && p.outcome !== 'mistake' && p.closed_at && new Date(p.closed_at).getFullYear() === Number(year));
  res.json({ plans: rows.map((p) => planOut(p, req.user, names)),
    counts: { open: all.filter((p) => p.status === 'open').length, due: all.filter((p) => p.status === 'open' && p.review_on <= today()).length,
      closedThisYear: closed.length, met: closed.filter((p) => p.outcome === 'met').length, better: closed.filter((p) => p.outcome === 'better').length } });
});

router.get('/export.xlsx', requirePage('support'), async (req, res) => {
  const { rows, names } = await listOf(req);
  const list = rows.map((p) => planOut(p, req.user, names)).map((p) => ({ ...p, reasons: p.reasonLabels.join(', '), helpers: p.helpers.map((h) => h.name).join(', '),
    status: p.status === 'open' ? (p.due ? 'Open, review due' : 'Open') : `Closed: ${p.outcomeLabel}`, trend: TRENDS[p.lastTrend] || '' }));
  await sendExcel(res, `musabe-support-plans-${today()}`, [{ name: 'Support plans', title: `Support plans, ${dmy(today())}`, columns: [
    { header: 'Pupil', key: 'student', width: 28 }, { header: 'Adm. no', key: 'admissionNo', width: 12 }, { header: 'Class', key: 'className', width: 12 },
    { header: 'Why', key: 'reasons', width: 22 }, { header: 'Problem', key: 'problem', width: 40 }, { header: 'Goal', key: 'goal', width: 36 },
    { header: 'What the school does', key: 'actions', width: 40 }, { header: 'What the parent does', key: 'parentPart', width: 30 },
    { header: 'Teacher in charge', key: 'lead', width: 24 }, { header: 'Helpers', key: 'helpers', width: 28 }, { header: 'Started', key: 'startsOn', type: 'date', width: 12 },
    { header: 'Next review', key: 'reviewOn', type: 'date', width: 12 }, { header: 'Last trend', key: 'trend', width: 11 }, { header: 'Notes', key: 'notes', type: 'int', width: 8 },
    { header: 'Status', key: 'status', width: 22 }, { header: 'Outcome note', key: 'outcomeNote', width: 36 },
  ], rows: list }]);
});

router.get('/:id', requirePage('support'), async (req, res) => {
  const p = await planFor(req, req.params.id);
  const [names, notes, guardians, parents, others] = await Promise.all([
    helperNames([p]),
    db('support_notes as n').join('users as u', 'u.id', 'n.created_by').where('n.plan_id', p.id).orderBy('n.id', 'desc').select('n.*', 'u.full_name as by_name'),
    db('student_guardians').where({ student_id: p.student_id }).orderBy('position').orderBy('id').select('full_name', 'phone', 'relationship'),
    appParents(p.student_id),
    visible(db('support_plans as p').join('students as s', 's.id', 'p.student_id'), req.user).where('p.student_id', p.student_id).whereNot('p.id', p.id)
      .orderBy('p.id', 'desc').select('p.id', 'p.status', 'p.outcome', db.raw('p.starts_on::text as starts_on'), 'p.closed_at', 'p.goal'),
  ]);
  res.json({ plan: planOut(p, req.user, names),
    notes: notes.map((n) => ({ id: n.id, kind: n.kind, kindLabel: NOTES[n.kind], text: n.text, trend: n.trend, trendLabel: TRENDS[n.trend] || null, by: n.by_name, at: n.created_at })),
    guardians: guardians.map((g) => ({ name: g.full_name, phone: g.phone, relationship: g.relationship })), appParents: parents,
    others: others.map((o) => ({ id: o.id, status: o.status, outcome: OUTCOMES[o.outcome] || null, startsOn: o.starts_on, goal: o.goal })) });
});

router.post('/', requirePage('support', 'f'), async (req, res) => {
  const schoolId = await schoolOf(req, req.body.schoolId);
  const pupil = await pupilFor(req, schoolId, req.body.studentId);
  const f = await fieldsOf(req.body, schoolId);
  const tell = req.body.tellParent ? clean(req.body.parentMessage, 500) : '';
  if (req.body.tellParent && tell.length < 10) throw new HttpError(400, 'Write the message to the parent.');
  const plan = await db.transaction(async (trx) => {
    if (await trx('support_plans').where({ student_id: pupil.id, status: 'open' }).first('id')) throw new HttpError(409, `${pupil.full_name} already has an open support plan. Add to that one.`);
    const [row] = await trx('support_plans').insert({ school_id: schoolId, student_id: pupil.id, class_id: pupil.class_id, ...f, reasons: JSON.stringify(f.reasons), helpers: JSON.stringify(f.helpers), created_by: req.user.id }).returning('*');
    await trx('support_notes').insert({ plan_id: row.id, kind: 'open', text: `Opened for: ${f.reasons.map((r) => REASONS[r]).join(', ')}. Next review ${dmy(f.review_on)}.`, created_by: req.user.id });
    if (tell) await tellParent(trx, req, { ...row, student: pupil.full_name }, tell);
    await audit(req, 'support.open', `Support plan opened for ${pupil.full_name}`, { schoolId, detail: { planId: row.id, studentId: pupil.id, userIds: peopleOf(row) } }, trx);
    return row;
  }).catch((e) => { if (e.code === '23505') throw new HttpError(409, `${pupil.full_name} already has an open support plan. Add to that one.`); throw e; });
  res.status(201).json({ id: plan.id });
});

// Change the plan: every change is written in the diary.
router.put('/:id', requirePage('support', 'f'), async (req, res) => {
  const p = await planFor(req, req.params.id);
  if (!mayManage(p, req.user)) throw new HttpError(403, p.status === 'open' ? 'Only the teacher in charge, the one who opened it, the Academic Master, the Head Master or the Discipline Master changes this plan.' : 'This plan is closed.');
  const f = await fieldsOf(req.body, p.school_id, { starts: p.starts_on });
  const staff = new Map((await staffOf(p.school_id)).map((u) => [u.id, u.name]));
  const said = [];
  if (JSON.stringify([...f.reasons].sort()) !== JSON.stringify([...(p.reasons || [])].sort())) said.push(`Why: ${f.reasons.map((r) => REASONS[r]).join(', ')}`);
  if (f.problem !== p.problem) said.push('Problem rewritten');
  if (f.goal !== p.goal) said.push(`Goal: ${f.goal}`);
  if (f.actions !== p.actions) said.push('What the school does rewritten');
  if ((f.parent_part || null) !== (p.parent_part || null)) said.push('What the parent does rewritten');
  if (f.lead_id !== p.lead_id) said.push(`Teacher in charge: ${staff.get(f.lead_id) || ''}`);
  if (JSON.stringify([...f.helpers].sort()) !== JSON.stringify([...(p.helpers || [])].sort())) said.push(`Helpers: ${f.helpers.map((id) => staff.get(id)).join(', ') || 'none'}`);
  if (f.review_on !== p.review_on) said.push(`Next review: ${dmy(f.review_on)}`);
  if (!said.length) return res.json({ ok: true, changed: false });
  const reason = clean(req.body.reason, 300);
  await db.transaction(async (trx) => {
    await trx('support_plans').where({ id: p.id }).update({ reasons: JSON.stringify(f.reasons), problem: f.problem, goal: f.goal, actions: f.actions, parent_part: f.parent_part,
      lead_id: f.lead_id, helpers: JSON.stringify(f.helpers), review_on: f.review_on, updated_by: req.user.id, updated_at: trx.fn.now() });
    await trx('support_notes').insert({ plan_id: p.id, kind: 'change', text: `${said.join('. ')}.${reason ? ` Why: ${reason}` : ''}`.slice(0, 3000), created_by: req.user.id });
    await audit(req, 'support.change', `Support plan of ${p.student} changed`, { schoolId: p.school_id, detail: { planId: p.id, userIds: [...new Set([...peopleOf(p), ...peopleOf({ ...p, ...f })])] } }, trx);
  });
  res.json({ ok: true, changed: true });
});

// A note in the diary: progress, a review (may set the next review date) or a meeting / call with the parent.
router.post('/:id/notes', requirePage('support', 'f'), async (req, res) => {
  const p = await planFor(req, req.params.id);
  if (!mayNote(p, req.user)) throw new HttpError(403, 'This plan is closed.');
  const kind = String(req.body.kind || 'progress');
  if (!['progress', 'review', 'meeting'].includes(kind)) throw new HttpError(400, 'Choose the kind of note.');
  const text = clean(req.body.text, 3000);
  if (text.length < 5) throw new HttpError(400, 'Write the note.');
  const trend = req.body.trend ? String(req.body.trend) : null;
  if (trend && !TRENDS[trend]) throw new HttpError(400, 'Choose better, the same or worse.');
  if (kind === 'review' && !trend) throw new HttpError(400, 'At a review, say if the pupil is better, the same or worse.');
  let next = null;
  if (req.body.nextReview) {
    next = String(req.body.nextReview);
    if (!isDate(next) || next < today() || next > addDays(today(), 366)) throw new HttpError(400, 'Choose a next review date from today, within one year.');
    if (!mayManage(p, req.user) && kind !== 'review') next = null;
  }
  if (kind === 'review' && !next) throw new HttpError(400, 'Choose the date of the next review (or close the plan).');
  await db.transaction(async (trx) => {
    await trx('support_notes').insert({ plan_id: p.id, kind, text: next && next !== p.review_on ? `${text}\nNext review: ${dmy(next)}.` : text, trend, created_by: req.user.id });
    if (next && next !== p.review_on) await trx('support_plans').where({ id: p.id }).update({ review_on: next, updated_by: req.user.id, updated_at: trx.fn.now() });
    await audit(req, 'support.note', `${NOTES[kind]} on the support plan of ${p.student}`, { schoolId: p.school_id, detail: { planId: p.id, userIds: peopleOf(p) } }, trx);
  });
  res.status(201).json({ ok: true });
});

// Tell the parent in the parents app.
router.post('/:id/parent', requirePage('support', 'f'), async (req, res) => {
  const p = await planFor(req, req.params.id);
  if (!mayManage(p, req.user)) throw new HttpError(403, p.status === 'open' ? 'Only the teacher in charge, the one who opened it or the school\'s academic leaders write to the parent.' : 'This plan is closed.');
  await db.transaction(async (trx) => {
    await tellParent(trx, req, p, req.body.text);
    await audit(req, 'support.parent', `Parent told about the support plan of ${p.student}`, { schoolId: p.school_id, detail: { planId: p.id, userIds: peopleOf(p) } }, trx);
  });
  res.status(201).json({ ok: true, appParents: await appParents(p.student_id) });
});

router.post('/:id/close', requirePage('support', 'f'), async (req, res) => {
  const p = await planFor(req, req.params.id);
  if (!mayManage(p, req.user)) throw new HttpError(403, p.status === 'open' ? 'Only the teacher in charge, the one who opened it or the school\'s academic leaders close this plan.' : 'This plan is already closed.');
  const outcome = String(req.body.outcome || '');
  if (!OUTCOMES[outcome]) throw new HttpError(400, 'Choose the outcome.');
  const note = clean(req.body.note, 2000);
  if (note.length < 5) throw new HttpError(400, 'Write what happened (the outcome in a few words).');
  await db.transaction(async (trx) => {
    const n = await trx('support_plans').where({ id: p.id, status: 'open' }).update({ status: 'closed', outcome, outcome_note: note, closed_by: req.user.id, closed_at: trx.fn.now() });
    if (!n) throw new HttpError(409, 'This plan is already closed.');
    await trx('support_notes').insert({ plan_id: p.id, kind: 'close', text: `${OUTCOMES[outcome]}. ${note}`, created_by: req.user.id });
    await audit(req, 'support.close', `Support plan of ${p.student} closed: ${OUTCOMES[outcome]}`, { schoolId: p.school_id, detail: { planId: p.id, userIds: peopleOf(p) } }, trx);
  });
  res.json({ ok: true });
});

// One page to print (for a meeting with the parent, or the file).
router.get('/:id/print.html', requirePage('support'), async (req, res) => {
  const p = await planFor(req, req.params.id);
  const names = await helperNames([p]);
  const o = planOut(p, req.user, names);
  const notes = await db('support_notes as n').join('users as u', 'u.id', 'n.created_by').where('n.plan_id', p.id).orderBy('n.id').select('n.*', 'u.full_name as by_name');
  const school = await db('schools').where({ id: p.school_id }).first('name');
  const nl = (t) => esc(t).replace(/\n/g, '<br>');
  const row = (k, v) => (v ? `<tr><th>${k}</th><td>${v}</td></tr>` : '');
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").set('X-Content-Type-Options', 'nosniff').type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Support plan: ${esc(o.student)}</title>
<style>body{font:14px/1.5 Arial,sans-serif;color:#000;max-width:780px;margin:20px auto;padding:0 18px}header{text-align:center;border-bottom:2px solid #000;margin-bottom:12px;padding-bottom:6px}header h1{font-size:17px;margin:0}header h2{font-size:15px;margin:2px 0}
table{width:100%;border-collapse:collapse;margin:8px 0}th,td{border:1px solid #000;padding:5px 8px;text-align:left;vertical-align:top}th{width:30%;background:#eee}h3{font-size:14.5px;margin:16px 0 6px}
.note{border-bottom:1px solid #bbb;padding:5px 0;page-break-inside:avoid}.note b{font-size:12.5px}.small{font-size:12px;color:#333}.sign{display:grid;grid-template-columns:1fr 1fr 1fr;gap:20px;margin-top:40px}.sign div{border-top:1px solid #000;padding-top:4px;font-size:12px}@media print{body{margin:0}}</style></head><body>
<header><h1>${esc(school?.name)}</h1><h2>PUPIL SUPPORT PLAN</h2><div class="small">Printed ${esc(dmy(today()))}</div></header>
<table>${row('Pupil', `${esc(o.student)}${o.admissionNo ? ` (${esc(o.admissionNo)})` : ''}`)}${row('Class', esc(o.className))}${row('Why', esc(o.reasonLabels.join(', ')))}
${row('The problem', nl(o.problem))}${row('The goal', nl(o.goal))}${row('What the school will do', nl(o.actions))}${row('What the parent is asked to do', nl(o.parentPart || ''))}
${row('Teacher in charge', esc(o.lead))}${row('Helpers', esc(o.helpers.map((h) => h.name).join(', ')))}${row('Started', esc(dmy(o.startsOn)))}
${row(o.status === 'open' ? 'Next review' : 'Closed', esc(o.status === 'open' ? dmy(o.reviewOn) : `${dmy(o.closedAt)}: ${o.outcomeLabel}. ${o.outcomeNote || ''}`))}</table>
<h3>Diary</h3>${notes.map((n) => `<div class="note"><b>${esc(dmy(n.created_at))} · ${esc(NOTES[n.kind])}${n.trend ? ` · ${esc(TRENDS[n.trend])}` : ''} · ${esc(n.by_name)}</b><div>${nl(n.text)}</div></div>`).join('') || '<p>No notes yet.</p>'}
<div class="sign"><div>Teacher in charge</div><div>Parent / guardian</div><div>Head Master / Academic Master</div></div></body></html>`);
});

router.REASONS = REASONS;
module.exports = router;
