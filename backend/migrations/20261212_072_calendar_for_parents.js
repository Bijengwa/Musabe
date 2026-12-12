// Parents see the calendar (2026-12-07). At each approval the calendar is copied (snapshot): parents see that copy,
// so a change that is not approved yet never reaches them. Calendar notices join the parents' notices.
const KINDS = "'given','issued','returned','receipt','report','announce'";
const check = async (knex, kinds) => {
  await knex.raw('ALTER TABLE parent_notices DROP CONSTRAINT IF EXISTS parent_notices_chk');
  await knex.raw(`ALTER TABLE parent_notices ADD CONSTRAINT parent_notices_chk CHECK (kind IN (${kinds}))`);
};
exports.up = async (knex) => {
  await knex.schema.alterTable('school_calendar_approvals', (t) => { t.jsonb('snapshot'); t.timestamp('snapshot_at'); });
  await check(knex, `${KINDS},'calendar'`);
};
// Notices are never deleted, so after calendar notices exist the old check cannot come back for old rows: NOT VALID.
exports.down = async (knex) => {
  await knex.raw('ALTER TABLE parent_notices DROP CONSTRAINT IF EXISTS parent_notices_chk');
  await knex.raw(`ALTER TABLE parent_notices ADD CONSTRAINT parent_notices_chk CHECK (kind IN (${KINDS})) NOT VALID`);
  await knex.schema.alterTable('school_calendar_approvals', (t) => { t.dropColumn('snapshot'); t.dropColumn('snapshot_at'); });
};
