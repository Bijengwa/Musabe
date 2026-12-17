// Notifications page (2026-12-17): each person marks ONE notification as read (or unread again) and can set one aside
// ("Ignore" / "Done") without touching the others. The notifications themselves stay in audit_log, which never changes.
// users.notif_seen_at stays as the "Mark all as read" line: everything before it counts as read.
// The Assistant Director can be answered on a calendar comment: a reply is a comment with reply_to.
exports.up = async (knex) => {
  await knex.schema.createTable('notification_states', (t) => {
    t.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.bigInteger('audit_id').notNullable().references('id').inTable('audit_log');
    t.timestamp('read_at', { useTz: true });   // null = unread (unless before users.notif_seen_at)
    t.timestamp('done_at', { useTz: true });   // set aside: Ignore, or done with the action
    t.boolean('unread').notNullable().defaultTo(false); // marked unread again by the person (also before notif_seen_at)
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.primary(['user_id', 'audit_id']);
    t.index(['user_id', 'done_at']);
  });
  await knex.schema.alterTable('school_calendar_comments', (t) => {
    t.integer('reply_to').references('id').inTable('school_calendar_comments').onDelete('CASCADE');
  });
};

exports.down = async (knex) => {
  await knex.schema.alterTable('school_calendar_comments', (t) => t.dropColumn('reply_to'));
  await knex.schema.dropTableIfExists('notification_states');
};
