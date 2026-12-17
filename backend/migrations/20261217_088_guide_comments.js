// Comments on the guide book (2026-12-17): anyone signed in writes what is wrong or not clear in a part of their guide
// book; the Super Admin is told (notification "guide.comment") and marks each one seen or resolved.
exports.up = async (knex) => {
  await knex.schema.createTable('guide_comments', (t) => {
    t.increments('id');
    t.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('role', 30).notNullable();          // the role whose book it was written in
    t.integer('school_id').references('id').inTable('schools').onDelete('SET NULL');
    t.string('section_key', 40).notNullable();   // a page key of the book, "work" or "always"
    t.string('section_title', 160).notNullable();
    t.text('body').notNullable();
    t.string('status', 20).notNullable().defaultTo('open');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('status_at', { useTz: true });
    t.integer('status_by').references('id').inTable('users').onDelete('SET NULL');
    t.index(['status', 'created_at']);
    t.index(['user_id', 'created_at']);
  });
  await knex.raw(`ALTER TABLE guide_comments ADD CONSTRAINT guide_comments_status_chk CHECK (status IN ('open', 'seen', 'resolved'))`);
  await knex.raw(`ALTER TABLE guide_comments ADD CONSTRAINT guide_comments_body_chk CHECK (char_length(body) BETWEEN 3 AND 1000)`);
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('guide_comments');
};
