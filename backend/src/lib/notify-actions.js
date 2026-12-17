// Buttons on a notification (2026-12-17). Every notification can be marked read / unread and set aside ("Ignore");
// some can be answered right there, without opening another page:
// - a comment on the school calendar (Head Master, School Admin): Reply, Mark as done;
// - a reply to a calendar comment (Assistant Director, or the school): Reply;
// - a parent asking to see a child in the parents' app (School Admin): Open request (the decision is made on the page);
// - a duty report (Second Master, Head Master): Reply (a note to the Teacher on Duty), Mark as read.
// Each button calls the same API as the page it belongs to, so the same rules and checks apply.
// A button is offered only while it still makes sense (the comment is not done yet, the request still waits...).
// Every other notification gets one "Open" button to the record itself (a requisition, an order, an LPO...).
// Nothing is approved, signed or refused from a notification: "Open to approve" opens the record, and the person
// approves it there, where they can see all of it (2026-12-17, the owner's rule).
//
// Shape: { key, label, type: 'post' | 'reply' | 'open', url (API path after /api), body, field (reply text goes in body[field]),
//          placeholder, to (page, for 'open'), tone: 'primary' | 'danger' | '' }
const db = require('../db');
const { pageAccess } = require('../auth/roles');
const { WRITERS, APPROVER } = require('./calendar-core');

const detailOf = (r) => (typeof r.detail === 'string' ? JSON.parse(r.detail || '{}') : r.detail || {}) || {};

async function actionsFor(rows, user) {
  const roles = user.roles?.length ? user.roles.map((r) => r.role) : [user.role];
  const has = (list) => roles.some((r) => list.includes(r));
  const out = new Map();
  const want = (action) => rows.filter((r) => r.action === action).map((r) => ({ r, d: detailOf(r) }));

  // Calendar comments and replies.
  const cal = [...want('calendar.comment'), ...want('calendar.reply')].filter(({ d }) => d.commentId);
  if (cal.length && (has(WRITERS) || has([APPROVER])) && roles.some((r) => pageAccess(r, 'calendar'))) {
    const ids = cal.flatMap(({ d }) => [d.commentId, d.replyTo]).filter(Boolean);
    const rowsC = new Map((await db('school_calendar_comments').whereIn('id', ids).select('id', 'reply_to', 'done_at', 'school_id')).map((c) => [c.id, c]));
    for (const { r, d } of cal) {
      const c = rowsC.get(d.commentId);
      if (!c) continue; // taken back by its writer
      const root = c.reply_to ? rowsC.get(c.reply_to) : c;
      const list = [{ key: 'reply', label: 'Reply', type: 'reply', url: `/calendar/comments/${c.id}/reply`, field: 'body', placeholder: 'Write your reply…', tone: 'primary' }];
      if (r.action === 'calendar.comment' && has(WRITERS) && root && !root.done_at) list.push({ key: 'done', label: 'Mark as done', type: 'post', url: `/calendar/comments/${root.id}/done`, body: { done: true } });
      list.push({ key: 'open', label: 'Open calendar', type: 'open', to: '/school-year' });
      out.set(r.id, list);
    }
  }

  // Parents' app requests: the School Admin checks the phone and the child on the page, and decides there.
  const pr = want('parent.request').filter(({ d }) => d.requestId);
  if (pr.length && roles.some((r) => pageAccess(r, 'students') === 'f')) {
    const waiting = new Set((await db('parent_requests').whereIn('id', pr.map(({ d }) => d.requestId)).where({ status: 'pending' }).select('id')).map((x) => x.id));
    for (const { r, d } of pr) {
      out.set(r.id, [waiting.has(d.requestId)
        ? { key: 'open', label: 'Open to answer', type: 'open', to: '/students/parents', tone: 'primary' }
        : { key: 'open', label: 'See requests', type: 'open', to: '/students/parents' }]);
    }
  }

  // Duty reports: the Second Master or the Head Master reads it, with a note back if wanted.
  const dr = want('duty.report');
  if (dr.length && has(['second', 'head'])) {
    const found = new Map();
    for (const { r, d } of dr) {
      const day = /(\d{4}-\d{2}-\d{2})/.exec(r.summary || '')?.[1];
      const q = d.reportId ? db('duty_reports').where({ id: d.reportId }) : db('duty_reports').where({ school_id: r.school_id, written_by: r.user_id, day: day || '1900-01-01' });
      const rep = await q.first('id', 'seen_at', 'school_id');
      if (rep && rep.school_id === user.school_id) found.set(r.id, rep);
    }
    for (const { r } of dr) {
      const rep = found.get(r.id);
      if (!rep) continue;
      out.set(r.id, rep.seen_at ? [{ key: 'open', label: 'Open report', type: 'open', to: '/duty?tab=report' }] : [
        { key: 'seen', label: 'Mark as read', type: 'post', url: `/duty/reports/${rep.id}/seen`, body: {}, tone: 'primary' },
        { key: 'reply', label: 'Reply', type: 'reply', url: `/duty/reports/${rep.id}/seen`, field: 'note', placeholder: 'A note back to the Teacher on Duty…' },
        { key: 'open', label: 'Open report', type: 'open', to: '/duty?tab=report' },
      ]);
    }
  }
  // Late receipts (paid, items not given yet), 2026-12-18: the library gives the items; administration can see the
  // receipt and remind the library. Once the items are given, only "See receipt" is left.
  const late = [...want('receipt.late'), ...want('receipt.remind')].filter(({ d }) => d.receiptId);
  if (late.length) {
    const recs = new Map((await db('receipts').whereIn('id', late.map(({ d }) => d.receiptId)).select('id', 'number', 'status', 'school_id')).map((x) => [x.id, x]));
    const give = roles.some((r) => pageAccess(r, 'give') === 'f');
    const see = roles.some((r) => pageAccess(r, 'receipts'));
    for (const { r, d } of late) {
      const rec = recs.get(d.receiptId);
      if (!rec) continue;
      const open = ['waiting', 'part'].includes(rec.status);
      const list = [];
      if (open && give && rec.school_id === user.school_id) list.push({ key: 'give', label: 'Give items', type: 'open', to: `/give?q=${encodeURIComponent(rec.number)}&give=${rec.id}`, tone: 'primary' });
      if (open && see && r.action === 'receipt.late' && !give) list.push({ key: 'remind', label: 'Remind the library', type: 'post', url: `/receipts/${rec.id}/remind`, body: {}, tone: 'primary' });
      if (see) list.push({ key: 'open', label: open ? 'See receipt' : 'See receipt (given)', type: 'open', to: `/receipts?receipt=${rec.id}` });
      else if (!open && give) list.push({ key: 'open', label: 'See receipt (given)', type: 'open', to: `/give?q=${encodeURIComponent(rec.number)}` });
      if (list.length) out.set(r.id, list);
    }
  }
  return out;
}

