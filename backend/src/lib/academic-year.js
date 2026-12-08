// The school's current academic year. Screens and APIs use this instead of the computer's date.
// A new school starts with one current year (the year it was added). Moving to the next year is a Head's action.
const { HttpError } = require('./util');
const { levelsFor } = require('./levels');
const { terminalOf } = require('./curriculum');

async function currentRow(db, schoolId) {
  return db('academic_years').where({ school_id: schoolId, status: 'current' }).first();
}

async function currentYearNumber(db, schoolId) {
  const row = await currentRow(db, schoolId);
  if (!row) throw new HttpError(409, 'This school has no current academic year. The Head Master sets one.');
  return row.year;
}

// given empty -> the current year. given a number -> that year, checked.
async function yearOrCurrent(db, schoolId, given) {
  if (given !== undefined && given !== null && given !== '') {
    const y = Number(given);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw new HttpError(400, 'Write a year like 2027.');
    return y;
  }
  return currentYearNumber(db, schoolId);
}

// Where a student goes at the end of the year. Terminal levels graduate.
// If the next level exists on paper but this school has no class of that level, the student graduates
// (Form 4 graduates when the school does not run Form 5).
function destination(levels, classes, from, opts = {}) {
  const term = terminalOf(opts.schoolCode, opts.year, from.level);
  if (term) return { decision: 'graduate', toClassId: null, reason: term.reason };
  const keys = levels.map((l) => l.key);
  const i = keys.indexOf(from.level);
  const nextKey = i >= 0 ? keys[i + 1] : null;
  const schoolRunsNext = nextKey && classes.some((c) => c.level === nextKey && c.active !== false);
  if (!nextKey || !schoolRunsNext) return { decision: 'graduate', toClassId: null };
  const stream = String(from.stream || '');
  const dest = classes.find((c) => c.level === nextKey && c.active !== false && String(c.stream || '') === stream);
  if (!dest) return { decision: 'promote', toClassId: null, missing: `${nextKey}${stream ? ' ' + stream : ''}` };
  return { decision: 'promote', toClassId: dest.id };
}

module.exports = { currentRow, currentYearNumber, yearOrCurrent, destination, levelsFor };
