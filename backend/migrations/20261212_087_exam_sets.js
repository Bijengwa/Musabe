// Exam sets (2026-12-09): one exam (for example "Terminal Exam", term 1) for many classes at once.
// - exam_sets: the name, year and term of an exam of a school. Made by the Academic Master (or the Head Master), who
//   chooses the classes: a paper is made for every subject of each class (or the subjects of that class in the exam
//   timetable of the same name), with the subject teacher, out of 100 until the teacher sets the questions.
//   Never deleted; a set can be closed (no more papers added).
// - academic_exam_papers.exam_set_id: the set a paper belongs to (empty for papers made one by one, e.g. from the bank).
// - academic_exam_marks.absent: the pupil missed the paper. The marks are empty (percent NULL) and the pupil is not
//   counted in that subject. Rows typed before with no mark at all (the Excel template said "leave blank for absent")
//   become absent.
exports.up = async (knex) => {
  await knex.schema.createTable('exam_sets', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.smallint('year').notNullable();
    t.smallint('term').notNullable();
    t.string('name', 80).notNullable();
    t.date('starts_on');
    t.date('ends_on');
    t.string('status', 8).notNullable().defaultTo('open');   // open | closed
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('closed_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('closed_at', { useTz: true });
    t.index(['school_id', 'year', 'term']);
  });
  await knex.raw(`ALTER TABLE exam_sets ADD CONSTRAINT exam_sets_chk CHECK (term IN (1, 2) AND status IN ('open','closed')
    AND (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on))`);
  await knex.raw('CREATE UNIQUE INDEX exam_sets_name_uq ON exam_sets (school_id, year, term, lower(name))');
  await knex.raw(`CREATE FUNCTION musabe_exam_set_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Exam sets are never deleted.'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER exam_sets_guard BEFORE DELETE ON exam_sets FOR EACH ROW EXECUTE FUNCTION musabe_exam_set_guard();`);

  await knex.schema.alterTable('academic_exam_papers', (t) => {
    t.integer('exam_set_id').references('id').inTable('exam_sets').onDelete('RESTRICT');
    t.index(['exam_set_id']);
  });
  await knex.raw('CREATE UNIQUE INDEX academic_exam_papers_set_uq ON academic_exam_papers (exam_set_id, class_id, subject_id) WHERE exam_set_id IS NOT NULL');

  await knex.schema.alterTable('academic_exam_marks', (t) => { t.boolean('absent').notNullable().defaultTo(false); });
  await knex.raw('ALTER TABLE academic_exam_marks ALTER COLUMN percent DROP NOT NULL');
  await knex.raw(`UPDATE academic_exam_marks m SET absent = true, percent = NULL, grade = NULL
    WHERE NOT EXISTS (SELECT 1 FROM jsonb_each(m.question_marks) q WHERE q.value <> 'null'::jsonb)`);
  await knex.raw(`ALTER TABLE academic_exam_marks ADD CONSTRAINT academic_exam_marks_absent_chk CHECK ((absent AND percent IS NULL) OR (NOT absent AND percent IS NOT NULL))`);
};

exports.down = async (knex) => {
  await knex.raw('ALTER TABLE academic_exam_marks DROP CONSTRAINT IF EXISTS academic_exam_marks_absent_chk');
  await knex.raw('UPDATE academic_exam_marks SET percent = 0 WHERE percent IS NULL');
  await knex.raw('ALTER TABLE academic_exam_marks ALTER COLUMN percent SET NOT NULL');
  await knex.schema.alterTable('academic_exam_marks', (t) => { t.dropColumn('absent'); });
  await knex.raw('DROP INDEX IF EXISTS academic_exam_papers_set_uq');
  await knex.schema.alterTable('academic_exam_papers', (t) => { t.dropColumn('exam_set_id'); });
  await knex.raw('DROP TRIGGER IF EXISTS exam_sets_guard ON exam_sets; DROP FUNCTION IF EXISTS musabe_exam_set_guard()');
  await knex.schema.dropTableIfExists('exam_sets');
};
