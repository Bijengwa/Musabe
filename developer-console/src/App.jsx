import { useCallback, useEffect, useState } from 'react'
import Icon from './Icon.jsx'
import Login from './Login.jsx'
import Inbox from './Inbox.jsx'
import Costs from './Costs.jsx'
import { api } from './api.js'
import { MODULES } from './modules.js'
import { useHealth } from './useHealth.js'

const fmtTime = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function useRoute() {
  const read = () => window.location.hash.replace('#/', '') || 'overview'
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const on = () => setRoute(read())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}

function Status({ checks }) {
  const last = checks.at(-1)
  if (!last) return <span className="pill pill-wait"><span className="dot" />Checking</span>
  if (last.ok) return <span className="pill pill-ok"><span className="dot" />All systems up</span>
  return <span className="pill pill-bad"><span className="dot" />{last.api ? 'Database not connected' : 'API not answering'}</span>
}

function Skeleton({ w = '100%', h = 14 }) {
  return <span className="skeleton" style={{ width: w, height: h }} />
}

function HealthPanel({ checks }) {
  const last = checks.at(-1)
  const up = checks.filter((c) => c.ok).length
  const avg = checks.length ? Math.round(checks.reduce((s, c) => s + c.ms, 0) / checks.length) : 0
  const max = Math.max(200, ...checks.map((c) => c.ms))
  return (
    <section className="card health">
      <header className="card-head">
        <div>
          <h2>Health and uptime</h2>
          <p className="muted">Checked every 15 seconds while this page is open</p>
        </div>
        <Status checks={checks} />
      </header>
      <div className="stats">
        {[
          ['API', last ? (last.api ? 'Answering' : 'Not answering') : null],
          ['Database', last ? (last.database ? 'Connected' : 'Not connected') : null],
          ['Response time', last ? `${last.ms} ms` : null],
          ['Up this session', checks.length ? `${Math.round((up / checks.length) * 100)}%` : null],
        ].map(([label, value]) => (
          <div className="stat" key={label}>
            <span className="stat-label">{label}</span>
            <span className="stat-value">{value ?? <Skeleton w="70%" h={22} />}</span>
          </div>
        ))}
      </div>
      <div className="bars" role="img" aria-label={`Last ${checks.length} checks, average ${avg} milliseconds`}>
        {checks.length === 0
          ? Array.from({ length: 40 }, (_, i) => <span key={i} className="bar bar-empty" />)
          : checks.map((c, i) => (
            <span key={i} className={`bar ${c.ok ? '' : 'bar-bad'}`} style={{ height: `${Math.max(8, (c.ms / max) * 100)}%` }}
              title={`${fmtTime(c.at)}: ${c.ok ? `${c.ms} ms` : 'failed'}`} />
          ))}
      </div>
      <p className="muted small">{last ? `Last check ${fmtTime(last.at)} · average ${avg} ms` : <Skeleton w={180} />}</p>
    </section>
  )
}

function ModuleCard({ m }) {
  return (
    <a className="card module" href={`#/${m.key}`}>
      <span className="module-icon"><Icon name={m.icon} /></span>
      <span className="module-text">
        <strong>{m.name}</strong>
        <span className="muted">{m.about}</span>
      </span>
      <span className="tag">Planned</span>
    </a>
  )
}

function InboxTile({ href, icon, title, count, label, extra }) {
  return (
    <a className="card tile" href={href}>
      <span className="tile-top">
        <span className="module-icon"><Icon name={icon} /></span>
        <strong>{title}</strong>
      </span>
      <span className="tile-count">{count ?? <Skeleton w={48} h={30} />}</span>
      <span className="muted small">{count === undefined ? <Skeleton w={140} /> : <>{label}{extra ? ` · ${extra}` : ''}</>}</span>
    </a>
  )
}

function Overview({ checks, summary }) {
  const s = summary
  return (
    <>
      <div className="page-head">
        <h1>Overview</h1>
        <p className="muted">Musabe Schools system, and what is waiting for you.</p>
      </div>
      <div className="tiles">
        <InboxTile href="#/comments" icon="chat" title="Guide book comments" count={s?.comments.open}
          label="open" extra={s && `${s.comments.total} in all`} />
        <InboxTile href="#/feedback" icon="inbox" title="Suggestions" count={s?.feedback.new}
          label="new" extra={s && `${s.feedback.bugs} bug${s.feedback.bugs === 1 ? '' : 's'} not done`} />
      </div>
      <HealthPanel checks={checks} />
      <h3 className="section-title">Monitoring, coming next</h3>
      <div className="modules">
        {MODULES.filter((m) => !m.live).map((m) => <ModuleCard key={m.key} m={m} />)}
      </div>
    </>
  )
}