// Where "Open" goes: the record itself when the page can show one, else the page. Only pages this person may open.
const DEEP = [
  // [action, page, detail key, table, link to the record, link to the list]
  [/^order\./, 'orders', 'orderId', 'orders', (id) => `/orders/${id}`, '/orders'],
  [/^requisition\./, 'requisitions', 'requisitionId', 'requisitions', (id) => `/requisitions/${id}`, '/requisitions'],
  [/^(requisition|order)\./, 'orders', 'orderId', 'orders', (id) => `/orders/${id}`, '/orders'],
  [/^payment\./, 'payments', 'paymentId', 'payment_requests', (id) => `/payments/${id}`, '/payments'],
  [/^payment\./, 'requisitions', 'requisitionId', 'requisitions', (id) => `/requisitions/${id}`, '/requisitions'],
  [/^purchase\./, 'purchases', 'purchaseId', 'purchases', (id) => `/purchases/form/${id}`, '/purchases'],
  [/^lpo\./, 'lpo', 'lpoId', 'lpos', (id) => `/lpo/${id}`, '/lpo'],
  [/^contract\./, 'contracts', 'contractId', 'contracts', (id) => `/contracts/${id}`, '/contracts'],
  [/^payroll\./, 'payroll', 'runId', 'payroll_runs', (id) => `/payroll/run/${id}`, '/payroll'],
  [/^discipline\./, 'discipline', 'caseId', 'discipline_cases', (id) => `/discipline/${id}`, '/discipline'],
  [/^prefect\./, 'prefects', 'electionId', 'prefect_elections', (id) => `/prefects/election/${id}`, '/prefects'],
  [/^hpack\./, 'holiday', 'packageId', 'holiday_packages', (id) => `/holiday/${id}`, '/holiday'],
  [/^bank\./, 'bank', 'bankPaperId', 'bank_papers', (id) => `/bank/paper/${id}`, '/bank'],
  [/^examset\./, 'marks', 'examSetId', 'exam_sets', (id) => `/marks?set=${id}`, '/marks'],
  [/^support\./, 'support', 'planId', 'support_plans', (id) => `/support/${id}`, '/support'],
  [/^(requisition|order)\./, 'orders', null, null, null, '/orders'],
  [/^grn\./, 'grn', null, null, null, '/grn'],
  [/^note\./, 'notes', null, null, null, '/notes'],
  [/^finding\./, 'intaudit', null, null, null, '/intaudit'],
  [/^holiday\./, 'schoolyear', null, null, null, '/school-year'],
  [/^count\./, 'counts', null, null, null, '/counts'],
  // Sold while the library has none: the store-keeper sends the stock (Send stock).
  [/^receipt\.short$/, 'stockin', null, null, null, '/stock-in'],
  [/^issue\./, 'stock', null, null, null, '/stock'],
];
const rolesOf = (user) => (user.roles?.length ? user.roles.map((x) => x.role) : [user.role]);

