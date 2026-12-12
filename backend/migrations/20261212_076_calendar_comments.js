// Comments of the Assistant Director on a school's calendar (2026-12-07): on one day, one month, or the whole year.
exports.up = async (knex) => {
  await knex.schema.createTable('school_calendar_comments', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.integer('year').notNullable();
    t.string('scope', 5).notNullable();   // day | month | year
    t.date('day');
    t.integer('month');
    t.string('body', 1000).notNullable();
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('done_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('done_at', { useTz: true });
    t.index(['school_id', 'year']);
  });
  await knex.raw(`ALTER TABLE school_calendar_comments ADD CONSTRAINT school_calendar_comments_target CHECK (
    (scope = 'day' AND day IS NOT NULL AND month IS NULL) OR
    (scope = 'month' AND month BETWEEN 1 AND 12 AND day IS NULL) OR
    (scope = 'year' AND day IS NULL AND month IS NULL))`);
};

exports.down = (knex) => knex.schema.dropTable('school_calendar_comments');
