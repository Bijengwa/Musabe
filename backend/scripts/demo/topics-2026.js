// TEST DATA ONLY (2026-12-08). The 2026 test-year exams were marked as one "Whole paper" out of 100, so no pupil had
// topic results. This splits each 2026 school exam (not the weekly tests) into 4 questions with a topic each, and shares
// every pupil's saved total between them. Totals, percentages, grades, positions and report cards do not change.
// Released papers are locked on the website, so this writes to the database. Take a backup first.
// Run in backend/:  FILL_DB=<database name in .env> node scripts/demo/topics-2026.js
require('dotenv').config({ quiet: true });
const db = require('../../src/db');
const { topicsFor } = require('../../src/routes/class-subjects');

const YEAR = 2026;
const LISTS = {
  mathematics: ['Numbers and operations', 'Algebra', 'Geometry', 'Statistics'],
  'basic mathematics': ['Algebra', 'Geometry', 'Trigonometry', 'Statistics and probability'],
  arithmetic: ['Counting', 'Addition', 'Subtraction', 'Shapes'],
  'numeracy skills': ['Counting', 'Addition', 'Subtraction', 'Shapes'],
  biology: ['Cells and living things', 'Nutrition', 'Reproduction', 'Ecology'],
  chemistry: ['Matter and atoms', 'Chemical equations', 'Acids, bases and salts', 'Organic chemistry'],
  physics: ['Measurement', 'Forces and motion', 'Electricity', 'Light and waves'],
  civics: ['Citizenship', 'Government', 'Human rights', 'Economic activities'],
  geography: ['Map reading', 'Weather and climate', 'Soil and agriculture', 'Population'],
  history: ['Early societies', 'Trade and contacts', 'Colonialism', 'Independence'],
  english: ['Comprehension', 'Grammar', 'Vocabulary', 'Composition'],
  'english language': ['Comprehension', 'Grammar', 'Literature', 'Composition'],
  kiswahili: ['Ufahamu', 'Sarufi', 'Fasihi', 'Uandishi wa insha'],
  ict: ['Computer parts', 'Software', 'Internet', 'Data and spreadsheets'],
  'computer science': ['Hardware', 'Software', 'Networks', 'Programming'],
  commerce: ['Trade', 'Money and banking', 'Transport', 'Insurance'],
  'book-keeping': ['Double entry', 'Cash book', 'Trial balance', 'Final accounts'],
  reading: ['Letters and sounds', 'Words', 'Sentences', 'Understanding a story'],
  writing: ['Letter shapes', 'Spelling', 'Words', 'Sentences'],
};
const GENERAL = ['Key facts', 'Understanding', 'Application', 'Problem solving'];
const listFor = (name) => {
  const n = name.toLowerCase().replace(/^kusoma$|reading skills/, 'reading').replace(/^kuandika.*$/, 'writing');
  return LISTS[n] || GENERAL;
};

// A steady number from -1 to 1 for a pupil, subject and topic, so the same topic stays weak from exam to exam.
const seeded = (a, b, c) => { let h = 2166136261; for (const ch of `${a}|${b}|${c}`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return ((h >>> 0) % 2001) / 1000 - 1; };

// Four marks out of 25 that add up to exactly the saved total.
function split(total, weights) {
  const cents = Math.round(total * 100);
  const base = cents / 4;
  const spread = Math.min(base, 2500 - base);
  const mean = weights.reduce((a, b) => a + b, 0) / 4;
  const parts = weights.map((w) => Math.round(base + ((w - mean) / 2) * spread * 0.9));
  let rest = cents - parts.reduce((a, b) => a + b, 0);
  for (let i = 0; rest !== 0; i = (i + 1) % 4) {
    const step = Math.sign(rest);
    if (parts[i] + step >= 0 && parts[i] + step <= 2500) { parts[i] += step; rest -= step; }
  }
  return parts.map((p) => p / 100);
}

async function main() {
  const name = db.client.config.connection.database || String(db.client.config.connection.connectionString || '').split('/').pop();
  if (!process.env.FILL_DB || process.env.FILL_DB !== name) throw new Error(`Set FILL_DB to the database name (${name}) to write test data there.`);
  const papers = await db('academic_exam_papers as p').join('classes as c', 'c.id', 'p.class_id').join('academic_subjects as s', 's.id', 'p.subject_id')
    .join('exam_sets as e', 'e.id', 'p.exam_set_id').whereNull('e.weekly_plan_id').where({ 'p.year': YEAR, 'p.total_marks': 100 })
    .select('p.id', 'c.level', 's.id as subject_id', 's.name as subject', 's.syllabus_ref', 's.syllabus_parts');
  let done = 0; let marks = 0;
  const topicsBy = new Map();
  for (const p of papers) {
    const qs = await db('academic_exam_questions').where({ paper_id: p.id });
    if (qs.length !== 1 || qs[0].name !== 'Whole paper') continue;
    const key = `${p.subject_id}|${p.level}`;
    if (!topicsBy.has(key)) {
      const syllabus = (await topicsFor(p, p.level)).topics.map((t) => String(t.text || t.main_text || '').trim().slice(0, 160)).filter(Boolean);
      const own = [...new Set(syllabus)].slice(0, 4);
      topicsBy.set(key, own.length === 4 ? own : listFor(p.subject));
    }
    const topics = topicsBy.get(key);
    const rows = await db('academic_exam_marks').where({ paper_id: p.id }).select('id', 'student_id', 'total', 'absent');
    const values = rows.map((m) => {
      const parts = m.absent ? [null, null, null, null] : split(Number(m.total), topics.map((t) => seeded(m.student_id, p.subject_id, t)));
      return [m.id, JSON.stringify({ 1: parts[0], 2: parts[1], 3: parts[2], 4: parts[3] })];
    });
    await db.transaction(async (trx) => {
      await trx('academic_exam_questions').where({ paper_id: p.id }).del();
      await trx('academic_exam_questions').insert(topics.map((topic, i) => ({ paper_id: p.id, sn: i + 1, name: `Question ${i + 1}`, max_marks: 25, topic })));
      if (values.length) {
        await trx.raw(`update academic_exam_marks as m set question_marks = v.q::jsonb from (values ${values.map(() => '(?::int, ?::text)').join(',')}) as v(id, q) where m.id = v.id`, values.flat());
      }
    });
    done += 1; marks += rows.length;
    if (done % 100 === 0) console.log(`   ${done} papers`);
  }
  console.log(`Topics written on ${done} papers (${marks} marks).`);
}

main().then(() => db.destroy()).catch(async (e) => { console.error(e.message); await db.destroy(); process.exit(1); });
