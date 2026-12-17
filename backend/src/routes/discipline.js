// Discipline office (2026-12-08). See migration 078.
// - Any teacher reports a case (pupil, day, place, kind, how serious, what happened, witnesses) and sees the cases he/she
//   reported. The Discipline Master, the Second Master and the Head Master see all cases of the school and run them:
//   notes while looking into it, the decision (warning ... expulsion), telling the parent, a follow-up date, closing.
// - A suspension or an expulsion decided by the Discipline or Second Master waits for the Head Master, who approves it or
//   sends it back. A case reported by mistake is dismissed with a reason. Nothing is deleted; every step is in the diary.
// - The register: every case with filters and Excel; pupil by pupil (how many cases, how serious, the last one).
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
const CATEGORIES = { late: 'Lateness', truancy: 'Absent without permission / skipping lessons', uniform: 'Uniform / appearance', fighting: 'Fighting', bullying: 'Bullying',
  theft: 'Theft', cheating: 'Cheating in a test or exam', damage: 'Damaging property', disrespect: 'Disrespect / bad language', phone: 'Phone or forbidden item',
  drugs: 'Alcohol, smoking or drugs', escape: 'Leaving school without permission', other: 'Other' };
const SEVERITY = { minor: 'Minor', serious: 'Serious', major: 'Major' };
const ACTIONS = { warning: 'Warning', counselling: 'Counselling', punishment: 'Punishment (work)', detention: 'Detention', parent: 'Parent called to school',
  suspension: 'Suspension', expulsion: 'Expulsion (recommended to the Board)', none: 'No action (not proven)' };
const HEAD_ONLY = ['suspension', 'expulsion'];
const TOLD = { meeting: 'Met at school', phone: 'Phone call', app: 'Parents app', letter: 'Letter' };
const NOTES = { report: 'Reported', note: 'Note', change: 'Changed', decision: 'Decision', head: 'Head Master', parent: 'Parent told', follow: 'Follow-up', close: 'Closed', dismiss: 'Dismissed' };
const STATUS = { open: 'Open', waiting: 'Waiting for the Head Master', decided: 'Decided', closed: 'Closed', dismissed: 'Dismissed' };
const OFFICE = ['disc', 'second', 'head'];
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const clean = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const intOf = (v, what) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new HttpError(400, `${what} is not valid.`); return n; };
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const isOffice = (u) => OFFICE.includes(u.role);
const classLabel = (c) => [c.short_name || c.c_name || c.name, c.stream].filter(Boolean).join(' ');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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

// Teachers see only the cases they reported; everyone else with the page sees the school's.
const visible = (q, user) => (pageAccess(user.role, 'discipline') === 'f' && !isOffice(user) ? q.where('d.reported_by', user.id) : q);
const base = () => db('discipline_cases as d').join('students as s', 's.id', 'd.student_id').leftJoin('classes as c', 'c.id', 'd.class_id')
  .join('users as r', 'r.id', 'd.reported_by').leftJoin('users as k', 'k.id', 'd.decided_by').leftJoin('users as h', 'h.id', 'd.head_by').leftJoin('users as z', 'z.id', 'd.closed_by')
  .select('d.*', db.raw('d.happened_on::text as happened_t'), db.raw('d.suspension_from::text as susp_t'), db.raw('d.parent_told_on::text as told_t'), db.raw('d.follow_up_on::text as follow_t'),
    's.full_name as student', 's.admission_no', 's.sex', 's.class_id as now_class_id', 'c.name as c_name', 'c.short_name', 'c.stream', 'c.level',
    'r.full_name as reporter', 'k.full_name as decider', 'h.full_name as head_name', 'z.full_name as closer');

