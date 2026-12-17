// Messages to parents, ready for WhatsApp (2026-12-08). The schools have no WhatsApp Business number: they use
// WhatsApp groups and the office phone. So a message is written once (from a template or new) for one school, some
// classes or chosen pupils, and then:
// - it goes to the parents app of every pupil chosen (parent_notices kind 'message'),
// - the office copies it or shares it into the school's WhatsApp groups, or opens a WhatsApp chat with each parent
//   (a wa.me link with the text ready), and each share is written in the log.
// - parent_message_templates: texts to start from, for all schools (school_id empty) or one school. Never deleted:
//   switched off instead.
// - parent_messages: one per message sent. Never changed, never deleted.
// - parent_message_children: the pupils the message was for (their parents got it in the app).
// - parent_message_shares: each copy / share into a group / chat with one parent, with who did it and when.
const KINDS = "'given','issued','returned','receipt','report','announce','calendar','support','discipline','holiday','absence'";
const check = async (knex, kinds, valid = true) => {
  await knex.raw('ALTER TABLE parent_notices DROP CONSTRAINT IF EXISTS parent_notices_chk');
  await knex.raw(`ALTER TABLE parent_notices ADD CONSTRAINT parent_notices_chk CHECK (kind IN (${kinds}))${valid ? '' : ' NOT VALID'}`);
};

const TEMPLATES = [
  ['Fees reminder', 'fees', 'en', 'Dear parent, this is a kind reminder that school fees for {child} ({class}) for this term are due. Please pay through the control number or at the school office and keep your receipt. Thank you. {school}'],
  ['Kumbusho la ada', 'fees', 'sw', 'Mzazi mpendwa, tunakukumbusha kuwa ada ya {child} ({class}) kwa muhula huu inatakiwa kulipwa. Tafadhali lipa kupitia namba ya malipo (control number) au ofisini kwa shule na uhifadhi risiti yako. Asante. {school}'],
  ['Parents meeting', 'meeting', 'en', 'Dear parent, you are invited to a parents meeting at the school on [day] at [time]. We will talk about [topic]. Your presence is important. Thank you. {school}'],
  ['Mkutano wa wazazi', 'meeting', 'sw', 'Mzazi mpendwa, unakaribishwa kwenye mkutano wa wazazi shuleni tarehe [siku] saa [muda]. Tutazungumzia [mada]. Uwepo wako ni muhimu. Asante. {school}'],
  ['School closing and opening', 'calendar', 'en', 'Dear parent, the school closes on [date] and opens again on [date]. Please make sure {child} comes back on time with all school needs. Thank you. {school}'],
  ['Kufunga na kufungua shule', 'calendar', 'sw', 'Mzazi mpendwa, shule itafungwa tarehe [tarehe] na kufunguliwa tarehe [tarehe]. Tafadhali hakikisha {child} anarudi kwa wakati akiwa na mahitaji yote ya shule. Asante. {school}'],
  ['Results are out', 'results', 'en', 'Dear parent, the results of {child} ({class}) for [exam] are out. You can see the report card in the Musabe parents app or collect it at the school office. Thank you. {school}'],
  ['Matokeo yametoka', 'results', 'sw', 'Mzazi mpendwa, matokeo ya {child} ({class}) ya [mtihani] yametoka. Unaweza kuona ripoti kwenye programu ya wazazi ya Musabe au kuichukua ofisini kwa shule. Asante. {school}'],
];

