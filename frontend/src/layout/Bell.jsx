/* eslint-disable react-refresh/only-export-components */
// The bell in the top bar: live notifications with a sound.
// What each person is told about is decided on the server (backend/src/lib/notify.js). Since 2026-12-17 each
// notification is read on its own (opening the bell marks nothing), and some can be answered from here.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { Empty, Icon, useToast, Loading } from '../components/ui';
import { NotificationRow, useNotifyState } from '../components/notify';

// ---- sound: a short two-note chime made in the browser (no sound file needed) ----
let ctx = null;
function audio() {
  try { ctx ||= new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
// Browsers only allow sound after the person has clicked or tapped once.
if (typeof window !== 'undefined') {
  const unlock = () => { audio(); window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}
export function chime() {
  const a = audio();
  if (!a) return;
  const t = a.currentTime;
  [[880, 0], [1318.5, 0.13]].forEach(([f, d]) => {
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + d);
    g.gain.exponentialRampToValueAtTime(0.25, t + d + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.45);
    o.connect(g).connect(a.destination);
    o.start(t + d); o.stop(t + d + 0.5);
  });
}

export default function Bell() {
  const { user } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const last = useRef(null); // newest notification id we have already announced

  // New list from the server: announce the newest one if it is new (sound, toast, pop-up).
  const handle = useCallback((d) => {
    setData(d); setItems(d.items);
    const newest = d.items[0];
    if (last.current !== null && newest && newest.id > last.current && newest.unread) {
      if (user.preferences?.sound !== false) chime();
      toast(newest.summary);
      if (document.hidden && window.Notification?.permission === 'granted') {
        try { new window.Notification('Musabe Schools', { body: newest.summary, icon: '/musabe-logo.png', tag: 'musabe' }); } catch { /* not allowed */ }
      }
    }
    last.current = newest ? Math.max(newest.id, last.current || 0) : (last.current ?? 0);
  }, [toast, user.preferences?.sound]);
  // The bell shows the latest notifications still in the inbox (not set aside).
  const load = useCallback(() => api.get('/notifications?box=inbox&limit=8').then(handle).catch(() => {}), [handle]);
  const state = useNotifyState(setItems, load);

  useEffect(() => { load(); }, [load]);
  useLive(['audit', 'item', 'notifications'], load);

  // Number of unread in the browser tab title, e.g. "(3) Musabe Schools"
  useEffect(() => {
    document.title = data?.unread ? `(${data.unread}) Musabe Schools` : 'Musabe Schools System';
  }, [data?.unread]);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [open]);

  // Opening the bell no longer marks everything as read: each one is read when it is opened, or with "Mark all as read".
  const readAll = async () => {
    setItems((l) => l.map((i) => ({ ...i, unread: false }))); setData((d) => d && { ...d, unread: 0 });
    try { await api.post('/notifications/read-all', {}); } catch (e) { toast.error(e.message); load(); }
  };

  const n = data?.unread || 0;
  const shown = items.filter((i) => !i.done);
  return (
    <div className="bell" ref={box}>
      <button className="bbtn" onClick={() => setOpen(!open)} aria-label={n ? `${n} unread notifications` : 'Notifications'} aria-expanded={open}>
        <Icon name="bell" />{n > 0 && <span className="bcount">{n > 99 ? '99+' : n}</span>}
      </button>
      {open && (
        <div className="bdrop" role="dialog" aria-label="Notifications">
          <div className="bhead"><b>Notifications{n > 0 && <span className="bnew">{n} unread</span>}</b>
            <span className="row" style={{ gap: 4 }}>
              {n > 0 && <button type="button" className="btn sm" onClick={readAll}>Mark all as read</button>}
              <Link to="/settings#notifications" onClick={() => setOpen(false)} title="Notification settings" aria-label="Notification settings" className="nt"><Icon name="gear" /></Link>
            </span>
          </div>
          {!data ? <Loading /> : !shown.length ? <Empty icon="bell" title="You are up to date">New notifications for your work show here.</Empty> : (
            <div className="blist">
              {shown.map((i) => <NotificationRow key={i.id} item={i} state={state} compact onOpen={() => setOpen(false)} onActed={load} />)}
            </div>
          )}
          <Link className="ball" to="/notifications" onClick={() => setOpen(false)}>See all notifications</Link>
        </div>
      )}
    </div>
  );
}
