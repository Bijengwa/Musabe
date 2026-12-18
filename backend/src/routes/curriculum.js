// Curriculum settings the Academic Master can change, and the NECTA presets that stay fixed.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requireAuth, requirePage } = require('../auth/session');
const { ROLES } = require('../auth/roles');
const { currentYearNumber } = require('../lib/academic-year');
const {
  LANGUAGE_SSNA_NOTE, DIVISION_ZERO_NOTE, SCIENCE_PERIODS_NOTE, TEACHING_WEEKS, CA_WEIGHTS,
  primaryBand, ssnaResult, bestSeven, GRADING_PRESETS,
} = require('../lib/curriculum');

const router = express.Router();
router.use(requireAuth);
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
function schoolOf(req) {
  if (!allSchools(req.user)) return req.user.school_id;
  const id = Number(req.query.school || req.body?.schoolId) || 0;
  if (!id) throw new HttpError(400, 'Choose a school.');
  return id;
}

async function settingsOf(schoolId) {
  let row = await db('school_curriculum_settings').where({ school_id: schoolId }).first();
  if (!row) {
    [row] = await db('school_curriculum_settings').insert({ school_id: schoolId }).returning('*');
  }
  const weights = await db('assessment_weights').where({ school_id: schoolId }).first('id');
  if (!weights) {
    await db('assessment_weights').insert(CA_WEIGHTS.map((w) => ({ school_id: schoolId, component: w.component, weight: w.weight, official_weight: w.weight, note: w.note })));
  }
  return row;
}

router.get('/settings', requirePage('academics'), async (req, res) => {
  const schoolId = schoolOf(req);
  const row = await settingsOf(schoolId);
  const weights = await db('assessment_weights').where({ school_id: schoolId }).orderBy('component');
  res.json({
    languageCountsForSsna: row.language_counts_ssna, languageNote: row.language_counts_note || LANGUAGE_SSNA_NOTE,
    divisionZero: row.division_zero, divisionNote: DIVISION_ZERO_NOTE,
    teachingWeeks: row.teaching_weeks || TEACHING_WEEKS, scienceNote: SCIENCE_PERIODS_NOTE,
    weights: weights.map((w) => ({ component: w.component, weight: Number(w.weight), official: Number(w.official_weight), note: w.note })),
  });
});

router.put('/settings', requirePage('classlist', 'f'), async (req, res) => {
  const schoolId = schoolOf(req);
  if (!['acad', 'head', 'super'].includes(req.user.role)) throw new HttpError(403, 'The Academic Master changes these settings.');
  const b = req.body || {};
  const ch = {};
  if (b.languageCountsForSsna !== undefined) ch.language_counts_ssna = !!b.languageCountsForSsna;
  if (b.divisionZero !== undefined) ch.division_zero = !!b.divisionZero;
  if (b.teachingWeeks !== undefined) {
    const n = Number(b.teachingWeeks);
    if (!Number.isInteger(n) || n < 20 || n > 45) throw new HttpError(400, 'Teaching weeks is a whole number from 20 to 45.');
    ch.teaching_weeks = n;
  }
  await settingsOf(schoolId);
  if (Object.keys(ch).length) await db('school_curriculum_settings').where({ school_id: schoolId }).update(ch);
  if (Array.isArray(b.weights)) {
    for (const w of b.weights) {
      const official = CA_WEIGHTS.find((x) => x.component === w.component);
      if (!official) throw new HttpError(400, 'That assessment part is not one of the five continuous-assessment parts.');
      const n = Number(w.weight);
      if (!Number.isFinite(n) || n < 0 || n > 100) throw new HttpError(400, 'A weight is a number from 0 to 100.');
      await db('assessment_weights').where({ school_id: schoolId, component: w.component }).update({ weight: n });
    }
  }
  await audit(req, 'curriculum.settings', 'Curriculum settings updated', { schoolId });
  res.json({ ok: true });
});

router.get('/grading', requirePage('academics'), async (req, res) => {
  const presets = await db('grading_presets').whereNull('school_id').orderBy('id');
  const bands = presets.length ? await db('grading_bands').whereIn('preset_id', presets.map((p) => p.id)).orderBy('sort') : [];
  res.json({
    presets: presets.map((p) => ({
      code: p.code, name: p.name, kind: p.kind, locked: p.locked, note: p.note,
      bands: bands.filter((b) => b.preset_id === p.id).map((b) => ({ label: b.label, min: Number(b.min_score), max: Number(b.max_score), points: b.points })),
    })),
    fixed: GRADING_PRESETS.map((p) => p.code),
  });
});

router.post('/ssna', requirePage('academics'), async (req, res) => {
  const schoolId = schoolOf(req);
  const settings = await settingsOf(schoolId);
  const subjects = Array.isArray(req.body?.subjects) ? req.body.subjects : [];
  res.json(ssnaResult(subjects, { languageCounts: req.body?.languageCounts !== undefined ? !!req.body.languageCounts : settings.language_counts_ssna, language: req.body?.language || null }));
});

