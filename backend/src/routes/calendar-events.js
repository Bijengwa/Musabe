// Events of the school calendar and the feed all four views read (2026-12-07). Mounted inside routes/calendar.js.
// - A Head Master (or School Admin) writes the events of their own school; the year then goes to the Assistant Director.
// - The Assistant Director writes events shared by two or three institutions (one row per school, same group_id).
//   The approver wrote them, so they are published at once and parents are told.
// - A repeated event is saved as one row for each day (same series_id).
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requirePage } = require('../auth/session');
const { publish } = require('../realtime');
const { uploadLimit } = require('../lib/guard');
const { checkSummaryFile, safeName } = require('../lib/docfile');
const parents = require('../lib/calendar-parents');
const { WRITERS, APPROVER, clean, isDate, isTime, allSchools, schoolOf, writer, D, changed, approvalOf } = require('../lib/calendar-core');

const router = express.Router();

const CATEGORIES = ['term', 'study', 'academic', 'parents', 'activity', 'sports', 'trip', 'worship', 'ceremony', 'staff', 'admission', 'holiday', 'other'];
const AUDIENCE = ['parents', 'students', 'teachers', 'staff'];
const LEVELS = ['BABY', 'PP1', 'PP2', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6'];
const REMIND = [0, 1, 3, 7, 14];
const MAX_REPEAT = 60;

const yearIn = (v) => { const y = Number(v); if (!Number.isInteger(y) || y < 2020 || y > 2100) throw new HttpError(400, 'Choose the year.'); return y; };

function eventRow(b) {
  const title = clean(b.title, 120);
  if (title.length < 3) throw new HttpError(400, 'Write the name of the event.');
  if (!isDate(b.startsOn)) throw new HttpError(400, 'Choose the day of the event.');
  const endsOn = b.endsOn || b.startsOn;
  if (!isDate(endsOn) || endsOn < b.startsOn) throw new HttpError(400, 'The last day cannot be before the first day.');
  const st = b.startTime || null, et = b.endTime || null;
  if ((st && !isTime(st)) || (et && !isTime(et))) throw new HttpError(400, 'Times look like 08:30.');
  if (et && !st) throw new HttpError(400, 'Give the start time too.');
  if (st && et && b.startsOn === endsOn && et <= st) throw new HttpError(400, 'The event must end after it starts.');
  const list = (v, allowed) => (Array.isArray(v) ? v : []).filter((x) => allowed.includes(x));
  return {
    title, category: CATEGORIES.includes(b.category) ? b.category : 'other', year: Number(b.startsOn.slice(0, 4)),
    starts_on: b.startsOn, ends_on: endsOn, start_time: st, end_time: et, place: clean(b.place, 120) || null,
    audience: list(b.audience, AUDIENCE), levels: list(b.levels, LEVELS), residence: ['boarding', 'day'].includes(b.residence) ? b.residence : null,
    notify: b.notify !== false, remind_days: REMIND.includes(Number(b.remindDays)) && b.remindDays !== null && b.remindDays !== '' ? Number(b.remindDays) : 3,
    note: clean(b.note, 600) || null, term: [1, 2].includes(Number(b.term)) ? Number(b.term) : null,
  };
}

// The days of a repeated event, in the same year. Monthly skips months that do not have the day (31st).
function repeats(row, recurrence, until) {
  if (!recurrence || recurrence === 'none') return [row];
  if (!['weekly', 'monthly'].includes(recurrence)) throw new HttpError(400, 'An event repeats every week or every month.');
  if (!isDate(until) || until <= row.starts_on || Number(until.slice(0, 4)) !== row.year) throw new HttpError(400, 'Choose the last day of the repeats, later in the same year.');
  const start = Date.parse(`${row.starts_on}T00:00:00Z`);
  const length = Date.parse(`${row.ends_on}T00:00:00Z`) - start;
  if (length >= (recurrence === 'weekly' ? 7 : 28) * 86400000) throw new HttpError(400, 'The event is longer than the time between repeats.');
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const out = [];
  const [y, m, d] = row.starts_on.split('-').map(Number);
  for (let i = 0; out.length <= MAX_REPEAT; i++) {
    let at;
    if (recurrence === 'weekly') at = start + i * 7 * 86400000;
    else { const x = new Date(Date.UTC(y, m - 1 + i, d)); if (x.getUTCDate() !== d) { if (iso(x) > until) break; continue; } at = x.getTime(); }
    if (iso(at) > until) break;
    out.push({ ...row, starts_on: iso(at), ends_on: iso(at + length) });
  }
  if (out.length > MAX_REPEAT) throw new HttpError(400, `At most ${MAX_REPEAT} repeats.`);
  return out;
}

async function schoolList(ids) {
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(Number))];
  const found = wanted.length ? await db('schools').whereIn('id', wanted).where({ active: true }).pluck('id') : [];
  if (found.length !== wanted.length || found.length < 2) throw new HttpError(400, 'Choose two or more institutions.');
  return found;
}

