import { useEffect, useState } from 'react'
import { api } from './api.js'

const when = (d) => {
  const t = new Date(d); const days = Math.floor((Date.now() - t) / 86400000)
  const date = t.toLocaleDateString([], { day: 'numeric', month: 'short', year: t.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
  const time = t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return days === 0 ? `Today ${time}` : days === 1 ? `Yesterday ${time}` : `${date} ${time}`
}

const APPS = { 'staff-web': 'Staff website', parents: 'Parents app', 'staff-mobile': 'Staff phone' }
const CATEGORY = { feature: 'New feature', change: 'Change', bug: 'Bug' }

const KINDS = {
  comments: {
    title: 'Guide book comments', about: 'What staff write about their guide book. Nobody in the school sees these.',
    path: '/comments', listKey: 'comments',
    filters: [['open', 'Open'], ['seen', 'Seen'], ['resolved', 'Resolved'], ['', 'All']],
    statuses: [['open', 'Open'], ['seen', 'Seen'], ['resolved', 'Resolved']],
    empty: { open: 'No open comments. Everything has been read.', '': 'No comments yet.' },
  },
  feedback: {
    title: 'Suggestions', about: '"Toa maoni" from the staff website, the staff phone app and the parents app.',
    path: '/feedback', listKey: 'feedback',
    filters: [['new', 'New'], ['planned', 'Planned'], ['in_progress', 'In progress'], ['done', 'Done'], ['rejected', 'Rejected'], ['', 'All']],
    statuses: [['new', 'New'], ['planned', 'Planned'], ['in_progress', 'In progress'], ['done', 'Done'], ['rejected', 'Rejected']],
    empty: { new: 'No new suggestions.', '': 'No suggestions yet.' },
  },
}

function Skeletons() {
  return Array.from({ length: 3 }, (_, i) => (
    <div className="card item" key={i} aria-hidden="true">
      <span className="skeleton" style={{ width: '40%', height: 14 }} />
      <span className="skeleton" style={{ width: '90%', height: 14 }} />
      <span className="skeleton" style={{ width: '70%', height: 14 }} />
    </div>
  ))
}

function Item({ kind, row, onStatus, saving }) {
  const k = KINDS[kind]
  const meta = kind === 'comments'
    ? [row.by || 'Unknown', row.roleLabel, row.school || 'Administration', when(row.at)]
    : [row.by, row.roleLabel, row.school || 'Administration', APPS[row.app], row.screen, when(row.at)]
  return (
    <article className={`card item status-${row.status}`}>
      <header className="item-head">
        <div className="item-title">
          {kind === 'comments'
            ? <strong>{row.sectionTitle}</strong>
            : <strong>{row.title}</strong>}
          <span className="chips">
            {kind === 'feedback' && row.category && <span className={`chip chip-${row.category}`}>{CATEGORY[row.category]}</span>}
            {kind === 'feedback' && row.priority === 'high' && <span className="chip chip-bug">High priority</span>}
          </span>
        </div>
      </header>
      <p className="item-body">{row.body}</p>
      <footer className="item-foot">
        <span className="muted small meta">{meta.filter(Boolean).join(' · ')}</span>
        <span className="seg" role="group" aria-label="Status">
          {k.statuses.map(([v, label]) => (
            <button key={v} type="button" className={row.status === v ? 'on' : ''} aria-pressed={row.status === v}
              disabled={saving} onClick={() => row.status !== v && onStatus(row, v)}>{label}</button>
          ))}
        </span>
      </footer>
    </article>
  )
}

export default function Inbox({ kind, onChanged }) {
  const k = KINDS[kind]
  const [filter, setFilter] = useState(k.filters[0][0])
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(null)

  const [tick, setTick] = useState(0)

  // Load now, and again every 30 seconds so new comments appear by themselves.
  useEffect(() => {
    let live = true
    const run = () => api(`${k.path}${filter ? `?status=${filter}` : ''}`)
      .then((data) => { if (live) { setRows(data[k.listKey]); setError('') } })
      .catch((e) => { if (live) setError(e.message) })
    run()
    const id = setInterval(run, 30000)
    return () => { live = false; clearInterval(id) }
  }, [k, filter, tick])

  const pick = (v) => { if (v !== filter) { setRows(null); setError(''); setFilter(v) } }

  async function setStatus(row, status) {
    const before = rows
    setSaving(row.id)
    setRows(rows.map((r) => (r.id === row.id ? { ...r, status } : r)))
    try {
      await api(`${k.path}/${row.id}`, { method: 'PATCH', body: { status } })
      onChanged?.()
    } catch (e) { setRows(before); setError(e.message) } finally { setSaving(null) }
  }

  return (
    <>
      <div className="page-head">
        <h1>{k.title}</h1>
        <p className="muted">{k.about}</p>
      </div>
      <div className="tabs" role="tablist">
        {k.filters.map(([v, label]) => (
          <button key={v || 'all'} role="tab" aria-selected={filter === v} className={filter === v ? 'on' : ''} onClick={() => pick(v)}>{label}</button>
        ))}
      </div>
      {error && <div className="notice notice-bad" role="alert"><strong>Could not load.</strong><span>{error}</span><button className="btn btn-small" onClick={() => { setError(''); setTick(tick + 1) }}>Try again</button></div>}
      <div className="list">
        {rows === null && !error && <Skeletons />}
        {rows?.length === 0 && (
          <div className="empty">
            <strong>{k.empty[filter] || 'Nothing here.'}</strong>
            <span className="muted">New ones appear here by themselves.</span>
          </div>
        )}
        {rows?.map((r) => <Item key={r.id} kind={kind} row={r} onStatus={setStatus} saving={saving === r.id} />)}
      </div>
    </>
  )
}
