// Musabe Control Center costs (2026-12-18): what the developer pays for the services the system uses, and what the
// system can count itself (SMS sent). Only the Control Center (routes/mcc.js) reads and writes these tables.
// Money in minor units (cents) as integers, never floats. Nothing about people is stored here.
exports.up = async (knex) => {
  await knex.schema.createTable('mcc_costs', (t) => {
    t.increments('id');
    t.string('service', 80).notNullable();            // e.g. "VPS (IONOS)", "musabe.com domain", "Africa's Talking SMS"
    t.string('category', 20).notNullable();           // hosting | domain | sms | email | backup | software | other
    t.bigInteger('amount_cents').notNullable();       // 150,000 TSh = 15000000
    t.string('currency', 3).notNullable().defaultTo('TZS');
    t.date('paid_on').notNullable();
    t.date('covers_to');                              // paid until (renewal date), optional
    t.string('note', 500);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['paid_on']);
    t.index(['service']);
  });
  await knex.raw(`ALTER TABLE mcc_costs ADD CONSTRAINT mcc_costs_category_chk CHECK (category IN ('hosting', 'domain', 'sms', 'email', 'backup', 'software', 'other'))`);
  await knex.raw(`ALTER TABLE mcc_costs ADD CONSTRAINT mcc_costs_currency_chk CHECK (currency IN ('TZS', 'USD'))`);
  await knex.raw(`ALTER TABLE mcc_costs ADD CONSTRAINT mcc_costs_amount_chk CHECK (amount_cents > 0)`);

  // One row per message the system sends through a paid service. Only the cost the provider reported; no phone, no text.
  await knex.schema.createTable('mcc_usage', (t) => {
    t.bigIncrements('id');
    t.string('service', 20).notNullable();            // sms
    t.boolean('ok').notNullable();
    t.bigInteger('cost_cents');                       // from the provider's reply, when it gives one
    t.string('currency', 3);
    t.timestamp('at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['service', 'at']);
  });
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('mcc_usage');
  await knex.schema.dropTableIfExists('mcc_costs');
};
