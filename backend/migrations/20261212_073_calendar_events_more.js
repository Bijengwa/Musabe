// Calendar redesign (2026-12-07). The same school_events table, with more on each event:
// - group_id: one event for several institutions (one row per school, written by the Assistant Director);
// - series_id / recurrence: the days of a repeated event;
// - cancelled_at: a cancelled event stays on the calendar, marked;
// - residence: only boarding or only day pupils;
// - remind_days: days before the event to remind (0 = no reminder).
// Files of an event are kept in school_event_files (PDF or Word, checked in lib/docfile.js).
exports.up = async (knex) => {
  await knex.schema.alterTable('school_events', (t) => {
    t.uuid('group_id');
    t.uuid('series_id');
    t.string('recurrence', 8);
    t.timestamp('cancelled_at');
    t.string('cancel_reason', 300);
    t.string('residence', 8);
    t.smallint('remind_days').notNullable().defaultTo(3);
    t.index(['group_id']);
    t.index(['series_id']);
  });
  await knex.schema.createTable('school_event_files', (t) => {
    t.increments('id');
    t.integer('event_id').notNullable().references('school_events.id').onDelete('CASCADE');
    t.string('file_name', 120).notNullable();
    t.string('mime', 100).notNullable();
    t.integer('size').notNullable();
    t.string('sha256', 64).notNullable();
    t.binary('data').notNullable();
    t.integer('uploaded_by').references('users.id');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['event_id']);
  });
};
exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('school_event_files');
  await knex.schema.alterTable('school_events', (t) => {
    for (const c of ['group_id', 'series_id', 'recurrence', 'cancelled_at', 'cancel_reason', 'residence', 'remind_days']) t.dropColumn(c);
  });
};
