// Results carry two names (2026-12-07): "Checked by" the Academic Master, then "Approved by" the Head Master, who
// releases them (released_by / released_at already say who and when).
const TABLES = ['academic_exam_papers', 'academic_primary_report_cards'];

exports.up = async (knex) => {
  for (const name of TABLES) {
    await knex.schema.alterTable(name, (t) => {
      t.integer('checked_by').references('id').inTable('users').onDelete('RESTRICT');
      t.timestamp('checked_at', { useTz: true });
    });
  }
};

exports.down = async (knex) => {
  for (const name of TABLES) await knex.schema.alterTable(name, (t) => { t.dropColumn('checked_by'); t.dropColumn('checked_at'); });
};