// One audit line (and so one bell notification for the school's staff) per school, and what parents hear.
async function sharedNews(trx, req, rows, kind) {
  const bySchool = new Map(rows.map((r) => [r.school_id, r]));
  for (const [schoolId, r] of bySchool) {
    const e = parents.shape(r);
    await audit(req, 'calendar.shared', `${kind === 'new' ? 'New school event' : kind === 'cancel' ? 'Event cancelled' : 'Event changed'}: ${e.title}, ${e.startsOn}`, { schoolId, detail: { eventId: r.id } }, trx);
    if (e.notify && (!e.audience.length || e.audience.includes('parents')) && e.endsOn >= parents.today()) await parents.tellEvent(trx, schoolId, e, kind);
  }
}

// The event and, if asked, the later days of its series, in every school that shares it.
async function targets(req, series) {
  const e = await db('school_events').where({ id: Number(req.params.id) || 0 }).first('id', 'school_id', 'group_id', 'series_id', db.raw('starts_on::text as day'));
  if (!e || (!allSchools(req.user) && e.school_id !== req.user.school_id)) throw new HttpError(404, 'Event not found.');
  if (e.group_id) { if (req.user.role !== APPROVER) throw new HttpError(403, 'This event is shared by several institutions. The Assistant Director changes it.'); }
  else if (!WRITERS.includes(req.user.role)) throw new HttpError(403, 'The Head Master of the school changes this event.');
  const q = db('school_events');
  if (series && e.series_id) q.where({ series_id: e.series_id }).whereRaw('starts_on >= ?', [e.day]);
  else if (e.group_id) q.where({ group_id: e.group_id, series_id: e.series_id }).whereRaw('starts_on = ?', [e.day]);
  else q.where({ id: e.id });
  const rows = await q.orderBy(['starts_on', 'school_id']).select('*', db.raw('starts_on::text as "startsOn"'), db.raw('ends_on::text as "endsOn"'));
  return { event: e, rows, shared: !!e.group_id };
}
const schoolsOf = (rows) => [...new Set(rows.map((r) => r.school_id))];
async function after(shared, rows, trx) {
  if (!shared) for (const s of schoolsOf(rows)) await changed(s, rows.filter((r) => r.school_id === s).map((r) => r.year), trx);
}
const live = (rows) => { for (const s of schoolsOf(rows)) publish({ topics: ['calendar'], schoolId: s }, db); };

router.post('/events', requirePage('calendar'), async (req, res) => {
  const b = req.body || {};
  const shared = req.user.role === APPROVER;
  if (!shared) writer(req);
  const schools = shared ? await schoolList(b.schoolIds) : [schoolOf(req.user, b.schoolId)];
  const days = repeats(eventRow(b), b.recurrence, b.until);
  const seriesId = days.length > 1 ? crypto.randomUUID() : null;
  const groups = days.map(() => (shared ? crypto.randomUUID() : null));
  const rows = days.flatMap((day, i) => schools.map((school) => ({ ...day, school_id: school, group_id: groups[i], series_id: seriesId, recurrence: seriesId ? b.recurrence : null, created_by: req.user.id })));
  let ids;
  await db.transaction(async (trx) => {
    ids = (await trx('school_events').insert(rows).returning('id')).map((r) => r.id);
    await after(shared, rows, trx);
    const first = days[0];
    if (shared) await sharedNews(trx, req, rows.slice(0, schools.length).map((r, i) => ({ ...r, id: ids[i], startsOn: r.starts_on, endsOn: r.ends_on })), 'new');
    else await audit(req, 'event.create', `Event added: ${first.title}, ${first.starts_on}${days.length > 1 ? `, repeats ${days.length} times` : ''}`, { schoolId: schools[0], detail: { eventId: ids[0] } }, trx);
  });
  live(rows);
  res.status(201).json({ id: ids[0], count: days.length });
});