const caseOut = (d, user) => ({
  id: d.id, number: d.number, schoolId: d.school_id, studentId: d.student_id, student: d.student, admissionNo: d.admission_no, sex: d.sex,
  className: d.c_name || d.short_name ? classLabel(d) : '', level: d.level, happenedOn: d.happened_t, place: d.place, category: d.category, categoryLabel: CATEGORIES[d.category],
  severity: d.severity, severityLabel: SEVERITY[d.severity], what: d.what, witnesses: d.witnesses, reporter: d.reporter, reportedAt: d.reported_at, mine: d.reported_by === user.id,
  status: d.status, statusLabel: STATUS[d.status], action: d.action, actionLabel: ACTIONS[d.action] || null, actionNote: d.action_note,
  suspensionDays: d.suspension_days, suspensionFrom: d.susp_t, suspensionTo: d.susp_t && d.suspension_days ? addDays(d.susp_t, d.suspension_days - 1) : null,
  decidedBy: d.decider, decidedAt: d.decided_at, headBy: d.head_name, headAt: d.head_at, parentTold: d.parent_told, parentToldLabel: TOLD[d.parent_told] || null, parentToldOn: d.told_t,
  followUpOn: d.follow_t, followDue: !!d.follow_t && d.follow_t <= today() && ['decided'].includes(d.status), closedBy: d.closer, closedAt: d.closed_at, closeNote: d.close_note,
  canRun: canRun(d, user), canHead: d.status === 'waiting' && user.role === 'head',
});
const canRun = (d, user) => isOffice(user) && pageAccess(user.role, 'discipline') === 'f' && !['closed', 'dismissed'].includes(d.status);

async function caseFor(req, id) {
  const d = await visible(base().where('d.id', intOf(id, 'Case')), req.user).first();
  if (!d || (!allSchools(req.user) && d.school_id !== req.user.school_id)) throw new HttpError(404, 'Case not found.');
  return d;
}
const office = (req, d) => { if (!canRun(d, req.user)) throw new HttpError(403, ['closed', 'dismissed'].includes(d.status) ? 'This case is finished.' : 'Only the Discipline Master, the Second Master or the Head Master does this.'); };
const write = async (trx, req, d, kind, text, action, summary, extra = {}) => {
  await trx('discipline_notes').insert({ case_id: d.id, kind, text: clean(text, 3000), created_by: req.user.id });
  await audit(req, action, summary, { schoolId: d.school_id, detail: { caseId: d.id, userId: d.reported_by, ...extra } }, trx);
};

router.get('/meta', requirePage('discipline'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const classes = await db('classes').where({ school_id: schoolId, active: true }).orderBy('level').orderBy('stream').select('id', 'level', 'name', 'short_name', 'stream');
  res.json({ categories: CATEGORIES, severity: SEVERITY, actions: ACTIONS, headOnly: HEAD_ONLY, told: TOLD, notes: NOTES, status: STATUS, today: today(),
    classes: classes.map((c) => ({ id: c.id, level: c.level, label: classLabel(c) })), canReport: pageAccess(req.user.role, 'discipline') === 'f', office: isOffice(req.user), isHead: req.user.role === 'head' });
});

// Pupils to report (search by name or admission number). Any active pupil of the school.
router.get('/pupils', requirePage('discipline', 'f'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const text = clean(req.query.q, 60);
  if (text.length < 2) return res.json({ pupils: [] });
  const rows = await db('students as s').leftJoin('classes as c', 'c.id', 's.class_id').where({ 's.school_id': schoolId, 's.status': 'active' })
    .where((w) => w.whereILike('s.full_name', `%${text}%`).orWhereILike('s.admission_no', `%${text}%`))
    .select('s.id', 's.full_name', 's.admission_no', 'c.name', 'c.short_name', 'c.stream').orderBy('s.full_name').limit(20);
  res.json({ pupils: rows.map((s) => ({ id: s.id, name: s.full_name, admissionNo: s.admission_no, className: s.name || s.short_name ? classLabel(s) : '' })) });
});

function filtered(req, schoolId) {
  let q = visible(base().where('d.school_id', schoolId), req.user);
  const status = String(req.query.status || 'active');
  if (status === 'active') q = q.whereIn('d.status', ['open', 'waiting', 'decided']);
  else if (STATUS[status]) q = q.where('d.status', status);
  if (req.query.class) q = q.where('d.class_id', intOf(req.query.class, 'Class'));
  if (req.query.category && CATEGORIES[req.query.category]) q = q.where('d.category', req.query.category);
  if (req.query.severity && SEVERITY[req.query.severity]) q = q.where('d.severity', req.query.severity);
  if (req.query.student) q = q.where('d.student_id', intOf(req.query.student, 'Pupil'));
  if (req.query.from) { if (!isDate(req.query.from)) throw new HttpError(400, 'The first day is not valid.'); q = q.where('d.happened_on', '>=', req.query.from); }
  if (req.query.to) { if (!isDate(req.query.to)) throw new HttpError(400, 'The last day is not valid.'); q = q.where('d.happened_on', '<=', req.query.to); }
  if (req.query.follow === '1') q = q.where('d.status', 'decided').whereNotNull('d.follow_up_on').where('d.follow_up_on', '<=', today());
  const text = clean(req.query.q, 60);
  if (text) q = q.where((w) => w.whereILike('s.full_name', `%${text}%`).orWhereILike('s.admission_no', `%${text}%`).orWhereILike('d.number', `%${text}%`));
  return q;
}

