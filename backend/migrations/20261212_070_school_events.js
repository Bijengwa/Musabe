// School events (2026-12-04): graduation, tours, visiting days, parents meetings, sports, exams...
// One row is one event: one day or from-to, with or without times, for chosen people.
exports.up = async (knex) => {
  await knex.schema.createTable('school_events', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('schools.id').onDelete('CASCADE');
    t.integer('year').notNullable();
    t.string('title', 120).notNullable();
    t.string('category', 24).notNullable().defaultTo('other');
    t.date('starts_on').notNullable();
    t.date('ends_on').notNullable();
    t.string('start_time', 5);            // HH:MM, empty = all day
    t.string('end_time', 5);
    t.string('place', 120);
    t.specificType('audience', 'text[]').notNullable().defaultTo('{}');   // parents, students, teachers, staff
    t.specificType('levels', 'text[]').notNullable().defaultTo('{}');     // P1..P7, F1..F6; empty = every class
    t.boolean('notify').notNullable().defaultTo(true);                   // tell parents when it is added and 3 days before
    t.text('note');
    t.integer('created_by').references('users.id');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now());
    t.index(['school_id', 'year', 'starts_on']);
  });
  await knex.raw('ALTER TABLE school_events ADD CONSTRAINT school_events_dates_ck CHECK (ends_on >= starts_on)');
};
exports.down = (knex) => knex.schema.dropTableIfExists('school_events');
