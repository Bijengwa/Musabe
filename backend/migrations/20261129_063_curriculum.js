// Curriculum for 2027: subject names and flags, periods per week, last-class rules stay in code,
// 2027 terms as an editable default, grading presets, and continuous assessment.
const { ensureSchoolSubjects } = require('../src/lib/subjects');
const {
  TERMS_2027, TERMS_2027_NOTE, CA_WEIGHTS, GRADING_PRESETS, LANGUAGE_SSNA_NOTE, HISTORY_42_NOTE,
} = require('../src/lib/curriculum');

const SECONDARY_BOOKS = [
  ['SEC-MATHS', 'Mathematics Form I–IV', '02-Secondary/Mathematics.pdf'],
  ['SEC-KISW', 'Kiswahili Kidato I–IV', '02-Secondary/Kiswahili Kidato I-IV (2025).pdf'],
  ['SEC-ENG', 'English Language Form I–IV', '02-Secondary/English Language.pdf'],
  ['SEC-BST', 'Business Studies', '02-Secondary/Business Studies.pdf'],
  ['SEC-GEO', 'Geography', '02-Secondary/Geography.pdf'],
  ['SEC-HTM', 'Historia ya Tanzania na Maadili', '02-Secondary/Historia ya Tanzania na Maadili.pdf'],
  ['SEC-PHY', 'Physics', '02-Secondary/Physics.pdf'],
  ['SEC-CHEM', 'Chemistry', '02-Secondary/Chemistry.pdf'],
  ['SEC-BIO', 'Biology', '02-Secondary/Biology.pdf'],
  ['SEC-AGR', 'Agriculture', '02-Secondary/Agriculture.pdf'],
  ['SEC-COMP', 'Computer Science', '02-Secondary/Computer Science.pdf'],
  ['SEC-FOOD', 'Food and Human Nutrition', '02-Secondary/Food and Human Nutrition.pdf'],
  ['SEC-TEXT', 'Textile and Garment Construction', '02-Secondary/Textile and Garment Construction.pdf'],
  ['SEC-SPORT', 'Sport Studies', '02-Secondary/Sport Studies.pdf'],
  ['SEC-ART', 'Fine Art', '02-Secondary/Fine Art.pdf'],
  ['SEC-THEATRE', 'Theatre Arts', '02-Secondary/Theatre Arts.pdf'],
  ['SEC-MUSIC', 'Music', '02-Secondary/Music.pdf'],
  ['SEC-FRENCH', 'French', '02-Secondary/French.pdf'],
  ['SEC-ARABIC', 'Kiarabu (Arabic)', '02-Secondary/Kiarabu (Arabic).pdf'],
  ['SEC-CHINESE', 'Chinese Language', '02-Secondary/Chinese Language.pdf'],
  ['SEC-BK', 'Bible Knowledge', '02-Secondary/Bible Knowledge.pdf'],
  ['SEC-IRE', 'Elimu ya Dini ya Kiislamu', '02-Secondary/Elimu ya Dini ya Kiislamu.pdf'],
  ['SEC-HIST', 'History', '02-Secondary/History.pdf'],
  ['SEC-BOOK', 'Book-keeping', '02-Secondary/Book-keeping.pdf'],
  ['SEC-ADDMATH', 'Additional Mathematics (Form III–IV)', '02-Secondary/Additional Mathematics (F3-4).pdf'],
  ['SEC-LIT', 'Literature in English (Form III–IV)', '02-Secondary/Literature in English (F3-4).pdf'],
  ['SEC-FASIHI', 'Fasihi ya Kiswahili (Form III–IV)', '02-Secondary/Fasihi ya Kiswahili (F3-4).pdf'],
];
const BOOK_NOTE = 'The TIE PDF is in docs/curriculum. Specific competences are not loaded yet.';

