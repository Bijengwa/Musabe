// Topic plans (2026-11-30). A subject with no syllabus (for example ICT) gets one this way: the teacher writes the main topics and
// sub topics, sends them to the Academic Master, and when approved they become the syllabus of that subject (syllabi + syllabus_topics),
// so the progress bar, "topic finished" and the lesson form all work as for any other subject.
exports.up = async (knex) => {
  await knex.schema.createTable('subject_plans', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.integer('subject_id').notNullable().references('id').inTable('academic_subjects');
    t.string('level', 10).notNullable();
    t.string('status', 12).notNullable().defaultTo('draft');
    t.jsonb('rows').notNullable().defaultTo('[]');      // [{ main, sub, periods }]
    t.text('note');                                      // why it was returned
    t.integer('created_by').notNullable().references('id').inTable('users');
    t.integer('submitted_by').references('id').inTable('users');
    t.timestamp('submitted_at', { useTz: true });
    t.integer('decided_by').references('id').inTable('users');
    t.timestamp('decided_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['school_id', 'subject_id']);
  });
  await knex.raw("ALTER TABLE subject_plans ADD CONSTRAINT subject_plans_status_chk CHECK (status IN ('draft','submitted','returned','approved'))");
};
exports.down = async (knex) => { await knex.schema.dropTableIfExists('subject_plans'); };
