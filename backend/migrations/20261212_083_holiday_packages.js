// Holiday packages (2026-12-08). Work the pupils take home for a holiday, class by class and subject by subject.
// - holiday_packages: one per holiday of a school (e.g. "December holiday 2026", after term 2 of 2026): the day it is
//   given out and the day the work comes back. draft -> given (the Academic Master gives it out; the parents are told
//   in the parents app) -> closed (marking finished). Cancelled while still a draft. Never deleted.
// - holiday_works: the work of one subject for one class: what to do (typed) and/or a file (PDF or Word), marks out of.
//   The subject teacher writes it and sends it; the Academic Master approves it or returns it with a note.
//   Only approved work is given out. Never deleted (a work is withdrawn, with a reason, before the package is given).
// - holiday_files: the files (PDF or Word only, checked in lib/docfile.js), kept in the database, never changed or deleted.
// - holiday_marks: for each pupil and work: brought back or not, the mark (decimals allowed), a comment. Written while
//   the package is given out; after it is closed nothing changes. Changes go to the audit log.
const KINDS = "'given','issued','returned','receipt','report','announce','calendar','support','discipline'";
const check = async (knex, kinds, valid = true) => {
  await knex.raw('ALTER TABLE parent_notices DROP CONSTRAINT IF EXISTS parent_notices_chk');
  await knex.raw(`ALTER TABLE parent_notices ADD CONSTRAINT parent_notices_chk CHECK (kind IN (${kinds}))${valid ? '' : ' NOT VALID'}`);
};

