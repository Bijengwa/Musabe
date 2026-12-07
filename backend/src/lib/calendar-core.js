// Shared by the calendar routes: who may write, which school, and the approval of a school's year.
const db = require('../db');
const { HttpError, audit } = require('./util');
const { ROLES } = require('../auth/roles');

const WRITERS = ['head', 'sadmin'];   // write the calendar of their own school
const APPROVER = 'adirector';         // approves it, and writes the events shared by several institutions

const clean = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(v)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
const isTime = (v) => /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v || '');
const allSchools = (u) => ROLES[u.role]?.scope === 'all';
const schoolOf = (u, wanted) => {
  const id = allSchools(u) ? Number(wanted) : u.school_id;
  if (!id) throw new HttpError(400, 'Choose the school.');
  return id;
};
const writer = (req) => { if (!WRITERS.includes(req.user.role)) throw new HttpError(403, 'The Head Master writes the terms and the holiday program.'); };
const D = (c, a) => db.raw(`${c}::text as "${a}"`);

// Call after any change by a school: what was sent or approved is no longer what the calendar says, so it is a draft again.
const changed = (schoolId, years, trx = db) => trx('school_calendar_approvals').where({ school_id: schoolId })
  .whereIn('year', [...new Set([].concat(years))]).whereIn('status', ['submitted', 'approved']).update({ status: 'draft' });

async function approvalOf(schoolId, year) {
  const a = await db('school_calendar_approvals as a').leftJoin('users as s', 's.id', 'a.submitted_by').leftJoin('users as d', 'd.id', 'a.decided_by')
    .where({ 'a.school_id': schoolId, 'a.year': year }).first('a.status', 'a.note', 'a.submitted_at', 'a.decided_at', 'a.snapshot_at', 's.full_name as submittedBy', 'd.full_name as decidedBy');
  const parentsSee = a?.snapshot_at || null;   // when the copy parents see was approved
  if (!a || a.status === 'draft') return { status: 'draft', parentsSee };
  const decided = a.status !== 'submitted';
  return { status: a.status, parentsSee, submittedAt: a.submitted_at, submittedBy: a.submittedBy, decidedAt: decided ? a.decided_at : null, decidedBy: decided ? a.decidedBy : null, note: a.status === 'returned' ? a.note : null };
}

// Sends a school's year to the Assistant Director (from the calendar page, or at the end of an Excel import).
async function submitYear(req, school, year, trx) {
  const [{ n }] = await trx('school_terms').where({ school_id: school, year }).count({ n: '*' });
  if (Number(n) < 2) throw new HttpError(409, 'Write both terms before you send the calendar for approval.');
  await trx('school_calendar_approvals').insert({ school_id: school, year }).onConflict(['school_id', 'year']).ignore();
  const sent = await trx('school_calendar_approvals').where({ school_id: school, year }).whereIn('status', ['draft', 'returned'])
    .update({ status: 'submitted', submitted_by: req.user.id, submitted_at: trx.fn.now(), decided_by: null, decided_at: null, note: null });
  if (!sent) throw new HttpError(409, 'The calendar is already sent or approved.');
  await audit(req, 'calendar.submit', `School calendar ${year} sent for approval`, { schoolId: school, detail: { year } }, trx);
}

module.exports = { WRITERS, APPROVER, clean, isDate, isTime, allSchools, schoolOf, writer, D, changed, approvalOf, submitYear };
