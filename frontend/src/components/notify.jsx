/* eslint-disable react-refresh/only-export-components */
// One notification row, used by the bell and by the Notifications page (2026-12-17).
// - Each type has its own icon and colour (from the server: kind, icon).
// - Opening one marks only that one as read. The small buttons on the right mark it read / unread, or set it aside (Ignore).
// - Some notifications can be answered right here: Reply (a text box opens under it), Mark as read, Mark as done.
//   Approve, sign, check… only OPEN the record ("Open to approve"); the person approves it there.
//   The server says which buttons fit (backend/src/lib/notify-actions.js); a button that worked moves the notification to Done.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { Icon, fmtWhen, useToast } from './ui';
import '../styles/notifications.css';

// Change one notification on the server. `patch` is what the list shows at once (it changes back if the server says no).
export function useNotifyState(setItems, onChanged) {
  const toast = useToast();
  const change = async (item, patch, call) => {
    setItems((list) => list.map((i) => (i.id === item.id ? { ...i, ...patch } : i)));
    try { await call(); onChanged?.(); } catch (e) {
      setItems((list) => list.map((i) => (i.id === item.id ? item : i)));
      toast.error(e.message);
    }
  };
  return {
    read: (item, read = true) => (item.unread === !read ? null : change(item, { unread: !read }, () => api.post(`/notifications/${item.id}/read`, { read }))),
    done: (item, done = true, quiet = false) => change(item, { done, unread: false }, async () => {
      await api.post(`/notifications/${item.id}/done`, { done });
      if (!quiet) toast(done ? 'Moved to Done' : 'Back in your notifications', done ? { action: { label: 'Undo', onClick: () => api.post(`/notifications/${item.id}/done`, { done: false }).then(onChanged) } } : {});
    }),
  };
}

export function NotificationRow({ item, state, compact, onOpen, onActed }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [reply, setReply] = useState(null);   // the 'reply' action being written
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const open = () => { state.read(item, true); onOpen?.(); };
  const run = async (a, body) => {
    if (a.type === 'open') { state.read(item, true); onOpen?.(); navigate(a.to); return; }
    setBusy(a.key); setError('');
    try {
      await api.post(a.url, body ?? a.body ?? {});
      setReply(null); setText('');
      toast.success(a.type === 'reply' ? 'Sent' : `${a.label}: done`);
      await state.done(item, true, true);
      onActed?.();
    } catch (e) { setError(e.message); } finally { setBusy(''); }
  };
  const send = (e) => { e.preventDefault(); if (text.trim().length >= 2) run(reply, { ...(reply.body || {}), [reply.field]: text.trim() }); };

  const meta = [item.by || 'System', item.byRole, item.school].filter(Boolean).join(' · ');
  const Body = item.link ? Link : 'div';
  // In the bell: at most two buttons; "Open" only when it is the main one (work waiting for you).
  const shown = compact ? [...item.actions.filter((a) => a.type !== 'open'), ...item.actions.filter((a) => a.type === 'open' && a.tone === 'primary')].slice(0, 2) : item.actions;
  return (
    <article className={`nrow k-${item.kind}${item.unread ? ' unread' : ''}${item.done ? ' isdone' : ''}${busy && busy !== 'open' ? ' sending' : ''}`} aria-label={`${item.kindLabel}: ${item.summary}`}>
      <span className="nic" aria-hidden="true"><Icon name={item.icon} /></span>
      <div className="nmain">
        <Body className="nbody" {...(item.link ? { to: item.link, onClick: open } : { onClick: open, role: 'button', tabIndex: 0, onKeyDown: (e) => { if (e.key === 'Enter') open(); } })}>
          <span className="ntop">
            <span className="nkind">{item.kindLabel}</span>
            {item.todo && !item.done && <span className="nneed">Needs you</span>}
            {item.gone && <span className="ngone" title="The record this is about was removed after this notification">Removed since</span>}
            <time dateTime={item.at}>{fmtWhen(item.at)}</time>
          </span>
          <b className="ntitle">{item.summary}</b>
          <span className="nmeta">{meta}{item.why && !compact ? <> · <i>{item.why}</i></> : null}</span>
        </Body>
        {shown.length > 0 && !item.done && (
          <div className="nacts">
            {shown.map((a) => (
              <button key={a.key} type="button" className={`btn sm${a.tone === 'primary' ? ' p' : ''}${a.tone === 'danger' ? ' danger' : ''}`} disabled={!!busy}
                aria-expanded={a.type === 'reply' ? reply?.key === a.key : undefined}
                onClick={() => (a.type === 'reply' ? setReply(reply?.key === a.key ? null : a) : run(a))}>
                {busy === a.key ? '…' : a.label}
              </button>
            ))}
          </div>
        )}
        {reply && (
          <form className="nreply" onSubmit={send}>
            <textarea autoFocus rows={2} maxLength={1000} value={text} placeholder={reply.placeholder} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e); if (e.key === 'Escape') setReply(null); }} />
            <div className="row">
              <button className={`btn sm${reply.tone === 'danger' ? ' danger-bg' : ' p'}`} disabled={!!busy || text.trim().length < 2}>{busy ? 'Sending…' : reply.tone === 'danger' ? 'Send answer' : 'Send reply'}</button>
              <button type="button" className="btn sm" onClick={() => setReply(null)}>Cancel</button>
            </div>
          </form>
        )}
        {error && <p className="err small" role="alert">{error}</p>}
      </div>
      <div className="nside">
        {item.unread && <span className="ndot" title="Unread" />}
        <div className="ntools">
          {item.done
            ? <button type="button" className="nt" title="Back to notifications" aria-label="Back to notifications" onClick={() => state.done(item, false)}><Icon name="inbox" /></button>
            : <>
              <button type="button" className="nt" title={item.unread ? 'Mark as read' : 'Mark as unread'} aria-label={item.unread ? 'Mark as read' : 'Mark as unread'} onClick={() => state.read(item, item.unread)}>
                <Icon name={item.unread ? 'check' : 'mail'} />
              </button>
              <button type="button" className="nt" title="Ignore (move to Done)" aria-label="Ignore" onClick={() => state.done(item, true)}><Icon name="x" /></button>
            </>}
        </div>
      </div>
    </article>
  );
}

// Today, Yesterday, This week, Earlier.
export function dayGroup(iso) {
  const d = new Date(iso); const now = new Date();
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86400000);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 7 ? 'This week' : 'Earlier';
}