router.put('/events/:id', requirePage('calendar'), async (req, res) => {
  const b = req.body || {};
  const series = b.scope === 'series';
  const { event, rows, shared } = await targets(req, series);
  const row = eventRow(b);
  // A series keeps the day of each repeat: only the other details change together.
  if (series && event.series_id) { delete row.starts_on; delete row.ends_on; delete row.year; }
  await db.transaction(async (trx) => {
    await trx('school_events').whereIn('id', rows.map((r) => r.id)).update({ ...row, updated_at: trx.fn.now() });
    await after(shared, [...rows, ...rows.map((r) => ({ ...r, year: row.year || r.year }))], trx);
    if (shared) {
      const now = rows.map((r) => ({ ...r, ...row, startsOn: row.starts_on || r.startsOn, endsOn: row.ends_on || r.endsOn }));
      const first = now.filter((r) => r.startsOn === now[0].startsOn);
      await sharedNews(trx, req, first, 'change');
    } else await audit(req, 'event.change', `Event changed: ${row.title}${series ? ' (and later repeats)' : ''}`, { schoolId: event.school_id, detail: { eventId: event.id } }, trx);
  });
  live(rows);
  res.json({ ok: true, changed: rows.length });
});

router.post('/events/:id/cancel', requirePage('calendar'), async (req, res) => {
  const { event, rows, shared } = await targets(req, req.body?.scope === 'series');
  const reason = clean(req.body?.reason, 300);
  if (reason.length < 5) throw new HttpError(400, 'Write why the event is cancelled.');
  const open = rows.filter((r) => !r.cancelled_at);
  if (!open.length) throw new HttpError(409, 'The event is already cancelled.');
  await db.transaction(async (trx) => {
    await trx('school_events').whereIn('id', open.map((r) => r.id)).update({ cancelled_at: trx.fn.now(), cancel_reason: reason, updated_at: trx.fn.now() });
    await after(shared, open, trx);
    if (shared) await sharedNews(trx, req, open.filter((r) => r.startsOn === open[0].startsOn), 'cancel');
    else await audit(req, 'event.cancel', `Event cancelled: ${open[0].title}. ${reason}`, { schoolId: event.school_id, detail: { eventId: event.id } }, trx);
  });
  live(rows);
  res.json({ ok: true, cancelled: open.length });
});

router.delete('/events/:id', requirePage('calendar'), async (req, res) => {
  const { event, rows, shared } = await targets(req, req.query.scope === 'series');
  await db.transaction(async (trx) => {
    if (shared) await sharedNews(trx, req, rows.filter((r) => r.startsOn === rows[0].startsOn && !r.cancelled_at), 'cancel');
    await trx('school_events').whereIn('id', rows.map((r) => r.id)).del();
    await after(shared, rows, trx);
    await audit(req, 'event.delete', `Event removed: ${rows[0].title}${rows.length > 1 ? ` (${rows.length} entries)` : ''}`, { schoolId: shared ? null : event.school_id, detail: { eventId: event.id } }, trx);
  });
  live(rows);
  res.json({ ok: true, removed: rows.length });
});

