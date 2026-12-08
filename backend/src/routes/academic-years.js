// Academic years and the year-end promotion. The Head triggers the close after Term 2. Nothing moves by the date.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES } = require('../auth/roles');
const { levelsFor } = require('../lib/levels');
const { currentRow, destination } = require('../lib/academic-year');
const { closeNotes, terminalOf } = require('../lib/curriculum');

const router = express.Router();
router.use(requireAuth);

const allSchools = (u) => ROLES[u.role]?.scope === 'all';
function schoolOf(req, fromBody) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(fromBody ? req.body?.schoolId : req.query.school) || 0;
  if (!id) throw new HttpError(400, 'Choose a school.');
  return id;
}
const out = (r) => ({ id: r.id, schoolId: r.school_id, year: r.year, status: r.status, openedAt: r.opened_at, closedAt: r.closed_at });

router.get('/', requirePage('acyear'), async (req, res) => {
  const schoolId = schoolOf(req);
  const rows = await db('academic_years').where({ school_id: schoolId }).orderBy('year', 'desc');
  res.json({ years: rows.map(out), canManage: ['head', 'super'].includes(req.user.role) });
});

router.get('/current', requirePage('acyear'), async (req, res) => {
  const schoolId = schoolOf(req);
  const row = await currentRow(db, schoolId);
  if (!row) throw new HttpError(409, 'This school has no current academic year.');
  res.json(out(row));
});

// Many screens only need the number. Any signed-in person of the school may read it.
router.get('/current-number', requireAuth, async (req, res) => {
  const schoolId = schoolOf(req);
  const row = await currentRow(db, schoolId);
  if (!row) throw new HttpError(409, 'This school has no current academic year.');
  res.json({ year: row.year, id: row.id, status: row.status });
});

