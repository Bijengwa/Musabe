// 061 (2026-11-29): the school year, promotion decisions, and where each student has studied.
// The school's year is academic_years (one current year). This migration adds class history, the year log,
// promotion decisions, and topic cover. Closing the year is still a Head's action, never a date.
// - year_decisions: for each student, promote / repeat / graduate, decided by the Academic Master (or the Head Master)
//   before the year is closed. Closing applies them: students move class, graduates leave. Nothing is erased: the old class stays in the history.
// - student_class_history: every class and stream a student has been in, with the dates. Written by a database trigger, so every way of
//   moving a student (move, bulk edit, import, new student) is tracked, and old rows are filled in from today's classes.
// - student_topic_cover: a teacher marks that one student has now covered a topic (for example after moving to another stream).
exports.up = async (knex) => {
  await knex.schema.createTable('student_class_history', (t) => {
    t.increments('id');
    t.integer('student_id').notNullable().references('id').inTable('students');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.integer('class_id').notNullable().references('id').inTable('classes');
    t.date('from_date').notNullable();
    t.date('to_date');
    t.index(['student_id', 'from_date']);
    t.index(['class_id', 'from_date']);
  });
  await knex.raw('ALTER TABLE student_class_history ADD CONSTRAINT student_class_history_chk CHECK (to_date IS NULL OR to_date >= from_date)');
  await knex.raw('CREATE TRIGGER student_class_history_no_delete BEFORE DELETE ON student_class_history FOR EACH ROW EXECUTE FUNCTION musabe_no_delete()');
  await knex.raw(`CREATE OR REPLACE FUNCTION musabe_student_class_history() RETURNS trigger AS $$
    DECLARE d date := (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.class_id IS NOT NULL AND NEW.status = 'active' THEN
          INSERT INTO student_class_history (student_id, school_id, class_id, from_date) VALUES (NEW.id, NEW.school_id, NEW.class_id, d);
        END IF;
        RETURN NEW;
      END IF;
      IF OLD.class_id IS DISTINCT FROM NEW.class_id OR OLD.status IS DISTINCT FROM NEW.status THEN
        UPDATE student_class_history SET to_date = d WHERE student_id = NEW.id AND to_date IS NULL;
        IF NEW.class_id IS NOT NULL AND NEW.status = 'active' THEN
          INSERT INTO student_class_history (student_id, school_id, class_id, from_date) VALUES (NEW.id, NEW.school_id, NEW.class_id, d);
        END IF;
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql`);
  await knex.raw(`INSERT INTO student_class_history (student_id, school_id, class_id, from_date)
    SELECT id, school_id, class_id, date_trunc('year', created_at)::date FROM students WHERE class_id IS NOT NULL AND status = 'active'`);
  await knex.raw('CREATE TRIGGER students_class_history AFTER INSERT OR UPDATE OF class_id, status ON students FOR EACH ROW EXECUTE FUNCTION musabe_student_class_history()');

  // The year itself is academic_years (migration 062): planned, current, or closed. This migration adds the
  // history and the promotion decisions that sit on that year. There is no second year table.
  await knex.schema.createTable('school_year_log', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.integer('year').notNullable();
    t.string('action', 8).notNullable();
    t.string('reason', 300);
    t.integer('by').notNullable().references('id').inTable('users');
    t.timestamp('at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw("ALTER TABLE school_year_log ADD CONSTRAINT school_year_log_chk CHECK (action IN ('create','open','close','reopen'))");
  await knex.raw('CREATE TRIGGER school_year_log_no_delete BEFORE DELETE ON school_year_log FOR EACH ROW EXECUTE FUNCTION musabe_no_delete()');
  await knex.raw('CREATE TRIGGER school_year_log_no_update BEFORE UPDATE ON school_year_log FOR EACH ROW EXECUTE FUNCTION musabe_no_delete()');

  await knex.schema.createTable('year_decisions', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.integer('year').notNullable();
    t.integer('student_id').notNullable().references('id').inTable('students');
    t.integer('from_class_id').notNullable().references('id').inTable('classes');
    t.string('decision', 8).notNullable();
    t.integer('set_by').notNullable().references('id').inTable('users');
    t.timestamp('set_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['school_id', 'year', 'student_id']);
  });
  await knex.raw("ALTER TABLE year_decisions ADD CONSTRAINT year_decisions_chk CHECK (decision IN ('promote','repeat','graduate'))");

  await knex.schema.createTable('student_topic_cover', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.integer('student_id').notNullable().references('id').inTable('students');
    t.integer('class_id').notNullable().references('id').inTable('classes');
    t.integer('subject_id').notNullable().references('id').inTable('academic_subjects');
    t.integer('topic_id').notNullable().references('id').inTable('syllabus_topics');
    t.integer('teacher_id').notNullable().references('id').inTable('users');
    t.string('note', 200);
    t.date('day').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['student_id', 'subject_id', 'topic_id']);
  });
  await knex.raw('CREATE TRIGGER student_topic_cover_no_delete BEFORE DELETE ON student_topic_cover FOR EACH ROW EXECUTE FUNCTION musabe_no_delete()');
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('student_topic_cover');
  await knex.schema.dropTableIfExists('year_decisions');
  await knex.schema.dropTableIfExists('school_year_log');
  await knex.raw('DROP TRIGGER IF EXISTS students_class_history ON students');
  await knex.schema.dropTableIfExists('student_class_history');
  await knex.raw('DROP FUNCTION IF EXISTS musabe_student_class_history()');
};
