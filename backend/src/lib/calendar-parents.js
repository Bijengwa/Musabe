// What parents (and staff reminders) get from the school calendar (2026-12-07). Parents get notices in their app, no SMS.
// - Events of one school reach parents only after the Assistant Director approves the year: parents see that approved copy.
//   They are told once at approval (new, changed or cancelled since the last one) and once before the event.
// - Events shared by several institutions are written by the approver, so they are live: parents are told at once.
const db = require('../db');
const { audit } = require('./util');

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });
const plusDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const nice = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const D = (trx, c, a) => trx.raw(`${c}::text as "${a}"`);

// A school_events row (selected with startsOn / endsOn as text) as the screens use it.
const shape = (e) => ({
  id: e.id, title: e.title, category: e.category, startsOn: e.startsOn, endsOn: e.endsOn, startTime: e.start_time || null, endTime: e.end_time || null,
  place: e.place || null, audience: e.audience || [], levels: e.levels || [], residence: e.residence || null, notify: e.notify, remindDays: e.remind_days ?? 3,
  note: e.note || null, term: e.term || null, cancelled: !!e.cancelled_at, cancelReason: e.cancel_reason || null,
});
const forParents = (e) => !e.audience.length || e.audience.includes('parents');

const eventsOf = (trx, schoolId) => trx('school_events').where({ school_id: schoolId }).orderBy(['starts_on', 'start_time', 'id'])
  .select('*', D(trx, 'starts_on', 'startsOn'), D(trx, 'ends_on', 'endsOn'));

// The calendar of a year as parents may see it, without the shared events (those are read live).
async function snapshot(trx, schoolId, year) {
  const terms = await trx('school_terms').where({ school_id: schoolId, year }).orderBy('term')
    .select('term', D(trx, 'opens_on', 'opensOn'), D(trx, 'closes_on', 'closesOn'), D(trx, 'break_from', 'breakFrom'), D(trx, 'break_to', 'breakTo'));
  const holidays = await trx('school_holidays').where({ school_id: schoolId, year }).orderBy('from_date')
    .select('id', 'name', D(trx, 'from_date', 'fromDate'), D(trx, 'to_date', 'toDate'));
  const stay = await trx('holiday_programs as p').join('holiday_program_classes as pc', 'pc.program_id', 'p.id').join('classes as c', 'c.id', 'pc.class_id')
    .whereIn('p.holiday_id', holidays.map((h) => h.id)).select('p.holiday_id', 'c.level');
  const events = await eventsOf(trx, schoolId).where({ year }).whereNull('group_id');
  return {
    terms,
    holidays: holidays.map(({ id, ...h }) => ({ ...h, levels: [...new Set(stay.filter((s) => s.holiday_id === id).map((s) => s.level))].sort() })),
    events: events.map(shape).filter(forParents).map(({ audience, ...e }) => e),
  };
}

// The shared events of a school that parents may see, from a year on.
const sharedFor = async (schoolId, year) => (await eventsOf(db, schoolId).whereNotNull('group_id').where('year', '>=', year)).map((r) => ({ year: r.year, ...shape(r) })).filter(forParents);

// One notice for each active student the event is for. "once" skips students who have this ref already.
async function tell(trx, { schoolId, levels = [], residence = null, title, body, ref, once = false }) {
  await trx.raw(`INSERT INTO parent_notices (student_id, school_id, kind, title, body, ref)
    SELECT s.id, s.school_id, 'calendar', ?, ?, ? FROM students s LEFT JOIN classes c ON c.id = s.class_id
    WHERE s.school_id = ? AND s.status = 'active' AND (cardinality(?::text[]) = 0 OR upper(c.level) = ANY(?::text[]))
      AND (?::text IS NULL OR s.residence = ?::text)
    ${once ? 'AND NOT EXISTS (SELECT 1 FROM parent_notices n WHERE n.student_id = s.id AND n.ref = ?)' : ''}`,
  [title.slice(0, 120), body.slice(0, 500), ref, schoolId, levels, levels, residence, residence, ...(once ? [ref] : [])]);
}

const when = (e) => [e.startsOn === e.endsOn ? nice(e.startsOn) : `${nice(e.startsOn)} to ${nice(e.endsOn)}`,
  e.startTime ? `${e.startTime}${e.endTime ? ` to ${e.endTime}` : ''}` : '', e.place || ''].filter(Boolean).join(', ');
