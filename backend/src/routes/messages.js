// Messages to parents, ready for WhatsApp (2026-12-08). See migration 081 and lib/whatsapp.js.
// - The office writes a message (from a template or new) for the whole school, some classes or chosen pupils.
// - When sent, it goes to the parents app of every pupil chosen (unless switched off), and it is kept for ever.
// - Then the message can be copied or shared into the school's WhatsApp groups, or opened in a WhatsApp chat with
//   each parent (the text is ready, with the child's name). Each share is written in the log.
// Words in the text: {child} the child's name ("your child" in a group), {class} the class, {school} the school.
// Parts in [brackets] in a template must be filled in before the message can be sent.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES, pageAccess } = require('../auth/roles');
const { sendExcel } = require('../lib/excel');
const { chatLink, shareLink, intl } = require('../lib/whatsapp');

const router = express.Router();
router.use(requireAuth);

const CATEGORIES = { fees: 'Fees', meeting: 'Meeting', calendar: 'Opening and closing', results: 'Results', health: 'Health', other: 'Other' };
const LANGS = { en: 'English', sw: 'Kiswahili' };
const WORDS = { en: { child: 'your child' }, sw: { child: 'mtoto wako' } };
const AUDIENCE = { school: 'The whole school', classes: 'Classes', pupils: 'Chosen pupils' };
const clean = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max + 1);
const intOf = (v, what) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new HttpError(400, `${what} is not valid.`); return n; };
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const classLabel = (c) => [c.short_name || c.name, c.stream].filter(Boolean).join(' ');

async function schoolOf(req, wanted) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(wanted);
  if (!id) throw new HttpError(400, 'Choose a school first (top of the page).');
  if (!(await db('schools').where({ id }).first('id'))) throw new HttpError(404, 'School not found.');
  return id;
}

// The text for one family, or for a group (no child: "your child"; the class only when one class was chosen).
function fill(body, { child = '', cls = '', school = '' }, lang = 'en') {
  let t = String(body);
  if (!cls) t = t.replace(/\s*\(\{class\}\)/g, '');
  return t.replace(/\{child\}/g, child || WORDS[lang]?.child || WORDS.en.child).replace(/\{class\}/g, cls).replace(/\{school\}/g, school)
    .replace(/[ \t]{2,}/g, ' ').replace(/ ([.,])/g, '$1').trim();
}

function textOf(b) {
  const title = clean(b.title, 120); const body = clean(b.body, 1000);
  if (title.length < 3) throw new HttpError(400, 'Write a short title (at least 3 letters).');
  if (title.length > 120) throw new HttpError(400, 'The title is too long (at most 120 letters).');
  if (body.length < 10) throw new HttpError(400, 'Write the message (at least 10 letters).');
  if (body.length > 1000) throw new HttpError(400, 'The message is too long (at most 1000 letters).');
  return { title, body };
}

// The pupils a message is for: active pupils of the school.
async function pupilsFor(schoolId, b) {
  const audience = String(b.audience || '');
  if (!AUDIENCE[audience]) throw new HttpError(400, 'Choose who the message is for.');
  const q = db('students as s').leftJoin('classes as c', 'c.id', 's.class_id').where({ 's.school_id': schoolId, 's.status': 'active' })
    .select('s.id', 's.full_name', 's.admission_no', 's.class_id', 'c.name', 'c.short_name', 'c.stream', 'c.level').orderBy('c.level').orderBy('c.stream').orderBy('s.full_name');
  let classIds = null;
  if (audience === 'classes') {
    classIds = [...new Set((Array.isArray(b.classIds) ? b.classIds : []).map((x) => intOf(x, 'Class')))];
    if (!classIds.length) throw new HttpError(400, 'Choose at least one class.');
    if (classIds.length > 100) throw new HttpError(400, 'Too many classes.');
    const found = await db('classes').where({ school_id: schoolId, active: true }).whereIn('id', classIds).count({ n: '*' }).first();
    if (Number(found.n) !== classIds.length) throw new HttpError(400, 'A class chosen is not a class of this school.');
    q.whereIn('s.class_id', classIds);
  } else if (audience === 'pupils') {
    const ids = [...new Set((Array.isArray(b.studentIds) ? b.studentIds : []).map((x) => intOf(x, 'Pupil')))];
    if (!ids.length) throw new HttpError(400, 'Choose at least one pupil.');
    if (ids.length > 300) throw new HttpError(400, 'At most 300 chosen pupils: choose classes instead.');
    q.whereIn('s.id', ids);
    const list = await q;
    if (list.length !== ids.length) throw new HttpError(400, 'A pupil chosen is not an active pupil of this school.');
    return { audience, classIds, pupils: list };
  }
  return { audience, classIds, pupils: await q };
}

