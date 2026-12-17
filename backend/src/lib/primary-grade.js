// Primary grading (2026-12-09): the lowest mark (%) of grades A, B, C and D of each school; below D is E.
// Starts as A 75, B 65, C 50, D 40 (the scale the system always used). The Academic Master or the Head Master can
// change it (for example to the NECTA PSLE bands A 81, B 61, C 41, D 21). Marks typed after a change use the new scale;
// report cards made before keep their grades until they are made again.
const db = require('../db');

const DEFAULT = Object.freeze({ A: 75, B: 65, C: 50, D: 40 });
const LETTERS = ['A', 'B', 'C', 'D'];

function gradeWith(pct, mins = DEFAULT) {
  const n = Number(pct);
  for (const l of LETTERS) if (n >= mins[l]) return l;
  return 'E';
}

function check(body) {
  const out = {};
  for (const l of LETTERS) {
    const v = Number(body?.[l]);
    if (!Number.isFinite(v) || v < 1 || v > 100 || Math.round(v * 100) !== v * 100) throw new Error(`Grade ${l}: a mark from 1 to 100.`);
    out[l] = v;
  }
  if (!(out.A > out.B && out.B > out.C && out.C > out.D)) throw new Error('Each grade must start higher than the next one (A above B above C above D).');
  return out;
}

async function minsOf(schoolId, trx = db) {
  const r = await trx('primary_grade_scales').where({ school_id: schoolId }).first('mins');
  return r ? { ...DEFAULT, ...r.mins } : { ...DEFAULT };
}

module.exports = { DEFAULT, LETTERS, gradeWith, check, minsOf };
