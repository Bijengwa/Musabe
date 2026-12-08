// Subjects of each class level, built into the system (2026-11-23).
//
// The subject list comes from the school's own subject sheets (P.1–P.7, PP.1, PP.2, Baby Class), so the names change
// from class to class as they do on paper: Numeracy (nursery) -> Arithmetic (P1–P2) -> Mathematics (P3–P7).
// Each subject may point to a built-in syllabus (src/data/syllabus-2027-primary.json, read from the TIE PDFs in
// docs/curriculum) and to the parts of it that belong to this subject:
//   parts: ['4']        = every specific competence under main competence 4.0
//   parts: ['3.3','3.4'] = only those specific competences
//   parts: []           = the whole syllabus for that level
// A subject with no syllabus (ICT, Kuandika, French in P2 …) is the school's own: the Academic Master types its topics.
//
// Curriculum keys stay as saved in classes.curriculum; the screens show them by year (see levels.js CURRICULA):
//   new = "2027 curriculum", old = "2026 and before curriculum", school = "School's own".
//
// P7 (2026 and before curriculum): Social Studies (SST) is one subject on the report, taught as two parts,
// Geography and History (they have their own periods on the timetable).

const { periodsFor, periodsNote, OLD_F4_NOTE, TERMS_2027, TERMS_2027_NOTE, CA_WEIGHTS, LANGUAGE_SSNA_NOTE } = require('./curriculum');
const PRE = 'PRE', STD12 = 'STD12';
const s = (name, short, syllabus = null, parts = [], extra = {}) => ({ name, short, syllabus, parts, ...extra });

const nursery = {
  BABY: { curriculum: 'school', subjects: [
    s('Numeracy Skills', 'NUM', PRE, ['6.1']),
    s('Reading Skills', 'READ', PRE, ['3.3']),
    s('Communication Skills', 'COMM', PRE, ['3.1', '3.2', '3.5']),
    s('Health Care', 'H/CARE', PRE, ['5.1', '5.2', '5.3', '5.7']),
  ] },
  PP1: { curriculum: 'school', subjects: [
    s('Numeracy Skills', 'NUM', PRE, ['6.1']),
    s('Communication Skills', 'COMM', PRE, ['3.1', '3.2', '3.5', '4']),
    s('Reading Skills', 'READ', PRE, ['3.3']),
    s('Kuandika Kiswahili', 'KUANDIKA'),
    s('Sports and Art', 'C.A.S', PRE, ['1', '2']),
    s('Environmental Care', 'ENV', PRE, ['5.4', '5.5', '5.6', '6.2']),
  ] },
  PP2: { curriculum: 'new', subjects: [
    s('Numeracy Skills', 'NUM', PRE, ['6.1', '6.3']),
    s('Communication Skills', 'COMM', PRE, ['3.1', '3.2', '3.5', '4']),
    s('Reading Skills', 'READ', PRE, ['3.3', '3.4']),
    s('Kuandika Kiswahili', 'KUANDIKA'),
    s('Health Care', 'H/CARE', PRE, ['5.1', '5.2', '5.3', '5.7']),
    s('Sports and Art', 'C.A.S', PRE, ['1', '2']),
    s('Environmental Care', 'ENV', PRE, ['5.4', '5.5', '5.6', '6.2']),
  ] },
};

const lower = (withFrench) => [
  s('Arithmetic', 'ARTH', STD12, ['4']),
  s('Reading', 'READ', STD12, ['1', '2']),
  s('Writing', 'WRIT', STD12, ['3']),
  s('Kusoma', 'KUSOMA', STD12, ['5']),
  s('Kuandika', 'KUANDIKA'),
  s('Environmental Care', 'ENV', STD12, ['7']),
  s('ICT', 'ICT', null, [], schoolOnly),
  s('Culture, Arts and Sports', 'C.A.S', STD12, ['6']),
  ...(withFrench ? [s('French', 'FRENCH')] : []),
];

const schoolOnly = { schoolOnly: true, countsInTotal: false, nationalExam: false, onReport: true,
  note: 'School subject. Not in the total, the position, or a national-exam view. In the new curriculum, ICT is also inside Science.' };