// Parent phones of these pupils: { studentId: [{ name, relationship, phone }] }
async function parentsOf(ids) {
  const by = new Map();
  for (let i = 0; i < ids.length; i += 5000) {
    const rows = await db('student_guardians').whereIn('student_id', ids.slice(i, i + 5000)).whereNotNull('phone').orderBy('position')
      .select('student_id', 'full_name', 'relationship', 'phone');
    for (const g of rows) {
      if (!String(g.phone).trim()) continue;
      const list = by.get(g.student_id) || [];
      if (!list.some((x) => x.phone === g.phone)) list.push({ name: g.full_name, relationship: g.relationship, phone: g.phone });
      by.set(g.student_id, list);
    }
  }
  return by;
}
const countPhones = (by) => { const all = new Set(); for (const l of by.values()) for (const p of l) all.add(intl(p.phone) || p.phone); return all.size; };

// ---------- What can be chosen ----------
router.get('/meta', requirePage('messages'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const school = await db('schools').where({ id: schoolId }).first('id', 'name', 'short_name');
  const classes = await db('classes as c').where({ 'c.school_id': schoolId, 'c.active': true })
    .select('c.id', 'c.level', 'c.name', 'c.short_name', 'c.stream',
      db('students as s').whereRaw('s.class_id = c.id').where('s.status', 'active').count('*').as('pupils'),
      db('students as s').whereRaw('s.class_id = c.id').where('s.status', 'active')
        .whereExists(db('student_guardians as g').whereRaw('g.student_id = s.id').whereNotNull('g.phone').select(db.raw('1'))).count('*').as('reach'))
    .orderBy('c.level').orderBy('c.stream');
  const templates = await db('parent_message_templates').where({ active: true }).where((w) => w.whereNull('school_id').orWhere('school_id', schoolId))
    .orderBy('category').orderBy('lang').orderBy('title');
  res.json({ schoolId, school: { name: school.name, shortName: school.short_name || school.name }, categories: CATEGORIES, langs: LANGS,
    classes: classes.map((c) => ({ id: c.id, level: c.level, label: classLabel(c), pupils: Number(c.pupils), reach: Number(c.reach) })),
    templates: templates.map(tplOut) });
});

// How many pupils and parent phones a message would reach.
router.post('/count', requirePage('messages', 'f'), async (req, res) => {
  const schoolId = await schoolOf(req, req.body.schoolId);
  const { pupils } = await pupilsFor(schoolId, req.body);
  const by = await parentsOf(pupils.map((p) => p.id));
  res.json({ children: pupils.length, withPhone: pupils.filter((p) => by.has(p.id)).length, phones: countPhones(by) });
});

// Find a pupil (for "chosen pupils").
router.get('/pupils', requirePage('messages', 'f'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const text = clean(req.query.q, 60);
  if (text.length < 2) return res.json({ pupils: [] });
  const rows = await db('students as s').leftJoin('classes as c', 'c.id', 's.class_id').where({ 's.school_id': schoolId, 's.status': 'active' })
    .where((w) => w.whereILike('s.full_name', `%${text}%`).orWhereILike('s.admission_no', `%${text}%`))
    .select('s.id', 's.full_name', 's.admission_no', 'c.name', 'c.short_name', 'c.stream').orderBy('s.full_name').limit(20);
  res.json({ pupils: rows.map((s) => ({ id: s.id, name: s.full_name, admissionNo: s.admission_no, className: s.name || s.short_name ? classLabel(s) : '' })) });
});

