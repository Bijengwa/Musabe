// The Assistant Director comments on a school's calendar: one day, one month, or the whole year.
// The school's writers read them and mark them as done. A comment changes nothing on the calendar or its approval.
// Replies (2026-12-17): the school (Head Master, School Admin) and the Assistant Director answer a comment, from the
// calendar or straight from the notification. A reply belongs to its comment (reply_to) and is about the same day or month.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { requirePage } = require('../auth/session');
const { publish } = require('../realtime');
const { WRITERS, APPROVER, isDate, schoolOf, D } = require('../lib/calendar-core');

const router = express.Router();
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const yearIn = (v) => { const y = Number(v); if (!Number.isInteger(y) || y < 2020 || y > 2100) throw new HttpError(400, 'Type the year.'); return y; };
const live = (schoolId) => publish({ topics: ['calendar'], schoolId }, db);
const approverOnly = (req) => { if (req.user.role !== APPROVER) throw new HttpError(403, 'The Assistant Director writes the comments.'); };

async function commentOf(id, schoolId) {
  const c = await db('school_calendar_comments').where({ id: Number(id) || 0, ...(schoolId ? { school_id: schoolId } : {}) }).first();
  if (!c) throw new HttpError(404, 'Comment not found.');
  return c;
}

router.get('/comments', requirePage('calendar'), async (req, res) => {
  if (req.user.role !== APPROVER && !WRITERS.includes(req.user.role)) throw new HttpError(403, 'These comments are for those who write and approve the calendar.');
  const school = schoolOf(req.user, req.query.school);
  const rows = await db('school_calendar_comments as c').join('users as u', 'u.id', 'c.created_by').leftJoin('users as d', 'd.id', 'c.done_by')
    .where({ 'c.school_id': school, 'c.year': yearIn(req.query.year) }).orderBy('c.id')
    .select('c.id', 'c.reply_to as replyTo', 'c.scope', D('c.day', 'day'), 'c.month', 'c.body', 'c.created_by', 'u.full_name as by', 'c.created_at as at', 'd.full_name as doneBy', 'c.done_at as doneAt');
  res.json({ comments: rows.map(({ created_by: by, ...c }) => ({ ...c, mine: by === req.user.id })) });
});

router.post('/comments', requirePage('calendar'), async (req, res) => {
  approverOnly(req);
  const school = schoolOf(req.user, req.body?.schoolId);
  if (!await db('schools').where({ id: school, active: true }).first('id')) throw new HttpError(404, 'School not found.');
  const year = yearIn(req.body?.year);
  const body = String(req.body?.body ?? '').trim();
  if (body.length < 3 || body.length > 1000) throw new HttpError(400, 'Write the comment (3 to 1000 letters).');
  const scope = req.body?.scope;
  let day = null; let month = null; let about = `the year ${year}`;
  if (scope === 'day') {
    day = req.body.day;
    if (!isDate(day) || !day.startsWith(`${year}-`)) throw new HttpError(400, `Choose a day of ${year}.`);
    about = day;
  } else if (scope === 'month') {
    month = Number(req.body.month);
    if (!Number.isInteger(month) || month < 1 || month > 12) throw new HttpError(400, 'Choose the month.');
    about = `${MONTHS[month - 1]} ${year}`;
  } else if (scope !== 'year') throw new HttpError(400, 'Choose a day, a month or the year.');
  const [{ id }] = await db('school_calendar_comments').insert({ school_id: school, year, scope, day, month, body, created_by: req.user.id }).returning('id');
  await audit(req, 'calendar.comment', `Comment on the school calendar, ${about}: ${body.slice(0, 160)}`, { schoolId: school, detail: { year, commentId: id } });
  live(school);
  res.status(201).json({ id });
});

// A reply to a comment: by the school's writers (own school) or the Assistant Director. The writer of the comment is told.
router.post('/comments/:id/reply', requirePage('calendar'), async (req, res) => {
  const writer = WRITERS.includes(req.user.role);
  if (!writer && req.user.role !== APPROVER) throw new HttpError(403, 'The school and the Assistant Director answer calendar comments.');
  const c = await commentOf(req.params.id, writer ? req.user.school_id || -1 : null);
  const root = c.reply_to ? await commentOf(c.reply_to) : c;
  const body = String(req.body?.body ?? '').trim();
  if (body.length < 2 || body.length > 1000) throw new HttpError(400, 'Write the reply (2 to 1000 letters).');
  const [{ id }] = await db('school_calendar_comments').insert({ school_id: root.school_id, year: root.year, scope: root.scope, day: root.day, month: root.month,
    body, reply_to: root.id, created_by: req.user.id }).returning('id');
  await audit(req, 'calendar.reply', `Reply on a calendar comment: ${body.slice(0, 160)}`,
    { schoolId: root.school_id, detail: { year: root.year, commentId: id, replyTo: root.id, userId: c.created_by } });
  live(root.school_id);
  res.status(201).json({ id });
});

// Its writer may take a comment back.
router.delete('/comments/:id', requirePage('calendar'), async (req, res) => {
  approverOnly(req);
  const c = await commentOf(req.params.id);
  if (c.created_by !== req.user.id) throw new HttpError(403, 'Only the person who wrote it removes a comment.');
  await db('school_calendar_comments').where({ id: c.id }).del();
  await audit(req, 'calendar.comment_removed', `Comment on the school calendar ${c.year} removed: ${c.body.slice(0, 160)}`, { schoolId: c.school_id, detail: { year: c.year, commentId: c.id } });
  live(c.school_id);
  res.json({ ok: true });
});

router.post('/comments/:id/done', requirePage('calendar', 'f'), async (req, res) => {
  if (!WRITERS.includes(req.user.role)) throw new HttpError(403, 'The school marks a comment as done.');
  const c = await commentOf(req.params.id, req.user.school_id || -1);
  const done = req.body?.done !== false;
  await db('school_calendar_comments').where({ id: c.id }).update({ done_by: done ? req.user.id : null, done_at: done ? db.fn.now() : null });
  await audit(req, 'calendar.comment_done', `Calendar comment ${done ? 'marked done' : 'opened again'}: ${c.body.slice(0, 160)}`, { schoolId: c.school_id, detail: { year: c.year, commentId: c.id } });
  live(c.school_id);
  res.json({ ok: true });
});

module.exports = router;
