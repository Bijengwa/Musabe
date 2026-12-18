// Christmas scope: question bank tagged to the syllabus, support plans, school announcements on the parents' app.
exports.up = async (knex) => {
  await knex.raw('ALTER TABLE parent_notices ALTER COLUMN student_id DROP NOT NULL');
  await knex.raw('ALTER TABLE parent_notices DROP CONSTRAINT IF EXISTS parent_notices_chk');
  await knex.raw(`ALTER TABLE parent_notices ADD CONSTRAINT parent_notices_chk CHECK (
    kind IN ('given','issued','returned','receipt','report','announce')
    AND (kind = 'announce' OR student_id IS NOT NULL))`);

  await knex.schema.createTable('question_bank', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.string('level', 10).notNullable();
    t.string('subject', 80).notNullable();
    t.text('stem').notNullable();
    t.string('kind', 20).notNullable().defaultTo('short');
    t.integer('marks');
    t.boolean('active').notNullable().defaultTo(true);
    t.integer('created_by').notNullable().references('id').inTable('users');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['school_id', 'level']);
  });
  await knex.raw(`ALTER TABLE question_bank ADD CONSTRAINT question_bank_chk CHECK (char_length(stem) >= 3 AND kind IN ('short','long','choice','truefalse','other'))`);

  // A question maps to one or more syllabus topics, and optionally the subtopic (a learning activity) under that topic.
  await knex.schema.createTable('question_topics', (t) => {
    t.increments('id');
    t.integer('question_id').notNullable().references('id').inTable('question_bank');
    t.integer('topic_id').notNullable().references('id').inTable('syllabus_topics');
    t.integer('item_id').references('id').inTable('syllabus_items');
    t.index(['question_id']);
    t.index(['topic_id']);
  });
  await knex.raw('CREATE UNIQUE INDEX question_topics_uq ON question_topics (question_id, topic_id, item_id) NULLS NOT DISTINCT');

  await knex.schema.createTable('support_plans', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.integer('student_id').notNullable().references('id').inTable('students');
    t.string('concern', 200).notNullable();
    t.text('plan').notNullable();
    t.date('review_on');
    t.string('status', 10).notNullable().defaultTo('open');
    t.integer('created_by').notNullable().references('id').inTable('users');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('closed_at', { useTz: true });
    t.index(['school_id', 'status']);
  });
  await knex.raw(`ALTER TABLE support_plans ADD CONSTRAINT support_plans_chk CHECK (status IN ('open','done'))`);

  await knex.schema.alterTable('students', (t) => { t.string('imported_from', 20); });
};

exports.down = async (knex) => {
  await knex.schema.alterTable('students', (t) => t.dropColumn('imported_from'));
  await knex.schema.dropTableIfExists('support_plans');
  await knex.schema.dropTableIfExists('question_topics');
  await knex.schema.dropTableIfExists('question_bank');
  await knex('parent_notices').where({ kind: 'announce' }).del();
  await knex.raw('ALTER TABLE parent_notices DROP CONSTRAINT IF EXISTS parent_notices_chk');
  await knex.raw(`ALTER TABLE parent_notices ADD CONSTRAINT parent_notices_chk CHECK (kind IN ('given','issued','returned','receipt','report'))`);
  await knex.raw('ALTER TABLE parent_notices ALTER COLUMN student_id SET NOT NULL');
};
