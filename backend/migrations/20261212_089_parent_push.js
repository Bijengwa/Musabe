// Phone alerts for the parents app (2026-12-09).
// - parent_push_tokens: the Expo push address of each phone a parent signed in on. Turned off (never deleted) when
//   the parent signs out or Expo says the app was removed from the phone.
// - parent_notices.pushed_at: when the alert of the notice was sent (or skipped: no phone to send to). Notices made
//   before this migration are marked sent so that no old alerts go out.
exports.up = async (knex) => {
  await knex.schema.createTable('parent_push_tokens', (t) => {
    t.increments('id');
    t.integer('parent_id').notNullable().references('id').inTable('parents').onDelete('RESTRICT');
    t.string('token', 200).notNullable().unique();
    t.string('platform', 10);
    t.boolean('active').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('seen_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('off_at', { useTz: true });
    t.string('off_reason', 40);
    t.index(['parent_id']);
  });
  await knex.schema.alterTable('parent_notices', (t) => { t.timestamp('pushed_at', { useTz: true }); });
  await knex.raw('UPDATE parent_notices SET pushed_at = now()');
  await knex.raw('CREATE INDEX parent_notices_push_idx ON parent_notices (id) WHERE pushed_at IS NULL');
};
exports.down = async (knex) => {
  await knex.raw('DROP INDEX IF EXISTS parent_notices_push_idx');
  await knex.schema.alterTable('parent_notices', (t) => { t.dropColumn('pushed_at'); });
  await knex.schema.dropTableIfExists('parent_push_tokens');
};