// ---------- Send ----------
router.post('/', requirePage('messages', 'f'), async (req, res) => {
  const b = req.body || {};
  const schoolId = await schoolOf(req, b.schoolId);
  const { title, body } = textOf(b);
  const holes = body.match(/\[[^\]\n]{1,40}\]/g);
  if (holes) throw new HttpError(400, `Fill in the parts in [brackets] first: ${[...new Set(holes)].slice(0, 4).join(', ')}.`);
  const lang = LANGS[b.lang] ? b.lang : 'en';
  const toApp = b.toApp !== false;
  let templateId = null;
  if (b.templateId) {
    templateId = intOf(b.templateId, 'Template');
    const t = await db('parent_message_templates').where({ id: templateId }).where((w) => w.whereNull('school_id').orWhere('school_id', schoolId)).first('id');
    if (!t) throw new HttpError(400, 'Template not found.');
  }
  const { audience, classIds, pupils } = await pupilsFor(schoolId, b);
  if (!pupils.length) throw new HttpError(400, 'No active pupil in what you chose.');
  const by = await parentsOf(pupils.map((p) => p.id));
  const school = await db('schools').where({ id: schoolId }).first('name', 'short_name');
  const sname = school.short_name || school.name;
  const id = await db.transaction(async (trx) => {
    const [m] = await trx('parent_messages').insert({ school_id: schoolId, audience, class_ids: classIds, title, body, lang, template_id: templateId, to_app: toApp,
      children: pupils.length, phones: countPhones(by), created_by: req.user.id }).returning('id');
    await trx.batchInsert('parent_message_children', pupils.map((p) => ({ message_id: m.id, student_id: p.id })), 1000);
    if (toApp) {
      await trx.batchInsert('parent_notices', pupils.map((p) => ({ student_id: p.id, school_id: schoolId, kind: 'message', title,
        body: fill(body, { child: p.full_name, cls: p.class_id ? classLabel(p) : '', school: sname }, lang).slice(0, 1000), ref: `MSG${m.id}` })), 1000);
      require('../lib/parents').pulse(schoolId, trx);
    }
    const who = audience === 'classes' ? `${classIds.length} class${classIds.length > 1 ? 'es' : ''}` : audience === 'pupils' ? `${pupils.length} chosen pupil${pupils.length > 1 ? 's' : ''}` : 'the whole school';
    await audit(req, 'pmsg.send', `Message to parents "${title}": ${who}, ${pupils.length} pupil${pupils.length > 1 ? 's' : ''}${toApp ? ', in the parents app' : ''}`,
      { schoolId, detail: { messageId: m.id } }, trx);
    return m.id;
  });
  res.status(201).json({ id });
});

// ---------- The log ----------
router.get('/', requirePage('messages'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const page = Math.max(1, Math.min(1000, Number(req.query.page) || 1)); const size = 30;
  const rows = await db('parent_messages as m').join('users as u', 'u.id', 'm.created_by').where('m.school_id', schoolId)
    .select('m.*', 'u.full_name as by_name',
      db('parent_message_shares as s').whereRaw('s.message_id = m.id').whereIn('s.kind', ['copy', 'group']).count('*').as('group_shares'),
      db('parent_message_shares as s').whereRaw('s.message_id = m.id').where('s.kind', 'parent').countDistinct('s.phone').as('parent_shares'))
    .orderBy('m.id', 'desc').limit(size + 1).offset((page - 1) * size);
  const classIds = [...new Set(rows.flatMap((m) => m.class_ids || []))];
  const cls = classIds.length ? await db('classes').whereIn('id', classIds).select('id', 'name', 'short_name', 'stream') : [];
  res.json({ page, more: rows.length > size, messages: rows.slice(0, size).map((m) => ({ ...msgOut(m, cls), groupShares: Number(m.group_shares), parentShares: Number(m.parent_shares) })) });
});

function msgOut(m, cls = []) {
  const names = (m.class_ids || []).map((id) => cls.find((c) => c.id === id)).filter(Boolean).map(classLabel);
  return { id: m.id, title: m.title, body: m.body, lang: m.lang, audience: m.audience, audienceLabel: m.audience === 'classes' ? names.join(', ') || AUDIENCE.classes : AUDIENCE[m.audience],
    children: m.children, phones: m.phones, toApp: m.to_app, by: m.by_name, at: m.created_at };
}

