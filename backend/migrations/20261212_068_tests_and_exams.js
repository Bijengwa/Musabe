// Tests and exams (2026-11-30). One test or exam by the Academic Master can cover several class levels.
// school_tests keeps one row per level; group_id ties the rows of one test together. A test has a start and an end day.
// kind: 'test' = chosen classes, 'exam' = the whole school.
exports.up = async (knex) => {
  await knex.schema.alterTable('school_tests', (t) => {
    t.string('kind', 6).notNullable().defaultTo('test');
    t.date('end_day');
    t.string('group_id', 40);
  });
  await knex.raw("UPDATE school_tests SET end_day = test_day, group_id = 'T' || id WHERE group_id IS NULL");
  await knex.raw("ALTER TABLE school_tests ADD CONSTRAINT school_tests_kind_chk CHECK (kind IN ('test','exam'))");
  await knex.raw('CREATE INDEX school_tests_group_idx ON school_tests (school_id, group_id)');
};
exports.down = async (knex) => {
  await knex.raw('DROP INDEX IF EXISTS school_tests_group_idx');
  await knex.raw('ALTER TABLE school_tests DROP CONSTRAINT IF EXISTS school_tests_kind_chk');
  await knex.schema.alterTable('school_tests', (t) => { t.dropColumn('kind'); t.dropColumn('end_day'); t.dropColumn('group_id'); });
};
