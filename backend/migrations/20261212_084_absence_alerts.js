// Absence alerts to parents (2026-12-08). From the morning roll call: a child marked A (absent, not sick, not with
// permission) makes a notice to the parents in the parents app, once per child per day, a little after the roll call
// (so a mistake can be corrected first). When the child has been absent several school days in a row, the notice says so.
// An SMS goes too when the school switches it on (and the SMS service is set up).
// - absence_settings: per school: alerts on/off, minutes to wait after the roll call, days in a row that make a
//   "many days" alert, SMS on/off. Kept by the Second Master or the Head Master.
// - absence_alerts: one per child per day: what was sent, by app and SMS. If the roll call is corrected to present
//   after the alert, the alert is withdrawn and the parent gets a short correction. Never deleted.
const KINDS = "'given','issued','returned','receipt','report','announce','calendar','support','discipline','holiday'";
const check = async (knex, kinds, valid = true) => {
  await knex.raw('ALTER TABLE parent_notices DROP CONSTRAINT IF EXISTS parent_notices_chk');
  await knex.raw(`ALTER TABLE parent_notices ADD CONSTRAINT parent_notices_chk CHECK (kind IN (${kinds}))${valid ? '' : ' NOT VALID'}`);
};

exports.up = async (knex) => {
  await knex.schema.createTable('absence_settings', (t) => {
    t.integer('school_id').primary().references('id').inTable('schools').onDelete('RESTRICT');
    t.boolean('alerts_on').notNullable().defaultTo(true);
    t.smallint('wait_minutes').notNullable().defaultTo(30);
    t.smallint('streak_days').notNullable().defaultTo(3);
    t.boolean('sms_on').notNullable().defaultTo(false);
    t.integer('updated_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw('ALTER TABLE absence_settings ADD CONSTRAINT absence_settings_chk CHECK (wait_minutes BETWEEN 0 AND 240 AND streak_days BETWEEN 2 AND 10)');

  await knex.schema.createTable('absence_alerts', (t) => {
    t.bigIncrements('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.integer('student_id').notNullable().references('id').inTable('students').onDelete('RESTRICT');
    t.date('day').notNullable();
    t.integer('roll_call_id').notNullable().references('id').inTable('roll_calls').onDelete('RESTRICT');
    t.smallint('streak').notNullable().defaultTo(1);              // school days absent in a row, this day included
    t.string('body', 500).notNullable();
    t.smallint('phones').notNullable().defaultTo(0);              // parent phones on the child's record
    t.string('sms', 8).notNullable().defaultTo('off');            // off | sent | failed | no_phone
    t.string('status', 9).notNullable().defaultTo('sent');        // sent | withdrawn
    t.string('withdraw_note', 200);
    t.timestamp('withdrawn_at', { useTz: true });
    t.integer('sent_by').references('id').inTable('users').onDelete('RESTRICT');   // empty = sent by the system after the wait
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['student_id', 'day']);
    t.index(['school_id', 'day']);
  });
  await knex.raw(`ALTER TABLE absence_alerts ADD CONSTRAINT absence_alerts_chk CHECK (sms IN ('off','sent','failed','no_phone')
    AND status IN ('sent','withdrawn') AND streak >= 1 AND (status = 'sent' OR withdrawn_at IS NOT NULL))`);
  await knex.raw(`CREATE FUNCTION musabe_absence_alert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Absence alerts are never deleted.'; END IF;
      IF OLD.status = 'withdrawn' THEN RAISE EXCEPTION 'This absence alert was withdrawn already.'; END IF;
      IF NEW.student_id <> OLD.student_id OR NEW.day <> OLD.day OR NEW.body <> OLD.body OR NEW.school_id <> OLD.school_id THEN
        RAISE EXCEPTION 'An absence alert that was sent cannot be changed.'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER absence_alerts_guard BEFORE UPDATE OR DELETE ON absence_alerts FOR EACH ROW EXECUTE FUNCTION musabe_absence_alert_guard();`);

  await check(knex, `${KINDS},'absence'`);
};

exports.down = async (knex) => {
  await check(knex, KINDS, false);
  await knex.raw('DROP TRIGGER IF EXISTS absence_alerts_guard ON absence_alerts; DROP FUNCTION IF EXISTS musabe_absence_alert_guard()');
  await knex.schema.dropTableIfExists('absence_alerts');
  await knex.schema.dropTableIfExists('absence_settings');
};
