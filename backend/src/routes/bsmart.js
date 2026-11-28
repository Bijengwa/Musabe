// Import students, guardians and fee history from a B-SMART export (Excel or CSV).
// Preview first. Nothing is written until /import. Practice students (no money, no marks) can be removed first.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES } = require('../auth/roles');
const { readRows } = require('../lib/excel');
const { uploadLimit } = require('../lib/guard');
const { mapRows } = require('../lib/bsmart');
const guardians = require('../lib/guardians');

const router = express.Router();
router.use(requireAuth);
router.use(requirePage('students', 'f'));

const allSchools = (u) => ROLES[u.role]?.scope === 'all';
function schoolOf(req) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(req.query.school || req.body?.schoolId) || 0;
  if (!id) throw new HttpError(400, 'Choose a school.');
  return id;
}

function parseCsv(text) {
  const rows = [];
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const split = (line) => {
    const out = []; let cur = ''; let q = false;
    for (const ch of line) {
      if (ch === '"') { q = !q; continue; }
      if (ch === ',' && !q) { out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  lines.forEach((line, i) => rows.push({ row: i + 1, cells: split(line) }));
  return rows;
}

async function tableFrom(req) {
  const name = String(req.get('x-file-name') || '').toLowerCase();
  const map = req.query.map ? JSON.parse(req.query.map) : {};
  let rows;
  if (name.endsWith('.csv') || req.get('content-type') === 'text/csv') rows = parseCsv(req.body.toString('utf8'));
  else rows = (await readRows(req.body)).rows;
  return mapRows(rows, map);
}

async function classesOf(schoolId) {
  return db('classes').where({ school_id: schoolId, active: true }).select('id', 'name', 'short_name', 'stream', 'level');
}
function matchClass(classes, name, stream) {
  const n = String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const s = String(stream || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return classes.find((c) => {
    const cn = `${c.short_name || ''} ${c.name || ''}`.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const cs = String(c.stream || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return cn.includes(n) && n && (!s || cs === s);
  }) || null;
}

async function preview(req) {
  const schoolId = schoolOf(req);
  const parsed = await tableFrom(req);
  const classes = await classesOf(schoolId);
  const existing = await db('students').where({ school_id: schoolId }).select('id', 'admission_no', 'full_name', 'status');
  const byAdm = new Map(existing.map((s) => [String(s.admission_no).toUpperCase(), s]));
  const students = parsed.students.map((s) => {
    const warnings = [];
    const cls = matchClass(classes, s.className, s.stream);
    if (!cls) warnings.push(`Class "${s.className || '?'}" was not found in this school. The student will not be saved until the class exists.`);
    if (!s.sex) warnings.push('Sex is missing. It will be saved as not set only if the student is new and a class is found... sex is required.');
    const gCheck = guardians.check(s.guardians.map((g) => ({ fullName: g.fullName, phone: g.phone, relationship: g.relationship })));
    const prev = s.admissionNo ? byAdm.get(s.admissionNo) : null;
    return {
      admissionNo: s.admissionNo, name: [s.first, s.middle, s.last].filter(Boolean).join(' '),
      sex: s.sex, className: cls ? [cls.short_name, cls.stream].filter(Boolean).join(' ') : s.className,
      classId: cls?.id || null, residence: s.residence, action: prev ? 'update' : 'new',
      guardians: gCheck.list, guardianErrors: gCheck.errors, payments: s.payments, warnings,
    };
  });
  const inFile = new Set(students.map((s) => s.admissionNo).filter(Boolean));
  const notInFile = existing.filter((s) => s.status === 'active' && !inFile.has(String(s.admission_no).toUpperCase())).map((s) => ({ id: s.id, admissionNo: s.admission_no, name: s.full_name }));
  return { columns: parsed.columns, errors: parsed.errors, students, notInFile: notInFile.slice(0, 200), notInFileCount: notInFile.length };
}

router.post('/preview', uploadLimit, express.raw({ type: () => true, limit: '8mb' }), async (req, res) => {
  res.json(await preview(req));
});

router.post('/import', uploadLimit, express.raw({ type: () => true, limit: '8mb' }), async (req, res) => {
  const schoolId = schoolOf(req);
  const parsed = await tableFrom(req);
  if (parsed.errors.length) throw new HttpError(400, parsed.errors[0]);
  const classes = await classesOf(schoolId);
  const school = await db('schools').where({ id: schoolId }).first('receipt_prefix');
  let created = 0, updated = 0, payments = 0, skipped = 0;
  const problems = [];
  await db.transaction(async (trx) => {
    for (const s of parsed.students) {
      const cls = matchClass(classes, s.className, s.stream);
      if (!cls || !s.sex || !s.admissionNo || !s.last) { skipped++; problems.push(`${s.admissionNo || s.first || 'row'}: need an admission number, two names, sex, and a class that already exists.`); continue; }
      const full = [s.first, s.middle, s.last].filter(Boolean).join(' ').toUpperCase();
      let row = await trx('students').where({ school_id: schoolId }).whereRaw('upper(admission_no) = ?', [s.admissionNo]).first();
      if (!row) {
        const [id] = await trx('students').insert({
          school_id: schoolId, class_id: cls.id, admission_no: s.admissionNo, first_name: s.first.toUpperCase(), middle_name: s.middle.toUpperCase() || null,
          last_name: s.last.toUpperCase(), full_name: full, sex: s.sex, residence: s.residence, status: 'active', imported_from: 'bsmart',
          created_by: req.user.id, updated_by: req.user.id,
        }).returning('id');
        row = { id: id.id ?? id };
        created++;
      } else {
        await trx('students').where({ id: row.id }).update({ class_id: cls.id, first_name: s.first.toUpperCase(), middle_name: s.middle.toUpperCase() || null, last_name: s.last.toUpperCase(), full_name: full, sex: s.sex, residence: s.residence || row.residence, imported_from: 'bsmart', updated_by: req.user.id, updated_at: trx.fn.now() });
        updated++;
      }
      const g = guardians.check(s.guardians.map((x) => ({ fullName: x.fullName, phone: x.phone, relationship: x.relationship })));
      if (!g.errors.length && g.list.length) await guardians.save(trx, { studentId: row.id, schoolId, userId: req.user.id, list: g.list });
      for (const p of s.payments) {
        if (!p.amount || !p.paidOn) { problems.push(`${s.admissionNo}: a payment was skipped (amount or date).`); continue; }
        const year = p.year || Number(p.paidOn.slice(0, 4));
        const [{ n }] = await trx('fee_payments').where({ school_id: schoolId }).max('seq as n');
        const seq = (Number(n) || 0) + 1;
        const number = `${school.receipt_prefix}/FEE.${String(seq).padStart(4, '0')}`;
        try {
          await trx('fee_payments').insert({
            school_id: schoolId, seq, number, student_id: row.id, student_name: full, year, term: 0, amount: p.amount,
            method: p.method, reference: p.reference || null, paid_on: p.paidOn, payer: g.list[0]?.full_name || null,
            note: `Imported from B-SMART${p.feeName ? `: ${p.feeName}` : ''}`, status: 'confirmed', received_by: req.user.id,
            confirmed_by: req.user.id, confirmed_at: trx.fn.now(),
          });
          payments++;
        } catch (e) {
          if (e.code === '23505') problems.push(`${s.admissionNo}: payment reference ${p.reference} is already used.`);
          else throw e;
        }
      }
    }
    await audit(req, 'bsmart.import', `B-SMART import: ${created} new, ${updated} updated, ${payments} payments, ${skipped} skipped`, { schoolId }, trx);
  });
  res.json({ created, updated, payments, skipped, problems: problems.slice(0, 50) });
});

// Students with no receipts, no fee payments and no exam marks. The preview lists them; remove only the ids you tick.
router.get('/practice', async (req, res) => {
  const schoolId = schoolOf(req);
  const rows = await db('students as s').where({ 's.school_id': schoolId, 's.status': 'active' })
    .whereNotExists(db('receipts').whereRaw('receipts.student_id = s.id'))
    .whereNotExists(db('fee_payments').whereRaw('fee_payments.student_id = s.id'))
    .whereNotExists(db('academic_exam_marks').whereRaw('academic_exam_marks.student_id = s.id'))
    .orderBy('s.full_name').limit(500)
    .select('s.id', 's.admission_no', 's.full_name');
  res.json({ students: rows.map((s) => ({ id: s.id, admissionNo: s.admission_no, name: s.full_name })) });
});

router.post('/practice/remove', async (req, res) => {
  const schoolId = schoolOf(req);
  const ids = [...new Set((req.body?.ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
  if (!ids.length) throw new HttpError(400, 'Tick the practice students to remove.');
  if (String(req.body?.confirm || '') !== 'REMOVE') throw new HttpError(400, 'Type REMOVE to confirm.');
  const allowed = await db('students as s').where({ 's.school_id': schoolId }).whereIn('s.id', ids)
    .whereNotExists(db('receipts').whereRaw('receipts.student_id = s.id'))
    .whereNotExists(db('fee_payments').whereRaw('fee_payments.student_id = s.id'))
    .whereNotExists(db('academic_exam_marks').whereRaw('academic_exam_marks.student_id = s.id'))
    .pluck('s.id');
  let removed = 0;
  const blocked = [];
  for (const id of allowed) {
    try {
      await db.transaction(async (trx) => {
        await trx('student_guardians').where({ student_id: id }).del();
        // Students are not deleted (other history may point at them). Leaving school removes a practice name from every active list.
        await trx('students').where({ id }).update({ status: 'left', note: 'Removed as a practice student before a B-SMART import', updated_by: req.user.id, updated_at: trx.fn.now() });
      });
      removed++;
    } catch (e) {
      blocked.push({ id, error: 'This student has other records, so they were left in the list.' });
    }
  }
  await audit(req, 'students.practice', `Removed ${removed} practice student${removed === 1 ? '' : 's'}`, { schoolId });
  res.json({ removed, blocked });
});

module.exports = router;
