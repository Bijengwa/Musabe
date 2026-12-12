// Primary grading per school (2026-12-09): the lowest mark of grades A-D (see lib/primary-grade.js). A school with no
// row uses A 75, B 65, C 50, D 40.
exports.up = async (knex) => {
  await knex.schema.createTable('primary_grade_scales', (t) => {
    t.integer('school_id').primary().references('id').inTable('schools').onDelete('RESTRICT');
    t.jsonb('mins').notNullable();
    t.integer('updated_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
};
exports.down = async (knex) => { await knex.schema.dropTableIfExists('primary_grade_scales'); };
