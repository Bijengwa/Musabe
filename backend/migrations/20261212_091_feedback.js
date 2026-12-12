// Suggestions from the apps (staff website, parents app, staff phone).
// Anyone signed in can add one. Only the Super Admin lists them, changes the status and downloads the PDF.
exports.up = async (knex) => {
  await knex.schema.createTable('feedback', (t) => {
    t.increments('id');
    t.string('title', 160).notNullable();
    t.text('body').notNullable();
    t.string('category', 20); // feature | change | bug, or empty
    t.string('priority', 20); // low | normal | high, or empty
    t.string('status', 20).notNullable().defaultTo('new');
    t.string('app', 20).notNullable(); // staff-web | parents | staff-mobile
    t.string('screen', 160);
    t.string('submitter_role', 30).notNullable(); // a staff role, or parent
    t.string('submitter_name', 160).notNullable();
    t.integer('user_id').references('id').inTable('users').onDelete('SET NULL');
    t.integer('parent_id').references('id').inTable('parents').onDelete('SET NULL');
    t.integer('school_id').references('id').inTable('schools').onDelete('SET NULL');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true });
    t.integer('updated_by').references('id').inTable('users').onDelete('SET NULL');
    t.index(['status']);
    t.index(['submitter_role']);
    t.index(['app']);
    t.index(['created_at']);
    t.index(['school_id']);
  });
  await knex.raw(`ALTER TABLE feedback ADD CONSTRAINT feedback_status_chk CHECK (status IN ('new', 'planned', 'in_progress', 'done', 'rejected'))`);
  await knex.raw(`ALTER TABLE feedback ADD CONSTRAINT feedback_app_chk CHECK (app IN ('staff-web', 'parents', 'staff-mobile'))`);
  await knex.raw(`ALTER TABLE feedback ADD CONSTRAINT feedback_category_chk CHECK (category IS NULL OR category IN ('feature', 'change', 'bug'))`);
  await knex.raw(`ALTER TABLE feedback ADD CONSTRAINT feedback_priority_chk CHECK (priority IS NULL OR priority IN ('low', 'normal', 'high'))`);
};
exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('feedback');
};