function ModulePage({ m, checks }) {
  return (
    <>
      <div className="page-head">
        <h1>{m.name}</h1>
        <p className="muted">{m.about}</p>
      </div>
      {m.live && <HealthPanel checks={checks} />}
      {!m.live && (
        <div className="notice">
          <strong>Coming next.</strong>
          <span>This module needs one more read-only part in the Musabe backend.</span>
        </div>
      )}
      <section className="card">
        <header className="card-head"><h2>What it will show</h2></header>
        <ul className="signals">
          {m.signals.map(([what, from]) => (
            <li key={what}>
              <strong>{what}</strong>
              <span className="muted">{from}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

function Booting() {
  return (
    <div className="shell" aria-busy="true">
      <aside className="side">
        <div className="brand"><span className="skeleton" style={{ width: 40, height: 40, borderRadius: 10 }} /><Skeleton w={120} /></div>
        <nav>{Array.from({ length: 8 }, (_, i) => <span key={i} className="nav-item"><Skeleton w={`${60 + ((i * 17) % 30)}%`} /></span>)}</nav>
      </aside>
      <main className="main">
        <Skeleton w={200} h={28} />
        <div className="card" style={{ height: 180 }} />
      </main>
    </div>
  )
}

export default function App() {
  const [me, setMe] = useState(undefined) // undefined: checking, null: signed out
  const [notice, setNotice] = useState('')
  const [summary, setSummary] = useState(null)
  const route = useRoute()

  useEffect(() => {
    api('/me').then(setMe).catch((e) => { setMe(null); if (e.status !== 401) setNotice(e.message) })
  }, [])

  const refresh = useCallback(() => {
    api('/summary').then(setSummary).catch((e) => { if (e.status === 401) setMe(null) })
  }, [])

  useEffect(() => {
    if (!me) return
    refresh()
    const id = setInterval(refresh, 30000)
    return () => clearInterval(id)
  }, [me, refresh])

  if (me === undefined) return <Booting />
  if (!me) return <Login notice={notice} onIn={(m) => { setNotice(''); setMe(m) }} />
  return <Console me={me} route={route} summary={summary} refresh={refresh}
    onOut={async () => { await api('/logout', { method: 'POST' }).catch(() => {}); setSummary(null); setMe(null) }} />
}

function Console({ me, route, summary, refresh, onOut }) {
  const checks = useHealth()
  const mod = MODULES.find((m) => m.key === route)
  const groups = [
    [null, [{ key: 'overview', name: 'Overview', icon: 'grid' }]],
    ['Inbox', [
      { key: 'comments', name: 'Guide book comments', icon: 'chat', badge: summary?.comments.open },
      { key: 'feedback', name: 'Suggestions', icon: 'inbox', badge: summary?.feedback.new },
    ]],
    ['Money', [{ key: 'costs', name: 'Costs', icon: 'coins' }]],
    ['Monitoring', MODULES],
  ]
  // On a phone the menu is one row that scrolls sideways: keep the open page's item in view.
  useEffect(() => {
    document.querySelector('.nav-item.active')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [route])
  let page
  if (route === 'costs') page = <Costs />
  else if (route === 'comments' || route === 'feedback') page = <Inbox key={route} kind={route} onChanged={refresh} />
  else if (mod) page = <ModulePage m={mod} checks={checks} />
  else page = <Overview checks={checks} summary={summary} />
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <img className="logo" src="/musabe-logo.png" alt="" width="40" height="40" />
          <span>
            <strong>Control Center</strong>
            <span className="muted small">Musabe Schools</span>
          </span>
        </div>
        <nav>
          {groups.map(([title, items]) => (
            <div className="nav-group" key={title || 'top'}>
              {title && <span className="nav-title">{title}</span>}
              {items.map((n) => (
                <a key={n.key} href={`#/${n.key}`} className={`nav-item ${route === n.key || (route === 'overview' && n.key === 'overview') ? 'active' : ''}`}
                  aria-current={route === n.key ? 'page' : undefined}>
                  <Icon name={n.icon} />
                  <span className="nav-name">{n.name}</span>
                  {n.badge > 0 && <span className="badge">{n.badge}</span>}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="side-foot">
          <span className="who">
            <span className="avatar">{me.username.slice(0, 1).toUpperCase()}</span>
            <span className="small"><strong>{me.username}</strong><span className="muted">Developer</span></span>
          </span>
          <button type="button" className="icon-btn" onClick={onOut} title="Sign out" aria-label="Sign out"><Icon name="out" /></button>
        </div>
      </aside>
      <main className="main">{page}</main>
    </div>
  )
}
