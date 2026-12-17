// Absence alerts to parents (2026-12-08). See migration 080.
// run(): every few minutes (src/server.js) and when the Second Master presses "Send now". For each school with alerts
// on: every child marked A (absent) at a MORNING roll call of the day, taken at least `wait_minutes` ago, who has no
// alert for that day yet, gets one: a notice in the parents app (parent_notices kind 'absence'), and an SMS to the
// parents' phones when the school switched SMS on. Once per child per day (a unique key in the table).
// corrected(): after a roll call is corrected, an alert whose child is no longer absent that morning is withdrawn and
// the parents get a short correction.
const db = require('../db');
const sms = require('./sms');
const { notice } = require('./parents');
const { audit } = require('./util');

const TZ = 'Africa/Dar_es_Salaam';
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const DEFAULTS = { alerts_on: true, wait_minutes: 30, streak_days: 3, sms_on: false };
const system = { ip: null, user: null };
const dmy = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const classLabel = (c) => [c.short_name || c.name, c.stream].filter(Boolean).join(' ');

async function settingsOf(schoolId) {
  const s = await db('absence_settings').where({ school_id: schoolId }).first();
  return { ...DEFAULTS, ...(s || {}) };
}

// School days absent in a row (morning roll calls of the child's class, up to this day).
async function streakOf(trx, studentId, classId, day) {
  const rows = await trx('roll_calls as r').leftJoin('roll_call_marks as m', function on() { this.on('m.roll_call_id', 'r.id').andOn('m.student_id', trx.raw('?', [studentId])); })
    .where({ 'r.class_id': classId, 'r.session': 'morning' }).where('r.day', '<=', day).orderBy('r.day', 'desc').limit(30).select('m.status');
  let n = 0;
  for (const r of rows) { if (r.status === 'A') n += 1; else break; }
  return Math.max(n, 1);
}

const textOf = (name, cls, day, streak, many, school) => (streak >= many
  ? `${name} (${cls}) was not at school this morning, ${dmy(day)}. This is ${streak} school days in a row. Please call or come to the school today.`
  : `${name} (${cls}) was not at school this morning, ${dmy(day)}, and the school has no permission or sick note. If you know why, please tell the school.`) + (school ? ` ${school}` : '');
const smsOf = (name, day, streak) => `MUSABE: ${name} hakuwepo shuleni asubuhi ya leo (${day.split('-').reverse().join('/')})${streak > 1 ? `, siku ${streak} mfululizo` : ''}. Tafadhali wasiliana na shule. / ${name} was absent this morning.`;