exports.up = async (knex) => {
  // A message to parents can be longer than the other notices.
  await knex.raw('ALTER TABLE parent_notices ALTER COLUMN body TYPE varchar(1000)');

  await knex.schema.createTable('parent_message_templates', (t) => {
    t.increments('id');
    t.integer('school_id').references('id').inTable('schools').onDelete('RESTRICT');   // empty = every school
    t.string('title', 80).notNullable();
    t.string('category', 12).notNullable().defaultTo('other');   // fees | meeting | calendar | results | health | other
    t.string('lang', 2).notNullable().defaultTo('en');           // en | sw
    t.string('body', 1000).notNullable();
    t.boolean('active').notNullable().defaultTo(true);
    t.integer('created_by').references('id').inTable('users').onDelete('RESTRICT');
    t.integer('updated_by').references('id').inTable('users').onDelete('RESTRICT');
    t.timestamps(true, true);
  });
  await knex.raw(`ALTER TABLE parent_message_templates ADD CONSTRAINT parent_message_templates_chk CHECK (lang IN ('en','sw')
    AND category IN ('fees','meeting','calendar','results','health','other'))`);
  await knex('parent_message_templates').insert(TEMPLATES.map(([title, category, lang, body]) => ({ title, category, lang, body })));

  await knex.schema.createTable('parent_messages', (t) => {
    t.bigIncrements('id');
    t.integer('school_id').notNullable().references('id').inTable('schools').onDelete('RESTRICT');
    t.string('audience', 8).notNullable();                         // school | classes | pupils
    t.specificType('class_ids', 'integer[]');                      // the classes chosen (audience classes)
    t.string('title', 120).notNullable();
    t.string('body', 1000).notNullable();
    t.string('lang', 2).notNullable().defaultTo('en');           // en | sw: the words used for {child} in a group message
    t.integer('template_id').references('id').inTable('parent_message_templates').onDelete('RESTRICT');
    t.boolean('to_app').notNullable().defaultTo(true);              // also sent to the parents app
    t.integer('children').notNullable().defaultTo(0);
    t.integer('phones').notNullable().defaultTo(0);                 // parent phones on the records, when sent
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['school_id', 'created_at']);
  });
  await knex.raw("ALTER TABLE parent_messages ADD CONSTRAINT parent_messages_chk CHECK (audience IN ('school','classes','pupils') AND lang IN ('en','sw') AND children >= 0 AND phones >= 0)");

  await knex.schema.createTable('parent_message_children', (t) => {
    t.bigInteger('message_id').notNullable().references('id').inTable('parent_messages').onDelete('RESTRICT');
    t.integer('student_id').notNullable().references('id').inTable('students').onDelete('RESTRICT');
    t.primary(['message_id', 'student_id']);
  });

  await knex.schema.createTable('parent_message_shares', (t) => {
    t.bigIncrements('id');
    t.bigInteger('message_id').notNullable().references('id').inTable('parent_messages').onDelete('RESTRICT');
    t.string('kind', 6).notNullable();                              // copy | group | parent
    t.string('phone', 20);                                          // kind parent: the parent's phone
    t.integer('student_id').references('id').inTable('students').onDelete('RESTRICT');
    t.integer('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['message_id']);
  });
  await knex.raw("ALTER TABLE parent_message_shares ADD CONSTRAINT parent_message_shares_chk CHECK (kind IN ('copy','group','parent') AND (kind <> 'parent' OR phone IS NOT NULL))");

  // Sent messages and their log are kept as they were.
  await knex.raw(`CREATE FUNCTION musabe_parent_message_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Messages to parents and their log are never deleted.'; END IF;
      RAISE EXCEPTION 'A message to parents that was sent cannot be changed.';
    END $$;
    CREATE TRIGGER parent_messages_guard BEFORE UPDATE OR DELETE ON parent_messages FOR EACH ROW EXECUTE FUNCTION musabe_parent_message_guard();
    CREATE TRIGGER parent_message_children_guard BEFORE UPDATE OR DELETE ON parent_message_children FOR EACH ROW EXECUTE FUNCTION musabe_parent_message_guard();
    CREATE TRIGGER parent_message_shares_guard BEFORE UPDATE OR DELETE ON parent_message_shares FOR EACH ROW EXECUTE FUNCTION musabe_parent_message_guard();
    CREATE FUNCTION musabe_parent_template_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Message templates are never deleted: switch them off.'; END $$;
    CREATE TRIGGER parent_message_templates_guard BEFORE DELETE ON parent_message_templates FOR EACH ROW EXECUTE FUNCTION musabe_parent_template_guard();`);

  await check(knex, `${KINDS},'message'`);
};

exports.down = async (knex) => {
  await check(knex, KINDS, false);
  await knex.raw(`DROP TRIGGER IF EXISTS parent_message_shares_guard ON parent_message_shares;
    DROP TRIGGER IF EXISTS parent_message_children_guard ON parent_message_children;
    DROP TRIGGER IF EXISTS parent_messages_guard ON parent_messages;
    DROP TRIGGER IF EXISTS parent_message_templates_guard ON parent_message_templates;
    DROP FUNCTION IF EXISTS musabe_parent_message_guard(); DROP FUNCTION IF EXISTS musabe_parent_template_guard();`);
  await knex.schema.dropTableIfExists('parent_message_shares');
  await knex.schema.dropTableIfExists('parent_message_children');
  await knex.schema.dropTableIfExists('parent_messages');
  await knex.schema.dropTableIfExists('parent_message_templates');
  // parent_notices.body stays 1000 long: shortening it could cut notices already written.
};
