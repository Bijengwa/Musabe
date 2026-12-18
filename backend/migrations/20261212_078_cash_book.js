// Cash book, cashier day book and bank reconciliation (2026-12-08). Money in whole shillings (bigint).
// - money_accounts: each cash box, bank account or mobile-money number of the schools. `sources` says which money the
//   system already records flows through it (fee payments, sales receipts, payroll, supplier and work-agreement payments,
//   requisition money), so those lines show in its book by themselves and are never typed twice.
// - cashbook_entries: money typed by hand (opening cash, bank charges, a transfer, other income or spending). Never changed
//   or deleted: a mistake is put right with a reversing entry (reverses = the wrong one).
// - cash_days: the cashier closes each day of a cash account (money counted against the book); the Accountant confirms it.
// - bank_statements + bank_statement_lines: the bank statement of one month; each line is matched to a cash-book line
//   (book_key) until the difference is zero, then the month is locked.
exports.up = async (knex) => {
  await knex.schema.createTable('money_accounts', (t) => {
    t.increments('id');
    t.string('name', 80).notNullable().unique();
    t.string('kind', 6).notNullable();                     // cash | bank | mobile
    t.integer('school_id').references('id').inTable('schools').onDelete('RESTRICT');   // empty = administration
    t.string('bank_name', 60);
    t.string('account_no', 40);
    t.date('opening_on').notNullable();
    t.bigInteger('opening_balance').notNullable().defaultTo(0);
    t.jsonb('sources').notNullable().defaultTo('[]');      // e.g. ["fees:cash","sales:cash"]
    t.boolean('active').notNullable().defaultTo(true);
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamps(true, true);
  });
  await knex.raw("ALTER TABLE money_accounts ADD CONSTRAINT money_accounts_kind CHECK (kind IN ('cash','bank','mobile'))");

  await knex.schema.createTable('cashbook_entries', (t) => {
    t.increments('id');
    t.integer('account_id').notNullable().references('id').inTable('money_accounts').onDelete('RESTRICT');
    t.date('day').notNullable();
    t.string('direction', 3).notNullable();                // in | out
    t.bigInteger('amount').notNullable();
    t.string('category', 40).notNullable();
    t.string('description', 200).notNullable();
    t.string('ref', 60);
    t.string('transfer_id', 40);                           // the two halves of a transfer between accounts
    t.integer('reverses').references('id').inTable('cashbook_entries').onDelete('RESTRICT').unique();
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['account_id', 'day']);
  });
  await knex.raw("ALTER TABLE cashbook_entries ADD CONSTRAINT cashbook_entries_chk CHECK (amount > 0 AND direction IN ('in','out'))");

  await knex.schema.createTable('cash_days', (t) => {
    t.increments('id');
    t.integer('account_id').notNullable().references('id').inTable('money_accounts').onDelete('RESTRICT');
    t.date('day').notNullable();
    t.bigInteger('opening').notNullable();
    t.bigInteger('money_in').notNullable();
    t.bigInteger('money_out').notNullable();
    t.bigInteger('closing').notNullable();                 // what the book says
    t.bigInteger('counted').notNullable();                 // what was counted in the box
    t.bigInteger('difference').notNullable();              // counted - closing
    t.jsonb('notes_count');                                // { "10000": 12, "5000": 3, ... } (optional)
    t.string('note', 300);
    t.integer('closed_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('closed_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('confirmed_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('confirmed_at', { useTz: true });
    t.string('confirm_note', 300);
    t.unique(['account_id', 'day']);
  });

  await knex.schema.createTable('bank_statements', (t) => {
    t.increments('id');
    t.integer('account_id').notNullable().references('id').inTable('money_accounts').onDelete('RESTRICT');
    t.integer('year').notNullable();
    t.integer('month').notNullable();
    t.bigInteger('opening_balance').notNullable();         // as printed on the statement
    t.bigInteger('closing_balance').notNullable();
    t.string('status', 6).notNullable().defaultTo('open'); // open | locked
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('locked_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('locked_at', { useTz: true });
    t.unique(['account_id', 'year', 'month']);
  });
  await knex.raw("ALTER TABLE bank_statements ADD CONSTRAINT bank_statements_chk CHECK (month BETWEEN 1 AND 12 AND status IN ('open','locked'))");

  await knex.schema.createTable('bank_statement_lines', (t) => {
    t.increments('id');
    t.integer('statement_id').notNullable().references('id').inTable('bank_statements').onDelete('RESTRICT');
    t.date('day').notNullable();
    t.string('description', 200).notNullable();
    t.string('ref', 60);
    t.bigInteger('amount').notNullable();                  // + money in, - money out
    t.string('book_key', 40);                              // the matched cash-book line, e.g. "fee:12", "entry:5"
    t.integer('matched_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('matched_at', { useTz: true });
    t.index(['statement_id']);
  });
  await knex.raw('ALTER TABLE bank_statement_lines ADD CONSTRAINT bank_statement_lines_chk CHECK (amount <> 0)');
  // One cash-book line matches one statement line at most (within an account: keys are unique per source).
  await knex.raw('CREATE UNIQUE INDEX bank_statement_lines_key ON bank_statement_lines (statement_id, book_key) WHERE book_key IS NOT NULL');
};

exports.down = async (knex) => {
  for (const t of ['bank_statement_lines', 'bank_statements', 'cash_days', 'cashbook_entries', 'money_accounts']) await knex.schema.dropTableIfExists(t);
};
