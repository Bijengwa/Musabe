// Terms and holidays editor (2026-12-04): pick the days of Term I, the June program and Term II on the calendar itself.
// The four calendar views are in components/calendar/.
import { useMemo, useState } from 'react';
import { api } from '../api';
import { ErrorNote, useToast } from './ui';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const nice = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const COLOR = { term: '#2f7d4f', break: '#d9a21b', holiday: '#c2603a', exam: '#3b82f6' };
// Terms and holidays as plain periods
function periods(cal) {
  const out = [];
  for (const t of cal?.terms || []) {
    if (!t.opensOn || !t.closesOn) continue;
    if (t.breakFrom && t.breakTo) {
      out.push({ kind: 'term', label: `Term ${t.term}`, from: t.opensOn, to: t.breakFrom });
      out.push({ kind: 'break', label: `Term ${t.term} short break`, from: t.breakFrom, to: t.breakTo });
      out.push({ kind: 'term', label: `Term ${t.term}`, from: t.breakTo, to: t.closesOn });
    } else out.push({ kind: 'term', label: `Term ${t.term}`, from: t.opensOn, to: t.closesOn });
  }
  for (const h of cal?.holidays || []) if (h.fromDate && h.toDate) out.push({ kind: 'holiday', label: h.name, from: h.fromDate, to: h.toDate, classes: h.classes });
  for (const x of cal?.exams || []) out.push({ kind: 'exam', label: `${x.title} (Term ${x.term})`, from: x.from, to: x.to, classes: x.classes });
  return out.sort((a, b) => (a.from < b.from ? -1 : 1));
}
const RANK = { term: 1, holiday: 2, exam: 2, break: 3 };
const kindOf = (ps, day) => { let k = null; for (const p of ps) if (day >= p.from && day <= p.to && (!k || RANK[p.kind] > RANK[k])) k = p.kind; return k; };

