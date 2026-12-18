// Comments of the Assistant Director, under the calendar. What is shown, and what a new comment is about, follows the
// view: a day, a month, or the whole year. The school marks each one as done.
// Replies (2026-12-17): the school and the Assistant Director answer under a comment (also from Notifications).
import { useState } from 'react';
import { api } from '../../api';
import { ErrorNote, fmtWhen, useConfirm } from '../ui';
import { MONTHS, longDay } from './model';

const about = (c, year) => (c.scope === 'day' ? longDay(c.day) : c.scope === 'month' ? `${MONTHS[c.month - 1]} ${year}` : `Whole year ${year}`);

export function Comments({ view, year, month, day, school, list, error, reload, canWrite, canApprove, onGo }) {
  const confirm = useConfirm();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [answering, setAnswering] = useState(null); // comment id being answered
  const [answer, setAnswer] = useState('');
  const target = view === 'day' ? { scope: 'day', day } : view === 'month' ? { scope: 'month', month: month + 1 } : { scope: 'year' };
  const monthStart = `${year}-${String(month + 1).padStart(2, '0')}`;
  const replies = (list || []).filter((c) => c.replyTo);
  const shown = (list || []).filter((c) => !c.replyTo).filter((c) => (view === 'day' ? c.day === day
    : view === 'month' ? c.month === month + 1 || (c.day || '').startsWith(monthStart) : true));
  const run = async (work) => {
    setBusy(true); setFailed('');
    try { await work(); await reload(); } catch (e) { setFailed(e.message); } finally { setBusy(false); }
  };
  const add = (e) => {
    e.preventDefault();
    run(async () => { await api.post('/calendar/comments', { schoolId: school, year, body: text, ...target }); setText(''); });
  };
  const sendAnswer = (e, c) => {
    e.preventDefault();
    run(async () => { await api.post(`/calendar/comments/${c.id}/reply`, { body: answer }); setAnswer(''); setAnswering(null); });
  };
  const remove = async (c) => {
    if (await confirm({ title: 'Remove this comment?', body: c.body, ok: 'Remove', danger: true })) run(() => api.del(`/calendar/comments/${c.id}`));
  };
  const name = about(target, year);

  return (
    <section className="cal-card cal-comments" id="cal-comments" aria-label="Comments">
      <h2>Comments <small>{view === 'day' || view === 'month' ? name : `All of ${year}`}</small></h2>
      <ErrorNote error={error || failed} />
      {!shown.length && <p className="small muted">{list ? 'No comments here.' : 'Loading…'}</p>}
      <ul>
        {shown.map((c) => (
          <li key={c.id} className={c.doneAt ? 'done' : ''}>
            <div>
              {c.scope === 'year' ? <b>{about(c, year)}</b> : <button type="button" className="cal-link" onClick={() => onGo(c)}>{about(c, year)}</button>}
              <p>{c.body}</p>
              <span className="small muted">{c.by}, {fmtWhen(c.at)}{c.doneAt ? ` · Done by ${c.doneBy}, ${fmtWhen(c.doneAt)}` : ''}</span>
              {replies.filter((r) => r.replyTo === c.id).map((r) => (
                <div key={r.id} className="cal-reply"><p>{r.body}</p><span className="small muted">{r.by}, {fmtWhen(r.at)}</span></div>
              ))}
              {answering === c.id && (
                <form className="cal-replyform" onSubmit={(e) => sendAnswer(e, c)}>
                  <textarea autoFocus value={answer} rows={2} maxLength={1000} placeholder="Write your reply…" onChange={(e) => setAnswer(e.target.value)} />
                  <span className="row" style={{ gap: 6 }}>
                    <button className="btn sm p" disabled={busy || answer.trim().length < 2}>Send reply</button>
                    <button type="button" className="btn sm" onClick={() => setAnswering(null)}>Cancel</button>
                  </span>
                </form>
              )}
            </div>
            {(canWrite || canApprove) && answering !== c.id && <button type="button" className="btn sm" disabled={busy} onClick={() => { setAnswering(c.id); setAnswer(''); }}>Reply</button>}
            {canWrite && <button type="button" className="btn sm" disabled={busy} onClick={() => run(() => api.post(`/calendar/comments/${c.id}/done`, { done: !c.doneAt }))}>{c.doneAt ? 'Open again' : 'Mark as done'}</button>}
            {canApprove && c.mine && <button type="button" className="btn sm" disabled={busy} onClick={() => remove(c)}>Remove</button>}
          </li>
        ))}
      </ul>
      {canApprove && (
        <form onSubmit={add}>
          <label>Comment on {view === 'day' || view === 'month' ? name : `the whole year ${year}`}
            <textarea value={text} rows={2} maxLength={1000} onChange={(e) => setText(e.target.value)} />
          </label>
          <button className="btn p" disabled={busy || text.trim().length < 3}>Add comment</button>
          {view !== 'day' && <span className="small muted">To comment on one day, click that day first.</span>}
        </form>
      )}
    </section>
  );
}