// Send the alerts that are due. { schoolId, day, force (ignore the wait), req (the request of the person who pressed Send now), now }
async function run({ schoolId = null, day = today(), force = false, req = null, now = new Date() } = {}) {
  const by = req?.user?.id || null;
  const schools = schoolId ? [schoolId] : await db('roll_calls').where({ day, session: 'morning' }).distinct('school_id').pluck('school_id');
  let sent = 0;
  for (const sid of schools) {
    const set = await settingsOf(sid);
    if (!set.alerts_on && !force) continue;
    const cut = new Date(now.getTime() - (force ? 0 : set.wait_minutes) * 60000);
    const due = await db('roll_call_marks as m').join('roll_calls as r', 'r.id', 'm.roll_call_id').join('students as s', 's.id', 'm.student_id').join('classes as c', 'c.id', 'r.class_id')
      .join('schools as sc', 'sc.id', 'r.school_id')
      .where({ 'r.school_id': sid, 'r.day': day, 'r.session': 'morning', 'm.status': 'A', 's.status': 'active' })
      .whereRaw('coalesce(r.updated_at, r.taken_at) <= ?', [cut])
      .whereNotExists(db('absence_alerts as a').whereRaw('a.student_id = m.student_id').where('a.day', day).select(db.raw('1')))
      .select('m.student_id', 'r.id as roll_call_id', 'r.class_id', 's.full_name', 'c.name', 'c.short_name', 'c.stream', 'sc.short_name as school');
    let here = 0;
    for (const x of due) {
      const phones = [...new Set(await db('student_guardians').where({ student_id: x.student_id }).whereNotNull('phone').pluck('phone'))].filter(Boolean);
      const made = await db.transaction(async (trx) => {
        const streak = await streakOf(trx, x.student_id, x.class_id, day);
        const many = streak >= set.streak_days;
        const body = textOf(x.full_name, classLabel(x), day, streak, set.streak_days, '').slice(0, 500);
        const [a] = await trx('absence_alerts').insert({ school_id: sid, student_id: x.student_id, day, roll_call_id: x.roll_call_id, streak, body, phones: phones.length,
          sms: !set.sms_on ? 'off' : phones.length ? 'off' : 'no_phone', sent_by: by }).onConflict(['student_id', 'day']).ignore().returning(['id', 'streak']);
        if (!a) return null;
        await notice(trx, { studentId: x.student_id, schoolId: sid, kind: 'absence', title: many ? `Absent ${streak} days in a row` : 'Absent today', body, ref: `ABS${day}` });
        return { id: a.id, streak, many };
      });
      if (!made) continue;
      sent += 1; here += 1;
      if (set.sms_on && phones.length) {
        let ok = true;
        for (const p of phones) { try { ok = (await sms.send(p, smsOf(x.full_name, day, made.streak))) && ok; } catch { ok = false; } }
        await db('absence_alerts').where({ id: made.id }).update({ sms: ok ? 'sent' : 'failed' });
      }
    }
    if (here) await audit(req || system, 'absence.alerts', `Absence alerts sent to parents for ${day}: ${here} pupil${here > 1 ? 's' : ''}`, { schoolId: sid, detail: { day } });
  }
  return { sent };
}

// After a roll call is saved again: alerts of pupils of this class who are no longer absent that morning are withdrawn.
async function corrected(classId, day, req) {
  const rows = await db('absence_alerts as a').join('roll_calls as r', function on() { this.on('r.class_id', db.raw('?', [classId])).andOn('r.day', 'a.day'); })
    .join('roll_call_marks as m', function on() { this.on('m.roll_call_id', 'r.id').andOn('m.student_id', 'a.student_id'); }).join('students as s', 's.id', 'a.student_id')
    .where({ 'a.day': day, 'a.status': 'sent', 'r.session': 'morning' }).whereNot('m.status', 'A').select('a.id', 'a.school_id', 'a.student_id', 'a.sms', 'm.status', 's.full_name');
  const said = { P: 'present', L: 'late (at school)', S: 'sick (the school knows)', R: 'away with permission' };
  for (const a of rows) {
    await db.transaction(async (trx) => {
      await trx('absence_alerts').where({ id: a.id }).update({ status: 'withdrawn', withdrawn_at: trx.fn.now(), withdraw_note: `Roll call corrected: ${said[a.status] || a.status}`.slice(0, 200) });
      await notice(trx, { studentId: a.student_id, schoolId: a.school_id, kind: 'absence', title: 'Correction: not absent',
        body: `Sorry: the message that ${a.full_name} was absent on ${dmy(day)} was a mistake. The roll call was corrected: ${said[a.status] || 'at school'}.`, ref: `ABS${day}` });
    });
    if (a.sms === 'sent') {
      const phones = [...new Set(await db('student_guardians').where({ student_id: a.student_id }).whereNotNull('phone').pluck('phone'))];
      for (const p of phones) { try { await sms.send(p, `MUSABE: Samahani, ujumbe kwamba ${a.full_name} hakuwepo shuleni ulikuwa kosa. / Sorry, the absence message was a mistake.`); } catch { /* the app notice is enough */ } }
    }
  }
  if (rows.length) await audit(req || system, 'absence.withdraw', `Absence alerts withdrawn after the roll call was corrected: ${rows.length}`, { schoolId: rows[0].school_id, detail: { day, classId } });
  return rows.length;
}

module.exports = { run, corrected, settingsOf, DEFAULTS, smsOf };
