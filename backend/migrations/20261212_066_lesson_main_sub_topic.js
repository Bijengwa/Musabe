// A lesson of a subject with no syllabus (for example ICT) is written with a main topic and a sub topic (2026-11-29).
// The Syllabus tab then lists these topics, built from the lessons themselves. Lesson records stay insert-only; two new columns only.
exports.up = async (knex) => {
  await knex.schema.alterTable('lesson_records', (t) => {
    t.text('main_topic');
    t.text('sub_topic');
  });
  await knex.raw('ALTER TABLE lesson_records ADD CONSTRAINT lesson_records_topic_len CHECK (char_length(main_topic) <= 120 AND char_length(sub_topic) <= 160 AND (sub_topic IS NULL OR main_topic IS NOT NULL))');
  await knex.raw('CREATE INDEX lesson_records_main_topic_idx ON lesson_records (class_id, subject_id, main_topic) WHERE main_topic IS NOT NULL');
};
exports.down = async (knex) => {
  await knex.raw('DROP INDEX IF EXISTS lesson_records_main_topic_idx');
  await knex.raw('ALTER TABLE lesson_records DROP CONSTRAINT IF EXISTS lesson_records_topic_len');
  await knex.schema.alterTable('lesson_records', (t) => { t.dropColumn('main_topic'); t.dropColumn('sub_topic'); });
};
