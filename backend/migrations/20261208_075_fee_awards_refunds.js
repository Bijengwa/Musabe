// Scholarships, discounts and fee refunds (2026-12-08). Money in whole shillings.
// - fee_awards: a scholarship or a discount for one child for one year. A part of the year's fees (percent, in basis points)
//   or a fixed amount, on all the fees or on one fee only (e.g. TUITION). The Bursar, the Head or the Finance Manager asks;
//   the Finance Manager approves in the Director's name (the Director only looks). An approved award is never changed:
//   it is cancelled (with a reason) and a new one is asked.
// - fee_refunds: money given back to a parent (overpaid, a scholarship after paying, a child who left). The Bursar or the
//   Finance Manager asks, the Finance Manager approves, the Accountant pays it out (date, how, reference).
//   Numbers run per school: BS/REF.0001. Never deleted.
exports.up = async (knex) => {
  await knex.schema.createTable('fee_awards', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.integer('student_id').notNullable().references('id').inTable('students').onDelete('RESTRICT');
    t.string('student_name', 130).notNullable();
    t.integer('year').notNullable();
    t.string('kind', 12).notNullable();                     // scholarship | discount
    t.string('fee_name', 60);                               // only this fee (e.g. TUITION); empty = all the fees of the year
    t.integer('percent_bp');                                // 5000 = 50%
    t.integer('amount');                                    // or a fixed amount
    t.string('sponsor', 120);                               // who pays for the scholarship, if anyone
    t.string('reason', 300).notNullable();
    t.string('status', 10).notNullable().defaultTo('asked'); // asked | approved | rejected | cancelled
    t.integer('asked_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('asked_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('decided_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('decided_at', { useTz: true });
    t.string('decide_note', 300);
    t.integer('cancelled_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('cancelled_at', { useTz: true });
    t.string('cancel_note', 300);
    t.index(['school_id', 'year', 'status']);
    t.index(['student_id', 'year']);
  });
  await knex.raw(`ALTER TABLE fee_awards ADD CONSTRAINT fee_awards_chk CHECK (kind IN ('scholarship','discount') AND status IN ('asked','approved','rejected','cancelled')
    AND ((percent_bp IS NOT NULL AND amount IS NULL AND percent_bp BETWEEN 1 AND 10000) OR (percent_bp IS NULL AND amount IS NOT NULL AND amount > 0)))`);
  // One live award per child, year and fee.
  await knex.raw(`CREATE UNIQUE INDEX fee_awards_live ON fee_awards (student_id, year, coalesce(fee_name, '')) WHERE status IN ('asked','approved')`);

  await knex.schema.createTable('fee_refunds', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.integer('seq').notNullable();
    t.string('number', 30).notNullable().unique();
    t.integer('student_id').notNullable().references('id').inTable('students').onDelete('RESTRICT');
    t.string('student_name', 130).notNullable();
    t.integer('year').notNullable();
    t.integer('amount').notNullable();
    t.string('reason', 300).notNullable();
    t.string('pay_to', 120).notNullable();                  // the parent who gets the money
    t.string('method', 8).notNullable();                    // cash | bank | mobile (how the parent wants it)
    t.string('pay_account', 60);                            // bank account or phone number
    t.string('status', 10).notNullable().defaultTo('asked'); // asked | approved | rejected | paid | cancelled
    t.integer('asked_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('asked_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('decided_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('decided_at', { useTz: true });
    t.string('decide_note', 300);
    t.integer('paid_by').references('id').inTable('users').onDelete('RESTRICT');
    t.date('paid_on');
    t.string('pay_ref', 60);
    t.timestamp('paid_at', { useTz: true });
    t.index(['school_id', 'status']);
    t.index(['student_id', 'year']);
  });
  await knex.raw(`ALTER TABLE fee_refunds ADD CONSTRAINT fee_refunds_chk CHECK (amount > 0 AND method IN ('cash','bank','mobile') AND status IN ('asked','approved','rejected','paid','cancelled')
    AND (status <> 'paid' OR (paid_on IS NOT NULL AND paid_by IS NOT NULL)))`);
  await knex.raw('CREATE UNIQUE INDEX fee_refunds_seq_uq ON fee_refunds (school_id, seq)');
  // The money facts of awards and refunds are never changed and rows are never deleted.
  await knex.raw(`CREATE FUNCTION musabe_fee_award_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Scholarships and discounts are never deleted.'; END IF;
      IF (NEW.school_id, NEW.student_id, NEW.year, NEW.kind, NEW.fee_name, NEW.percent_bp, NEW.amount, NEW.asked_by)
         IS DISTINCT FROM (OLD.school_id, OLD.student_id, OLD.year, OLD.kind, OLD.fee_name, OLD.percent_bp, OLD.amount, OLD.asked_by) THEN
        RAISE EXCEPTION 'A scholarship or discount cannot be changed: cancel it and ask a new one.';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER fee_awards_guard BEFORE UPDATE OR DELETE ON fee_awards FOR EACH ROW EXECUTE FUNCTION musabe_fee_award_guard();
    CREATE FUNCTION musabe_fee_refund_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Fee refunds are never deleted.'; END IF;
      IF (NEW.school_id, NEW.number, NEW.student_id, NEW.year, NEW.amount, NEW.asked_by)
         IS DISTINCT FROM (OLD.school_id, OLD.number, OLD.student_id, OLD.year, OLD.amount, OLD.asked_by) THEN
        RAISE EXCEPTION 'A fee refund cannot be changed after it is written.';
      END IF;
      IF OLD.status = 'paid' AND (NEW.status, NEW.paid_on, NEW.paid_by, NEW.method, NEW.pay_ref) IS DISTINCT FROM (OLD.status, OLD.paid_on, OLD.paid_by, OLD.method, OLD.pay_ref) THEN
        RAISE EXCEPTION 'A paid refund cannot be changed.';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER fee_refunds_guard BEFORE UPDATE OR DELETE ON fee_refunds FOR EACH ROW EXECUTE FUNCTION musabe_fee_refund_guard();`);
};

exports.down = async (knex) => {
  await knex.raw('DROP TRIGGER IF EXISTS fee_refunds_guard ON fee_refunds; DROP FUNCTION IF EXISTS musabe_fee_refund_guard(); DROP TRIGGER IF EXISTS fee_awards_guard ON fee_awards; DROP FUNCTION IF EXISTS musabe_fee_award_guard()');
  await knex.schema.dropTableIfExists('fee_refunds');
  await knex.schema.dropTableIfExists('fee_awards');
};