router.get('/', requirePage('discipline'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const rows = await filtered(req, schoolId).orderBy('d.happened_on', 'desc').orderBy('d.id', 'desc').limit(1001);
  const all = await visible(db('discipline_cases as d').where('d.school_id', schoolId), req.user)
    .select('d.status', db.raw('d.follow_up_on::text as f'), db.raw('d.happened_on::text as h'), 'd.severity');
  const month = today().slice(0, 7);
  res.json({ cases: rows.slice(0, 1000).map((d) => caseOut(d, req.user)), more: rows.length > 1000,
    counts: { open: all.filter((d) => d.status === 'open').length, waiting: all.filter((d) => d.status === 'waiting').length,
      follow: all.filter((d) => d.status === 'decided' && d.f && d.f <= today()).length, month: all.filter((d) => d.h.startsWith(month)).length,
      serious: all.filter((d) => d.h.startsWith(month) && d.severity !== 'minor').length } });
});

// Pupil by pupil: how many cases (not dismissed) in the period, how serious, the last one.
router.get('/pupils-register', requirePage('discipline'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  if (!isOffice(req.user) && pageAccess(req.user.role, 'discipline') === 'f') throw new HttpError(403, 'The register is kept by the discipline office.');
  const rows = await filtered({ ...req, query: { ...req.query, status: 'all' } }, schoolId).whereNot('d.status', 'dismissed');
  const by = new Map();
  for (const d of rows) {
    const x = by.get(d.student_id) || { studentId: d.student_id, student: d.student, admissionNo: d.admission_no, className: d.c_name || d.short_name ? classLabel(d) : '', cases: 0, minor: 0, serious: 0, major: 0, last: null, lastCategory: null, suspensions: 0 };
    x.cases += 1; x[d.severity] += 1; if (d.action === 'suspension' && ['decided', 'closed'].includes(d.status)) x.suspensions += 1;
    if (!x.last || d.happened_t > x.last) { x.last = d.happened_t; x.lastCategory = CATEGORIES[d.category]; }
    by.set(d.student_id, x);
  }
  res.json({ pupils: [...by.values()].sort((a, b) => b.major - a.major || b.serious - a.serious || b.cases - a.cases || a.student.localeCompare(b.student)) });
});

router.get('/export.xlsx', requirePage('discipline'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const rows = (await filtered(req, schoolId).orderBy('d.happened_on').orderBy('d.id').limit(20000)).map((d) => caseOut(d, req.user));
  await sendExcel(res, `musabe-discipline-register-${today()}`, [{ name: 'Discipline register', title: `Discipline register, printed ${dmy(today())}`, columns: [
    { header: 'Number', key: 'number', width: 14 }, { header: 'Day', key: 'happenedOn', width: 12 }, { header: 'Pupil', key: 'student', width: 28 }, { header: 'Adm. no', key: 'admissionNo', width: 12 },
    { header: 'Class', key: 'className', width: 12 }, { header: 'Kind', key: 'categoryLabel', width: 24 }, { header: 'How serious', key: 'severityLabel', width: 10 }, { header: 'Place', key: 'place', width: 16 },
    { header: 'What happened', key: 'what', width: 44 }, { header: 'Witnesses', key: 'witnesses', width: 24 }, { header: 'Reported by', key: 'reporter', width: 22 },
    { header: 'Action', key: 'actionLabel', width: 22 }, { header: 'Action details', key: 'actionNote', width: 32 }, { header: 'Suspension days', key: 'suspensionDays', type: 'int', width: 10 },
    { header: 'Parent told', key: 'parentToldLabel', width: 14 }, { header: 'Parent told on', key: 'parentToldOn', width: 12 }, { header: 'Status', key: 'statusLabel', width: 16 }, { header: 'Closing note', key: 'closeNote', width: 30 },
  ], rows }]);
});

