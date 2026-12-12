import { Fragment } from 'react';

// Topics a teacher wrote in the lessons (main topic and sub topic). Used where a subject has no syllabus loaded (2026-11-29).
const day = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—');
const pct = (n) => (n == null ? '—' : `${n}%`);

export default function OwnTopics({ own, streams }) {
  if (!own?.length) return null;
  const name = (id) => streams?.find((s) => s.classId === id)?.stream;
  return (
    <div className="tw"><table>
      <thead><tr><th>Main topic</th><th>Sub topic</th><th className="n">Lessons</th><th>Last taught</th><th className="n">Understanding</th>{streams?.length > 1 && <th>Streams</th>}</tr></thead>
      <tbody>{own.map((m) => (
        <Fragment key={m.main}>
          <tr style={{ background: 'rgba(255,255,255,.04)' }}>
            <td><b>{m.main}</b></td><td className="muted small">{m.subs.length ? `${m.subs.length} sub topic${m.subs.length === 1 ? '' : 's'}` : ''}</td>
            <td className="n">{m.lessons}</td><td>{day(m.last)}</td><td className="n">{pct(m.understanding)}</td>
            {streams?.length > 1 && <td className="small">{m.classIds.map(name).filter(Boolean).join(', ')}</td>}
          </tr>
          {m.subs.map((s) => (
            <tr key={`${m.main}/${s.sub}`}>
              <td />
              <td>{s.sub}</td><td className="n">{s.lessons}</td><td>{day(s.last)}</td><td className="n">{pct(s.understanding)}</td>
              {streams?.length > 1 && <td className="small">{s.classIds.map(name).filter(Boolean).join(', ')}</td>}
            </tr>
          ))}
        </Fragment>
      ))}</tbody></table></div>
  );
}
