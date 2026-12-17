// Discipline office and prefects (2026-12-08).
// Discipline:
// - discipline_cases: one case for one pupil: what happened, when, where, the kind and how serious, witnesses, who
//   reported it. The Discipline Master (or the Second Master, or the Head Master) looks into it and decides the action
//   (warning, counselling, punishment, detention, parent called, suspension, expulsion); a suspension or expulsion
//   decided by someone else waits for the Head Master. Then the parent is told, the case followed up and closed.
//   A case reported by mistake is dismissed with a reason. Numbered per school: <prefix>/DC.0001. Never deleted.
// - discipline_notes: the case's diary, written once and never changed.
// Prefects:
// - prefect_posts: the posts of a school (Head Prefect, Sports Prefect ...), how many seats, for boys, girls or any.
// - prefect_elections + prefect_candidates: candidates per post; votes are cast on paper and the totals typed in; the
//   Head Master approves the results; the winners become the prefects of that year and term.
// - prefects: who holds which post, for which year and term, elected or appointed; ended (never deleted) when replaced.
const KINDS = "'given','issued','returned','receipt','report','announce','calendar','support'";
const check = async (knex, kinds, valid = true) => {
  await knex.raw('ALTER TABLE parent_notices DROP CONSTRAINT IF EXISTS parent_notices_chk');
  await knex.raw(`ALTER TABLE parent_notices ADD CONSTRAINT parent_notices_chk CHECK (kind IN (${kinds}))${valid ? '' : ' NOT VALID'}`);
};

