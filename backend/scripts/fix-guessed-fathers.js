// One-off (2026-12-16): guardians saved as "Guardian" because the B-SMART list or the class list had no relationship column.
// A guardian whose names are the child's middle name and surname is set to "Father" (JUMA ALLY KOMBO -> ALLY KOMBO).
// Everyone else stays "Guardian" for the school to correct (Students > Edit many, or an Excel upload with a Relationship column).
//   node scripts/fix-guessed-fathers.js          shows how many would change, per school (changes nothing)
//   node scripts/fix-guessed-fathers.js --apply  changes them, in one transaction, with one activity-log line per school
// Back up the database first. Run it once.
require('dotenv').config({ quiet: true });
const db = require('../src/db');
const G = require('../src/lib/guardians');

(async () => {
  const apply = process.argv.includes('--apply');
  const rows = await db('student_guardians as g').join('students as s', 's.id', 'g.student_id').join('schools as sc', 'sc.id', 'g.school_id')
    .where('g.relationship', 'guardian').select('g.id', 'g.full_name', 'g.school_id', 's.id as student_id', 's.middle_name', 's.last_name', 'sc.short_name as school');
  const fathers = rows.filter((r) => G.guessRelation(r.full_name, { middleName: r.middle_name, lastName: r.last_name }) === 'father');
  const bySchool = {};
  for (const r of fathers) (bySchool[r.school_id] ||= { school: r.school, ids: [], students: [] }, bySchool[r.school_id].ids.push(r.id), bySchool[r.school_id].students.push(r.student_id));
  for (const s of Object.values(bySchool)) console.log(`${s.school}: ${s.ids.length} set to Father`);
  console.log(`${fathers.length} of ${rows.length} "Guardian" rows ${apply ? 'changed' : 'would change'}; ${rows.length - fathers.length} stay "Guardian".`);
  if (apply && fathers.length) {
    await db.transaction(async (trx) => {
      for (const [schoolId, s] of Object.entries(bySchool)) {
        for (let i = 0; i < s.ids.length; i += 500) await trx('student_guardians').whereIn('id', s.ids.slice(i, i + 500)).where('relationship', 'guardian').update({ relationship: 'father', updated_at: trx.fn.now() });
        await trx('audit_log').insert({ action: 'student.guardians.father', school_id: Number(schoolId),
          summary: `${s.ids.length} guardians set from Guardian to Father: their names are the child's middle name and surname (lists without a relationship)`,
          detail: JSON.stringify({ count: s.ids.length }) });
      }
    });
  }
  await db.destroy();
})().catch((e) => { console.error(e.message); process.exit(1); });