function MonthGrid({ year, month, ps, onDay: click }) {
  const first = (new Date(year, month, 1).getDay() + 6) % 7;
  const n = new Date(year, month + 1, 0).getDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: n }, (_, i) => i + 1)];
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 10, background: 'var(--surface)' }}>
      <b style={{ display: 'block', marginBottom: 6 }}>{MONTHS[month]}</b>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, textAlign: 'center', fontSize: 12 }}>
        {DAYS.map((d, i) => <span key={i} className="muted">{d}</span>)}
        {cells.map((d, i) => {
          if (!d) return <span key={i} />;
          const day = iso(year, month, d);
          const k = kindOf(ps, day);
          return (
            <button key={i} type="button" onClick={() => click && click(day)} title={k || ''}
              style={{ border: 0, borderRadius: 6, padding: '4px 0', background: k ? COLOR[k] : 'transparent', color: k ? '#fff' : 'inherit', cursor: click ? 'pointer' : 'default', font: 'inherit' }}>
              {d}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Legend() {
  return (
    <div className="row small" style={{ gap: 16, marginBottom: 10, flexWrap: 'wrap' }}>
      {[['term', 'Term'], ['exam', 'Exams'], ['break', 'Short break'], ['holiday', 'Holiday / June program']].map(([k, l]) => <span key={k}><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: COLOR[k], marginRight: 6 }} />{l}</span>)}
    </div>
  );
}

// ---------- Terms: pick the days on the calendar ----------
export function TermsView({ cal, year, school, onChanged, onProgram }) {
  const toast = useToast();
  const term = (n) => cal.terms.find((t) => t.term === n);
  const june = useMemo(() => cal.holidays.find((h) => /june/i.test(h.name)) || cal.holidays.find((h) => h.fromDate > (term(1)?.closesOn || '0') && h.toDate < (term(2)?.opensOn || '9')) || null, [cal]);  // eslint-disable-line react-hooks/exhaustive-deps
  const start = () => ({
    t1: { from: term(1)?.opensOn || '', to: term(1)?.closesOn || '' }, b1: { from: term(1)?.breakFrom || '', to: term(1)?.breakTo || '' },
    t2: { from: term(2)?.opensOn || '', to: term(2)?.closesOn || '' }, b2: { from: term(2)?.breakFrom || '', to: term(2)?.breakTo || '' },
    jp: { from: june?.fromDate || '', to: june?.toDate || '' },
  });
  const [r, setR] = useState(start);
  const [active, setActive] = useState('t1');
  const [anchor, setAnchor] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const can = cal.canWrite;
  const click = (day) => {
    if (!can) return;
    if (!anchor) { setR((x) => ({ ...x, [active]: { from: day, to: day } })); setAnchor(day); }
    else { setR((x) => ({ ...x, [active]: { from: day < anchor ? day : anchor, to: day < anchor ? anchor : day } })); setAnchor(null); }
  };
  const synth = useMemo(() => ({
    terms: [1, 2].map((n) => { const a = r[`t${n}`], b = r[`b${n}`]; return { term: n, opensOn: a.from, closesOn: a.to, breakFrom: b.from && b.to && b.from >= a.from && b.to <= a.to ? b.from : '', breakTo: b.from && b.to && b.from >= a.from && b.to <= a.to ? b.to : '' }; }),
    exams: cal.exams,
    holidays: [...cal.holidays.filter((h) => h.id !== june?.id), ...(r.jp.from && r.jp.to ? [{ name: june?.name || 'June program', fromDate: r.jp.from, toDate: r.jp.to, classes: june?.classes || [] }] : [])],
  }), [r, cal, june]);
  const ps = useMemo(() => periods(synth), [synth]);
  const dirty = (k) => JSON.stringify(r[k]) !== JSON.stringify(start()[k]);
  const run = async (fn, msg) => { setBusy(true); setError(''); try { await fn(); toast.success(msg); onChanged(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const saveTerm = (n) => run(() => api.post('/calendar/terms', { schoolId: school ? Number(school) : undefined, year, term: n, opensOn: r[`t${n}`].from, closesOn: r[`t${n}`].to, breakFrom: r[`b${n}`].from, breakTo: r[`b${n}`].to, studyDays: term(n)?.studyDays ?? '' }), `Term ${n === 1 ? 'I' : 'II'} saved`);
  const saveJune = () => run(() => (june ? api.put(`/calendar/holidays/${june.id}`, { fromDate: r.jp.from, toDate: r.jp.to }) : api.post('/calendar/holidays', { schoolId: school ? Number(school) : undefined, name: 'June holiday', fromDate: r.jp.from, toDate: r.jp.to })), 'June program days saved');
  const row = (k, label, save) => {
    const v = r[k];
    return (
      <div key={k} onClick={() => { setActive(k); setAnchor(null); }} style={{ cursor: 'pointer', padding: '8px 10px', borderRadius: 8, border: `1px solid ${active === k ? 'var(--accent, #2f7d4f)' : 'var(--line, #e5e7eb)'}`, marginLeft: k[0] === 'b' ? 16 : 0 }}>
        <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
          <div><b>{label}</b><div className="small muted">{v.from ? (v.from === v.to ? nice(v.from) : `${nice(v.from)} – ${nice(v.to)}`) : 'Not set. Click the first and the last day on the calendar.'}</div></div>
          <div className="row" style={{ gap: 6 }}>
            {k === 'jp' && june && <button className="btn sm" onClick={(e) => { e.stopPropagation(); onProgram(june.id); }}>Program</button>}
            {can && save && <button className="btn sm p" disabled={busy || !dirty(k) || !v.from || !v.to} onClick={(e) => { e.stopPropagation(); save(); }}>Save</button>}
          </div>
        </div>
      </div>
    );
  };
  return (
    <div className="row" style={{ gap: 20, alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <div className="stack" style={{ gap: 8, flex: '0 0 300px', maxWidth: '100%' }}>
        {can ? <p className="small muted" style={{ margin: 0 }}>Choose one below, then click its first day and its last day on the calendar. Then press Save.</p> : <p className="small muted" style={{ margin: 0 }}>Only the Head Master changes the terms.</p>}
        {row('t1', 'Term I', () => saveTerm(1))}{row('b1', 'Short break in Term I', null)}
        {row('jp', 'June program (holiday)', saveJune)}
        {row('t2', 'Term II', () => saveTerm(2))}{row('b2', 'Short break in Term II', null)}
        <p className="small muted" style={{ margin: 0 }}>A short break is saved together with its term.</p>
        <ErrorNote error={error} />
      </div>
      <div style={{ flex: 1, minWidth: 300 }}>
        <Legend />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 12 }}>
          {MONTHS.map((_, m) => <MonthGrid key={m} year={year} month={m} ps={ps} onDay={can ? click : undefined} />)}
        </div>
      </div>
    </div>
  );
}
