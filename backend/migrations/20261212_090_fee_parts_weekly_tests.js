// Fees in parts and weekly tests (2026-12-10).
// - Fee lines and payments: "term" now means the part of the year a fee is paid in, as on the opening-payment letters:
//   0 whole year (paid in January), 1 January, 2 April, 3 July, 4 September. Some classes pay in 3 parts, some in 4.
// - fee_charges: an amount for one child only, added by the Accountant or the Finance Manager: a debt brought from last
//   year, health insurance (NHIF) paid through the school, a replacement item. Never deleted: a wrong one is taken off
//   with a reason, and both steps are in the activity log.
// - weekly_test_plans: the candidate classes (for example P4, P7, F2, F4) sit a test every week from a day (June) to a day.
//   Each week the system opens an exam set for those classes, so the subject teachers only set questions and type marks.
exports.up = async (knex) => {
  await knex.raw('ALTER TABLE fee_lines DROP CONSTRAINT fee_lines_chk');
  await knex.raw(`ALTER TABLE fee_lines ADD CONSTRAINT fee_lines_chk CHECK (amount > 0 AND term BETWEEN 0 AND 4 AND year BETWEEN 2020 AND 2100
    AND residence IN ('all','day','boarding') AND status IN ('draft','approved','withdrawn','closed'))`);

  await knex.schema.createTable('fee_charges', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.integer('student_id').notNullable().references('id').inTable('students').onDelete('RESTRICT');
    t.integer('year').notNullable();
    t.smallint('term').notNullable().defaultTo(0);
    t.string('name', 60).notNullable();
    t.integer('amount').notNullable();
    t.string('note', 200);
    t.string('status', 8).notNullable().defaultTo('active');   // active | removed
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('removed_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('removed_at', { useTz: true });
    t.string('removed_reason', 200);
    t.index(['school_id', 'year', 'status']);
    t.index(['student_id', 'year']);
  });
  await knex.raw(`ALTER TABLE fee_charges ADD CONSTRAINT fee_charges_chk CHECK (amount > 0 AND term BETWEEN 0 AND 4 AND year BETWEEN 2020 AND 2100
    AND status IN ('active','removed') AND (status = 'active' OR (removed_by IS NOT NULL AND removed_at IS NOT NULL AND removed_reason IS NOT NULL)))`);

  await knex.schema.createTable('weekly_test_plans', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.smallint('year').notNullable();
    t.string('name', 60).notNullable().defaultTo('Weekly test');
    t.specificType('levels', 'text[]').notNullable();
    t.smallint('weekday').notNullable().defaultTo(5);            // 1 Monday ... 6 Saturday
    t.date('starts_on').notNullable();
    t.date('ends_on').notNullable();
    t.boolean('active').notNullable().defaultTo(true);
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('updated_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('updated_at', { useTz: true });
    t.unique(['school_id', 'year']);
  });
  await knex.raw(`ALTER TABLE weekly_test_plans ADD CONSTRAINT weekly_test_plans_chk CHECK (weekday BETWEEN 1 AND 6 AND ends_on >= starts_on
    AND cardinality(levels) BETWEEN 1 AND 20)`);
  await knex.schema.alterTable('exam_sets', (t) => {
    t.integer('weekly_plan_id').references('id').inTable('weekly_test_plans').onDelete('RESTRICT');
    t.date('week_of');
  });
  await knex.raw('CREATE UNIQUE INDEX exam_sets_weekly_uq ON exam_sets (weekly_plan_id, week_of) WHERE weekly_plan_id IS NOT NULL');
};

exports.down = async (knex) => {
  await knex.raw('DROP INDEX IF EXISTS exam_sets_weekly_uq');
  await knex.schema.alterTable('exam_sets', (t) => { t.dropColumn('week_of'); t.dropColumn('weekly_plan_id'); });
  await knex.schema.dropTableIfExists('weekly_test_plans');
  await knex.schema.dropTableIfExists('fee_charges');
  await knex.raw('ALTER TABLE fee_lines DROP CONSTRAINT fee_lines_chk');
  await knex.raw(`ALTER TABLE fee_lines ADD CONSTRAINT fee_lines_chk CHECK (amount > 0 AND term BETWEEN 0 AND 3 AND year BETWEEN 2020 AND 2100
    AND residence IN ('all','day','boarding') AND status IN ('draft','approved','withdrawn','closed'))`);
};