const moved = (a, b) => ['title', 'startsOn', 'endsOn', 'startTime', 'endTime', 'place', 'residence'].some((k) => (a[k] || '') !== (b[k] || '')) || a.levels.join() !== b.levels.join();
const dates = (s) => JSON.stringify([s.terms.map((t) => [t.term, t.opensOn, t.closesOn, t.breakFrom, t.breakTo]), s.holidays.map((h) => [h.name, h.fromDate, h.toDate, h.levels])]);

// kind: new | change | cancel
const tellEvent = (trx, schoolId, e, kind) => tell(trx, {
  schoolId, levels: e.levels, residence: e.residence, ref: `ev:${e.id}`,
  title: kind === 'cancel' ? `Cancelled: ${e.title}` : kind === 'change' ? `Changed: ${e.title}` : e.title,
  body: kind === 'cancel' ? `It was planned for ${when(e)}.` : when(e),
});

// At approval. "before" is the copy parents had until now (null the first time: one notice for the whole year).
async function announce(trx, { schoolId, year, before, after }) {
  if (!before) {
    await tell(trx, { schoolId, title: `School calendar ${year}`, body: `The school calendar for ${year} is ready. Open your child's page to see the terms, holidays and events.`, ref: `cal:${year}` });
    return;
  }
  if (dates(before) !== dates(after)) await tell(trx, { schoolId, title: `School calendar ${year} changed`, body: 'The term or holiday dates changed. Open your child\'s page to see the new dates.', ref: `cal:${year}` });
  const now = today();
  const old = new Map(before.events.map((e) => [e.id, e]));
  for (const e of after.events) {
    if (!e.notify || e.endsOn < now) continue;
    const was = old.get(e.id);
    if (e.cancelled) { if (was && !was.cancelled) await tellEvent(trx, schoolId, e, 'cancel'); }
    else if (!was) await tellEvent(trx, schoolId, e, 'new');
    else if (moved(was, e)) await tellEvent(trx, schoolId, e, 'change');
  }
  const kept = new Set(after.events.map((e) => e.id));
  for (const e of before.events) if (e.notify && !e.cancelled && e.endsOn >= now && !kept.has(e.id)) await tellEvent(trx, schoolId, e, 'cancel');
}

const due = (e, now) => !e.cancelled && e.remindDays > 0 && e.startsOn > now && e.startsOn <= plusDays(now, e.remindDays);

// Runs every hour (server.js). Parents: approved events and shared events. Staff: the bell, once for each event.
async function remindEvents(now = today()) {
  const year = Number(now.slice(0, 4));
  const parentSide = async (schoolId, e) => {
    if (!e.notify || !due(e, now)) return;
    await db.transaction((trx) => tell(trx, { schoolId, levels: e.levels, residence: e.residence, title: `Reminder: ${e.title}`, body: when(e), ref: `ev:${e.id}:${e.startsOn}`, once: true }));
  };
  const rows = await db('school_calendar_approvals').whereNotNull('snapshot').where('year', '>=', year).select('school_id', 'snapshot');
  for (const r of rows) {
    for (const e of r.snapshot.events) {
      if (!due({ remindDays: 3, ...e }, now)) continue;
      // Not if it was removed, moved or cancelled since the approval.
      if (!(await db('school_events').where({ id: e.id, school_id: r.school_id }).whereNull('cancelled_at').whereRaw('starts_on = ?', [e.startsOn]).first('id'))) continue;
      await parentSide(r.school_id, { remindDays: 3, ...e });
    }
  }
  const soon = await db('school_events').whereNull('cancelled_at').whereRaw('starts_on > ?::date and starts_on <= ?::date + 14', [now, now])
    .select('*', D(db, 'starts_on', 'startsOn'), D(db, 'ends_on', 'endsOn'));
  for (const row of soon) {
    const e = shape(row);
    if (!due(e, now)) continue;
    if (row.group_id && forParents(e)) await parentSide(row.school_id, e);
    if (e.audience.length && !e.audience.includes('teachers') && !e.audience.includes('staff')) continue;
    // A draft or waiting event reminds nobody: only what is in the approved calendar (or shared, which is published at once).
    if (!row.group_id && !rows.some((r) => r.school_id === row.school_id && r.snapshot.events.some((x) => x.id === row.id))) continue;
    await db.transaction(async (trx) => {
      const first = await trx('alerts_sent').insert({ key: `event:${row.id}:${e.startsOn}` }).onConflict('key').ignore().returning('key');
      if (first.length) await audit({ ip: null, user: null }, 'calendar.reminder', `Reminder: ${e.title}, ${when(e)}`, { schoolId: row.school_id, detail: { eventId: row.id } }, trx);
    });
  }
}

module.exports = { shape, snapshot, sharedFor, announce, tellEvent, remindEvents, today };
