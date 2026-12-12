// The events of a school calendar in Excel (2026-12-07): the template a school fills in, and reading it back.
// One sheet, one event per row. There is no ID column: the system numbers events itself.
// Reading only turns cells into text a person can correct on the preview page; the checks are in checkRow.
const { HttpError } = require('./util');
const { readDay, readTime } = require('./calendar-excel');

const COLUMNS = [
  ['title', 'Event Title', 36], ['category', 'Category', 26], ['startsOn', 'Start Date', 13], ['endsOn', 'End Date', 13], ['startTime', 'Start Time', 11],
  ['endTime', 'End Time', 11], ['audience', 'Target Audience', 26], ['place', 'Venue', 20], ['note', 'Description', 44], ['term', 'Term (optional)', 15],
];
const MAX_ROWS = 500;

// The categories of the file -> how they are kept in the database. `also` catches other ways of writing them.
const CATEGORIES = [
  ['Academic / Terms', 'study', /^(academic( \/ terms| event| calendar)?|terms?|study)$/],
  ['Examinations / Sets', 'academic', /^(exam(ination)?s?( \/ sets?)?|sets?|tests?|mock)$/],
  ["Parents' Events", 'parents', /^parents?'?( events?)?$/],
  ['School Activities', 'activity', /^(school )?activit(y|ies)$/],
  ['Ceremonies / Graduation', 'ceremony', /^(ceremon(y|ies)( \/ graduation)?|graduation)$/],
  ['Holidays / Breaks', 'holiday', /^(holidays?( \/ breaks?)?|breaks?|public holidays?)$/],
  ['Staff Events', 'staff', /^staff( events?| activity)?$/],
  ['Admissions', 'admission', /^admissions?$/],
  ['Other', 'other', /^other$/],
];
const KEYS = ['term', 'study', 'academic', 'parents', 'activity', 'sports', 'trip', 'worship', 'ceremony', 'staff', 'admission', 'holiday', 'other'];
const AUDIENCE = [['parents', /^(parents?|guardians?)$/], ['students', /^(students?|pupils?|learners?)$/], ['teachers', /^teachers?$/], ['staff', /^((other|non-teaching) )?staff$/]];

const clean = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const categoryKey = (v) => {
  const s = clean(v, 60).toLowerCase().replace(/’/g, "'");
  const found = CATEGORIES.find(([label, , re]) => label.toLowerCase() === s || re.test(s));
  return found ? found[1] : KEYS.includes(s) ? s : null;
};
// What a person typed in the file goes through categoryKey; a row from the preview already holds a key, which must stay
// as it is ("academic" is the key of Examinations / Sets, but typed in a file it means Academic / Terms).
const keyOrTyped = (v) => (KEYS.includes(v) ? v : categoryKey(v));
// "Parents, Students" -> ['parents','students']; empty or "Everyone" -> [] (everyone). null when a word is not known.
function audienceList(v) {
  const words = (Array.isArray(v) ? v : String(v ?? '').split(/[,;/&]|\band\b/i)).map((w) => String(w).trim().toLowerCase()).filter(Boolean);
  if (words.some((w) => /^(everyone|all)$/.test(w))) return [];
  const out = words.map((w) => AUDIENCE.find(([k, re]) => k === w || re.test(w.replace(/^all /, '')))?.[0]);
  return out.includes(undefined) ? null : [...new Set(out)];
}

// One row as typed (from the file or the preview) -> what would be saved, and what is wrong with it, field by field.
function checkRow(r, year) {
  const errors = {};
  const title = clean(r.title, 120);
  if (title.length < 3) errors.title = 'Write the name of the event.';
  const category = keyOrTyped(r.category);
  if (!category) errors.category = 'Choose a category.';
  const startsOn = readDay(r.startsOn);
  if (!startsOn) errors.startsOn = startsOn === '' ? 'Give the first day.' : 'Not a date. Write it like 2027-02-13.';
  else if (Number(startsOn.slice(0, 4)) !== year) errors.startsOn = `The day is not in ${year}.`;
  let endsOn = readDay(r.endsOn);
  if (endsOn === null) errors.endsOn = 'Not a date. Write it like 2027-02-13.';
  endsOn = endsOn || startsOn;
  if (startsOn && endsOn && !errors.endsOn) {
    if (endsOn < startsOn) errors.endsOn = 'The last day is before the first day.';
    else if (Number(endsOn.slice(0, 4)) !== year) errors.endsOn = `The day is not in ${year}.`;
  }
  const startTime = readTime(r.startTime), endTime = readTime(r.endTime);
  if (startTime === null) errors.startTime = 'Times look like 08:30.';
  if (endTime === null) errors.endTime = 'Times look like 08:30.';
  else if (endTime && !startTime) errors.startTime = errors.startTime || 'Give the start time too.';
  else if (startTime && endTime && startsOn === endsOn && endTime <= startTime) errors.endTime = 'It must end after it starts.';
  const audience = audienceList(r.audience);
  if (!audience) errors.audience = 'Use Parents, Students, Teachers, Staff or Everyone.';
  const termText = clean(r.term, 20).toLowerCase().replace(/^term\s*/, '');
  const term = termText === '' ? null : ['1', 'i'].includes(termText) ? 1 : ['2', 'ii'].includes(termText) ? 2 : undefined;
  if (term === undefined) errors.term = 'Term is 1, 2 or empty.';
  return {
    errors,
    value: { title, category, startsOn: startsOn || null, endsOn: endsOn || null, startTime: startTime || null, endTime: endTime || null,
      audience: audience || [], place: clean(r.place, 120) || null, note: clean(r.note, 600) || null, term: term || null },
  };
}

function buildTemplate(ExcelJS, { school, year }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Musabe Schools System';
  const ws = wb.addWorksheet('Events', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = COLUMNS.map(([key, header, width]) => ({ key, header, width }));
  ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF16794A' } }; });
  for (let i = 2; i <= 301; i++) {
    ws.getCell(`B${i}`).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${CATEGORIES.map(([l]) => l.replace(/'/g, '’')).join(',')}"`] };
    ws.getCell(`J${i}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"1,2"'] };
  }
  for (const c of ['C', 'D']) ws.getColumn(c).numFmt = 'yyyy-mm-dd';
  for (const c of ['E', 'F']) ws.getColumn(c).numFmt = 'hh:mm';
  const help = wb.addWorksheet('How to fill');
  help.getColumn(1).width = 100;
  help.addRow([`${school} — school calendar ${year}`]).font = { bold: true, size: 13 };
  [
    'Write one event on each row of the "Events" sheet. Do not change the headings.',
    'Event Title, Category and Start Date are needed. Everything else may be left empty.',
    `Dates are written like ${year}-02-13 (or 13/02/${year}). All dates must be in ${year}.`,
    'An event of several days is ONE row: give its Start Date and its End Date.',
    'Times are written like 09:00. Leave both times empty for a whole-day event.',
    `Category: ${CATEGORIES.map(([l]) => l).join('; ')}.`,
    'Target Audience: Parents, Students, Teachers, Staff (separate with commas). Empty means everyone.',
    'Term is 1, 2 or empty.',
    'Uploading does not publish anything: you see every row first, and the calendar still goes to the Assistant Director.',
  ].forEach((line) => { help.addRow([line]).alignment = { wrapText: true }; });
  return wb;
}

// The rows of an uploaded file, as text.
async function readEvents(ExcelJS, buffer, checkXlsx) {
  checkXlsx(buffer);
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { throw new HttpError(400, 'This is not an Excel file (.xlsx). In Excel, use File → Save As → Excel Workbook.'); }
  const plain = (v) => {
    if (v == null || v instanceof Date || typeof v !== 'object') return v ?? '';
    return v.result ?? v.text ?? (v.richText ? v.richText.map((t) => t.text).join('') : '');
  };
  const heading = (v) => String(plain(v)).trim().toLowerCase();
  let ws, headRow = 0;
  const at = {};
  for (const sheet of wb.worksheets) {
    for (let n = 1; n <= Math.min(sheet.rowCount, 10) && !headRow; n++) {
      sheet.getRow(n).eachCell((cell, i) => {
        const found = COLUMNS.find(([key, header]) => heading(cell.value) === header.toLowerCase() || (key === 'term' && heading(cell.value) === 'term'));
        if (found) at[found[0]] = i;
      });
      if (at.title && at.startsOn) { ws = sheet; headRow = n; } else Object.keys(at).forEach((k) => delete at[k]);
    }
    if (ws) break;
  }
  if (!ws) throw new HttpError(400, 'Could not find the "Event Title" and "Start Date" columns. Download the template and fill it in.');
  const rows = [];
  ws.eachRow((row, n) => {
    if (n <= headRow) return;
    const out = { row: n };
    for (const [key] of COLUMNS) {
      const v = at[key] ? plain(row.getCell(at[key]).value) : '';
      const asRead = key === 'startsOn' || key === 'endsOn' ? readDay(v) : key === 'startTime' || key === 'endTime' ? readTime(v) : null;
      // A value that cannot be read stays as it was typed, so the person can see and correct it.
      out[key] = asRead ?? clean(v instanceof Date ? v.toISOString().slice(0, 10) : v, 600);
    }
    if (COLUMNS.every(([key]) => !out[key])) return;
    const key = categoryKey(out.category);
    out.category = key || out.category;
    rows.push(out);
  });
  if (!rows.length) throw new HttpError(400, 'The file has no events. Write them on the "Events" sheet.');
  if (rows.length > MAX_ROWS) throw new HttpError(400, `At most ${MAX_ROWS} events in one file.`);
  return rows;
}

module.exports = { COLUMNS, CATEGORIES, MAX_ROWS, buildTemplate, readEvents, checkRow, categoryKey, audienceList };
