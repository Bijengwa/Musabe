// The term an event belongs to (optional): a column of the Excel file that fills the school calendar (2026-12-07).
exports.up = async (knex) => {
  await knex.schema.alterTable('school_events', (t) => { t.smallint('term'); });
  await knex.raw('alter table school_events add constraint school_events_term_check check (term is null or term in (1, 2))');
};

exports.down = async (knex) => {
  await knex.schema.alterTable('school_events', (t) => { t.dropColumn('term'); });
};
