// Support plans (2026-12-08). For a pupil who needs help (often one from "Students to watch"):
// - support_plans: the problem, the goal, what the school will do, what the parent will do, the teacher in charge and
//   the helpers, the next review date; closed with an outcome (goal met, better, not met, left the school, opened by
//   mistake). At most one open plan per pupil. Never deleted.
// - support_notes: the plan's diary, written once and never changed: progress notes (better / same / worse), reviews,
//   meetings or calls with the parent, notices sent to the parents app, changes to the plan, the closing.
// The parent can be told through the parents app (parent_notices kind 'support').
const KINDS = "'given','issued','returned','receipt','report','calendar','announce'";
const check = async (knex, kinds, valid = true) => {
  await knex.raw('ALTER TABLE parent_notices DROP CONSTRAINT IF EXISTS parent_notices_chk');
  await knex.raw(`ALTER TABLE parent_notices ADD CONSTRAINT parent_notices_chk CHECK (kind IN (${kinds}))${valid ? '' : ' NOT VALID'}`);
};

exports.up = async (knex) => {
  // Migration 061 created a short support_plans table. The fuller plan replaces it. Nothing is in production yet.
  if (await knex.schema.hasTable('support_plans')) {
    await knex.raw('ALTER TABLE support_plans DROP CONSTRAINT IF EXISTS support_plans_chk');
    await knex.schema.dropTable('support_plans');
  }
  await knex.schema.createTable('support_plans', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.integer('student_id').notNullable().references('id').inTable('students').onDelete('RESTRICT');
    t.integer('class_id').references('id').inTable('classes').onDelete('RESTRICT');   // the pupil's class when opened
    t.jsonb('reasons').notNullable().defaultTo('[]');            // marks | attendance | behaviour | health | home | other
    t.text('problem').notNullable();
    t.text('goal').notNullable();
    t.text('actions').notNullable();                             // what the school will do
    t.text('parent_part');                                       // what the parent is asked to do
    t.integer('lead_id').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.jsonb('helpers').notNullable().defaultTo('[]');            // user ids
    t.date('starts_on').notNullable();
    t.date('review_on').notNullable();
    t.string('status', 6).notNullable().defaultTo('open');       // open | closed
    t.string('outcome', 8);                                      // met | better | not_met | left | mistake
    t.text('outcome_note');
    t.integer('closed_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('closed_at', { useTz: true });
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('updated_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('updated_at', { useTz: true });
    t.index(['school_id', 'status']);
    t.index(['student_id']);
  });
  await knex.raw(`ALTER TABLE support_plans ADD CONSTRAINT support_plans_chk CHECK (status IN ('open','closed')
    AND (status = 'open' OR outcome IN ('met','better','not_met','left','mistake')) AND review_on >= starts_on)`);
  await knex.raw(`CREATE UNIQUE INDEX support_plans_one_open ON support_plans (student_id) WHERE status = 'open'`);
  await knex.raw(`CREATE FUNCTION musabe_support_plan_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Support plans are never deleted: close them with an outcome.'; END IF;
      IF OLD.status = 'closed' THEN RAISE EXCEPTION 'This support plan is closed and cannot be changed.'; END IF;
      IF NEW.student_id <> OLD.student_id OR NEW.school_id <> OLD.school_id OR NEW.created_by <> OLD.created_by THEN
        RAISE EXCEPTION 'The pupil of a support plan cannot be changed.'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER support_plans_guard BEFORE UPDATE OR DELETE ON support_plans FOR EACH ROW EXECUTE FUNCTION musabe_support_plan_guard();`);

  await knex.schema.createTable('support_notes', (t) => {
    t.bigIncrements('id');
    t.integer('plan_id').notNullable().references('id').inTable('support_plans').onDelete('RESTRICT');
    t.string('kind', 8).notNullable();                           // open | progress | review | meeting | parent | change | close
    t.text('text').notNullable();
    t.string('trend', 6);                                        // better | same | worse
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['plan_id', 'created_at']);
  });
  await knex.raw(`ALTER TABLE support_notes ADD CONSTRAINT support_notes_chk CHECK (kind IN ('open','progress','review','meeting','parent','change','close')
    AND (trend IS NULL OR trend IN ('better','same','worse')))`);
  await knex.raw(`CREATE TRIGGER support_notes_no_update BEFORE UPDATE ON support_notes FOR EACH ROW EXECUTE FUNCTION musabe_no_update();
    CREATE TRIGGER support_notes_no_delete BEFORE DELETE ON support_notes FOR EACH ROW EXECUTE FUNCTION musabe_no_delete();`);

  await check(knex, `${KINDS},'support'`);
};

// Notices are never deleted, so once support notices exist the old check cannot come back for old rows: NOT VALID.
exports.down = async (knex) => {
  await check(knex, KINDS, false);
  await knex.schema.dropTableIfExists('support_notes');
  await knex.raw('DROP TRIGGER IF EXISTS support_plans_guard ON support_plans; DROP FUNCTION IF EXISTS musabe_support_plan_guard()');
  await knex.schema.dropTableIfExists('support_plans');
};