const middle = () => [
  s('Mathematics', 'MATHS', 'MATH'),
  s('Science', 'SCIE', 'SCI'),
  s('Kiswahili', 'KISW', 'KIS'),
  s('English', 'ENG', 'ENG'),
  s('Geography and Environment', 'GEO', 'GEO'),
  s('Historia ya Tanzania na Maadili', 'HIST', 'HIST'),
  s('Arts and Sports', 'A&S', 'CAS', [], { legacy: ['C.A.S'] }),
  s('Religious Education', 'RE', null, [], { nationalExam: false, note: 'Provided by religious bodies. One period a week. Not a national exam subject. It still counts on the school report.' }),
  s('French', 'FRENCH', 'FRE', [], { electiveGroup: 'language' }),
  s('Arabic', 'ARABIC', 'ARA', [], { electiveGroup: 'language' }),
  s('Chinese', 'CHINESE', 'CHI', [], { electiveGroup: 'language' }),
  s('Self-study / Library', 'LIB', null, [], { timetableOnly: true, countsInTotal: false, nationalExam: false, onReport: false, note: 'Timetable only. Not examined and not in the total.' }),
  s('ICT', 'ICT', null, [], schoolOnly),
];

const primary = {
  P1: { curriculum: 'new', subjects: lower(false) },
  P2: { curriculum: 'new', subjects: lower(true) },
  P3: { curriculum: 'new', subjects: middle() },
  P4: { curriculum: 'new', subjects: middle() },
  P5: { curriculum: 'new', subjects: middle() },
  P6: { curriculum: 'new', subjects: middle() },
  P7: { curriculum: 'old', subjects: [
    s('Mathematics', 'MATHS'),
    s('Science', 'SCIE'),
    s('Kiswahili', 'KISW'),
    s('English', 'ENG'),
    s('Social Studies', 'SST', null, [], { children: [s('Geography', 'GEO'), s('History', 'HIST')] }),
    s('Civic and Moral Education', 'CME'),
    s('ICT', 'ICT', null, [], schoolOnly),
    s('Vocational Skills', 'V/SK'),
  ] },
};

const sec = (name, short, syllabus, extra = {}) => s(name, short, syllabus, [], extra);
const lang = (name, short, syllabus) => sec(name, short, syllabus, { electiveGroup: 'language' });
const elect = (name, short, syllabus, extra = {}) => sec(name, short, syllabus, { electiveGroup: 'specialisation', ...extra });
const newForms = {
  curriculum: 'new',
  subjects: [
    sec('Mathematics', 'MATHS', 'SEC-MATHS'),
    sec('Kiswahili', 'KISW', 'SEC-KISW'),
    sec('English Language', 'ENG', 'SEC-ENG'),
    sec('Business Studies', 'BST', 'SEC-BST'),
    sec('Geography', 'GEO', 'SEC-GEO'),
    sec('Historia ya Tanzania na Maadili', 'HTM', 'SEC-HTM'),
    elect('Physics', 'PHY', 'SEC-PHY'), elect('Chemistry', 'CHEM', 'SEC-CHEM'), elect('Biology', 'BIO', 'SEC-BIO'),
    elect('Agriculture', 'AGR', 'SEC-AGR'), elect('Computer Science', 'COMP', 'SEC-COMP'),
    elect('Food and Human Nutrition', 'FOOD', 'SEC-FOOD'), elect('Textile and Garment Construction', 'TEXT', 'SEC-TEXT'),
    elect('Sports', 'SPORT', 'SEC-SPORT'), elect('Fine Art', 'ART', 'SEC-ART'), elect('Theatre Arts', 'THEATRE', 'SEC-THEATRE'),
    elect('Music', 'MUSIC', 'SEC-MUSIC'), lang('French', 'FRENCH', 'SEC-FRENCH'), lang('Arabic', 'ARABIC', 'SEC-ARABIC'),
    lang('Chinese', 'CHINESE', 'SEC-CHINESE'), elect('Bible Knowledge', 'BK', 'SEC-BK'), elect('Elimu ya Dini ya Kiislamu', 'IRE', 'SEC-IRE'),
    elect('History', 'HIST', 'SEC-HIST'), elect('Book-keeping', 'BOOK', 'SEC-BOOK'),
  ],
};
const form3 = {
  curriculum: 'new',
  subjects: [...newForms.subjects, elect('Additional Mathematics', 'ADDMATH', 'SEC-ADDMATH'), elect('Literature in English', 'LIT', 'SEC-LIT'), elect('Fasihi ya Kiswahili', 'FASIHI', 'SEC-FASIHI')],
};
const oldNote = { note: OLD_F4_NOTE };
const form4 = {
  curriculum: 'old',
  subjects: [
    sec('Civics', 'CIV', null, oldNote), sec('History', 'HIST', null, oldNote), sec('Geography', 'GEO', null, oldNote),
    sec('Kiswahili', 'KISW', null, oldNote), sec('English Language', 'ENG', null, oldNote),
    sec('Biology', 'BIO', null, oldNote), sec('Basic Mathematics', 'MATHS', null, oldNote),
    elect('Physics', 'PHY', null, oldNote), elect('Chemistry', 'CHEM', null, oldNote), elect('Book-keeping', 'BOOK', null, oldNote),
  ],
};
const secondary = { F1: newForms, F2: newForms, F3: form3, F4: form4 };

