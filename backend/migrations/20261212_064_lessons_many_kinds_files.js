// 060 (2026-11-29): lessons with more than one thing done, and the teacher's summary file.
// - lesson_records.also: the other things done in the same lesson (a lesson can be "taught a topic" and "gave a quiz").
//   `kind` stays the main thing, so every old record and every report that reads `kind` keeps working.
//   Rules (also checked in routes/teaching.js):
//     test is alone; absent goes only with work that does not need the teacher (quiz, discussion, homework left for the class);
//     taught goes with quiz, discussion, homework, revision, practical.
// - lesson_files: the summary of what was taught, uploaded by the teacher (PDF or Word only, checked in lib/docfile.js).
//   Stored in the database (the system has no disk of its own on the free host). A file is never changed or deleted.
// - lesson_records.file_id: the summary a lesson record points to. One file can serve several streams.
exports.up = async (knex) => {
  await knex.schema.createTable('lesson_files', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.integer('teacher_id').notNullable().references('id').inTable('users');
    t.string('file_name', 120).notNullable();
    t.string('mime', 100).notNullable();
    t.integer('size').notNullable();
    t.string('sha256', 64).notNullable();
    t.binary('data').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['school_id', 'teacher_id']);
  });
  await knex.raw(`ALTER TABLE lesson_files ADD CONSTRAINT lesson_files_chk CHECK (
    mime IN ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document') AND octet_length(data) BETWEEN 1 AND 1572864)`);
  await knex.raw('CREATE TRIGGER lesson_files_no_delete BEFORE DELETE ON lesson_files FOR EACH ROW EXECUTE FUNCTION musabe_no_delete()');
  await knex.raw('CREATE TRIGGER lesson_files_no_update BEFORE UPDATE ON lesson_files FOR EACH ROW EXECUTE FUNCTION musabe_no_delete()');

  // The lesson_records table refuses updates, but adding a column is a change of the table, not of a record.
  await knex.raw("ALTER TABLE lesson_records ADD COLUMN also text[] NOT NULL DEFAULT '{}'");
  await knex.raw('ALTER TABLE lesson_records ADD COLUMN file_id integer REFERENCES lesson_files(id)');
  await knex.raw(`ALTER TABLE lesson_records ADD CONSTRAINT lesson_records_also_chk CHECK (
    also <@ ARRAY['taught','quiz','discussion','revision','practical','homework']::text[]
    AND NOT (kind = ANY(also))
    AND (kind <> 'test' OR cardinality(also) = 0)
    AND (kind <> 'absent' OR also <@ ARRAY['quiz','discussion','homework']::text[]))`);
};

exports.down = async (knex) => {
  await knex.raw('ALTER TABLE lesson_records DROP CONSTRAINT lesson_records_also_chk');
  await knex.raw('ALTER TABLE lesson_records DROP COLUMN file_id');
  await knex.raw('ALTER TABLE lesson_records DROP COLUMN also');
  await knex.schema.dropTableIfExists('lesson_files');
};
