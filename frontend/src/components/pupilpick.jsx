// Find a pupil by name or admission number (2026-12-08). `url` is the search endpoint (returns { pupils: [{ id, name, admissionNo, className }] }).
import { useEffect, useState } from 'react';
import { api } from '../api';

export default function PupilPick({ url, school = '', onPick, label = 'Pupil', note, autoFocus = true }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (q.trim().length < 2) return undefined;
    const t = setTimeout(() => api.get(`${url}?${[school, `q=${encodeURIComponent(q.trim())}`].filter(Boolean).join('&')}`)
      .then((x) => { setList(x.pupils); setError(''); }).catch((e) => { setList([]); setError(e.message); }), 250);
    return () => clearTimeout(t);
  }, [q, url, school]);
  return (
    <div className="stack">
      <label>{label}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type the pupil's name or admission number" autoFocus={autoFocus} /></label>
      {error && <p className="err" role="alert">{error}</p>}
      {q.trim().length >= 2 && list && (!list.length ? <p className="small muted">No pupil found.</p> : (
        <div className="stack" style={{ gap: 4, maxHeight: 260, overflow: 'auto' }}>{list.map((p) => {
          const why = note ? note(p) : '';
          return (
            <button key={p.id} type="button" className="btn" style={{ justifyContent: 'space-between', gap: 10, whiteSpace: 'normal', textAlign: 'left', height: 'auto', minHeight: 36 }} disabled={!!why} onClick={() => onPick(p)}>
              <span><b>{p.name}</b> <span className="muted">{p.admissionNo} · {p.className || 'no class'}</span></span>
              <span className="small" style={{ flexShrink: 0 }}>{why || 'Choose'}</span>
            </button>
          );
        })}</div>
      ))}
    </div>
  );
}
