// School calendar in Excel (2026-12-03).
// One workbook, three sheets the school fills in: Terms, Holidays, Program. Download it, fill it, upload it.
//   Terms     Year | Term | Opens | Closes | Short break from | Short break to | Study days
//   Holidays  Holiday | First day | Last day | Classes that stay (like P4, P5, P6, P7)
//   Program   Holiday | Day | From | To | Activity | Class | Place        (the June program, day by day)
// This file only builds and reads the workbook. The checks against the school's classes and the saving are in routes/calendar.js.
const { HttpError } = require('./util');

const GREEN = 'FF16794A';
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

// The national calendar of the Ministry of Education, 2027 (two terms, 194 study days).
const NATIONAL = {
  2027: {
    terms: [
      { year: 2027, term: 1, opens: '2027-01-11', closes: '2027-06-08', breakFrom: '2027-03-25', breakTo: '2027-04-05', studyDays: 95 },
      { year: 2027, term: 2, opens: '2027-07-12', closes: '2027-12-03', breakFrom: '2027-09-10', breakTo: '2027-09-20', studyDays: 99 },
    ],
    // The long holiday: the day after Term I closes to the day before Term II opens.
    holidays: [{ name: 'June holiday', from: '2027-06-09', to: '2027-07-11', levels: 'P4, P5, P6, P7' }],
  },
};

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const real = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
const asDate = (s) => new Date(`${s}T00:00:00.000Z`);

// Anything a person may type or Excel may store for a day -> 'YYYY-MM-DD', '' when empty, null when it cannot be read.
function readDay(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'object' && !(v instanceof Date)) v = v.result ?? v.text ?? '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === 'number') { // Excel serial number of a day
    const t = new Date(Math.round((v - 25569) * 86400000));
    return Number.isNaN(t.getTime()) ? null : t.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  if (!s) return '';
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) return real(+m[1], +m[2], +m[3]) ? iso(+m[1], +m[2], +m[3]) : null;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);           // day/month/year, as written in Tanzania
  if (m) return real(+m[3], +m[2], +m[1]) ? iso(+m[3], +m[2], +m[1]) : null;
  m = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})\.?,?[\s-]+(\d{4})$/.exec(s); // 11 Jan 2027
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) { const mo = MONTHS[m[2].slice(0, 3).toLowerCase()]; return real(+m[3], mo, +m[1]) ? iso(+m[3], mo, +m[1]) : null; }
  return null;
}

// A time of day -> 'HH:MM', '' when empty, null when it cannot be read.
function readTime(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'object' && !(v instanceof Date)) v = v.result ?? v.text ?? '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
  if (typeof v === 'number') { if (v < 0 || v >= 1) return null; const mins = Math.round(v * 1440); return `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`; }
  const m = /^(\d{1,2})\s*[:.hH]\s*(\d{2})$/.exec(String(v).trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return `${pad(+m[1])}:${m[2]}`;
}

const readText = (v, max) => {
  if (v == null) return '';
  if (typeof v === 'object' && !(v instanceof Date)) v = v.result ?? v.text ?? (v.richText ? v.richText.map((t) => t.text).join('') : '');
  return String(v instanceof Date ? v.toISOString().slice(0, 10) : v).trim().replace(/\s+/g, ' ').slice(0, max);
};

const readTerm = (v) => { const s = readText(v, 20).toLowerCase().replace(/^term\s*/, ''); if (s === '1' || s === 'i') return 1; if (s === '2' || s === 'ii') return 2; return 0; };