// ---------- Templates ----------
function tplOut(t) {
  return { id: t.id, schoolId: t.school_id, allSchools: t.school_id == null, title: t.title, category: t.category, categoryLabel: CATEGORIES[t.category], lang: t.lang, body: t.body, active: t.active };
}
function tplOf(b) {
  const { title, body } = textOf(b);
  if (title.length > 80) throw new HttpError(400, 'The template name is too long (at most 80 letters).');
  if (!CATEGORIES[b.category]) throw new HttpError(400, 'Choose the kind of message.');
  if (!LANGS[b.lang]) throw new HttpError(400, 'Choose the language.');
  return { title, body, category: b.category, lang: b.lang };
}

router.get('/templates', requirePage('messages'), async (req, res) => {
  const schoolId = await schoolOf(req, req.query.school);
  const rows = await db('parent_message_templates').where((w) => w.whereNull('school_id').orWhere('school_id', schoolId)).orderBy('active', 'desc').orderBy('category').orderBy('lang').orderBy('title');
  res.json({ templates: rows.map((t) => ({ ...tplOut(t), canEdit: t.school_id == null ? allSchools(req.user) : true })) });
});

router.post('/templates', requirePage('messages', 'f'), async (req, res) => {
  const schoolId = await schoolOf(req, req.body.schoolId);
  const forAll = req.body.allSchools === true;
  if (forAll && !allSchools(req.user)) throw new HttpError(403, 'Only the head office makes templates for every school.');
  const row = tplOf(req.body);
  const [t] = await db('parent_message_templates').insert({ ...row, school_id: forAll ? null : schoolId, created_by: req.user.id, updated_by: req.user.id }).returning('*');
  await audit(req, 'pmsg.template', `Message template added: ${row.title}${forAll ? ' (every school)' : ''}`, { schoolId: forAll ? null : schoolId });
  res.status(201).json(tplOut(t));
});

router.put('/templates/:id', requirePage('messages', 'f'), async (req, res) => {
  const t = await db('parent_message_templates').where({ id: intOf(req.params.id, 'Template') }).first();
  if (!t || (t.school_id != null && !allSchools(req.user) && t.school_id !== req.user.school_id)) throw new HttpError(404, 'Template not found.');
  if (t.school_id == null && !allSchools(req.user)) throw new HttpError(403, 'Templates for every school are changed by the head office. Make your own copy for your school.');
  const row = { ...tplOf(req.body), active: req.body.active !== false, updated_by: req.user.id, updated_at: db.fn.now() };
  await db('parent_message_templates').where({ id: t.id }).update(row);
  await audit(req, 'pmsg.template', `Message template ${row.active ? 'changed' : 'switched off'}: ${row.title}`, { schoolId: t.school_id });
  res.json({ ok: true });
});

async function messageFor(req, id) {
  const m = await db('parent_messages as m').join('users as u', 'u.id', 'm.created_by').where('m.id', intOf(id, 'Message')).first('m.*', 'u.full_name as by_name');
  if (!m) throw new HttpError(404, 'Message not found.');
  if (!allSchools(req.user) && m.school_id !== req.user.school_id) throw new HttpError(404, 'Message not found.');
  return m;
}