router.get('/:id', requirePage('discipline'), async (req, res) => {
  const d = await caseFor(req, req.params.id);
  const [notes, guardians, others] = await Promise.all([
    db('discipline_notes as n').join('users as u', 'u.id', 'n.created_by').where('n.case_id', d.id).orderBy('n.id', 'desc').select('n.*', 'u.full_name as by_name'),
    isOffice(req.user) || pageAccess(req.user.role, 'discipline') === 'v' ? db('student_guardians').where({ student_id: d.student_id }).orderBy('position').orderBy('id').select('full_name', 'phone', 'relationship') : [],
    visible(db('discipline_cases as d').where('d.student_id', d.student_id).whereNot('d.id', d.id), req.user).orderBy('d.happened_on', 'desc')
      .select('d.id', 'd.number', db.raw('d.happened_on::text as day'), 'd.category', 'd.severity', 'd.status', 'd.action'),
  ]);
  const plan = await db('support_plans').where({ student_id: d.student_id, status: 'open' }).first('id');
  res.json({ case: caseOut(d, req.user), notes: notes.map((n) => ({ id: n.id, kind: n.kind, kindLabel: NOTES[n.kind], text: n.text, by: n.by_name, at: n.created_at })),
    guardians: guardians.map((g) => ({ name: g.full_name, phone: g.phone, relationship: g.relationship })), supportPlan: plan?.id || null,
    others: others.map((o) => ({ id: o.id, number: o.number, day: o.day, category: CATEGORIES[o.category], severity: o.severity, status: STATUS[o.status], action: ACTIONS[o.action] || null })) });
});

// Report a case.
router.post('/', requirePage('discipline', 'f'), async (req, res) => {
  const schoolId = await schoolOf(req, req.body.schoolId);
  const s = await db('students').where({ id: intOf(req.body.studentId, 'Pupil'), school_id: schoolId }).first('id', 'full_name', 'class_id', 'status');
  if (!s) throw new HttpError(404, 'Pupil not found.');
  if (s.status !== 'active') throw new HttpError(400, 'This pupil is not active in the school.');
  const happenedOn = String(req.body.happenedOn || today());
  if (!isDate(happenedOn) || happenedOn > today() || happenedOn < addDays(today(), -366)) throw new HttpError(400, 'Choose the day it happened (today or before, within a year).');
  const category = String(req.body.category || ''); const severity = String(req.body.severity || '');
  if (!CATEGORIES[category]) throw new HttpError(400, 'Choose what kind of case it is.');
  if (!SEVERITY[severity]) throw new HttpError(400, 'Choose how serious it is.');
  const what = clean(req.body.what, 3000);
  if (what.length < 10) throw new HttpError(400, 'Write what happened (at least a short sentence).');
  const out = await db.transaction(async (trx) => {
    await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`discipline_cases:${schoolId}`]);
    const [{ n }] = await trx('discipline_cases').where({ school_id: schoolId }).max('seq as n');
    const seq = (Number(n) || 0) + 1;
    const school = await trx('schools').where({ id: schoolId }).first('receipt_prefix');
    const number = `${school.receipt_prefix}/DC.${String(seq).padStart(4, '0')}`;
    const [row] = await trx('discipline_cases').insert({ school_id: schoolId, seq, number, student_id: s.id, class_id: s.class_id, happened_on: happenedOn, place: clean(req.body.place, 120) || null,
      category, severity, what, witnesses: clean(req.body.witnesses, 1000) || null, reported_by: req.user.id }).returning('*');
    await trx('discipline_notes').insert({ case_id: row.id, kind: 'report', text: `${CATEGORIES[category]} (${SEVERITY[severity].toLowerCase()}) on ${dmy(happenedOn)}.`, created_by: req.user.id });
    await audit(req, 'discipline.report', `${number}: ${CATEGORIES[category]} (${SEVERITY[severity].toLowerCase()}) by ${s.full_name}`, { schoolId, detail: { caseId: row.id, studentId: s.id } }, trx);
    return { id: row.id, number };
  });
  res.status(201).json(out);
});

