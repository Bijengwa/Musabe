// 065 (2026-12-03): the Super Admin creates the school year, early, for every school at once.
// A year has no terms of its own: the Head Master of each school writes the calendar after the year exists.
// New status 'planned' = created but not yet the current year (the year before is still open). When a school closes its open year,
// the planned year of that school becomes the open one. Also a new log action 'create'.
exports.up = async (knex) => {
  await knex.raw('ALTER TABLE school_years ALTER COLUMN status TYPE varchar(8)');
  await knex.raw('ALTER TABLE school_years DROP CONSTRAINT school_years_chk');
  await knex.raw("ALTER TABLE school_years ADD CONSTRAINT school_years_chk CHECK (status IN ('planned','open','closed') AND year BETWEEN 2000 AND 2100)");
  await knex.raw('ALTER TABLE school_year_log DROP CONSTRAINT school_year_log_chk');
  await knex.raw("ALTER TABLE school_year_log ADD CONSTRAINT school_year_log_chk CHECK (action IN ('create','open','close','reopen'))");
};

// Going back is only possible while no year is planned (planned years cannot be deleted: the table keeps its history).
exports.down = async (knex) => {
  await knex.raw('ALTER TABLE school_year_log DROP CONSTRAINT school_year_log_chk');
  await knex.raw("ALTER TABLE school_year_log ADD CONSTRAINT school_year_log_chk CHECK (action IN ('open','close','reopen'))");
  await knex.raw('ALTER TABLE school_years DROP CONSTRAINT school_years_chk');
  await knex.raw("ALTER TABLE school_years ADD CONSTRAINT school_years_chk CHECK (status IN ('open','closed') AND year BETWEEN 2000 AND 2100)");
};
