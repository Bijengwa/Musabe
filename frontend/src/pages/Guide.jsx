// My guide book: the pages and the work of the role this person is using now.
// The words come from the server (backend/src/help/book.js), so they stay the same as the help chat.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { ErrorNote, Icon, PageHead, Panel } from '../components/ui';
import './guide.css';

const GROUP_ORDER = ['Start', 'People', 'Students', 'Library & sales', 'Store & barcodes', 'Office', 'Duty', 'Academic', 'System'];

export default function Guide() {
  const [book, setBook] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  useEffect(() => {
    let live = true;
    const path = role ? `/help/guide?role=${encodeURIComponent(role)}` : '/help/guide';
    api.get(path).then((d) => { if (live) { setBook(d); setError(''); } }).catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [role]);

  const query = q.trim().toLowerCase();
  const groups = useMemo(() => {
    if (!book) return [];
    const hit = (s) => !query || `${s.title} ${s.body}`.toLowerCase().includes(query);
    const map = new Map();
    for (const s of book.sections) {
      if (!hit(s)) continue;
      if (!map.has(s.group)) map.set(s.group, []);
      map.get(s.group).push(s);
    }
    return [...map.entries()].sort((a, b) => GROUP_ORDER.indexOf(a[0]) - GROUP_ORDER.indexOf(b[0]));
  }, [book, query]);
  const account = book ? book.account.filter((s) => !query || `${s.title} ${s.body}`.toLowerCase().includes(query)) : [];

  return (
    <div className="guide">
      <PageHead title="My guide book" sub={book ? `${book.label}. Only the pages of the role you are using now.` : 'The pages of the role you are using now.'}>
        {book?.roles?.length > 0 && (
          <label className="g-role">Role
            <select value={role || book.role} onChange={(e) => setRole(e.target.value)} aria-label="Whose guide book">
              {book.roles.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </select>
          </label>
        )}
      </PageHead>
      <ErrorNote error={error} />
      {!book && !error && <Panel><p className="muted">Opening your book…</p></Panel>}
      {book && (
        <>
          <section className="g-intro">
            <div className="g-kicker">{book.scope === 'all' ? 'All schools' : 'Your school'} · {book.label}</div>
            <p>{book.intro}</p>
            <ol>{book.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          </section>
          <div className="g-find">
            <Icon name="search" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a page or a job, for example fees, roll call, receipt" aria-label="Search this guide" />
          </div>
          {groups.map(([name, sections]) => (
            <section key={name} className="g-group">
              <h2>{name}</h2>
              {sections.map((s) => <Card key={s.key} s={s} />)}
            </section>
          ))}
          {!!account.length && (
            <section className="g-group">
              <h2>Your account</h2>
              {account.map((s) => <Card key={s.key} s={s} />)}
            </section>
          )}
          {book && query && !groups.length && !account.length && <p className="muted">Nothing in your book matches “{q.trim()}”.</p>}
        </>
      )}
    </div>
  );
}

function Card({ s }) {
  return (
    <article className="g-card">
      <header>
        <h3>{s.title}</h3>
        {s.viewOnly && <span className="pill">View only</span>}
        {s.path && s.path !== '/guide' && <Link to={s.path}>Open</Link>}
      </header>
      <p>{s.body}</p>
    </article>
  );
}