// ---- Files of an event (PDF or Word), given back only as a download ----
router.post('/events/:id/files', requirePage('calendar'), uploadLimit, express.raw({ type: () => true, limit: '2mb' }), async (req, res) => {
  const { event } = await targets(req, false);
  const name = decodeURIComponent(String(req.get('x-file-name') || ''));
  const info = checkSummaryFile(req.body, name);
  const [{ n }] = await db('school_event_files').where({ event_id: event.id }).count({ n: '*' });
  if (Number(n) >= 5) throw new HttpError(409, 'An event has at most 5 files.');
  const [{ id }] = await db('school_event_files').insert({ event_id: event.id, file_name: safeName(name, info.ext), mime: info.mime, size: info.size, sha256: info.sha256, data: req.body, uploaded_by: req.user.id }).returning('id');
  await audit(req, 'event.file', `File added to an event: ${safeName(name, info.ext)}`, { schoolId: event.school_id, detail: { eventId: event.id } });
  live([event]);
  res.status(201).json({ id });
});
async function fileOf(req) {
  const f = await db('school_event_files as f').join('school_events as e', 'e.id', 'f.event_id').where('f.id', Number(req.params.file) || 0)
    .first('f.id', 'f.event_id', 'f.file_name', 'f.mime', 'f.data', 'e.school_id', 'e.group_id');
  if (!f) throw new HttpError(404, 'File not found.');
  const mine = allSchools(req.user) || f.school_id === req.user.school_id
    || (f.group_id && await db('school_events').where({ group_id: f.group_id, school_id: req.user.school_id }).first('id'));
  if (!mine) throw new HttpError(404, 'File not found.');
  return f;
}
router.get('/files/:file', requirePage('calendar'), async (req, res) => {
  const f = await fileOf(req);
  res.set({ 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename="${f.file_name}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
  res.send(f.data);
});
router.delete('/files/:file', requirePage('calendar'), async (req, res) => {
  const f = await fileOf(req);
  await targets({ user: req.user, params: { id: f.event_id } }, false);
  await db('school_event_files').where({ id: f.id }).del();
  await audit(req, 'event.file', `File removed from an event: ${f.file_name}`, { schoolId: f.school_id, detail: { eventId: f.event_id } });
  live([f]);
  res.json({ ok: true });
});

// ---- The feed: everything on the calendar of a year, for ONE school ----
// A calendar belongs to one school: school staff always get their own; administration chooses one. Never several together.
router.get('/feed', requirePage('calendar'), async (req, res) => {
  const year = yearIn(req.query.year);
  const every = await db('schools').where({ active: true }).orderBy('id').select('id', 'name', 'short_name as shortName', 'code');
  const one = schoolOf(req.user, req.query.school);
  const wanted = every.filter((s) => s.id === one);
  if (!wanted.length) throw new HttpError(404, 'School not found.');
  const ids = wanted.map((s) => s.id);
  const from = `${year}-01-01`, to = `${year}-12-31`;

  const [events, terms, holidays, exams, years] = await Promise.all([
    db('school_events').whereIn('school_id', ids).whereRaw('starts_on <= ? and ends_on >= ?', [to, from]).orderBy(['starts_on', 'start_time', 'id'])
      .select('*', D('starts_on', 'startsOn'), D('ends_on', 'endsOn')),
    db('school_terms').whereIn('school_id', ids).where({ year }).orderBy('term')
      .select('school_id', 'term', D('opens_on', 'opensOn'), D('closes_on', 'closesOn'), D('break_from', 'breakFrom'), D('break_to', 'breakTo')),
    db('school_holidays as h').leftJoin('holiday_programs as p', 'p.holiday_id', 'h.id').whereIn('h.school_id', ids).where('h.year', year)
      .select('h.id', 'h.school_id', 'h.name', D('h.from_date', 'from'), D('h.to_date', 'to'), 'p.id as programId'),
    db('academic_exam_timetable as e').join('classes as c', 'c.id', 'e.class_id').whereIn('e.school_id', ids).where('e.year', year)
      .select('e.school_id', 'e.term', 'e.title', D('e.exam_date', 'd'), 'c.level'),
    db('school_years').distinct('year').orderBy('year'),
  ]);
  const [stay, files, groups, approvals] = await Promise.all([
    db('holiday_program_classes as pc').join('classes as c', 'c.id', 'pc.class_id').whereIn('pc.program_id', holidays.map((h) => h.programId).filter(Boolean)).select('pc.program_id', 'c.level'),
    db('school_event_files').whereIn('event_id', db('school_events').select('id').whereIn('school_id', ids).orWhereNotNull('group_id')).select('id', 'event_id', 'file_name as name', 'size'),
    db('school_events').whereIn('group_id', events.map((e) => e.group_id).filter(Boolean)).select('id', 'group_id', 'school_id'),
    Promise.all(wanted.map(async (s) => ({ ...s, approval: await approvalOf(s.id, year), canWrite: WRITERS.includes(req.user.role) }))),
  ]);
  const approvalBy = new Map(approvals.map((s) => [s.id, s.approval.status]));

  const items = new Map();
  const add = (key, schoolId, item) => {
    const have = items.get(key);
    if (!have) { items.set(key, { ...item, key, schoolIds: [schoolId], refs: item.id ? [{ id: item.id, schoolId }] : [] }); return; }
    if (!have.schoolIds.includes(schoolId)) have.schoolIds.push(schoolId);
    if (item.id) have.refs.push({ id: item.id, schoolId });
    if (item.approval !== 'approved') have.approval = item.approval;
  };

  for (const e of events) {
    const x = parents.shape(e);
    const key = e.group_id ? `g:${e.group_id}` : `e:${e.id}`;
    add(key, e.school_id, { ...x, term: e.term, kind: 'event', shared: !!e.group_id, seriesId: e.series_id, recurrence: e.recurrence, approval: e.group_id ? 'approved' : approvalBy.get(e.school_id),
      files: files.filter((f) => f.event_id === e.id || (e.group_id && groups.some((g) => g.group_id === e.group_id && g.id === f.event_id))).map(({ id, name, size }) => ({ id, name, size })) });
    // Which schools share it: only the Assistant Director's edit form needs this. The calendar shows this school's own copy.
    if (e.group_id) items.get(key).sharedWith = [...new Set(groups.filter((g) => g.group_id === e.group_id).map((g) => g.school_id))];
  }

  const derived = (schoolId, kind, category, title, startsOn, endsOn, extra = {}) => {
    if (!startsOn || endsOn < from || startsOn > to) return;
    add(`${kind}:${title}:${startsOn}:${endsOn}:${(extra.levels || []).join()}`, schoolId, { kind, category, title, startsOn, endsOn, audience: [], levels: [], files: [], approval: approvalBy.get(schoolId), ...extra });
  };
  // A term opening or closing that the school also wrote as an event is not shown twice.
  const written = (schoolId, day, re) => events.some((e) => e.school_id === schoolId && e.category === 'term' && e.startsOn <= day && e.endsOn >= day && re.test(e.title));
  const periods = [];
  for (const t of terms) {
    if (!written(t.school_id, t.opensOn, /open/i)) derived(t.school_id, 'term', 'term', `Term ${t.term} opens`, t.opensOn, t.opensOn, { major: true });
    if (!written(t.school_id, t.closesOn, /clos/i)) derived(t.school_id, 'term', 'term', `Term ${t.term} closes`, t.closesOn, t.closesOn, { major: true });
    periods.push({ schoolId: t.school_id, kind: 'term', term: t.term, label: `Term ${t.term}`, from: t.opensOn, to: t.closesOn });
    if (t.breakFrom && t.breakTo) {
      derived(t.school_id, 'break', 'break', `Term ${t.term} short break`, t.breakFrom, t.breakTo);
      periods.push({ schoolId: t.school_id, kind: 'break', label: `Term ${t.term} short break`, from: t.breakFrom, to: t.breakTo });
    }
  }
  for (const h of holidays) {
    const levels = [...new Set(stay.filter((s) => s.program_id === h.programId).map((s) => s.level))].sort();
    derived(h.school_id, 'holiday', 'break', h.name, h.from, h.to, { holidayId: h.id, note: levels.length ? `Classes that stay at school: ${levels.join(', ')}` : 'All students go home' });
    periods.push({ schoolId: h.school_id, kind: 'holiday', label: h.name, from: h.from, to: h.to });
  }
  // Exam windows come from the exam timetable. A paper dated outside its year is not shown; the writers are told.
  const windows = new Map();
  const outside = new Map();
  for (const r of exams) {
    if (!r.d.startsWith(`${year}-`)) { const k = `The exam "${r.title}" (Term ${r.term})`; outside.set(k, (outside.get(k) || new Set()).add(r.d)); continue; }
    const key = `${r.school_id}|${r.term}|${r.title}`;
    const w = windows.get(key) || { school: r.school_id, title: `${r.title}, Term ${r.term}`, from: r.d, to: r.d, levels: new Set() };
    if (r.d < w.from) w.from = r.d;
    if (r.d > w.to) w.to = r.d;
    if (r.level) w.levels.add(r.level);
    windows.set(key, w);
  }
  for (const w of windows.values()) derived(w.school, 'exam', 'academic', w.title, w.from, w.to, { levels: [...w.levels].sort(), note: 'Days follow the exam timetable', audience: ['students', 'teachers'] });

  const list = [...items.values()].sort((a, b) => a.startsOn.localeCompare(b.startsOn) || String(a.startTime || '').localeCompare(String(b.startTime || '')) || a.title.localeCompare(b.title));
  res.json({
    year, today: parents.today(), years: [...new Set([...years.map((y) => y.year), year])].sort(),
    schools: approvals, allSchools: every, items: list, periods, warnings: [...outside].map(([exam, set]) => { const d = [...set].sort(); return `${exam} is filed under ${year} but has papers dated ${d.length > 1 ? `${d[0]} to ${d[d.length - 1]}` : d[0]}. Correct the dates in the exam timetable.`; }),
    canWrite: WRITERS.includes(req.user.role), canShare: req.user.role === APPROVER, canApprove: req.user.role === APPROVER,
  });
});

module.exports = router;
