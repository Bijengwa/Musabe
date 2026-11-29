// One bank or mobile-money reference can pay only one control number in a school.
// Two confirms arriving together used to both pass the "already used?" check and both write a receipt.
exports.up = async (knex) => {
  const dups = await knex('bills')
    .whereNotNull('paid_ref')
    .groupBy('school_id')
    .groupByRaw('upper(paid_ref)')
    .havingRaw('count(*) > 1')
    .select('school_id');
  if (dups.length) {
    throw new Error('Two control numbers already share a bank reference. Fix those rows, then run this migration again.');
  }
  await knex.raw(`CREATE UNIQUE INDEX bills_paid_ref_uq ON bills (school_id, upper(paid_ref)) WHERE paid_ref IS NOT NULL`);
};

exports.down = async (knex) => {
  await knex.raw('DROP INDEX IF EXISTS bills_paid_ref_uq');
};
