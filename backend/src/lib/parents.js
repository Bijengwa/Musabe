// Notices for the parents' app: what their child received from the library, paid for, returned, or was told.
// Written in the same transaction as the action, so a notice exists only if the action was saved.
// The app reads parent_notices for the children of the parent, and sets sent_at when delivered.
// A burst of notices (one per child) is one "parentmsg" event, after the transaction commits,
// so the staff screens can animate the message icon while notices go out to parents.
const { publish } = require('../realtime');

const timers = new Map();

function schedule(schoolId) {
  const key = schoolId == null ? 'all' : String(schoolId);
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(() => {
    timers.delete(key);
    publish({ topics: ['parentmsg'], schoolId: schoolId ?? null });
  }, 250));
}

// Tell signed-in staff that parent notices were just written. Pass the transaction when you have one.
function pulse(schoolId, trx) {
  const go = () => schedule(schoolId ?? null);
  if (trx && trx.executionPromise) trx.executionPromise.then(go, () => {});
  else go();
}

async function notice(trx, { studentId, schoolId, kind, title, body, ref = null }) {
  if (!studentId) return;
  await trx('parent_notices').insert({ student_id: studentId, school_id: schoolId, kind, title: String(title).slice(0, 120), body: String(body).slice(0, 1000), ref });
  pulse(schoolId, trx);
}

module.exports = { notice, pulse };