// One message: the text for the groups, every pupil with the parents' WhatsApp links, and the log of shares.
router.get('/:id', requirePage('messages'), async (req, res) => {
  const m = await messageFor(req, req.params.id);
  const school = await db('schools').where({ id: m.school_id }).first('name', 'short_name');
  const sname = school.short_name || school.name;
  const cls = m.class_ids?.length ? await db('classes').whereIn('id', m.class_ids).select('id', 'name', 'short_name', 'stream') : [];
  const pupils = await db('parent_message_children as x').join('students as s', 's.id', 'x.student_id').leftJoin('classes as c', 'c.id', 's.class_id').where('x.message_id', m.id)
    .select('s.id', 's.full_name', 's.admission_no', 's.class_id', 'c.name', 'c.short_name', 'c.stream').orderBy('c.level').orderBy('c.stream').orderBy('s.full_name');
  const by = await parentsOf(pupils.map((p) => p.id));
  const shares = await db('parent_message_shares as s').join('users as u', 'u.id', 's.created_by').leftJoin('students as p', 'p.id', 's.student_id').where('s.message_id', m.id)
    .orderBy('s.id', 'desc').select('s.*', 'u.full_name as by_name', 'p.full_name as pupil');
  const done = new Set(shares.filter((s) => s.kind === 'parent').map((s) => intl(s.phone) || s.phone));
  const group = fill(m.body, { cls: cls.length === 1 ? classLabel(cls[0]) : '', school: sname }, m.lang);
  res.json({ ...msgOut(m, cls), schoolId: m.school_id, groupText: group, groupLink: shareLink(group), canShare: pageAccess(req.user.role, 'messages') === 'f',
    pupils: pupils.map((p) => {
      const text = fill(m.body, { child: p.full_name, cls: p.class_id ? classLabel(p) : '', school: sname }, m.lang);
      return { id: p.id, name: p.full_name, admissionNo: p.admission_no, className: p.class_id ? classLabel(p) : '',
        parents: (by.get(p.id) || []).map((g) => ({ ...g, whatsapp: chatLink(g.phone, text), shared: done.has(intl(g.phone) || g.phone) })) };
    }),
    shares: shares.slice(0, 300).map((s) => ({ id: s.id, kind: s.kind, phone: s.phone, pupil: s.pupil, by: s.by_name, at: s.created_at })) });
});

// A share: copied, shared into a group, or opened in a chat with one parent.
router.post('/:id/shared', requirePage('messages', 'f'), async (req, res) => {
  const m = await messageFor(req, req.params.id);
  const kind = String(req.body.kind || '');
  if (!['copy', 'group', 'parent'].includes(kind)) throw new HttpError(400, 'What was done is not valid.');
  const row = { message_id: m.id, kind, created_by: req.user.id };
  if (kind === 'parent') {
    const studentId = intOf(req.body.studentId, 'Pupil');
    const phone = String(req.body.phone || '').slice(0, 20);
    const ok = await db('parent_message_children as x').join('student_guardians as g', 'g.student_id', 'x.student_id')
      .where({ 'x.message_id': m.id, 'x.student_id': studentId, 'g.phone': phone }).first('x.student_id');
    if (!ok) throw new HttpError(400, 'This phone is not a parent of a pupil of this message.');
    Object.assign(row, { student_id: studentId, phone });
  }
  await db('parent_message_shares').insert(row);
  res.json({ ok: true });
});

router.get('/:id/export.xlsx', requirePage('messages'), async (req, res) => {
  const m = await messageFor(req, req.params.id);
  const school = await db('schools').where({ id: m.school_id }).first('name', 'short_name');
  const pupils = await db('parent_message_children as x').join('students as s', 's.id', 'x.student_id').leftJoin('classes as c', 'c.id', 's.class_id').where('x.message_id', m.id)
    .select('s.id', 's.full_name', 's.admission_no', 's.class_id', 'c.name', 'c.short_name', 'c.stream').orderBy('c.level').orderBy('c.stream').orderBy('s.full_name');
  const by = await parentsOf(pupils.map((p) => p.id));
  const rows = [];
  for (const p of pupils) {
    const list = by.get(p.id) || [];
    const text = fill(m.body, { child: p.full_name, cls: p.class_id ? classLabel(p) : '', school: school.short_name || school.name }, m.lang);
    if (!list.length) rows.push({ pupil: p.full_name, adm: p.admission_no, cls: p.class_id ? classLabel(p) : '', parent: 'No phone on the record' });
    for (const g of list) rows.push({ pupil: p.full_name, adm: p.admission_no, cls: p.class_id ? classLabel(p) : '', parent: g.name, rel: g.relationship, phone: g.phone, wa: chatLink(g.phone, text) || '' });
  }
  await sendExcel(res, `musabe-message-${m.id}`, [{ name: 'Parents', title: `Message to parents: ${m.title}`,
    columns: [{ header: 'Pupil', key: 'pupil', width: 30 }, { header: 'Adm. no', key: 'adm', width: 14 }, { header: 'Class', key: 'cls', width: 14 },
      { header: 'Parent', key: 'parent', width: 26 }, { header: 'Relationship', key: 'rel', width: 14 }, { header: 'Phone', key: 'phone', width: 16 }, { header: 'WhatsApp link', key: 'wa', width: 50 }],
    rows }]);
});

module.exports = router;
module.exports.fill = fill;