// ---------------------------------------------------------------- build
// existing = { terms: [{ year, term, opens, closes, breakFrom, breakTo, studyDays }], holidays: [{ name, from, to, levels }], items: [{ holiday, day, start, end, activity, className, place }] }
// When the school has nothing saved for the year and the national calendar is known, that fills the file.
function buildTemplate(ExcelJS, year, existing = {}) {
  const nat = NATIONAL[year];
  const terms = existing.terms?.length ? existing.terms : (nat?.terms || []);
  const holidays = existing.holidays?.length ? existing.holidays : (nat?.holidays || []);
  const items = existing.items || [];

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Musabe Schools System';
  wb.created = new Date();

  const sheet = (name, columns, rows, hint) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    const head = ws.addRow(columns.map((c) => c.header));
    head.height = 22;
    head.eachCell((cell) => { cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREEN } }; cell.alignment = { vertical: 'middle', wrapText: true }; });
    columns.forEach((c, i) => { const col = ws.getColumn(i + 1); col.width = c.width; if (c.kind === 'date') col.numFmt = 'dd mmm yyyy'; if (c.kind === 'text') col.numFmt = '@'; });
    rows.forEach((r) => ws.addRow(r));
    // Empty, ready rows: the formats stay when the person types.
    return ws;
  };

  const wsT = sheet('Terms', [
    { header: 'Year', width: 8 }, { header: 'Term', width: 8 }, { header: 'Opens', width: 16, kind: 'date' }, { header: 'Closes', width: 16, kind: 'date' },
    { header: 'Short break from', width: 18, kind: 'date' }, { header: 'Short break to', width: 18, kind: 'date' }, { header: 'Study days', width: 12 },
  ], terms.map((t) => [t.year, t.term, t.opens ? asDate(t.opens) : null, t.closes ? asDate(t.closes) : null, t.breakFrom ? asDate(t.breakFrom) : null, t.breakTo ? asDate(t.breakTo) : null, t.studyDays ?? null]));
  for (let r = 2; r <= 5; r++) wsT.getCell(`B${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"1,2"'], showErrorMessage: true, errorTitle: 'Term', error: 'There are two terms a year: 1 or 2.' };

  const wsH = sheet('Holidays', [
    { header: 'Holiday', width: 26 }, { header: 'First day', width: 16, kind: 'date' }, { header: 'Last day', width: 16, kind: 'date' }, { header: 'Classes that stay (like P4, P5, P6, P7)', width: 40 },
  ], holidays.map((h) => [h.name, h.from ? asDate(h.from) : null, h.to ? asDate(h.to) : null, h.levels || '']));

  const wsP = sheet('Program', [
    { header: 'Holiday', width: 26 }, { header: 'Day', width: 16, kind: 'date' }, { header: 'From', width: 10, kind: 'text' }, { header: 'To', width: 10, kind: 'text' },
    { header: 'Activity', width: 44 }, { header: 'Class (blank = all who stay)', width: 26 }, { header: 'Place', width: 22 },
  ], items.map((i) => [i.holiday, asDate(i.day), i.start, i.end, i.activity, i.className || '', i.place || '']));
  for (let r = 2; r <= 400; r++) wsP.getCell(`A${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['Holidays!$A$2:$A$20'], showErrorMessage: false };
  void wsH;

  const ex = wb.addWorksheet('Example');
  ex.getColumn(1).width = 110;
  ex.addRow(['Example of the Program sheet (this sheet is not read when you upload)']).font = { bold: true, size: 13 };
  [
    'Holiday        | Day          | From  | To    | Activity                 | Class        | Place',
    'June holiday   | 14 Jun 2027  | 08:00 | 10:00 | Mathematics revision     | P7 Blue      | Classroom 7',
    'June holiday   | 14 Jun 2027  | 10:30 | 12:00 | Prayers and devotion     | (blank)      | Chapel',
    'June holiday   | 15 Jun 2027  | 16:00 | 17:30 | Sports                   | (blank)      | Field',
  ].forEach((t) => { const r = ex.addRow([t]); r.font = { name: 'Consolas' }; });

  const help = wb.addWorksheet('How to fill');
  help.getColumn(1).width = 110;
  help.addRow(['How to fill this file']).font = { bold: true, size: 13 };
  [
    '1. Terms: one row for each term. Year, Term (1 or 2), the day it opens, the day it closes. The short break and study days are optional.',
    '2. Holidays: one row for each holiday. Write the first and the last day. In the last column write the classes that stay at school, like P4, P5, P6, P7. Leave it empty if nobody stays.',
    '3. Program: one row for each activity of a holiday. Holiday must be written the same as in the Holidays sheet. Day must be inside the holiday. From and To are times like 08:00 and 10:00.',
    '4. Class: leave it empty when the activity is for all who stay. Or write the class with its stream, like P7 Blue.',
    '5. Days can be typed as 11/01/2027 (day / month / year) or 11 Jan 2027, or picked as an Excel date.',
    '6. Save the file as Excel (.xlsx). In the system: School calendar → Import Excel. The system first shows what it understood, and any mistake with its row. Nothing is saved until you press Save.',
    '7. After saving, the Head Master looks at the program and presses Publish.',
    'Uploading the file again changes the same terms and holidays (it does not make copies). The activities of a holiday in the Program sheet replace the ones saved before, as long as the program is not published.',
  ].forEach((t) => { help.addRow([t]).alignment = { wrapText: true, vertical: 'top' }; });

  return wb;
}

