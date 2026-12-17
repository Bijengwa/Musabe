// Payroll (2026-12-08). All money in whole Tanzanian shillings (integers, no cents).
// - payroll_settings: one row (id = 1). Statutory rates in basis points (1% = 100) and the PAYE bands, changed in one screen.
// - payroll_employees: everyone who is paid, with or without a system account (cooks, guards, drivers have none).
// - payroll_items: fixed monthly allowances and deductions of an employee (house allowance, loan, salary advance, union...).
//   A deduction with a balance stops when the balance is paid off.
// - payroll_runs: one per month. draft -> checked (Finance Manager) -> approved (Director) -> paid (Accountant). Nothing is deleted;
//   after approval the run is locked.
// - payroll_lines: the payslip of one employee in one run, a copy of everything used (so a later change of pay never changes an old payslip).
exports.up = async (knex) => {
  await knex.schema.createTable('payroll_settings', (t) => {
    t.integer('id').primary();
    t.integer('nssf_employee_bp').notNullable().defaultTo(1000);   // 10%
    t.integer('nssf_employer_bp').notNullable().defaultTo(1000);   // 10%
    t.integer('wcf_bp').notNullable().defaultTo(50);               // 0.5% (employer)
    t.integer('sdl_bp').notNullable().defaultTo(350);              // 3.5% (employer)
    t.boolean('sdl_on').notNullable().defaultTo(true);             // SDL only for employers with 10 or more employees
    t.integer('heslb_bp').notNullable().defaultTo(1500);           // 15% of basic pay, only for staff with a student loan
    // [{ upTo: 270000, bp: 0 }, { upTo: 520000, bp: 800 }, ..., { upTo: null, bp: 3000 }] monthly, on pay after NSSF
    t.jsonb('paye_bands').notNullable();
    t.integer('updated_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex('payroll_settings').insert({ id: 1, paye_bands: JSON.stringify([
    { upTo: 270000, bp: 0 }, { upTo: 520000, bp: 800 }, { upTo: 760000, bp: 2000 }, { upTo: 1000000, bp: 2500 }, { upTo: null, bp: 3000 },
  ]) });
  await knex.raw('ALTER TABLE payroll_settings ADD CONSTRAINT payroll_settings_one CHECK (id = 1)');

  await knex.schema.createTable('payroll_employees', (t) => {
    t.increments('id');
    t.string('employee_no', 20).notNullable().unique();
    t.string('full_name', 120).notNullable();
    t.integer('user_id').references('id').inTable('users').onDelete('RESTRICT').unique();
    t.integer('school_id').references('id').inTable('schools').onDelete('RESTRICT');   // empty = administration
    t.string('job_title', 80).notNullable();
    t.string('gender', 1);
    t.date('start_date');
    t.bigInteger('basic_pay').notNullable();
    t.string('tin', 20);
    t.string('nssf_no', 30);
    t.boolean('heslb').notNullable().defaultTo(false);
    t.boolean('nssf').notNullable().defaultTo(true);           // some (e.g. casual workers) are not members
    t.string('pay_method', 6).notNullable().defaultTo('bank');  // bank | mobile | cash
    t.string('bank_name', 60);
    t.string('bank_account', 30);
    t.string('phone', 15);
    t.boolean('active').notNullable().defaultTo(true);
    t.string('note', 300);
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.integer('updated_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamps(true, true);
  });
  await knex.raw("ALTER TABLE payroll_employees ADD CONSTRAINT payroll_employees_method CHECK (pay_method IN ('bank','mobile','cash'))");
  await knex.raw('ALTER TABLE payroll_employees ADD CONSTRAINT payroll_employees_pay CHECK (basic_pay >= 0)');

  await knex.schema.createTable('payroll_items', (t) => {
    t.increments('id');
    t.integer('employee_id').notNullable().references('id').inTable('payroll_employees').onDelete('RESTRICT');
    t.string('kind', 10).notNullable();          // allowance | deduction
    t.string('name', 60).notNullable();
    t.bigInteger('amount').notNullable();         // each month
    t.boolean('taxable').notNullable().defaultTo(true);   // allowances only
    t.bigInteger('balance');                      // deductions only: what is still owed (loan / advance); empty = no end
    t.boolean('active').notNullable().defaultTo(true);
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamps(true, true);
    t.index(['employee_id']);
  });
  await knex.raw("ALTER TABLE payroll_items ADD CONSTRAINT payroll_items_kind CHECK (kind IN ('allowance','deduction'))");
  await knex.raw('ALTER TABLE payroll_items ADD CONSTRAINT payroll_items_amount CHECK (amount > 0 AND (balance IS NULL OR balance >= 0))');

  await knex.schema.createTable('payroll_runs', (t) => {
    t.increments('id');
    t.integer('year').notNullable();
    t.integer('month').notNullable();
    t.string('status', 9).notNullable().defaultTo('draft');   // draft | checked | approved | paid
    t.jsonb('rates').notNullable();                            // the settings used
    t.string('note', 500);
    t.integer('prepared_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('prepared_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('checked_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('checked_at', { useTz: true });
    t.integer('approved_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('approved_at', { useTz: true });
    t.integer('paid_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('paid_at', { useTz: true });
    t.date('paid_on');
    t.string('pay_ref', 80);
    t.unique(['year', 'month']);
  });
  await knex.raw("ALTER TABLE payroll_runs ADD CONSTRAINT payroll_runs_status CHECK (status IN ('draft','checked','approved','paid'))");
  await knex.raw('ALTER TABLE payroll_runs ADD CONSTRAINT payroll_runs_month CHECK (month BETWEEN 1 AND 12)');

  await knex.schema.createTable('payroll_lines', (t) => {
    t.increments('id');
    t.integer('run_id').notNullable().references('id').inTable('payroll_runs').onDelete('RESTRICT');
    t.integer('employee_id').notNullable().references('id').inTable('payroll_employees').onDelete('RESTRICT');
    t.jsonb('employee').notNullable();            // name, number, title, school, bank... as on the day
    t.bigInteger('basic').notNullable();
    t.jsonb('allowances').notNullable().defaultTo('[]');   // [{ name, amount, taxable }]
    t.jsonb('extras').notNullable().defaultTo('[]');       // this month only: [{ kind, name, amount, taxable }] (overtime, a fine...)
    t.jsonb('deductions').notNullable().defaultTo('[]');   // [{ itemId?, name, amount }]
    t.bigInteger('gross').notNullable();
    t.bigInteger('nssf_employee').notNullable();
    t.bigInteger('taxable').notNullable();
    t.bigInteger('paye').notNullable();
    t.bigInteger('heslb').notNullable();
    t.bigInteger('total_deductions').notNullable();
    t.bigInteger('net').notNullable();
    t.bigInteger('nssf_employer').notNullable();
    t.bigInteger('wcf').notNullable();
    t.bigInteger('sdl').notNullable();
    t.timestamps(true, true);
    t.unique(['run_id', 'employee_id']);
  });
};

exports.down = async (knex) => {
  for (const t of ['payroll_lines', 'payroll_runs', 'payroll_items', 'payroll_employees', 'payroll_settings']) await knex.schema.dropTableIfExists(t);
};
