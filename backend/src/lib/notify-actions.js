// Buttons on a notification (2026-12-17). Every notification can be marked read / unread and set aside ("Ignore");
// some can be answered right there, without opening another page:
// - a comment on the school calendar (Head Master, School Admin): Reply, Mark as done;
// - a reply to a calendar comment (Assistant Director, or the school): Reply;
// - a parent asking to see a child in the parents' app (School Admin): Link the child (opens the page), Say no (with an answer);
// - a duty report (Second Master, Head Master): Reply (a note to the Teacher on Duty), Mark as read.
// Each button calls the same API as the page it belongs to, so the same rules and checks apply.
// A button is offered only while it still makes sense (the comment is not done yet, the request still waits...).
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

  // Parents' app requests: the School Admin links the child (on the page, to choose the child) or says no here.
  const pr = want('parent.request').filter(({ d }) => d.requestId);
  if (pr.length && roles.some((r) => pageAccess(r, 'students') === 'f')) {
    const waiting = new Set((await db('parent_requests').whereIn('id', pr.map(({ d }) => d.requestId)).where({ status: 'pending' }).select('id')).map((x) => x.id));
    for (const { r, d } of pr) {
      if (!waiting.has(d.requestId)) { out.set(r.id, [{ key: 'open', label: 'See requests', type: 'open', to: '/students/parents' }]); continue; }
      out.set(r.id, [
        { key: 'link', label: 'Link the child', type: 'open', to: '/students/parents', tone: 'primary' },
        { key: 'no', label: 'Say no', type: 'reply', url: `/parent-requests/${d.requestId}/reject`, field: 'answer', placeholder: 'Answer for the parent (they read it in the app)…', tone: 'danger' },
      ]);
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
  return out;
}

module.exports = { actionsFor, detailOf };