// Built-in lists by schools.code.
const BY_SCHOOL = { pre: { ...nursery, ...primary }, boys: secondary, girls: secondary };

// Put the built-in subjects of a school into academic_subjects. Never changes a subject the school already has
// (same level, curriculum and name), so the Academic Master's own changes are kept. Returns the number added.
function stageOf(level) {
  if (level.startsWith('F')) return 'secondary';
  if (level.startsWith('P') && !level.startsWith('PP')) return 'primary';
  return 'pre';
}

async function ensureSchoolSubjects(knex, schoolId, schoolCode) {
  const list = BY_SCHOOL[schoolCode];
  if (!list) return 0;
  let added = 0;
  const extraCols = await knex.schema.hasColumn('academic_subjects', 'counts_in_total');
  const put = async (level, curriculum, sub, sn, parentId) => {
    const shorts = [sub.short, ...(sub.legacy || [])];
    let have = await knex('academic_subjects').where({ school_id: schoolId, level, curriculum, built_in: true }).whereIn('short_name', shorts).first('id');
    if (!have) {
      have = await knex('academic_subjects').where({ school_id: schoolId, level, curriculum })
        .whereRaw('lower(name) = lower(?)', [sub.name]).first('id');
    }
    const row = {
      name: sub.name, code: sub.short, short_name: sub.short, syllabus_ref: sub.syllabus || null,
      syllabus_parts: JSON.stringify(sub.parts || []), on_report: sub.onReport !== undefined ? sub.onReport : !parentId,
    };
    if (extraCols) {
      Object.assign(row, {
        counts_in_total: sub.countsInTotal !== false, national_exam: sub.nationalExam !== false,
        school_only: !!sub.schoolOnly, timetable_only: !!sub.timetableOnly, elective_group: sub.electiveGroup || null,
        periods_per_week: periodsFor(level, sub.short), periods_note: periodsNote(level, sub.short), subject_note: sub.note || null,
      });
    }
    if (have) {
      const current = await knex('academic_subjects').where({ id: have.id }).first('periods_per_week');
      if (current && current.periods_per_week != null) delete row.periods_per_week;
      await knex('academic_subjects').where({ id: have.id }).update(row);
      return have.id;
    }
    const [ins] = await knex('academic_subjects').insert({
      school_id: schoolId, ...row, stage: stageOf(level), level, curriculum, sn, parent_id: parentId || null,
      built_in: true, active: true, created_by: null,
    }).returning('id');
    added++;
    return ins.id;
  };
  for (const [level, def] of Object.entries(list)) {
    let sn = 0;
    for (const sub of def.subjects) {
      const id = await put(level, def.curriculum, sub, ++sn, null);
      let child = 0;
      for (const part of sub.children || []) await put(level, def.curriculum, part, sn * 10 + (++child), id);
    }
  }
  return added;
}

// Schools are created by the seed, which runs after migrations. The curriculum migration can only
// fill schools that already exist, so a new school (and the first three) get the same defaults here.
async function loadSchoolCurriculum(knex, schoolId, schoolCode) {
  await knex('school_curriculum_settings').insert({ school_id: schoolId, language_counts_note: LANGUAGE_SSNA_NOTE }).onConflict('school_id').ignore();
  for (const w of CA_WEIGHTS) {
    await knex('assessment_weights').insert({ school_id: schoolId, component: w.component, weight: w.weight, official_weight: w.weight, note: w.note }).onConflict(['school_id', 'component']).ignore();
  }
  let year = await knex('academic_years').where({ school_id: schoolId, year: 2027 }).first();
  if (!year) {
    const [made] = await knex('academic_years').insert({ school_id: schoolId, year: 2027, status: 'planned' }).returning('*');
    year = made;
  }
  for (const term of TERMS_2027) {
    const have = await knex('school_terms').where({ school_id: schoolId, year: 2027, term: term.term }).first('id');
    if (have) continue;
    await knex('school_terms').insert({
      school_id: schoolId, year: 2027, term: term.term, academic_year_id: year.id ?? year,
      opens_on: term.opensOn, closes_on: term.closesOn, break_from: term.breakFrom, break_to: term.breakTo,
      study_days: term.studyDays, source_note: TERMS_2027_NOTE, verified: false,
    });
  }
  await ensureSchoolSubjects(knex, schoolId, schoolCode);
}

module.exports = { BY_SCHOOL, ensureSchoolSubjects, loadSchoolCurriculum };
