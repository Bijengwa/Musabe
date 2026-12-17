// Filling a school calendar from Excel (2026-12-07). Mounted inside routes/calendar.js.
// Download the template -> upload it (nothing is saved) -> correct the rows on the preview -> confirm.
// Everything goes to ONE school: the writer's own. Imported events are drafts, or are sent to the Assistant Director;
// nothing is published and parents are not told until the calendar is approved.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requirePage } = require('../auth/session');
const { publish } = require('../realtime');
const { uploadLimit } = require('../lib/guard');
const { checkXlsx } = require('../lib/excel');
const { buildTemplate, readEvents, checkRow, MAX_ROWS } = require('../lib/calendar-events-excel');
const { schoolOf, writer, D, changed, submitYear } = require('../lib/calendar-core');

const router = express.Router();

const yearIn = (v) => { const y = Number(v); if (!Number.isInteger(y) || y < 2020 || y > 2100) throw new HttpError(400, 'Choose the year.'); return y; };
const keyOf = (title, startsOn) => `${String(title).trim().replace(/\s+/g, ' ').toLowerCase()}|${startsOn}`;

// Each row with what is wrong with it, and whether it looks like an event already there ('calendar') or twice in the file ('file').
async function judge(school, year, rows) {
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(400, 'There are no events to import.');
  if (rows.length > MAX_ROWS) throw new HttpError(400, `At most ${MAX_ROWS} events in one file.`);
  const there = await db('school_events').where({ school_id: school, year }).whereNull('cancelled_at').select('title', D('starts_on', 'startsOn'));
  const saved = new Set(there.map((e) => keyOf(e.title, e.startsOn)));
  const seen = new Set();
  return rows.map((r) => {
    const { value, errors } = checkRow(r || {}, year);
    let duplicate = null;
    if (value.title && value.startsOn) {
      const k = keyOf(value.title, value.startsOn);
      duplicate = saved.has(k) ? 'calendar' : seen.has(k) ? 'file' : null;
      seen.add(k);
    }
    return { value, errors, duplicate };
  });
}
const report = (rows, judged) => rows.map((r, i) => ({ ...r, errors: judged[i].errors, duplicate: judged[i].duplicate }));

router.get('/events/template.xlsx', requirePage('calendar'), async (req, res) => {
  const school = await db('schools').where({ id: schoolOf(req.user, req.query.school) }).first('name', 'code');
  if (!school) throw new HttpError(404, 'School not found.');
  const year = yearIn(req.query.year);
  const wb = buildTemplate(require('exceljs'), { school: school.name, year });
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="calendar-events-${school.code}-${year}.xlsx"` });
  await wb.xlsx.write(res);
  res.end();
});

// Step 1: read the file. Nothing is saved.
router.post('/events/import/read', requirePage('calendar', 'f'), uploadLimit, express.raw({ type: () => true, limit: '2mb' }), async (req, res) => {
  writer(req);
  const school = schoolOf(req.user, req.query.school);
  const year = yearIn(req.query.year);
  const rows = await readEvents(require('exceljs'), req.body, checkXlsx);
  res.json({ rows: report(rows, await judge(school, year, rows)) });
});

// Step 2: the rows after corrections on the preview. Nothing is saved.
router.post('/events/import/check', requirePage('calendar', 'f'), async (req, res) => {
  writer(req);
  const school = schoolOf(req.user, req.body?.schoolId);
  const year = yearIn(req.body?.year);
  res.json({ rows: report(req.body?.rows || [], await judge(school, year, req.body?.rows)) });
});

// Step 3: save, all or nothing.
router.post('/events/import', requirePage('calendar', 'f'), async (req, res) => {
  writer(req);
  const school = schoolOf(req.user, req.body?.schoolId);
  const year = yearIn(req.body?.year);
  const rows = req.body?.rows;
  const judged = await judge(school, year, rows);
  const wrong = judged.filter((j) => Object.keys(j.errors).length).length;
  if (wrong) throw new HttpError(400, `${wrong} row${wrong === 1 ? ' has' : 's have'} mistakes. Correct or leave out those rows.`);
  const unconfirmed = judged.filter((j, i) => j.duplicate && rows[i].allowDuplicate !== true).length;
  if (unconfirmed) throw new HttpError(409, `${unconfirmed} row${unconfirmed === 1 ? ' looks' : 's look'} like an event that is already there. Tick it to import it anyway, or leave it out.`);
  const submit = req.body?.submit === true;
  await db.transaction(async (trx) => {
    await trx('school_events').insert(judged.map(({ value: v }) => ({
      school_id: school, year, title: v.title, category: v.category, starts_on: v.startsOn, ends_on: v.endsOn, start_time: v.startTime, end_time: v.endTime,
      place: v.place, note: v.note, audience: v.audience, levels: [], term: v.term, notify: true, created_by: req.user.id,
    })));
    await changed(school, year, trx);
    await audit(req, 'event.import', `${judged.length} events imported into the ${year} calendar from Excel`, { schoolId: school, detail: { year, count: judged.length } }, trx);
    if (submit) await submitYear(req, school, year, trx);
  });
  publish({ topics: ['calendar'], schoolId: school }, db);
  res.status(201).json({ added: judged.length, submitted: submit });
});

module.exports = router;