// A note while looking into the case (anyone who runs cases, or the teacher who reported it while it is open).
router.post('/:id/notes', requirePage('discipline', 'f'), async (req, res) => {
  const d = await caseFor(req, req.params.id);
  if (!canRun(d, req.user) && !(d.reported_by === req.user.id && d.status === 'open')) throw new HttpError(403, 'You cannot write on this case now.');
  const text = clean(req.body.text, 3000);
  if (text.length < 3) throw new HttpError(400, 'Write the note.');
  const kind = req.body.followUp ? 'follow' : 'note';
  await db.transaction(async (trx) => {
    await write(trx, req, d, kind, text, 'discipline.note', `${NOTES[kind]} on ${d.number} (${d.student})`);
    await trx('discipline_cases').where({ id: d.id }).update({ updated_at: trx.fn.now() });
  });
  res.status(201).json({ ok: true });
});

// Correct the facts (the office only, before it is finished).
router.put('/:id', requirePage('discipline', 'f'), async (req, res) => {
  const d = await caseFor(req, req.params.id);
  office(req, d);
  const happenedOn = String(req.body.happenedOn || d.happened_t);
  if (!isDate(happenedOn) || happenedOn > today()) throw new HttpError(400, 'Choose the day it happened.');
  const category = String(req.body.category || d.category); const severity = String(req.body.severity || d.severity);
  if (!CATEGORIES[category] || !SEVERITY[severity]) throw new HttpError(400, 'Choose the kind and how serious it is.');
  const what = clean(req.body.what ?? d.what, 3000);
  if (what.length < 10) throw new HttpError(400, 'Write what happened.');
  const place = clean(req.body.place ?? d.place, 120) || null; const witnesses = clean(req.body.witnesses ?? d.witnesses, 1000) || null;
  const said = [];
  if (happenedOn !== d.happened_t) said.push(`Day: ${dmy(happenedOn)}`);
  if (category !== d.category) said.push(`Kind: ${CATEGORIES[category]}`);
  if (severity !== d.severity) said.push(`How serious: ${SEVERITY[severity]}`);
  if (place !== (d.place || null)) said.push(`Place: ${place || 'none'}`);
  if (what !== d.what) said.push('What happened rewritten');
  if (witnesses !== (d.witnesses || null)) said.push(`Witnesses: ${witnesses || 'none'}`);
  if (!said.length) return res.json({ ok: true, changed: false });
  await db.transaction(async (trx) => {
    await trx('discipline_cases').where({ id: d.id }).update({ happened_on: happenedOn, category, severity, place, what, witnesses, updated_at: trx.fn.now() });
    await write(trx, req, d, 'change', `${said.join('. ')}.`, 'discipline.change', `${d.number} changed`);
  });
  res.json({ ok: true, changed: true });
});

// The decision. Suspension / expulsion by someone else than the Head Master waits for him/her.
router.post('/:id/decide', requirePage('discipline', 'f'), async (req, res) => {
  const d = await caseFor(req, req.params.id);
  office(req, d);
  if (d.status === 'waiting' && req.user.role !== 'head') throw new HttpError(409, 'This decision is waiting for the Head Master.');
  const action = String(req.body.action || '');
  if (!ACTIONS[action]) throw new HttpError(400, 'Choose the action.');
  const note = clean(req.body.note, 2000);
  if (note.length < 3) throw new HttpError(400, action === 'none' ? 'Write why there is no action.' : 'Write the details of the action (what, how long, who checks it).');
  let days = null; let from = null;
  if (action === 'suspension') {
    days = Number(req.body.suspensionDays);
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new HttpError(400, 'A suspension is from 1 to 90 days.');
    from = String(req.body.suspensionFrom || '');
    if (!isDate(from) || from < addDays(today(), -30) || from > addDays(today(), 60)) throw new HttpError(400, 'Choose the first day of the suspension.');
  }
  let follow = null;
  if (req.body.followUpOn) { follow = String(req.body.followUpOn); if (!isDate(follow) || follow < today() || follow > addDays(today(), 366)) throw new HttpError(400, 'Choose a follow-up day from today.'); }
  const needsHead = HEAD_ONLY.includes(action) && req.user.role !== 'head';
  const status = needsHead ? 'waiting' : 'decided';
  await db.transaction(async (trx) => {
    await trx('discipline_cases').where({ id: d.id }).update({ status, action, action_note: note, suspension_days: days, suspension_from: from, follow_up_on: follow,
      decided_by: req.user.id, decided_at: trx.fn.now(), head_by: !needsHead && req.user.role === 'head' ? req.user.id : null, head_at: !needsHead && req.user.role === 'head' ? trx.fn.now() : null, updated_at: trx.fn.now() });
    const what = `${ACTIONS[action]}${days ? `: ${days} day${days > 1 ? 's' : ''} from ${dmy(from)}` : ''}. ${note}${follow ? ` Follow up on ${dmy(follow)}.` : ''}${needsHead ? ' Sent to the Head Master to approve.' : ''}`;
    await write(trx, req, d, 'decision', what, needsHead ? 'discipline.ask_head' : 'discipline.decide', `${d.number} (${d.student}): ${ACTIONS[action]}${needsHead ? ', for the Head Master' : ''}`);
  });
  res.json({ ok: true, status });
});