router.post('/', requirePage('acyear', 'f'), async (req, res) => {
  if (!['head', 'super'].includes(req.user.role)) throw new HttpError(403, 'The Head Master or Super Admin opens an academic year.');
  const schoolId = schoolOf(req, true);
  const year = Number(req.body?.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new HttpError(400, 'Write a year like 2027.');
  const makeCurrent = req.body?.current === true;
  const id = await db.transaction(async (trx) => {
    if (makeCurrent) await trx('academic_years').where({ school_id: schoolId, status: 'current' }).update({ status: 'planned' });
    const [row] = await trx('academic_years').insert({
      school_id: schoolId, year, status: makeCurrent ? 'current' : 'planned',
      opened_by: makeCurrent ? req.user.id : null, opened_at: makeCurrent ? trx.fn.now() : null,
    }).returning('id');
    return row.id ?? row;
  });
  await audit(req, 'year.open', `Academic year ${year} ${makeCurrent ? 'set as the current year' : 'planned'}`, { schoolId, detail: { yearId: id } });
  res.status(201).json({ id });
});

router.post('/:id/current', requirePage('acyear', 'f'), async (req, res) => {
  if (!['head', 'super'].includes(req.user.role)) throw new HttpError(403, 'The Head Master or Super Admin sets the current year.');
  const schoolId = schoolOf(req, true);
  const row = await db('academic_years').where({ id: Number(req.params.id) || 0, school_id: schoolId }).first();
  if (!row) throw new HttpError(404, 'Academic year not found.');
  if (row.status === 'closed') throw new HttpError(409, `${row.year} is closed.`);
  await db.transaction(async (trx) => {
    await trx('academic_years').where({ school_id: schoolId, status: 'current' }).whereNot({ id: row.id }).update({ status: 'planned' });
    await trx('academic_years').where({ id: row.id }).update({ status: 'current', opened_by: req.user.id, opened_at: trx.fn.now() });
  });
  await audit(req, 'year.current', `${row.year} is now the current academic year`, { schoolId, detail: { yearId: row.id } });
  res.json({ ok: true });
});

async function loadClass(schoolId, classId) {
  const cls = await db('classes').where({ id: classId, school_id: schoolId }).first();
  if (!cls) throw new HttpError(404, 'Class not found.');
  return cls;
}

function defaultLines(students, classes, levels, from, opts) {
  return students.map((s) => {
    const d = destination(levels, classes, from, opts);
    return { studentId: s.id, name: s.full_name, admissionNo: s.admission_no, decision: d.decision, toClassId: d.toClassId, missing: d.missing || null, reason: d.reason || null };
  });
}

router.get('/promotion', requirePage('acyear'), async (req, res) => {
  const schoolId = schoolOf(req);
  const year = await currentRow(db, schoolId);
  if (!year) throw new HttpError(409, 'This school has no current academic year.');
  const school = await db('schools').where({ id: schoolId }).first('code');
  const classes = await db('classes').where({ school_id: schoolId }).orderBy('short_name').orderBy('stream');
  const lists = await db('promotion_lists').where({ academic_year_id: year.id });
  const lines = lists.length ? await db('promotion_lines as l').join('students as s', 's.id', 'l.student_id').whereIn('l.list_id', lists.map((x) => x.id))
    .select('l.*', 's.full_name', 's.admission_no') : [];
  const students = await db('students').where({ school_id: schoolId, status: 'active' }).select('id', 'full_name', 'admission_no', 'class_id');
  const levels = levelsFor(school.code);
  const opts = { schoolCode: school.code, year: year.year };
  res.json({
    year: out(year),
    transition: closeNotes(school.code, year.year),
    canPrepare: ['teacher', 'acad', 'head', 'super'].includes(req.user.role),
    canCheck: req.user.role === 'acad' || req.user.role === 'super',
    canApprove: ['head', 'super'].includes(req.user.role),
    classes: classes.filter((c) => c.active !== false).map((c) => {
      const list = lists.find((l) => l.class_id === c.id);
      const mine = students.filter((s) => s.class_id === c.id);
      const saved = list ? lines.filter((l) => l.list_id === list.id) : null;
      return {
        id: c.id, level: c.level, name: [c.short_name || c.name, c.stream].filter(Boolean).join(' '),
        classTeacherId: c.class_teacher_id, stream: c.stream,
        status: list?.status || 'empty', listId: list?.id || null,
        lines: saved ? saved.map((l) => ({ studentId: l.student_id, name: l.full_name, admissionNo: l.admission_no, decision: l.decision, toClassId: l.to_class_id }))
          : defaultLines(mine, classes, levels, c, opts),
      };
    }),
  });
});

router.post('/class-teacher', requirePage('acyear', 'f'), async (req, res) => {
  if (!['acad', 'head', 'super'].includes(req.user.role)) throw new HttpError(403, 'The Academic Master or the Head names the class teacher.');
  const schoolId = schoolOf(req, true);
  const cls = await loadClass(schoolId, Number(req.body?.classId) || 0);
  const teacherId = Number(req.body?.teacherId) || null;
  if (teacherId) {
    const t = await db('users').where({ id: teacherId, school_id: schoolId, role: 'teacher', active: true }).first('id');
    if (!t) throw new HttpError(400, 'Choose a subject teacher of this school.');
  }
  await db('classes').where({ id: cls.id }).update({ class_teacher_id: teacherId });
  res.json({ ok: true });
});

router.post('/promotion/:classId', requirePage('acyear', 'f'), async (req, res) => {
  const schoolId = schoolOf(req, true);
  const year = await currentRow(db, schoolId);
  if (!year) throw new HttpError(409, 'This school has no current academic year.');
  const cls = await loadClass(schoolId, Number(req.params.classId) || 0);
  const school = await db('schools').where({ id: schoolId }).first('code');
  const terminal = terminalOf(school?.code, year.year, cls.level);
  const teaches = await db('class_subjects').where({ class_id: cls.id, teacher_id: req.user.id }).first('id');
  const allowed = req.user.role === 'super' || req.user.role === 'acad' || req.user.role === 'head'
    || cls.class_teacher_id === req.user.id || (!cls.class_teacher_id && teaches);
  if (!allowed) throw new HttpError(403, 'The class teacher prepares this list. The Academic Master can prepare it when no class teacher is named.');
  const students = await db('students').where({ school_id: schoolId, class_id: cls.id, status: 'active' }).select('id');
  const ids = new Set(students.map((s) => s.id));
  const body = Array.isArray(req.body?.lines) ? req.body.lines : [];
  if (body.length !== ids.size || body.some((l) => !ids.has(Number(l.studentId)))) throw new HttpError(400, 'The list must include every student still in this class.');
  const classes = await db('classes').where({ school_id: schoolId });
  for (const l of body) {
    if (!['promote', 'repeat', 'leave', 'graduate'].includes(l.decision)) throw new HttpError(400, 'Each student is promoted, repeats, leaves, or graduates.');
    if (l.decision === 'promote' && terminal) throw new HttpError(400, `${cls.short_name || cls.name} graduates this year. Mark the pupil to graduate, repeat, or leave.`);
    if (l.decision === 'promote' && !classes.some((c) => c.id === Number(l.toClassId))) throw new HttpError(400, 'A promoted student needs the class they move to.');
  }
  const listId = await db.transaction(async (trx) => {
    let list = await trx('promotion_lists').where({ academic_year_id: year.id, class_id: cls.id }).first();
    if (list && list.status === 'approved') throw new HttpError(409, 'The Head has already approved this class. It cannot be edited.');
    if (!list) {
      const [row] = await trx('promotion_lists').insert({ school_id: schoolId, academic_year_id: year.id, class_id: cls.id, status: 'draft', prepared_by: req.user.id, prepared_at: trx.fn.now() }).returning('id');
      list = { id: row.id ?? row };
    } else {
      await trx('promotion_lists').where({ id: list.id }).update({ status: 'draft', prepared_by: req.user.id, prepared_at: trx.fn.now(), checked_by: null, checked_at: null });
      await trx('promotion_lines').where({ list_id: list.id }).del();
    }
    await trx('promotion_lines').insert(body.map((l) => ({ list_id: list.id, student_id: Number(l.studentId), decision: l.decision, to_class_id: l.decision === 'promote' ? Number(l.toClassId) : l.decision === 'repeat' ? cls.id : null })));
    return list.id;
  });
  await audit(req, 'year.prepare', `Promotion list prepared for ${cls.short_name || cls.name} ${cls.stream || ''}`.trim(), { schoolId, detail: { listId, classId: cls.id } });
  res.json({ id: listId });
});

router.post('/promotion/:classId/check', requirePage('acyear', 'f'), async (req, res) => {
  if (!['acad', 'super'].includes(req.user.role)) throw new HttpError(403, 'The Academic Master checks the promotion list.');
  const schoolId = schoolOf(req, true);
  const n = await db('promotion_lists').where({ school_id: schoolId, class_id: Number(req.params.classId) || 0, status: 'draft' })
    .update({ status: 'checked', checked_by: req.user.id, checked_at: db.fn.now() });
  if (!n) throw new HttpError(409, 'This class has no list waiting to be checked.');
  res.json({ ok: true });
});

router.post('/promotion/:classId/approve', requirePage('acyear', 'f'), async (req, res) => {
  if (!['head', 'super'].includes(req.user.role)) throw new HttpError(403, 'The Head Master approves the promotion list.');
  const schoolId = schoolOf(req, true);
  const n = await db('promotion_lists').where({ school_id: schoolId, class_id: Number(req.params.classId) || 0, status: 'checked' })
    .update({ status: 'approved', approved_by: req.user.id, approved_at: db.fn.now() });
  if (!n) throw new HttpError(409, 'The Academic Master must check this class before the Head approves it.');
  res.json({ ok: true });
});

async function previewClose(schoolId) {
  const year = await currentRow(db, schoolId);
  if (!year) throw new HttpError(409, 'This school has no current academic year.');
  const classes = await db('classes').where({ school_id: schoolId, active: true });
  const withStudents = [];
  for (const c of classes) {
    const n = await db('students').where({ class_id: c.id, status: 'active' }).count({ n: '*' }).first();
    if (Number(n.n) > 0) withStudents.push(c);
  }
  const lists = await db('promotion_lists').where({ academic_year_id: year.id, status: 'approved' });
  const missing = withStudents.filter((c) => !lists.some((l) => l.class_id === c.id));
  const lines = lists.length ? await db('promotion_lines as l').join('students as s', 's.id', 'l.student_id').join('promotion_lists as p', 'p.id', 'l.list_id')
    .whereIn('l.list_id', lists.map((l) => l.id)).select('l.*', 's.full_name', 's.admission_no', 'p.class_id') : [];
  const next = await db('academic_years').where({ school_id: schoolId, status: 'planned' }).where('year', '>', year.year).orderBy('year').first();
  return { year, missing, lines, next, ready: missing.length === 0 && !!next };
}

router.get('/close-preview', requirePage('acyear'), async (req, res) => {
  const schoolId = schoolOf(req);
  const p = await previewClose(schoolId);
  res.json({
    year: p.year.year, ready: p.ready, nextYear: p.next?.year || null,
    transition: closeNotes((await db('schools').where({ id: schoolId }).first('code'))?.code, p.year.year),
    waiting: p.missing.map((c) => [c.short_name || c.name, c.stream].filter(Boolean).join(' ')),
    moves: p.lines.map((l) => ({ name: l.full_name, admissionNo: l.admission_no, decision: l.decision, toClassId: l.to_class_id })),
  });
});

router.post('/close', requirePage('acyear', 'f'), async (req, res) => {
  if (!['head', 'super'].includes(req.user.role)) throw new HttpError(403, 'The Head Master closes the year after Term 2.');
  if (String(req.body?.confirm || '') !== 'CLOSE') throw new HttpError(400, 'Type CLOSE to apply the promotion. Look at the preview first.');
  const schoolId = schoolOf(req, true);
  const p = await previewClose(schoolId);
  if (!p.next) throw new HttpError(409, 'Create the next academic year before closing this one.');
  if (p.missing.length) throw new HttpError(409, `These classes are not approved yet: ${p.missing.map((c) => [c.short_name || c.name, c.stream].filter(Boolean).join(' ')).join(', ')}.`);
  const bad = p.lines.filter((l) => l.decision === 'promote' && !l.to_class_id);
  if (bad.length) throw new HttpError(409, `${bad[0].full_name} is marked to move up but has no class to move to.`);
  const code = (await db('schools').where({ id: schoolId }).first('code'))?.code;
  const classRows = await db('classes').where({ school_id: schoolId });
  const held = p.lines.filter((l) => {
    const cls = classRows.find((c) => c.id === l.class_id);
    return cls && terminalOf(code, p.year.year, cls.level) && l.decision === 'promote';
  });
  if (held.length) throw new HttpError(409, 'A last class of this year is still marked to move up. Mark those pupils to graduate, repeat, or leave.');
  await db.transaction(async (trx) => {
    for (const l of p.lines) {
      await trx('student_enrolments').insert({
        student_id: l.student_id, school_id: schoolId, academic_year_id: p.year.id, class_id: l.class_id,
        result: l.decision === 'promote' ? 'promoted' : l.decision === 'repeat' ? 'repeated' : l.decision === 'leave' ? 'left' : 'graduated',
      });
      if (l.decision === 'promote') await trx('students').where({ id: l.student_id }).update({ class_id: l.to_class_id, updated_by: req.user.id, updated_at: trx.fn.now() });
      if (l.decision === 'leave' || l.decision === 'graduate') await trx('students').where({ id: l.student_id }).update({ status: 'left', updated_by: req.user.id, updated_at: trx.fn.now() });
    }
    await trx('academic_years').where({ id: p.year.id }).update({ status: 'closed', closed_by: req.user.id, closed_at: trx.fn.now() });
    await trx('academic_years').where({ id: p.next.id }).update({ status: 'current', opened_by: req.user.id, opened_at: trx.fn.now() });
  });
  await audit(req, 'year.close', `Closed ${p.year.year}. ${p.lines.length} students moved, repeated, left or graduated. ${p.next.year} is now current.`, { schoolId, detail: { from: p.year.year, to: p.next.year, count: p.lines.length } });
  res.json({ closed: p.year.year, current: p.next.year, students: p.lines.length });
});

router.get('/graduates', requirePage('acyear'), async (req, res) => {
  const schoolId = schoolOf(req);
  const year = Number(req.query.year) || (await currentRow(db, schoolId))?.year;
  const rows = await db('student_enrolments as e').join('academic_years as y', 'y.id', 'e.academic_year_id').join('students as s', 's.id', 'e.student_id')
    .leftJoin('classes as c', 'c.id', 'e.class_id')
    .where({ 'e.school_id': schoolId, 'e.result': 'graduated', 'y.year': year })
    .orderBy('s.full_name')
    .select('s.full_name', 's.admission_no', 'c.short_name', 'c.stream', 'y.year');
  res.json({ year, graduates: rows.map((r) => ({ name: r.full_name, admissionNo: r.admission_no, className: [r.short_name, r.stream].filter(Boolean).join(' '), year: r.year })) });
});

module.exports = router;
