// Calendar approval (2026-12-07): the Head Master sends the calendar of a year, the Assistant Director approves it or
// sends it back. No row means draft. A change to the calendar after sending or approval makes it draft again.
// Who did what, and when, stays in the activity log.
exports.up = async (knex) => {
  await knex.schema.createTable('school_calendar_approvals', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('schools.id').onDelete('CASCADE');
    t.integer('year').notNullable();
    t.string('status', 12).notNullable().defaultTo('draft');
    t.integer('submitted_by').references('users.id');
    t.timestamp('submitted_at');
    t.integer('decided_by').references('users.id');
    t.timestamp('decided_at');
    t.string('note', 500);                     // why it was sent back
    t.unique(['school_id', 'year']);
  });
  await knex.raw("ALTER TABLE school_calendar_approvals ADD CONSTRAINT school_calendar_approvals_status_ck CHECK (status IN ('draft','submitted','approved','returned'))");
};
exports.down = (knex) => knex.schema.dropTableIfExists('school_calendar_approvals');
