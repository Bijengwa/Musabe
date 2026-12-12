// My guide book (2026-12-08): how to do the work of a role in the system, step by step, ready to print.
// Words: backend/src/help/guide.js (the help chat uses the same words). Opened from the account menu and from Help.
// The Head Master, the School Admin and the head office can open the book of another role, to print it for their staff.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { ErrorNote, Icon, Loading, PageHead } from '../components/ui';
import './guide.css';

const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' });
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

export default function Guide() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const role = params.get('role') || '';
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api.get(`/help/guide${role ? `?role=${encodeURIComponent(role)}` : ''}`).then((x) => { if (live) { setD(x); setError(''); } }).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [role]);

  if (error) return <><PageHead title="Guide book" /><ErrorNote error={error} /></>;
  if (!d || (role && d.role !== role)) return <Loading rows={8} columns={2} />;
  const mine = d.role === user.role;
  const firsts = d.groups.reduce((a, g, i) => [...a, i ? a[i - 1] + d.groups[i - 1].pages.length : 1], []);
  const total = d.groups.reduce((t, g) => t + g.pages.length, 0);

  return (
    <div className="guide">
      <div className="no-print">
        <PageHead title={mine ? 'My guide book' : `Guide book: ${d.roleLabel}`} sub="How to do your work in the system, step by step. Print it or keep it open while you work.">
          {d.roles.length > 0 && (
            <label className="guide-pick">Role
              <select value={d.role} onChange={(e) => setParams(e.target.value === user.role ? {} : { role: e.target.value })}>
                {d.roles.map((r) => <option key={r.key} value={r.key}>{r.label}{r.key === user.role ? ' (mine)' : ''}</option>)}
              </select>
            </label>)}
          <button className="btn p" onClick={() => window.print()}><Icon name="file" /> Print</button>
        </PageHead>
      </div>

      <article className="guide-book">
        <header className="guide-cover">
          <div className="guide-kicker">Musabe Schools · Guide book</div>
          <h1>{d.roleLabel}</h1>
          <p className="guide-intro">{d.intro}</p>
          <p className="guide-date">{d.scope === 'all' ? 'Head office' : 'In one school'} · {today()}</p>
        </header>

        <nav className="guide-toc" aria-label="Contents">
          <h2>Contents</h2>
          <ol>
            <li><a href="#guide-work">Your work</a></li>
            {d.groups.map((g) => <li key={g.group}><a href={`#guide-${slug(g.group)}`}>{g.group}</a>: {g.pages.map((p) => p.title).join(', ')}</li>)}
            <li><a href="#guide-account">My account</a></li>
          </ol>
        </nav>

        <section id="guide-work" className="guide-section">
          <h2>Your work</h2>
          <div className="guide-cols">
            <div>
              <h3>Every day</h3>
              <ul className="guide-ticks">{d.daily.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
            {d.weekly.length > 0 && (
              <div>
                <h3>Every week, month or term</h3>
                <ul className="guide-ticks">{d.weekly.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>)}
          </div>
        </section>

        {d.groups.map((g, gi) => (
          <section key={g.group} id={`guide-${slug(g.group)}`} className="guide-section">
            <h2>{g.group}</h2>
            {g.pages.map((p, i) => <PageEntry key={p.key} n={firsts[gi] + i} p={p} />)}
          </section>))}

        <section id="guide-account" className="guide-section">
          <h2>My account</h2>
          <PageEntry n={total + 1} p={d.always} />
        </section>

        <footer className="guide-foot">Stuck? Ask the School Admin, or the office that does that work. Never share your password or PIN.</footer>
      </article>
    </div>
  );
}

function PageEntry({ n, p }) {
  return (
    <div className="guide-page">
      <h3><span className="guide-n">{n}</span> {p.title}{p.viewOnly && <span className="pill sm info">You can only look</span>}</h3>
      <p className="guide-what">{p.what}</p>
      <ol className="guide-steps">{p.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      {p.tips?.length > 0 && <ul className="guide-tips">{p.tips.map((t) => <li key={t}>{t}</li>)}</ul>}
    </div>
  );
}