// The Head Master approves a suspension / expulsion, or sends it back with a note.
router.post('/:id/head', requirePage('discipline', 'f'), async (req, res) => {
  const d = await caseFor(req, req.params.id);
  if (req.user.role !== 'head') throw new HttpError(403, 'Only the Head Master approves a suspension or an expulsion.');
  if (d.status !== 'waiting') throw new HttpError(409, 'Nothing is waiting for you on this case.');
  const approve = req.body.approve === true;
  const note = clean(req.body.note, 1000);
  if (!approve && note.length < 3) throw new HttpError(400, 'Write why it goes back.');
  await db.transaction(async (trx) => {
    await trx('discipline_cases').where({ id: d.id }).update({ status: approve ? 'decided' : 'open', head_by: req.user.id, head_at: trx.fn.now(), updated_at: trx.fn.now() });
    await write(trx, req, d, 'head', approve ? `Approved: ${ACTIONS[d.action]}.${note ? ` ${note}` : ''}` : `Sent back: ${note}`, approve ? 'discipline.head_approve' : 'discipline.head_return',
      `${d.number} (${d.student}): ${ACTIONS[d.action]} ${approve ? 'approved' : 'sent back'} by the Head Master`);
  });
  res.json({ ok: true });
});

// The parent was told (meeting, phone, letter), or is told now in the parents app.
router.post('/:id/parent', requirePage('discipline', 'f'), async (req, res) => {
  const d = await caseFor(req, req.params.id);
  office(req, d);
  const how = String(req.body.how || '');
  if (!TOLD[how]) throw new HttpError(400, 'Choose how the parent was told.');
  const on = how === 'app' ? today() : String(req.body.on || today());
  if (!isDate(on) || on > today() || on < d.happened_t) throw new HttpError(400, 'Choose the day the parent was told.');
  const text = clean(req.body.text, how === 'app' ? 500 : 2000);
  if (text.length < (how === 'app' ? 10 : 3)) throw new HttpError(400, how === 'app' ? 'Write the message to the parent.' : 'Write what was said.');
  await db.transaction(async (trx) => {
    await trx('discipline_cases').where({ id: d.id }).update({ parent_told: how, parent_told_on: on, updated_at: trx.fn.now() });
    if (how === 'app') await notice(trx, { studentId: d.student_id, schoolId: d.school_id, kind: 'discipline', title: `Discipline: ${d.student}`, body: text, ref: d.number });
    await write(trx, req, d, 'parent', `${TOLD[how]}, ${dmy(on)}: ${text}`, 'discipline.parent', `Parent of ${d.student} told about ${d.number}`);
  });
  res.status(201).json({ ok: true });
});

router.post('/:id/close', requirePage('discipline', 'f'), async (req, res) => {
  const d = await caseFor(req, req.params.id);
  office(req, d);
  if (d.status !== 'decided') throw new HttpError(409, d.status === 'waiting' ? 'The Head Master has not approved the decision yet.' : 'Decide the action first, or dismiss the case.');
  const note = clean(req.body.note, 2000);
  if (note.length < 3) throw new HttpError(400, 'Write how it ended (for example: punishment done, behaviour better).');
  await db.transaction(async (trx) => {
    await trx('discipline_cases').where({ id: d.id }).update({ status: 'closed', close_note: note, closed_by: req.user.id, closed_at: trx.fn.now(), updated_at: trx.fn.now() });
    await write(trx, req, d, 'close', note, 'discipline.close', `${d.number} (${d.student}) closed`);
  });
  res.json({ ok: true });
});