exports.up = async (knex) => {
  await knex.schema.alterTable('academic_subjects', (t) => {
    t.boolean('counts_in_total').notNullable().defaultTo(true);
    t.boolean('national_exam').notNullable().defaultTo(true);
    t.boolean('school_only').notNullable().defaultTo(false);
    t.boolean('timetable_only').notNullable().defaultTo(false);
    t.string('elective_group', 20);
    t.integer('periods_per_week');
    t.text('periods_note');
    t.text('subject_note');
  });
  await knex.schema.alterTable('students', (t) => {
    t.string('foreign_language', 12);
  });
  await knex.raw(`ALTER TABLE students ADD CONSTRAINT students_language_chk CHECK (foreign_language IS NULL OR foreign_language IN ('french','arabic','chinese'))`);

  await knex.schema.alterTable('syllabi', (t) => { t.text('note'); });
  await knex.schema.alterTable('syllabus_topics', (t) => { t.text('gap_note'); });
  await knex.raw('ALTER TABLE school_terms ALTER COLUMN set_by DROP NOT NULL');
  await knex.schema.alterTable('school_terms', (t) => {
    t.text('source_note');
    t.boolean('verified').notNullable().defaultTo(true);
  });

  await knex.schema.createTable('school_curriculum_settings', (t) => {
    t.integer('school_id').primary().references('id').inTable('schools');
    t.boolean('language_counts_ssna').notNullable().defaultTo(true);
    t.text('language_counts_note');
    t.boolean('division_zero').notNullable().defaultTo(true);
    t.integer('teaching_weeks').notNullable().defaultTo(35);
  });
  await knex.schema.createTable('assessment_weights', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.string('component', 20).notNullable();
    t.decimal('weight', 5, 2).notNullable();
    t.decimal('official_weight', 5, 2).notNullable();
    t.text('note');
    t.unique(['school_id', 'component']);
  });
  await knex.schema.createTable('continuous_assessments', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.integer('student_id').notNullable().references('id').inTable('students');
    t.integer('year').notNullable();
    t.string('component', 20).notNullable();
    t.integer('subject_id').references('id').inTable('academic_subjects');
    t.decimal('score', 7, 2).notNullable();
    t.decimal('max_score', 7, 2).notNullable();
    t.string('note', 300);
    t.integer('entered_by').references('id').inTable('users');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw('CREATE UNIQUE INDEX continuous_assessments_uq ON continuous_assessments (student_id, year, component, coalesce(subject_id, 0))');
  await knex.schema.createTable('student_subjects', (t) => {
    t.increments('id');
    t.integer('student_id').notNullable().references('id').inTable('students');
    t.integer('subject_id').notNullable().references('id').inTable('academic_subjects');
    t.integer('year').notNullable();
    t.unique(['student_id', 'subject_id', 'year']);
  });
  await knex.schema.createTable('grading_presets', (t) => {
    t.increments('id');
    t.integer('school_id').references('id').inTable('schools');
    t.string('code', 24).notNullable();
    t.string('name', 80).notNullable();
    t.string('kind', 16).notNullable();
    t.boolean('locked').notNullable().defaultTo(true);
    t.text('note');
  });
  await knex.raw('CREATE UNIQUE INDEX grading_presets_code_uq ON grading_presets (coalesce(school_id, 0), code)');
  await knex.schema.createTable('grading_bands', (t) => {
    t.increments('id');
    t.integer('preset_id').notNullable().references('id').inTable('grading_presets');
    t.string('label', 4).notNullable();
    t.decimal('min_score', 7, 2).notNullable();
    t.decimal('max_score', 7, 2).notNullable();
    t.integer('points');
    t.integer('sort').notNullable().defaultTo(0);
  });

  for (const [ref, title, source] of SECONDARY_BOOKS) {
    const have = await knex('syllabi').where({ ref }).first('id');
    if (!have) await knex('syllabi').insert({ ref, title, curriculum: 'new', source_file: source, language: 'en', note: BOOK_NOTE });
  }

  const hist = await knex('syllabi').where({ ref: 'HIST' }).first('id');
  if (hist) {
    await knex('syllabus_topics').where({ syllabus_id: hist.id, level: 'P6', no: '4.2' }).whereNull('periods').update({ gap_note: HISTORY_42_NOTE });
  }
  const ara = await knex('syllabi').where({ ref: 'ARA' }).first('id');
  if (ara) {
    await knex('syllabus_topics').where({ syllabus_id: ara.id, level: 'P6', no: '1.3' }).update({ text: 'Kumudu sarufi na msamiati sahili' });
    await knex('syllabus_topics').where({ syllabus_id: ara.id, level: 'P6' }).where('main_text', 'like', '2.0%').update({ main_text: 'Kuonesha uelewa wa taarifa katika mazungumzo na maandishi' });
    await knex('syllabus_topics').where({ syllabus_id: ara.id, level: 'P6', no: '2.3' }).update({ text: 'Kuonesha mwitiko sahihi katika muktadha wa kimawasiliano unaofahamika' });
  }
  await knex('syllabus_topics').where('text', 'like', '%Demostrarte%').update({ text: knex.raw(`replace(text, 'Demostrarte', 'Demonstrate')`) });

  for (const preset of GRADING_PRESETS) {
    const [row] = await knex('grading_presets').insert({ code: preset.code, name: preset.name, kind: preset.kind, locked: true, note: preset.note }).returning('id');
    const presetId = row.id ?? row;
    await knex('grading_bands').insert(preset.bands.map((b, i) => ({ preset_id: presetId, label: b[0], min_score: b[1], max_score: b[2], points: b[3] ?? null, sort: i + 1 })));
  }

  for (const school of await knex('schools').select('id', 'code')) {
    await knex('school_curriculum_settings').insert({ school_id: school.id, language_counts_note: LANGUAGE_SSNA_NOTE }).onConflict('school_id').ignore();
    for (const w of CA_WEIGHTS) {
      await knex('assessment_weights').insert({ school_id: school.id, component: w.component, weight: w.weight, official_weight: w.weight, note: w.note }).onConflict(['school_id', 'component']).ignore();
    }
    let year = await knex('academic_years').where({ school_id: school.id, year: 2027 }).first();
    if (!year) {
      const [made] = await knex('academic_years').insert({ school_id: school.id, year: 2027, status: 'planned' }).returning('*');
      year = made;
    }
    for (const term of TERMS_2027) {
      const have = await knex('school_terms').where({ school_id: school.id, year: 2027, term: term.term }).first('id');
      if (have) continue;
      await knex('school_terms').insert({
        school_id: school.id, year: 2027, term: term.term, academic_year_id: year.id ?? year,
        opens_on: term.opensOn, closes_on: term.closesOn, break_from: term.breakFrom, break_to: term.breakTo,
        study_days: term.studyDays, source_note: TERMS_2027_NOTE, verified: false,
      });
    }
    await ensureSchoolSubjects(knex, school.id, school.code);
  }
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('grading_bands');
  await knex.schema.dropTableIfExists('grading_presets');
  await knex.schema.dropTableIfExists('student_subjects');
  await knex.schema.dropTableIfExists('continuous_assessments');
  await knex.schema.dropTableIfExists('assessment_weights');
  await knex.schema.dropTableIfExists('school_curriculum_settings');
  await knex('school_terms').where({ year: 2027, verified: false }).del();
  await knex.schema.alterTable('school_terms', (t) => { t.dropColumn('source_note'); t.dropColumn('verified'); });
  await knex.schema.alterTable('syllabus_topics', (t) => t.dropColumn('gap_note'));
  await knex.schema.alterTable('syllabi', (t) => t.dropColumn('note'));
  await knex.raw('ALTER TABLE students DROP CONSTRAINT IF EXISTS students_language_chk');
  await knex.schema.alterTable('students', (t) => t.dropColumn('foreign_language'));
  await knex.schema.alterTable('academic_subjects', (t) => {
    for (const c of ['counts_in_total', 'national_exam', 'school_only', 'timetable_only', 'elective_group', 'periods_per_week', 'periods_note', 'subject_note']) t.dropColumn(c);
  });
};
