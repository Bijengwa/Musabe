// Official curriculum facts that stay in code, and the defaults the Academic Master may change.
// Sources and the places they disagree are written in docs/curriculum.md.
const { levelsFor } = require('./levels');

const TEACHING_WEEKS = 35;

// Table 6 of the primary curriculum (Std III–VI). Science is 5 here. The Science syllabus says
// 7 (III–IV) and 6 (V–VI); that disagreement is a note, not a second hard-coded number.
const SCIENCE_PERIODS_NOTE = 'The primary curriculum (Table 6) gives Science 5 periods a week. The Science syllabus says 7 for Standard III–IV and 6 for Standard V–VI. The default is 5 until TIE corrects it. The Academic Master can change the number.';
const LANGUAGE_SSNA_NOTE = 'NECTA’s 2024 guide lists seven SSNA subjects (six compulsory plus one language) and grades the best six. The 2027 SSNA papers are not published yet, so whether the language must be sat is a school setting. Default: it counts.';
const DIVISION_ZERO_NOTE = 'The new NECTA guide lists Divisions I–IV only. Division 0 (34–35 points) is kept for the 2027 Form Four class, which still sits the old exam. The Academic Master can switch it off.';
const TERMS_2027_NOTE = 'Verify against the Ministry circular. Loaded from education sites quoting the 2027 calendar: Term 1 is 11 Jan–8 Jun and Term 2 is 12 Jul–3 Dec. The official PDF on moe.go.tz was not opened. The Head can edit the dates.';
const OLD_F4_NOTE = 'The seven core Form Four subjects follow the old CSEE pattern in the 2015 examinations regulations. The list was not confirmed on a NECTA page. The Academic Master can switch a subject off or add one.';
const HISTORY_42_NOTE = 'The TIE table for Standard VI, specific competence 4.2, leaves the period cell blank. The number is not filled in here.';
const FRENCH_P6_NOTE = 'The Standard VI French table has specific competences 1.1, 1.2, 2.1, 2.2 and 3.3. Competences 3.1 and 3.2 are in the programme contents and in earlier standards, not in the Standard VI teaching table.';

const PRIMARY_PERIODS = {
  P3: { KISW: 5, ENG: 7, MATHS: 6, SCIE: 5, GEO: 4, HIST: 5, 'A&S': 4, RE: 1, FRENCH: 2, ARABIC: 2, CHINESE: 2, LIB: 1 },
  P4: { KISW: 5, ENG: 7, MATHS: 6, SCIE: 5, GEO: 4, HIST: 5, 'A&S': 4, RE: 1, FRENCH: 2, ARABIC: 2, CHINESE: 2, LIB: 1 },
  P5: { KISW: 5, ENG: 6, MATHS: 6, SCIE: 5, GEO: 4, HIST: 5, 'A&S': 5, RE: 1, FRENCH: 2, ARABIC: 2, CHINESE: 2, LIB: 1 },
  P6: { KISW: 5, ENG: 6, MATHS: 6, SCIE: 5, GEO: 4, HIST: 5, 'A&S': 5, RE: 1, FRENCH: 2, ARABIC: 2, CHINESE: 2, LIB: 1 },
};

// Secondary curriculum Tables 6 and 7. The first number is Form I–II, the second is Form III–IV.
const SECONDARY_PERIODS = {
  MATHS: [5, 5], KISW: [4, 4], ENG: [5, 5], BST: [2, 4], GEO: [3, 4], HTM: [2, 2],
  PHY: [3, 4], CHEM: [3, 4], BIO: [3, 4], AGR: [5, 5], COMP: [2, 2], FOOD: [5, 5], TEXT: [5, 5],
  SPORT: [4, 4], ART: [2, 2], THEATRE: [2, 2], MUSIC: [2, 2], FRENCH: [2, 2], ARABIC: [2, 2], CHINESE: [2, 2],
  BK: [2, 2], IRE: [2, 2], HIST: [2, 3], BOOK: [2, 4], ADDMATH: [null, 4], LIT: [null, 2], FASIHI: [null, 2],
};

const TERMS_2027 = [
  { term: 1, opensOn: '2027-01-11', closesOn: '2027-06-08', breakFrom: '2027-03-25', breakTo: '2027-04-05', studyDays: 95 },
  { term: 2, opensOn: '2027-07-12', closesOn: '2027-12-03', breakFrom: '2027-09-10', breakTo: '2027-09-20', studyDays: 99 },
];