// ---------------------------------------------------------------- read
// Returns { terms, holidays, items, errors } where errors = [{ sheet, row, message }]. Nothing here touches the database.
async function readCalendar(ExcelJS, buffer, checkXlsx) {
  checkXlsx(buffer);
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { throw new HttpError(400, 'This is not an Excel file (.xlsx). In Excel, use File → Save As → Excel Workbook.'); }
  const byName = (n) => wb.worksheets.find((w) => w.name.trim().toLowerCase() === n);
  const wsT = byName('terms'), wsH = byName('holidays'), wsP = byName('program');
  if (!wsT && !wsH && !wsP) throw new HttpError(400, 'This file has no Terms, Holidays or Program sheet. Download the template from the School calendar page and fill it in.');
  const errors = [];
  const bad = (sheet, row, message) => errors.push({ sheet, row, message });

  // The header row is the first of the top 5 rows that holds the wanted heading; columns are found by their heading.
  const grid = (ws, needs) => {
    if (!ws) return [];
    let head = 0; let cols = {};
    for (let r = 1; r <= Math.min(5, ws.rowCount) && !head; r++) {
      const found = {};
      ws.getRow(r).eachCell((cell, c) => { const t = readText(cell.value, 80).toLowerCase(); for (const [k, re] of Object.entries(needs)) if (found[k] == null && re.test(t)) found[k] = c; });
      if (Object.keys(needs).filter((k) => found[k] != null).length >= 2) { head = r; cols = found; }
    }
    if (!head) { bad(ws.name, 1, `The heading row of the ${ws.name} sheet was not found. Download the template again.`); return []; }
    const rows = [];
    for (let r = head + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r); const o = { row: r };
      let any = false;
      for (const [k, c] of Object.entries(cols)) { o[k] = row.getCell(c).value; if (o[k] != null && o[k] !== '' && readText(o[k], 5)) any = true; }
      if (any) rows.push(o);
    }
    return rows;
  };

  const terms = [];
  for (const r of grid(wsT, { year: /^year$/, term: /^term$/, opens: /^opens/, closes: /^closes/, breakFrom: /break from/, breakTo: /break to/, studyDays: /study days/ })) {
    const year = Number(readText(r.year, 6)); const term = readTerm(r.term);
    const opens = readDay(r.opens), closes = readDay(r.closes), breakFrom = readDay(r.breakFrom), breakTo = readDay(r.breakTo);
    const sd = readText(r.studyDays, 6); const studyDays = sd === '' ? null : Number(sd);
    if (!Number.isInteger(year) || year < 2020 || year > 2100) { bad('Terms', r.row, 'Write the year, like 2027.'); continue; }
    if (!term) { bad('Terms', r.row, 'Term must be 1 or 2.'); continue; }
    if (!opens || !closes) { bad('Terms', r.row, `Term ${term}: write the day it opens and the day it closes (like 11/01/2027).`); continue; }
    if (breakFrom === null || breakTo === null) { bad('Terms', r.row, 'The short break days cannot be read. Use day/month/year, like 25/03/2027.'); continue; }
    if (studyDays != null && (!Number.isInteger(studyDays) || studyDays < 1 || studyDays > 300)) { bad('Terms', r.row, 'Study days must be a whole number from 1 to 300.'); continue; }
    terms.push({ row: r.row, year, term, opens, closes, breakFrom: breakFrom || '', breakTo: breakTo || '', studyDays });
  }
  for (const t of terms) {
    if (t.closes <= t.opens) bad('Terms', t.row, `Term ${t.term}: it must close after it opens.`);
    if (!!t.breakFrom !== !!t.breakTo) bad('Terms', t.row, `Term ${t.term}: write both days of the short break, or none.`);
    else if (t.breakFrom && (t.breakTo < t.breakFrom || t.breakFrom < t.opens || t.breakTo > t.closes)) bad('Terms', t.row, `Term ${t.term}: the short break must be inside the term, first day before the last.`);
  }
  for (let i = 0; i < terms.length; i++) {
    for (let j = i + 1; j < terms.length; j++) {
      const a = terms[i], b = terms[j];
      if (a.year === b.year && a.term === b.term) bad('Terms', b.row, `Term ${b.term} of ${b.year} is written twice (rows ${a.row} and ${b.row}).`);
      else if (a.year === b.year && a.opens <= b.closes && a.closes >= b.opens) bad('Terms', b.row, `Term ${b.term} overlaps term ${a.term}.`);
    }
  }

  const holidays = [];
  for (const r of grid(wsH, { name: /^holiday/, from: /first day|^from/, to: /last day|^to$/, levels: /classes/ })) {
    const name = readText(r.name, 80); const from = readDay(r.from), to = readDay(r.to);
    if (name.length < 3) { bad('Holidays', r.row, 'Write the name of the holiday, like "June holiday".'); continue; }
    if (!from || !to) { bad('Holidays', r.row, `${name}: write the first and the last day (like 09/06/2027).`); continue; }
    if (to < from) { bad('Holidays', r.row, `${name}: the last day is before the first day.`); continue; }
    const levels = [...new Set(readText(r.levels, 200).toUpperCase().split(/[,;/\s]+/).filter(Boolean))];
    holidays.push({ row: r.row, name, from, to, levels });
  }
  for (let i = 0; i < holidays.length; i++) for (let j = i + 1; j < holidays.length; j++) {
    if (holidays[i].name.toLowerCase() === holidays[j].name.toLowerCase()) bad('Holidays', holidays[j].row, `"${holidays[j].name}" is written twice (rows ${holidays[i].row} and ${holidays[j].row}).`);
    else if (holidays[i].from === holidays[j].from) bad('Holidays', holidays[j].row, 'Two holidays start on the same day.');
  }

  const items = [];
  for (const r of grid(wsP, { holiday: /^holiday/, day: /^day/, start: /^from/, end: /^to$/, activity: /^activity/, className: /^class/, place: /^place/ })) {
    const holiday = readText(r.holiday, 80); const day = readDay(r.day); const start = readTime(r.start), end = readTime(r.end); const activity = readText(r.activity, 160);
    if (!holiday) { bad('Program', r.row, 'Write the holiday this activity belongs to.'); continue; }
    if (!day) { bad('Program', r.row, 'Write the day of the activity (like 14/06/2027).'); continue; }
    if (!start || !end) { bad('Program', r.row, 'Write the start and end time like 08:00 and 10:00.'); continue; }
    if (end <= start) { bad('Program', r.row, 'The end time must be after the start time.'); continue; }
    if (activity.length < 3) { bad('Program', r.row, 'Write the activity.'); continue; }
    items.push({ row: r.row, holiday, day, start, end, activity, className: readText(r.className, 40), place: readText(r.place, 80) });
  }
  return { terms, holidays, items, errors };
}

module.exports = { NATIONAL, buildTemplate, readCalendar, readDay, readTime };