// Where "Open" goes, for a page of notifications: the record itself when it still exists, else the list.
// Only pages this person may open. Returns Map(audit id → { to, gone }).
async function openLinks(rows, user) {
  const { linkFor } = require('./notify');
  const roles = rolesOf(user);
  const plan = new Map(); const want = new Map(); // table → Set(ids)
  for (const r of rows) {
    const d = detailOf(r);
    const row = DEEP.find(([re, page, key]) => re.test(r.action) && roles.some((x) => pageAccess(x, page)) && (!key || d[key]));
    if (row) {
      const [, , key, table, one, list] = row;
      const id = key ? Number(d[key]) : null;
      plan.set(r.id, { table, id, one, list });
      if (table && id) want.set(table, (want.get(table) || new Set()).add(id));
      continue;
    }
    const l = roles.map((role) => linkFor(r.action, role)).find(Boolean);
    if (l) plan.set(r.id, { list: l });
  }
  const alive = new Map();
  for (const [table, ids] of want) alive.set(table, new Set((await db(table).whereIn('id', [...ids]).pluck('id')).map(Number)));
  const out = new Map();
  for (const [aid, p] of plan) {
    if (!p.table) out.set(aid, { to: p.list });
    else if (alive.get(p.table)?.has(p.id)) out.set(aid, { to: p.one(p.id) });
    else out.set(aid, { to: p.list, gone: true }); // removed since: open the list instead
  }
  return out;
}

// The words on "Open", from what the person has to do ("Requisitions to sign" gives "Open to sign").
function openLabel(why, todo) {
  if (!todo) return 'Open';
  const w = String(why || '').toLowerCase();
  const verbs = [[/decide/, 'Open to decide'], [/approve|authori[sz]e/, 'Open to approve'], [/\bsign/, 'Open to sign'], [/certify/, 'Open to certify'],
    [/confirm|receive|coming to your|not yet confirmed/, 'Open to confirm'], [/waiting for approval/, 'Open to approve'], [/check|count|say they paid|goods to check/, 'Open to check'], [/answer|stock requests waiting/, 'Open to answer'],
    [/correct|sent back/, 'Open to correct'], [/\bmark\b|papers for you/, 'Open to mark'], [/prepare/, 'Open to prepare'], [/to read/, 'Open to read'],
    [/give|pay out|money to/, 'Open to give out'], [/buy|order|send/, 'Open to buy or send']];
  return (verbs.find(([re]) => re.test(w)) || [null, 'Open'])[1];
}

// Add the "Open" button where a notification has none yet. Work waiting for you: the main (green) button.
// When the record was removed since, the button opens the list and the notification no longer needs you.
function withOpen(list, link, why, todo) {
  if (!link?.to || list.some((a) => a.type === 'open')) return list;
  if (link.gone) return [...list, { key: 'open', label: 'Open the list', type: 'open', to: link.to }];
  const main = todo && !list.some((a) => a.tone === 'primary');
  return [...list, { key: 'open', label: openLabel(why, todo), type: 'open', to: link.to, tone: main ? 'primary' : '' }];
}

module.exports = { actionsFor, detailOf, openLinks, openLabel, withOpen };