const CA_WEIGHTS = [
  { component: 'ssna', weight: 5, note: 'SSNA counts 5% of the new Form IV continuous assessment, for subjects that started in Standard III.' },
  { component: 'ftna', weight: 6, note: 'Form Two national assessment.' },
  { component: 'f3_annual', weight: 5, note: 'Form Three annual examination.' },
  { component: 'project', weight: 7, note: 'Project.' },
  { component: 'f4_mock', weight: 7, note: 'Form Four mock. These five parts are the 30% continuous assessment; the national exam is 70%.' },
];

function isPrimarySchool(code) {
  return code !== 'boys' && code !== 'girls';
}

function periodsFor(level, short) {
  if (PRIMARY_PERIODS[level] && PRIMARY_PERIODS[level][short] != null) return PRIMARY_PERIODS[level][short];
  const sec = SECONDARY_PERIODS[short];
  if (!sec) return null;
  if (level === 'F1' || level === 'F2') return sec[0];
  if (level === 'F3' || level === 'F4') return sec[1];
  return null;
}

function periodsNote(level, short) {
  if (short === 'SCIE' && PRIMARY_PERIODS[level]) return SCIENCE_PERIODS_NOTE;
  return null;
}

function levelsForYear(code, year) {
  const list = levelsFor(code);
  if (isPrimarySchool(code) && Number(year) >= 2028) return list.filter((l) => l.key !== 'P7');
  return list;
}

// Last class of a year. This is not the end of the level list: in 2027 Standard Six graduates
// even when a Standard Seven class still exists.
function terminalOf(code, year, level) {
  const y = Number(year);
  if (!Number.isInteger(y) || !isPrimarySchool(code)) return null;
  if (level === 'P6' && y >= 2027) {
    return { level, reason: 'SSNA. Standard Six finishes primary from 2027 and does not move up to Standard Seven.' };
  }
  if (level === 'P7' && y <= 2027) return { level, reason: 'PSLE. 2027 is the last Standard Seven.' };
  if (level === 'P7' && y >= 2028) return { level, reason: 'Standard Seven is not part of the school from 2028.' };
  return null;
}

function closeNotes(code, year) {
  const y = Number(year);
  if (!isPrimarySchool(code)) return [];
  if (y === 2027) {
    return [
      'Closing 2027 graduates both Standard Six (SSNA) and Standard Seven (the last PSLE). Both groups go to Form One in 2028. Standard Six is not promoted to Standard Seven.',
      'From 2028 the school does not open a Standard Seven class. Standard Six is the last primary class.',
    ];
  }
  if (y >= 2028) return ['Standard Six is the last primary class. There is no Standard Seven.'];
  return [];
}

function primaryBand(score) {
  const n = Number(score);
  if (!Number.isFinite(n) || n < 0 || n > 50) return null;
  if (n >= 41) return 'A';
  if (n >= 31) return 'B';
  if (n >= 21) return 'C';
  if (n >= 11) return 'D';
  return 'E';
}

function ssnaBand(total) {
  const n = Number(total);
  if (!Number.isFinite(n) || n < 0 || n > 300) return null;
  if (n >= 241) return 'A';
  if (n >= 181) return 'B';
  if (n >= 121) return 'C';
  if (n >= 61) return 'D';
  return 'E';
}

function secondaryPoint(score) {
  const n = Number(score);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  if (n >= 75) return { grade: 'A', points: 1 };
  if (n >= 65) return { grade: 'B', points: 2 };
  if (n >= 45) return { grade: 'C', points: 3 };
  if (n >= 30) return { grade: 'D', points: 4 };
  return { grade: 'F', points: 5 };
}

function divisionOf(points, { divisionZero = true } = {}) {
  const n = Number(points);
  if (!Number.isFinite(n)) return null;
  if (n >= 7 && n <= 17) return 'I';
  if (n >= 18 && n <= 21) return 'II';
  if (n >= 22 && n <= 25) return 'III';
  if (n >= 26 && n <= 33) return 'IV';
  if (divisionZero && n >= 34 && n <= 35) return '0';
  return null;
}

// subjects: [{ code, score }] scores out of 50. Geography and Arts combine into one paper.
// The language is included only when languageCounts is true and the pupil has that language.
function ssnaResult(subjects, { languageCounts = true, language = null } = {}) {
  const by = Object.fromEntries(subjects.map((s) => [s.code, Number(s.score)]));
  const geo = by.GEO;
  const arts = by['A&S'];
  const combined = [geo, arts].filter((n) => Number.isFinite(n));
  const papers = [];
  for (const code of ['KISW', 'ENG', 'MATHS', 'SCIE', 'HIST']) if (Number.isFinite(by[code])) papers.push({ code, score: by[code] });
  if (combined.length) papers.push({ code: 'GEO+A&S', score: combined.reduce((a, n) => a + n, 0) / combined.length });
  if (languageCounts && language && Number.isFinite(by[language])) papers.push({ code: language, score: by[language] });
  const ranked = [...papers].sort((a, b) => b.score - a.score);
  const best = ranked.slice(0, 6);
  const total = best.reduce((a, s) => a + s.score, 0);
  return { papers: papers.length, best: best.map((s) => s.code), total, grade: ssnaBand(total) };
}