exports.up = async (knex) => {
  await knex.schema.createTable('holiday_packages', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.string('title', 120).notNullable();
    t.smallint('year').notNullable();
    t.smallint('term').notNullable();                            // the holiday after this term
    t.date('given_on').notNullable();
    t.date('due_on').notNullable();
    t.text('note');                                              // a word for the pupils / parents (optional)
    t.string('status', 9).notNullable().defaultTo('draft');      // draft | given | closed | cancelled
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('given_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('given_at', { useTz: true });
    t.integer('closed_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('closed_at', { useTz: true });
    t.text('cancel_reason');
    t.index(['school_id', 'status']);
  });
  await knex.raw(`ALTER TABLE holiday_packages ADD CONSTRAINT holiday_packages_chk CHECK (status IN ('draft','given','closed','cancelled')
    AND term IN (1,2) AND year BETWEEN 2000 AND 2100 AND due_on > given_on AND (status <> 'cancelled' OR cancel_reason IS NOT NULL))`);
  await knex.raw(`CREATE UNIQUE INDEX holiday_packages_one ON holiday_packages (school_id, year, term) WHERE status <> 'cancelled'`);
  await knex.raw(`CREATE FUNCTION musabe_holiday_package_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Holiday packages are never deleted: cancel a draft instead.'; END IF;
      IF OLD.status IN ('closed','cancelled') THEN RAISE EXCEPTION 'This holiday package is finished and cannot be changed.'; END IF;
      IF NEW.school_id <> OLD.school_id OR NEW.created_by <> OLD.created_by THEN RAISE EXCEPTION 'The school of a holiday package cannot be changed.'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER holiday_packages_guard BEFORE UPDATE OR DELETE ON holiday_packages FOR EACH ROW EXECUTE FUNCTION musabe_holiday_package_guard();`);

  await knex.schema.createTable('holiday_files', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.string('file_name', 120).notNullable();
    t.string('mime', 100).notNullable();
    t.integer('size').notNullable();
    t.string('sha256', 64).notNullable();
    t.binary('data').notNullable();
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['school_id', 'created_by']);
  });
  await knex.raw(`ALTER TABLE holiday_files ADD CONSTRAINT holiday_files_chk CHECK (
    mime IN ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document') AND octet_length(data) BETWEEN 1 AND 1572864)`);
  await knex.raw(`CREATE TRIGGER holiday_files_no_update BEFORE UPDATE ON holiday_files FOR EACH ROW EXECUTE FUNCTION musabe_no_update();
    CREATE TRIGGER holiday_files_no_delete BEFORE DELETE ON holiday_files FOR EACH ROW EXECUTE FUNCTION musabe_no_delete();`);

  await knex.schema.createTable('holiday_works', (t) => {
    t.increments('id');
    t.integer('package_id').notNullable().references('id').inTable('holiday_packages').onDelete('RESTRICT');
    t.integer('class_id').notNullable().references('id').inTable('classes').onDelete('RESTRICT');
    t.integer('subject_id').notNullable().references('id').inTable('academic_subjects').onDelete('RESTRICT');
    t.integer('teacher_id').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.text('instructions');                                      // the work, typed
    t.integer('file_id').references('id').inTable('holiday_files').onDelete('RESTRICT');
    t.decimal('out_of', 6, 2);                                   // marks out of (empty = not marked with a number)
    t.string('status', 9).notNullable().defaultTo('draft');      // draft | sent | approved | returned | withdrawn
    t.text('review_note');                                       // why it was returned / withdrawn
    t.integer('reviewed_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('reviewed_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true });
    t.index(['package_id']);
  });
  await knex.raw(`ALTER TABLE holiday_works ADD CONSTRAINT holiday_works_chk CHECK (status IN ('draft','sent','approved','returned','withdrawn')
    AND (instructions IS NOT NULL OR file_id IS NOT NULL) AND (out_of IS NULL OR out_of > 0 AND out_of <= 1000))`);
  await knex.raw(`CREATE UNIQUE INDEX holiday_works_one ON holiday_works (package_id, class_id, subject_id) WHERE status <> 'withdrawn'`);
  await knex.raw(`CREATE FUNCTION musabe_holiday_work_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Holiday work is never deleted: withdraw it instead.'; END IF;
      IF OLD.status = 'withdrawn' THEN RAISE EXCEPTION 'This holiday work was withdrawn and cannot be changed.'; END IF;
      IF NEW.package_id <> OLD.package_id OR NEW.class_id <> OLD.class_id OR NEW.subject_id <> OLD.subject_id THEN
        RAISE EXCEPTION 'The class and subject of holiday work cannot be changed.'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER holiday_works_guard BEFORE UPDATE OR DELETE ON holiday_works FOR EACH ROW EXECUTE FUNCTION musabe_holiday_work_guard();`);

  await knex.schema.createTable('holiday_marks', (t) => {
    t.bigIncrements('id');
    t.integer('work_id').notNullable().references('id').inTable('holiday_works').onDelete('RESTRICT');
    t.integer('student_id').notNullable().references('id').inTable('students').onDelete('RESTRICT');
    t.boolean('returned').notNullable().defaultTo(false);        // brought the work back
    t.decimal('mark', 6, 2);
    t.string('comment', 200);
    t.integer('updated_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['work_id', 'student_id']);
  });
  await knex.raw(`ALTER TABLE holiday_marks ADD CONSTRAINT holiday_marks_chk CHECK ((mark IS NULL OR mark >= 0 AND returned))`);
  await knex.raw('CREATE TRIGGER holiday_marks_no_delete BEFORE DELETE ON holiday_marks FOR EACH ROW EXECUTE FUNCTION musabe_no_delete()');

  await check(knex, `${KINDS},'holiday'`);
};

exports.down = async (knex) => {
  await check(knex, KINDS, false);
  await knex.schema.dropTableIfExists('holiday_marks');
  await knex.raw('DROP TRIGGER IF EXISTS holiday_works_guard ON holiday_works; DROP FUNCTION IF EXISTS musabe_holiday_work_guard()');
  await knex.schema.dropTableIfExists('holiday_works');
  await knex.schema.dropTableIfExists('holiday_files');
  await knex.raw('DROP TRIGGER IF EXISTS holiday_packages_guard ON holiday_packages; DROP FUNCTION IF EXISTS musabe_holiday_package_guard()');
  await knex.schema.dropTableIfExists('holiday_packages');
};
