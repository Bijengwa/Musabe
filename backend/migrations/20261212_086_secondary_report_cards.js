// Secondary report cards (2026-12-08), Form One to Form Four (MBSS, MGSS).
// - secondary_grade_scales: the grading of each school: the grades with the lowest mark and the points of each,
//   how many subjects count for the division (best 7), and the highest points of each division. Starts with the
//   NECTA CSEE scheme (A 75, B 65, C 45, D 30, F 0; points 1-5; Division I 7-17, II 18-21, III 22-25, IV 26-33,
//   0 34-35). The Academic Master or the Head Master can change it when NECTA does.
// - secondary_report_cards: one per student per term. Made by the Academic Master from the released exam papers
//   (each subject: the average of its released papers of the term), with the grade, points, division, position in
//   the class stream and in the whole form, and attendance at the morning roll call. Remarks are written while it is
//   ready; the Head Master approves and releases it to the parents app. A released card is never changed or deleted.
const GRADES = [
  { grade: 'A', min: 75, points: 1, remark: 'Excellent' },
  { grade: 'B', min: 65, points: 2, remark: 'Very good' },
  { grade: 'C', min: 45, points: 3, remark: 'Good' },
  { grade: 'D', min: 30, points: 4, remark: 'Satisfactory' },
  { grade: 'F', min: 0, points: 5, remark: 'Fail' },
];
const DIVISIONS = [{ division: 'I', max: 17 }, { division: 'II', max: 21 }, { division: 'III', max: 25 }, { division: 'IV', max: 33 }, { division: '0', max: 35 }];

exports.up = async (knex) => {
  await knex.schema.createTable('secondary_grade_scales', (t) => {
    t.integer('school_id').primary().references('id').inTable('schools').onDelete('RESTRICT');
    t.jsonb('grades').notNullable();
    t.jsonb('divisions').notNullable();
    t.smallint('best_of').notNullable().defaultTo(7);
    t.integer('updated_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw('ALTER TABLE secondary_grade_scales ADD CONSTRAINT secondary_grade_scales_chk CHECK (best_of BETWEEN 1 AND 15)');
  const schools = await knex('schools').whereIn('code', ['boys', 'girls']).pluck('id');
  if (schools.length) await knex('secondary_grade_scales').insert(schools.map((id) => ({ school_id: id, grades: JSON.stringify(GRADES), divisions: JSON.stringify(DIVISIONS), best_of: 7 })));

  await knex.schema.createTable('secondary_report_cards', (t) => {
    t.bigIncrements('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.integer('class_id').notNullable().references('id').inTable('classes').onDelete('RESTRICT');
    t.integer('student_id').notNullable().references('id').inTable('students').onDelete('RESTRICT');
    t.smallint('year').notNullable();
    t.smallint('term').notNullable();
    t.jsonb('subjects').notNullable();            // [{ subjectId, subject, code, papers, percent, grade, points, remark, teacher, position, outOf }]
    t.decimal('average', 5, 2).notNullable();
    t.smallint('subjects_count').notNullable();
    t.smallint('points');                          // best `best_of` subjects; empty when too few subjects
    t.string('division', 4);                       // I, II, III, IV, 0; empty = incomplete (too few subjects)
    t.string('grade', 2).notNullable();            // grade of the average
    t.integer('position');                         // in the class stream
    t.integer('out_of');
    t.integer('form_position');                    // in the whole form (all streams)
    t.integer('form_out_of');
    t.smallint('days_present');
    t.smallint('days_open');
    t.string('teacher_remark', 400);
    t.string('head_remark', 400);
    t.jsonb('scale').notNullable();                // the grading used, kept with the card
    t.string('status', 9).notNullable().defaultTo('ready');   // ready | released
    t.integer('checked_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('checked_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('released_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('released_at', { useTz: true });
    t.timestamps(true, true);
    t.unique(['student_id', 'year', 'term']);
    t.index(['school_id', 'class_id', 'year', 'term']);
  });
  await knex.raw(`ALTER TABLE secondary_report_cards ADD CONSTRAINT secondary_report_cards_chk CHECK (term IN (1, 2) AND status IN ('ready','released')
    AND (status = 'ready' OR released_by IS NOT NULL))`);
  await knex.raw(`CREATE FUNCTION musabe_secondary_card_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Report cards are never deleted.'; END IF;
      IF OLD.status = 'released' THEN RAISE EXCEPTION 'This report card was released to the parents: it cannot be changed.'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER secondary_report_cards_guard BEFORE UPDATE OR DELETE ON secondary_report_cards FOR EACH ROW EXECUTE FUNCTION musabe_secondary_card_guard();`);
};

exports.down = async (knex) => {
  await knex.raw('DROP TRIGGER IF EXISTS secondary_report_cards_guard ON secondary_report_cards; DROP FUNCTION IF EXISTS musabe_secondary_card_guard()');
  await knex.schema.dropTableIfExists('secondary_report_cards');
  await knex.schema.dropTableIfExists('secondary_grade_scales');
};