function bestSeven(scores, opts) {
  const rows = scores.map((s) => ({ ...s, ...secondaryPoint(s.score) })).filter((s) => s.points);
  const best = [...rows].sort((a, b) => a.points - b.points).slice(0, 7);
  const points = best.reduce((a, s) => a + s.points, 0);
  return { best: best.map((s) => s.code), points, division: best.length === 7 ? divisionOf(points, opts) : null };
}

function cardTotals(subjects) {
  const counted = subjects.filter((s) => s.counted !== false);
  const total = counted.reduce((a, s) => a + Number(s.total || 0), 0);
  const average = counted.length ? counted.reduce((a, s) => a + Number(s.percent || 0), 0) / counted.length : 0;
  return { total, average, counted: counted.length };
}

function allocationWarnings(cells, subjects) {
  const want = new Map(subjects.filter((s) => s.periodsPerWeek).map((s) => [s.id, s]));
  const seen = new Map();
  for (const c of cells) {
    if (!c.subjectId) continue;
    const key = `${c.classId}:${c.subjectId}`;
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  const out = [];
  const classes = new Set(cells.map((c) => c.classId));
  for (const classId of classes) {
    for (const [id, sub] of want) {
      const n = seen.get(`${classId}:${id}`) || 0;
      if (n !== sub.periodsPerWeek) out.push({ classId, subjectId: id, name: sub.name, wanted: sub.periodsPerWeek, placed: n });
    }
  }
  return out;
}

const GRADING_PRESETS = [
  { code: 'primary-50', name: 'Primary A–E (out of 50)', kind: 'primary', note: 'SFNA, SSNA and the school primary report. A 41–50, B 31–40, C 21–30, D 11–20, E 0–10.',
    bands: [['A', 41, 50], ['B', 31, 40], ['C', 21, 30], ['D', 11, 20], ['E', 0, 10]] },
  { code: 'ssna-300', name: 'SSNA best 6 of 7 (out of 300)', kind: 'ssna', note: 'Best six papers, each out of 50, total out of 300. Geography and Arts and Sports are one paper. A 241–300, B 181–240, C 121–180, D 61–120, E 0–60.',
    bands: [['A', 241, 300], ['B', 181, 240], ['C', 121, 180], ['D', 61, 120], ['E', 0, 60]] },
  { code: 'psle-50', name: 'PSLE (old Standard Seven, out of 50)', kind: 'psle', note: 'Six subjects, each out of 50, same A–E bands. 2027 is the last sitting. Some CIRA reports label the bottom band F.',
    bands: [['A', 41, 50], ['B', 31, 40], ['C', 21, 30], ['D', 11, 20], ['E', 0, 10]] },
  { code: 'csee', name: 'Form II and Form IV (A–F, best 7)', kind: 'secondary', note: 'A 75–100 is 1 point, B 65–74 is 2, C 45–64 is 3, D 30–44 is 4, F 0–29 is 5. Best seven: Division I 7–17, II 18–21, III 22–25, IV 26–33.',
    bands: [['A', 75, 100, 1], ['B', 65, 74, 2], ['C', 45, 64, 3], ['D', 30, 44, 4], ['F', 0, 29, 5]] },
  { code: 'vocational', name: 'Vocational subject (A–F)', kind: 'vocational', note: 'A 90–100, B 80–89, C 70–79, D 60–69, F 0–59.',
    bands: [['A', 90, 100], ['B', 80, 89], ['C', 70, 79], ['D', 60, 69], ['F', 0, 59]] },
];

module.exports = {
  TEACHING_WEEKS, SCIENCE_PERIODS_NOTE, LANGUAGE_SSNA_NOTE, DIVISION_ZERO_NOTE, TERMS_2027_NOTE, OLD_F4_NOTE,
  HISTORY_42_NOTE, FRENCH_P6_NOTE, TERMS_2027, CA_WEIGHTS, PRIMARY_PERIODS, SECONDARY_PERIODS, GRADING_PRESETS,
  periodsFor, periodsNote, levelsForYear, terminalOf, closeNotes, primaryBand, ssnaBand, secondaryPoint, divisionOf,
  ssnaResult, bestSeven, cardTotals, allocationWarnings, isPrimarySchool,
};