exports.up = async (knex) => {
  await knex.schema.createTable('discipline_cases', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.integer('seq').notNullable();
    t.string('number', 30).notNullable().unique();
    t.integer('student_id').notNullable().references('id').inTable('students').onDelete('RESTRICT');
    t.integer('class_id').references('id').inTable('classes').onDelete('RESTRICT');      // the pupil's class on the day
    t.date('happened_on').notNullable();
    t.string('place', 120);
    t.string('category', 12).notNullable();
    t.string('severity', 7).notNullable();                       // minor | serious | major
    t.text('what').notNullable();
    t.text('witnesses');
    t.integer('reported_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('reported_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.string('status', 9).notNullable().defaultTo('open');       // open | waiting | decided | closed | dismissed
    t.string('action', 11);                                      // warning | counselling | punishment | detention | parent | suspension | expulsion | none
    t.text('action_note');
    t.integer('suspension_days');
    t.date('suspension_from');
    t.integer('decided_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('decided_at', { useTz: true });
    t.integer('head_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('head_at', { useTz: true });
    t.string('parent_told', 7);                                  // meeting | phone | app | letter
    t.date('parent_told_on');
    t.date('follow_up_on');
    t.integer('closed_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('closed_at', { useTz: true });
    t.text('close_note');
    t.timestamp('updated_at', { useTz: true });
    t.index(['school_id', 'status']);
    t.index(['student_id']);
    t.index(['school_id', 'happened_on']);
  });
  await knex.raw('CREATE UNIQUE INDEX discipline_cases_seq_uq ON discipline_cases (school_id, seq)');
  await knex.raw(`ALTER TABLE discipline_cases ADD CONSTRAINT discipline_cases_chk CHECK (
    category IN ('late','truancy','uniform','fighting','bullying','theft','cheating','damage','disrespect','phone','drugs','escape','other')
    AND severity IN ('minor','serious','major') AND status IN ('open','waiting','decided','closed','dismissed')
    AND (action IS NULL OR action IN ('warning','counselling','punishment','detention','parent','suspension','expulsion','none'))
    AND (status IN ('open','dismissed') OR action IS NOT NULL)
    AND (action IS DISTINCT FROM 'suspension' OR (suspension_days BETWEEN 1 AND 90 AND suspension_from IS NOT NULL))
    AND (parent_told IS NULL OR parent_told IN ('meeting','phone','app','letter')))`);
  await knex.raw(`CREATE FUNCTION musabe_discipline_case_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Discipline cases are never deleted: dismiss them with a reason.'; END IF;
      IF OLD.status IN ('closed','dismissed') THEN RAISE EXCEPTION 'This case is finished and cannot be changed.'; END IF;
      IF (NEW.school_id, NEW.seq, NEW.number, NEW.student_id, NEW.reported_by, NEW.reported_at)
         IS DISTINCT FROM (OLD.school_id, OLD.seq, OLD.number, OLD.student_id, OLD.reported_by, OLD.reported_at) THEN
        RAISE EXCEPTION 'The pupil and the report of a case cannot be changed.'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER discipline_cases_guard BEFORE UPDATE OR DELETE ON discipline_cases FOR EACH ROW EXECUTE FUNCTION musabe_discipline_case_guard();`);

  await knex.schema.createTable('discipline_notes', (t) => {
    t.bigIncrements('id');
    t.integer('case_id').notNullable().references('id').inTable('discipline_cases').onDelete('RESTRICT');
    t.string('kind', 9).notNullable();                           // report | note | change | decision | head | parent | follow | close | dismiss
    t.text('text').notNullable();
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['case_id', 'created_at']);
  });
  await knex.raw(`ALTER TABLE discipline_notes ADD CONSTRAINT discipline_notes_chk CHECK (kind IN ('report','note','change','decision','head','parent','follow','close','dismiss'))`);
  await knex.raw(`CREATE TRIGGER discipline_notes_no_update BEFORE UPDATE ON discipline_notes FOR EACH ROW EXECUTE FUNCTION musabe_no_update();
    CREATE TRIGGER discipline_notes_no_delete BEFORE DELETE ON discipline_notes FOR EACH ROW EXECUTE FUNCTION musabe_no_delete();`);

  await knex.schema.createTable('prefect_posts', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.string('name', 80).notNullable();
    t.integer('sn').notNullable().defaultTo(0);
    t.integer('seats').notNullable().defaultTo(1);
    t.string('sex', 5).notNullable().defaultTo('any');           // any | boys | girls
    t.string('duties', 500);
    t.boolean('active').notNullable().defaultTo(true);
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(`ALTER TABLE prefect_posts ADD CONSTRAINT prefect_posts_chk CHECK (seats BETWEEN 1 AND 60 AND sex IN ('any','boys','girls'))`);
  await knex.raw('CREATE UNIQUE INDEX prefect_posts_name_uq ON prefect_posts (school_id, lower(name))');
  await knex.raw('CREATE TRIGGER prefect_posts_no_delete BEFORE DELETE ON prefect_posts FOR EACH ROW EXECUTE FUNCTION musabe_no_delete()');

  await knex.schema.createTable('prefect_elections', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.string('title', 120).notNullable();
    t.integer('year').notNullable();
    t.integer('term').notNullable();
    t.date('held_on').notNullable();
    t.string('status', 9).notNullable().defaultTo('draft');      // draft | counted | approved | cancelled
    t.integer('voters');
    t.integer('spoilt');
    t.text('note');
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('counted_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('counted_at', { useTz: true });
    t.integer('approved_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('approved_at', { useTz: true });
  });
  await knex.raw(`ALTER TABLE prefect_elections ADD CONSTRAINT prefect_elections_chk CHECK (term BETWEEN 1 AND 2 AND status IN ('draft','counted','approved','cancelled')
    AND (voters IS NULL OR voters >= 0) AND (spoilt IS NULL OR spoilt >= 0))`);
  await knex.raw(`CREATE FUNCTION musabe_prefect_election_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Elections are never deleted: cancel them.'; END IF;
      IF OLD.status IN ('approved','cancelled') THEN RAISE EXCEPTION 'This election is finished and cannot be changed.'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER prefect_elections_guard BEFORE UPDATE OR DELETE ON prefect_elections FOR EACH ROW EXECUTE FUNCTION musabe_prefect_election_guard();`);

  await knex.schema.createTable('prefect_candidates', (t) => {
    t.increments('id');
    t.integer('election_id').notNullable().references('id').inTable('prefect_elections').onDelete('RESTRICT');
    t.integer('post_id').notNullable().references('id').inTable('prefect_posts').onDelete('RESTRICT');
    t.integer('student_id').notNullable().references('id').inTable('students').onDelete('RESTRICT');
    t.integer('votes');
    t.boolean('won').notNullable().defaultTo(false);
    t.boolean('withdrawn').notNullable().defaultTo(false);
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw('CREATE UNIQUE INDEX prefect_candidates_uq ON prefect_candidates (election_id, post_id, student_id)');
  await knex.raw('ALTER TABLE prefect_candidates ADD CONSTRAINT prefect_candidates_chk CHECK (votes IS NULL OR votes >= 0)');
  await knex.raw('CREATE TRIGGER prefect_candidates_no_delete BEFORE DELETE ON prefect_candidates FOR EACH ROW EXECUTE FUNCTION musabe_no_delete()');

  await knex.schema.createTable('prefects', (t) => {
    t.increments('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.integer('post_id').notNullable().references('id').inTable('prefect_posts').onDelete('RESTRICT');
    t.integer('student_id').notNullable().references('id').inTable('students').onDelete('RESTRICT');
    t.integer('year').notNullable();
    t.integer('term').notNullable();
    t.string('how', 9).notNullable();                            // elected | appointed
    t.integer('election_id').references('id').inTable('prefect_elections').onDelete('RESTRICT');
    t.date('started_on').notNullable();
    t.date('ended_on');
    t.string('end_reason', 200);
    t.integer('appointed_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.integer('ended_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['school_id', 'year', 'term']);
  });
  await knex.raw(`ALTER TABLE prefects ADD CONSTRAINT prefects_chk CHECK (term BETWEEN 1 AND 2 AND how IN ('elected','appointed')
    AND (ended_on IS NULL OR (ended_on >= started_on AND end_reason IS NOT NULL)))`);
  await knex.raw('CREATE UNIQUE INDEX prefects_one_live ON prefects (student_id, post_id) WHERE ended_on IS NULL');
  await knex.raw(`CREATE FUNCTION musabe_prefect_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Prefects are never deleted: end the post with a reason.'; END IF;
      IF OLD.ended_on IS NOT NULL THEN RAISE EXCEPTION 'This prefect post has already ended.'; END IF;
      IF (NEW.school_id, NEW.post_id, NEW.student_id, NEW.year, NEW.term, NEW.how, NEW.started_on, NEW.appointed_by)
         IS DISTINCT FROM (OLD.school_id, OLD.post_id, OLD.student_id, OLD.year, OLD.term, OLD.how, OLD.started_on, OLD.appointed_by) THEN
        RAISE EXCEPTION 'Only the end of a prefect post can be written.'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER prefects_guard BEFORE UPDATE OR DELETE ON prefects FOR EACH ROW EXECUTE FUNCTION musabe_prefect_guard();`);

  await check(knex, `${KINDS},'discipline'`);
};

exports.down = async (knex) => {
  await check(knex, KINDS, false);
  await knex.raw('DROP TRIGGER IF EXISTS prefects_guard ON prefects; DROP FUNCTION IF EXISTS musabe_prefect_guard()');
  await knex.schema.dropTableIfExists('prefects');
  await knex.schema.dropTableIfExists('prefect_candidates');
  await knex.raw('DROP TRIGGER IF EXISTS prefect_elections_guard ON prefect_elections; DROP FUNCTION IF EXISTS musabe_prefect_election_guard()');
  await knex.schema.dropTableIfExists('prefect_elections');
  await knex.schema.dropTableIfExists('prefect_posts');
  await knex.schema.dropTableIfExists('discipline_notes');
  await knex.raw('DROP TRIGGER IF EXISTS discipline_cases_guard ON discipline_cases; DROP FUNCTION IF EXISTS musabe_discipline_case_guard()');
  await knex.schema.dropTableIfExists('discipline_cases');
};