router.post('/division', requirePage('academics'), async (req, res) => {
  const schoolId = schoolOf(req);
  const settings = await settingsOf(schoolId);
  const scores = Array.isArray(req.body?.scores) ? req.body.scores : [];
  const useZero = req.body?.divisionZero !== undefined ? !!req.body.divisionZero : settings.division_zero;
  res.json(bestSeven(scores, { divisionZero: useZero }));
});

router.post('/band', requirePage('academics'), async (req, res) => {
  const band = primaryBand(req.body?.score);
  if (!band) throw new HttpError(400, 'A primary mark is from 0 to 50.');
  res.json({ grade: band });
});

router.put('/students/:id/language', requirePage('classlist', 'f'), async (req, res) => {
  if (!['acad', 'head', 'super', 'sadmin'].includes(req.user.role)) throw new HttpError(403, 'The Academic Master records the language.');
  const student = await db('students').where({ id: Number(req.params.id) || 0 }).first();
  if (!student || (!allSchools(req.user) && student.school_id !== req.user.school_id)) throw new HttpError(404, 'Student not found.');
  const language = req.body?.language ? String(req.body.language).toLowerCase() : null;
  if (language && !['french', 'arabic', 'chinese'].includes(language)) throw new HttpError(400, 'Choose French, Arabic or Chinese.');
  await db('students').where({ id: student.id }).update({ foreign_language: language, updated_by: req.user.id, updated_at: db.fn.now() });
  res.json({ ok: true, language });
});

router.put('/students/:id/subjects', requirePage('classlist', 'f'), async (req, res) => {
  if (!['acad', 'head', 'super'].includes(req.user.role)) throw new HttpError(403, 'The Academic Master chooses the electives.');
  const student = await db('students').where({ id: Number(req.params.id) || 0 }).first();
  if (!student || (!allSchools(req.user) && student.school_id !== req.user.school_id)) throw new HttpError(404, 'Student not found.');
  const year = Number(req.body?.year) || await currentYearNumber(db, student.school_id);
  const ids = [...new Set((Array.isArray(req.body?.subjectIds) ? req.body.subjectIds : []).map(Number).filter(Boolean))];
  if (ids.length > 3) throw new HttpError(400, 'A pupil takes two or three subjects from the specialisation.');
  const subjects = ids.length ? await db('academic_subjects').whereIn('id', ids).where({ school_id: student.school_id }) : [];
  if (subjects.length !== ids.length) throw new HttpError(400, 'Choose subjects of this school.');
  if (subjects.some((s) => !s.elective_group)) throw new HttpError(400, 'Only an elective subject is chosen per pupil. The compulsory subjects are already on the class.');
  await db.transaction(async (trx) => {
    await trx('student_subjects').where({ student_id: student.id, year }).del();
    if (ids.length) await trx('student_subjects').insert(ids.map((subject_id) => ({ student_id: student.id, subject_id, year })));
  });
  res.json({ ok: true, year, subjectIds: ids });
});

router.post('/assessment', requirePage('marks', 'f'), async (req, res) => {
  if (!['acad', 'head', 'super', 'teacher'].includes(req.user.role)) throw new HttpError(403, 'The academic office records continuous assessment.');
  const b = req.body || {};
  const student = await db('students').where({ id: Number(b.studentId) || 0 }).first();
  if (!student || (!allSchools(req.user) && student.school_id !== req.user.school_id)) throw new HttpError(404, 'Student not found.');
  const component = String(b.component || '');
  if (!CA_WEIGHTS.some((w) => w.component === component)) throw new HttpError(400, 'Choose SSNA, FTNA, the Form Three annual, the project, or the Form Four mock.');
  const score = Number(b.score);
  const max = Number(b.maxScore || 100);
  if (!Number.isFinite(score) || score < 0 || score > max) throw new HttpError(400, 'The mark cannot be above the maximum.');
  const year = Number(b.year) || await currentYearNumber(db, student.school_id);
  const subjectId = b.subjectId ? Number(b.subjectId) : null;
  const existing = await db('continuous_assessments').where({ student_id: student.id, year, component, subject_id: subjectId }).first('id');
  const row = { school_id: student.school_id, student_id: student.id, year, component, subject_id: subjectId, score, max_score: max, note: b.note ? String(b.note).slice(0, 300) : null, entered_by: req.user.id };
  if (existing) await db('continuous_assessments').where({ id: existing.id }).update(row);
  else await db('continuous_assessments').insert(row);
  await audit(req, 'curriculum.assessment', `${component} recorded for ${year}`, { schoolId: student.school_id, detail: { studentId: student.id, component, year } });
  res.json({ ok: true });
});

module.exports = router;
