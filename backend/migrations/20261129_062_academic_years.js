// One academic year per school, exactly one of them current. Terms can point at it.
// Promotion lists and the class a student was in each year. Students are never deleted.
exports.up = async (knex) => {
  await knex.schema.createTable('academic_years', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.integer('year').notNullable();
    t.string('status', 10).notNullable().defaultTo('planned'); // planned | current | closed
    t.integer('opened_by').references('id').inTable('users');
    t.timestamp('opened_at', { useTz: true });
    t.integer('closed_by').references('id').inTable('users');
    t.timestamp('closed_at', { useTz: true });
    t.unique(['school_id', 'year']);
  });
  await knex.raw(`ALTER TABLE academic_years ADD CONSTRAINT academic_years_status_chk CHECK (status IN ('planned','current','closed'))`);
  await knex.raw('CREATE UNIQUE INDEX academic_years_one_current ON academic_years (school_id) WHERE status = \'current\'');

  await knex.schema.alterTable('school_terms', (t) => {
    t.integer('academic_year_id').references('id').inTable('academic_years');
  });
  await knex.schema.alterTable('classes', (t) => {
    t.integer('class_teacher_id').references('id').inTable('users');
  });

  await knex.schema.createTable('student_enrolments', (t) => {
    t.increments('id');
    t.integer('student_id').notNullable().references('id').inTable('students');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.integer('academic_year_id').notNullable().references('id').inTable('academic_years');
    t.integer('class_id').references('id').inTable('classes');
    t.string('result', 12).notNullable(); // promoted | repeated | left | graduated
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['student_id', 'academic_year_id']);
  });
  await knex.raw(`ALTER TABLE student_enrolments ADD CONSTRAINT student_enrolments_result_chk CHECK (result IN ('promoted','repeated','left','graduated'))`);

  await knex.schema.createTable('promotion_lists', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools');
    t.integer('academic_year_id').notNullable().references('id').inTable('academic_years');
    t.integer('class_id').notNullable().references('id').inTable('classes');
    t.string('status', 10).notNullable().defaultTo('draft'); // draft | checked | approved
    t.integer('prepared_by').references('id').inTable('users');
    t.timestamp('prepared_at', { useTz: true });
    t.integer('checked_by').references('id').inTable('users');
    t.timestamp('checked_at', { useTz: true });
    t.integer('approved_by').references('id').inTable('users');
    t.timestamp('approved_at', { useTz: true });
    t.unique(['academic_year_id', 'class_id']);
  });
  await knex.raw(`ALTER TABLE promotion_lists ADD CONSTRAINT promotion_lists_status_chk CHECK (status IN ('draft','checked','approved'))`);

  await knex.schema.createTable('promotion_lines', (t) => {
    t.increments('id');
    t.integer('list_id').notNullable().references('id').inTable('promotion_lists');
    t.integer('student_id').notNullable().references('id').inTable('students');
    t.string('decision', 12).notNullable(); // promote | repeat | leave | graduate
    t.integer('to_class_id').references('id').inTable('classes');
    t.unique(['list_id', 'student_id']);
  });
  await knex.raw(`ALTER TABLE promotion_lines ADD CONSTRAINT promotion_lines_decision_chk CHECK (decision IN ('promote','repeat','leave','graduate'))`);

  // Existing schools start on the year they already use, or this year in Dar es Salaam. Not a rollover.
  const schools = await knex('schools').select('id');
  const { rows: [{ y }] } = await knex.raw(`SELECT EXTRACT(YEAR FROM now() AT TIME ZONE 'Africa/Dar_es_Salaam')::int AS y`);
  for (const s of schools) {
    const term = await knex('school_terms').where({ school_id: s.id }).max('year as y').first();
    const year = Number(term?.y) || y;
    const [row] = await knex('academic_years').insert({ school_id: s.id, year, status: 'current', opened_at: knex.fn.now() }).returning('id');
    await knex('school_terms').where({ school_id: s.id, year }).update({ academic_year_id: row.id ?? row });
  }

  await knex.raw(`CREATE FUNCTION musabe_school_start_year() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO academic_years (school_id, year, status, opened_at)
      VALUES (NEW.id, EXTRACT(YEAR FROM now() AT TIME ZONE 'Africa/Dar_es_Salaam')::int, 'current', now());
      RETURN NEW;
    END $$;
    CREATE TRIGGER schools_start_year AFTER INSERT ON schools FOR EACH ROW EXECUTE FUNCTION musabe_school_start_year();`);

};

exports.down = async (knex) => {
  await knex.raw('DROP TRIGGER IF EXISTS schools_start_year ON schools; DROP FUNCTION IF EXISTS musabe_school_start_year();');
  await knex.schema.dropTableIfExists('promotion_lines');
  await knex.schema.dropTableIfExists('promotion_lists');
  await knex.schema.dropTableIfExists('student_enrolments');
  await knex.schema.alterTable('classes', (t) => t.dropColumn('class_teacher_id'));
  await knex.schema.alterTable('school_terms', (t) => t.dropColumn('academic_year_id'));
  await knex.schema.dropTableIfExists('academic_years');
};