router.post('/:id/dismiss', requirePage('discipline', 'f'), async (req, res) => {
  const d = await caseFor(req, req.params.id);
  office(req, d);
  if (!['open', 'waiting'].includes(d.status)) throw new HttpError(409, 'A decided case is closed, not dismissed.');
  const note = clean(req.body.note, 2000);
  if (note.length < 5) throw new HttpError(400, 'Write why the case is dismissed.');
  await db.transaction(async (trx) => {
    await trx('discipline_cases').where({ id: d.id }).update({ status: 'dismissed', close_note: note, closed_by: req.user.id, closed_at: trx.fn.now(), updated_at: trx.fn.now() });
    await write(trx, req, d, 'dismiss', note, 'discipline.dismiss', `${d.number} (${d.student}) dismissed`);
  });
  res.json({ ok: true });
});

// One case on paper (the file, or for the parent to sign).
router.get('/:id/print.html', requirePage('discipline'), async (req, res) => {
  const d = await caseFor(req, req.params.id);
  const o = caseOut(d, req.user);
  const notes = await db('discipline_notes as n').join('users as u', 'u.id', 'n.created_by').where('n.case_id', d.id).orderBy('n.id').select('n.*', 'u.full_name as by_name');
  const school = await db('schools').where({ id: d.school_id }).first('name');
  const nl = (t) => esc(t).replace(/\n/g, '<br>');
  const row = (k, v) => (v ? `<tr><th>${k}</th><td>${v}</td></tr>` : '');
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").set('X-Content-Type-Options', 'nosniff').type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(o.number)} ${esc(o.student)}</title>
<style>body{font:14px/1.5 Arial,sans-serif;color:#000;max-width:780px;margin:20px auto;padding:0 18px}header{text-align:center;border-bottom:2px solid #000;margin-bottom:12px;padding-bottom:6px}header h1{font-size:17px;margin:0}header h2{font-size:15px;margin:2px 0}
table{width:100%;border-collapse:collapse;margin:8px 0}th,td{border:1px solid #000;padding:5px 8px;text-align:left;vertical-align:top}th{width:28%;background:#eee}h3{font-size:14.5px;margin:16px 0 6px}
.note{border-bottom:1px solid #bbb;padding:5px 0;page-break-inside:avoid}.note b{font-size:12.5px}.small{font-size:12px}.sign{display:grid;grid-template-columns:1fr 1fr 1fr;gap:20px;margin-top:40px}.sign div{border-top:1px solid #000;padding-top:4px;font-size:12px}@media print{body{margin:0}}</style></head><body>
<header><h1>${esc(school?.name)}</h1><h2>DISCIPLINE CASE ${esc(o.number)}</h2><div class="small">Printed ${esc(dmy(today()))}</div></header>
<table>${row('Pupil', `${esc(o.student)}${o.admissionNo ? ` (${esc(o.admissionNo)})` : ''}`)}${row('Class', esc(o.className))}${row('Day and place', esc(`${dmy(o.happenedOn)}${o.place ? `, ${o.place}` : ''}`))}
${row('Kind', esc(`${o.categoryLabel} (${o.severityLabel.toLowerCase()})`))}${row('What happened', nl(o.what))}${row('Witnesses', nl(o.witnesses || ''))}${row('Reported by', esc(`${o.reporter}, ${dmy(o.reportedAt)}`))}
${row('Action', o.actionLabel ? esc(`${o.actionLabel}${o.suspensionDays ? `: ${o.suspensionDays} day${o.suspensionDays > 1 ? 's' : ''}, ${dmy(o.suspensionFrom)} to ${dmy(o.suspensionTo)}` : ''}`) + (o.actionNote ? `<br>${nl(o.actionNote)}` : '') : '')}
${row('Decided by', esc(o.decidedBy ? `${o.decidedBy}${o.headBy && o.headBy !== o.decidedBy ? `; approved by ${o.headBy}` : ''}` : ''))}${row('Parent told', esc(o.parentToldLabel ? `${o.parentToldLabel}, ${dmy(o.parentToldOn)}` : ''))}
${row('Status', esc(o.statusLabel + (o.closeNote ? `: ${o.closeNote}` : '')))}</table>
<h3>Diary</h3>${notes.map((n) => `<div class="note"><b>${esc(dmy(n.created_at))} · ${esc(NOTES[n.kind])} · ${esc(n.by_name)}</b><div>${nl(n.text)}</div></div>`).join('')}
<div class="sign"><div>Pupil</div><div>Parent / guardian</div><div>Discipline Master / Head Master</div></div></body></html>`);
});

router.CATEGORIES = CATEGORIES;
module.exports = router;
