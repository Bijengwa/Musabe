// Delete ALL students and everything that belongs only to them (receipts of students, fee payments, marks, ID cards, photos,
// guardians, notices ...). Classes, staff, items, stock, suppliers and the B-SMART reports are kept.
// Where a table only POINTS at a student and can live without him (for example a B-SMART control number), the link is cleared.
//
// Use (in the backend folder, on a TEST database only):
//   node scripts/reset-students.js                       shows what would be deleted, deletes nothing
//   node scripts/reset-students.js --yes --db=musabe_db  deletes (the --db name must be the real database name)
//   node scripts/reset-students.js --schools=boys,girls  shows only the students of those schools (codes from the schools table)
//   node scripts/reset-students.js --yes --db=musabe_db --schools=boys,girls  deletes only those schools' students
// It uses the migration account (MIGRATION_DATABASE_*), all in ONE transaction: if anything fails, nothing is deleted.
// It refuses to run when NODE_ENV=production.
const knex = require('knex')(require('../knexfile'));

const args = process.argv.slice(2);
const YES = args.includes('--yes');
const DB_GIVEN = (args.find((a) => a.startsWith('--db=')) || '').slice(5);
const SCHOOLS_GIVEN = (args.find((a) => a.startsWith('--schools=')) || '').slice(10).split(',').map((c) => c.trim()).filter(Boolean);

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refused: NODE_ENV is production.');
  const dbName = (await knex.raw('select current_database() as n')).rows[0].n;
  const fks = (await knex.raw(`
    SELECT c.conrelid::regclass::text AS child, a.attname AS col, c.confrelid::regclass::text AS parent, NOT a.attnotnull AS nullable
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1`)).rows;
  let schoolIds = null;
  if (SCHOOLS_GIVEN.length) {
    const schools = await knex('schools').whereIn('code', SCHOOLS_GIVEN).select('id', 'code', 'name');
    if (schools.length !== SCHOOLS_GIVEN.length) throw new Error(`Refused: unknown school code in --schools=${SCHOOLS_GIVEN.join(',')}.`);
    schoolIds = schools.map((x) => x.id);
    for (const x of schools) console.log(`School in scope: ${x.name} (${x.code}), students now: ${Number((await knex('students').where({ school_id: x.id }).count('* as n').first()).n)}.`);
  }
  const total = Number((await (schoolIds ? knex('students').whereIn('school_id', schoolIds) : knex('students')).count('* as n').first()).n);
  console.log(`Database: ${dbName}. Students to delete: ${total}.`);
  if (!YES) { console.log('Nothing deleted. To delete, run again with:  --yes --db=' + dbName + (SCHOOLS_GIVEN.length ? ' --schools=' + SCHOOLS_GIVEN.join(',') : '')); return; }
  if (DB_GIVEN !== dbName) throw new Error(`Refused: write --db=${dbName} to confirm this is the database you mean.`);

  const touched = new Set(), report = {}, done = new Set();
  await knex.transaction(async (trx) => {
    const guard = async (table) => { if (!touched.has(table)) { touched.add(table); await trx.raw(`ALTER TABLE ${table} DISABLE TRIGGER USER`); } };
    const wipe = async (table, ids) => {
      ids = ids.filter((id) => !done.has(`${table}:${id}`));
      if (!ids.length) return;
      ids.forEach((id) => done.add(`${table}:${id}`));
      await guard(table);
      for (const fk of fks.filter((f) => f.parent === table)) {
        await guard(fk.child);
        const kids = (await trx.raw(`SELECT id FROM ${fk.child} WHERE ${fk.col} = ANY(?)`, [ids])).rows.map((r) => r.id);
        if (!kids.length) continue;
        if (fk.nullable) {
          try { await trx.transaction(async (sp) => { await sp.raw(`UPDATE ${fk.child} SET ${fk.col} = NULL WHERE ${fk.col} = ANY(?)`, [ids]); }); report[`${fk.child}.${fk.col} (link cleared)`] = (report[`${fk.child}.${fk.col} (link cleared)`] || 0) + kids.length; continue; } catch { /* a rule needs the student: delete those rows */ }
        }
        await wipe(fk.child, kids);
      }
      const r = await trx.raw(`DELETE FROM ${table} WHERE id = ANY(?)`, [ids]);
      report[table] = (report[table] || 0) + r.rowCount;
    };
    const ids = (await (schoolIds ? trx('students').whereIn('school_id', schoolIds) : trx('students')).select('id')).map((r) => r.id);
    await wipe('students', ids);
    if (!schoolIds) await trx('student_imports').del().catch(() => {});
    for (const t of touched) await trx.raw(`ALTER TABLE ${t} ENABLE TRIGGER USER`);
  });
  console.log('Done. Rows deleted or cleared:');
  Object.entries(report).sort().forEach(([t, n]) => console.log(`  ${t}: ${n}`));
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => knex.destroy());
