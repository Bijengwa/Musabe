// Question bank (2026-12-08). Each school keeps its own questions by subject, class level and syllabus topic.
// - bank_questions: one question (multiple choice, true/false, fill in, short answer, long answer), its marks, how hard it
//   is and its answer or marking guide. A teacher writes it for a subject he/she teaches and sends it; the Academic Master
//   checks it (approves or sends it back with a note). Only approved questions go into papers. A question is never
//   deleted: the Academic Master retires it (with a reason).
// - bank_papers: a test or exam put together from approved questions: parts (e.g. "1. Choose the correct answer", with
//   its items), printed with or without the answers. One part = one question of an exam paper when marks are entered.
exports.up = async (knex) => {
  await knex.schema.createTable('bank_questions', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.integer('subject_id').notNullable().references('id').inTable('academic_subjects').onDelete('RESTRICT');
    t.string('level', 10).notNullable();                         // class level key (P4, F2 ...)
    t.integer('topic_id').references('id').inTable('syllabus_topics').onDelete('RESTRICT');
    t.string('topic_text', 200);                                 // when the subject has no syllabus in the system
    t.string('kind', 10).notNullable();                          // choice | truefalse | fill | short | long
    t.text('text').notNullable();
    t.jsonb('options');                                          // choice: ["...", "...", ...] (A to E)
    t.text('answer');                                            // choice: A-E; truefalse: TRUE/FALSE; else the marking guide
    t.decimal('marks', 5, 2).notNullable();
    t.string('difficulty', 6).notNullable().defaultTo('medium'); // easy | medium | hard
    t.string('status', 9).notNullable().defaultTo('draft');      // draft | waiting | returned | approved | retired
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('updated_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('updated_at', { useTz: true });
    t.integer('checked_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('checked_at', { useTz: true });
    t.string('check_note', 300);
    t.index(['school_id', 'subject_id', 'level', 'status']);
  });
  await knex.raw(`ALTER TABLE bank_questions ADD CONSTRAINT bank_questions_chk CHECK (kind IN ('choice','truefalse','fill','short','long')
    AND difficulty IN ('easy','medium','hard') AND status IN ('draft','waiting','returned','approved','retired') AND marks > 0 AND marks <= 100)`);
  await knex.raw(`CREATE FUNCTION musabe_bank_question_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Questions are never deleted: retire them.'; END $$;
    CREATE TRIGGER bank_questions_guard BEFORE DELETE ON bank_questions FOR EACH ROW EXECUTE FUNCTION musabe_bank_question_guard();`);

  await knex.schema.createTable('bank_papers', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.integer('subject_id').notNullable().references('id').inTable('academic_subjects').onDelete('RESTRICT');
    t.string('level', 10).notNullable();
    t.string('title', 160).notNullable();
    t.integer('minutes');
    t.text('instructions');
    t.jsonb('parts').notNullable().defaultTo('[]');             // [{ heading, items: [questionId, ...] }]
    t.boolean('archived').notNullable().defaultTo(false);
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true });
    t.index(['school_id', 'subject_id', 'level']);
  });
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('bank_papers');
  await knex.raw('DROP TRIGGER IF EXISTS bank_questions_guard ON bank_questions; DROP FUNCTION IF EXISTS musabe_bank_question_guard()');
  await knex.schema.dropTableIfExists('bank_questions');
};
