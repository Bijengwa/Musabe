import { useEffect, useState } from 'react'
import { api } from './api.js'

const CATEGORIES = [['hosting', 'Hosting / server'], ['domain', 'Domain'], ['sms', 'SMS'], ['email', 'Email'], ['backup', 'Backups'], ['software', 'Software / tools'], ['other', 'Other']]
const CAT = Object.fromEntries(CATEGORIES)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const today = () => new Date().toLocaleDateString('en-CA')

// Money is kept in cents (integers). Shown as "TSh 150,000" or "$12.50".
function money(cents, currency) {
  const n = Number(cents || 0) / 100
  const whole = Number.isInteger(n)
  const s = n.toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })
  return currency === 'USD' ? `$${s}` : `TSh ${s}`
}
const sumBy = (rows, cur, pick = () => true) => rows.filter((r) => r.currency === cur && pick(r)).reduce((s, r) => s + r.cents, 0)
const dateText = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const daysTo = (d) => Math.round((new Date(`${d}T00:00:00`) - new Date(`${today()}T00:00:00`)) / 86400000)

function Amounts({ tzs, usd, empty = 'Nothing yet' }) {
  if (!tzs && !usd) return <span className="muted">{empty}</span>
  return <>{tzs > 0 && <span>{money(tzs, 'TZS')}</span>}{usd > 0 && <span className={tzs ? 'sub-amount' : ''}>{money(usd, 'USD')}</span>}</>
}

function Form({ services, onSaved, onClose }) {
  const [f, setF] = useState({ service: '', category: 'hosting', amount: '', currency: 'TZS', paidOn: today(), coversTo: '', note: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  function pickService(e) {
    const v = e.target.value
    const known = services.find((s) => s.service === v)
    setF({ ...f, service: v, ...(known ? { category: known.category, currency: known.currency } : {}) })
  }
  async function save(e) {
    e.preventDefault(); setBusy(true); setError('')
    try { onSaved(await api('/costs', { method: 'POST', body: f })) } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  return (
    <form className="card cost-form" onSubmit={save} noValidate>
      <header className="card-head"><h2>Record a payment</h2></header>
      <div className="form-grid">
        <label className="field span-2">
          <span>Service</span>
          <input list="mcc-services" placeholder="For example: VPS server, musabe.com domain, SMS bundle" value={f.service} onChange={pickService} autoFocus />
          <datalist id="mcc-services">{services.map((s) => <option key={s.service + s.currency} value={s.service} />)}</datalist>
        </label>
        <label className="field">
          <span>Type</span>
          <select value={f.category} onChange={set('category')}>{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
        <div className="field">
          <span>Amount paid</span>
          <span className="money-row">
            <span className="seg seg-cur" role="group" aria-label="Currency">
              {['TZS', 'USD'].map((c) => <button key={c} type="button" className={f.currency === c ? 'on' : ''} aria-pressed={f.currency === c} onClick={() => setF({ ...f, currency: c })}>{c === 'TZS' ? 'TSh' : 'USD'}</button>)}
            </span>
            <input inputMode="decimal" placeholder={f.currency === 'USD' ? '12.50' : '150,000'} value={f.amount} onChange={set('amount')} aria-label="Amount" />
          </span>
        </div>
        <label className="field">
          <span>Paid on</span>
          <input type="date" value={f.paidOn} max={today()} onChange={set('paidOn')} />
        </label>
        <label className="field">
          <span>Paid until <em className="muted">(optional)</em></span>
          <input type="date" value={f.coversTo} min={f.paidOn} onChange={set('coversTo')} />
        </label>
        <label className="field span-2">
          <span>Note <em className="muted">(optional)</em></span>
          <input maxLength={500} placeholder="Receipt number, plan name, what it covers" value={f.note} onChange={set('note')} />
        </label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving' : 'Save payment'}</button>
      </div>
    </form>
  )
}

function Payment({ p, onDelete }) {
  const [sure, setSure] = useState(false)
  return (
    <li className="pay">
      <span className="pay-main">
        <strong>{p.service}</strong>
        <span className="muted small">{[CAT[p.category], dateText(p.paidOn), p.coversTo && `paid until ${dateText(p.coversTo)}`, p.note].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="pay-amount">{money(p.amountCents, p.currency)}</span>
      {sure
        ? <span className="pay-confirm"><button className="btn btn-small btn-danger" onClick={() => onDelete(p)}>Delete</button><button className="btn btn-small" onClick={() => setSure(false)}>Keep</button></span>
        : <button className="btn btn-small btn-quiet" onClick={() => setSure(true)} aria-label={`Delete ${p.service} payment`}>Delete</button>}
    </li>
  )
}

function Skeletons() {
  return <div className="cost-tiles">{Array.from({ length: 4 }, (_, i) => <div className="card tile" key={i}><span className="skeleton" style={{ width: '50%', height: 14 }} /><span className="skeleton" style={{ width: '70%', height: 30 }} /></div>)}</div>
}

export default function Costs() {
  const [year, setYear] = useState(new Date().getFullYear())
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    api(`/costs?year=${year}`).then((d) => { if (live) { setData(d); setError('') } }).catch((e) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [year, tick])

  const go = (y) => { setData(null); setError(''); setYear(y) }
  const reload = () => setTick(tick + 1)
  async function remove(p) {
    try { await api(`/costs/${p.id}`, { method: 'DELETE' }); reload() } catch (e) { setError(e.message) }
  }

  const nowYear = new Date().getFullYear()
  const thisMonth = year === nowYear ? new Date().getMonth() + 1 : null
  const months = data?.months || []
  const sms = data?.sms || []
  const smsMonth = sms.filter((r) => r.month === (thisMonth || 12))
  const smsSent = smsMonth.reduce((s, r) => s + r.sent, 0)
  const smsCost = sumBy(smsMonth, 'TZS')
  const renewals = (data?.services || []).filter((s) => s.paidUntil && daysTo(s.paidUntil) >= -30).sort((a, b) => a.paidUntil.localeCompare(b.paidUntil))
  const next = renewals[0]
  const maxMonth = Math.max(1, ...MONTHS.map((_, i) => sumBy(months, 'TZS', (r) => r.month === i + 1)))

  return (
    <>
      <div className="page-head row">
        <div>
          <h1>Costs</h1>
          <p className="muted">What you pay for the services Musabe runs on, and what the system counts itself.</p>
        </div>
        <div className="head-actions">
          <span className="year-switch" role="group" aria-label="Year">
            <button className="icon-btn" onClick={() => go(year - 1)} aria-label="Previous year">‹</button>
            <strong>{year}</strong>
            <button className="icon-btn" onClick={() => go(year + 1)} disabled={year >= nowYear} aria-label="Next year">›</button>
          </span>
          {!adding && <button className="btn btn-primary" onClick={() => setAdding(true)}>Record a payment</button>}
        </div>
      </div>

      {adding && data && <Form services={data.services} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload() }} />}
      {error && <div className="notice notice-bad" role="alert"><strong>Could not load costs.</strong><span>{error}</span><button className="btn btn-small" onClick={() => { setError(''); reload() }}>Try again</button></div>}
      {!data && !error && <Skeletons />}

      {data && (
        <>
          <div className="cost-tiles">
            <div className="card tile"><span className="muted small">{thisMonth ? `This month (${MONTHS[thisMonth - 1]})` : 'December'}</span>
              <span className="tile-money"><Amounts tzs={sumBy(months, 'TZS', (r) => r.month === (thisMonth || 12))} usd={sumBy(months, 'USD', (r) => r.month === (thisMonth || 12))} /></span></div>
            <div className="card tile"><span className="muted small">Year {year}</span>
              <span className="tile-money"><Amounts tzs={sumBy(months, 'TZS')} usd={sumBy(months, 'USD')} /></span></div>
            <div className="card tile"><span className="muted small">SMS sent {thisMonth ? 'this month' : 'in December'}</span>
              <span className="tile-money"><span>{smsSent.toLocaleString()}</span></span>
              <span className="muted small">{smsCost ? `${money(smsCost, 'TZS')} by Africa's Talking` : 'Counted from each SMS the system sends'}</span></div>
            <div className="card tile"><span className="muted small">Next renewal</span>
              {next
                ? <><span className="tile-money"><span>{next.service}</span></span>
                  <span className={`small ${daysTo(next.paidUntil) <= 14 ? 'warn-text' : 'muted'}`}>{daysTo(next.paidUntil) < 0 ? `Ended ${-daysTo(next.paidUntil)} days ago` : daysTo(next.paidUntil) === 0 ? 'Ends today' : `In ${daysTo(next.paidUntil)} days, ${dateText(next.paidUntil)}`}</span></>
                : <span className="tile-money"><span className="muted">None set</span></span>}
            </div>
          </div>

          <section className="card">
            <header className="card-head"><div><h2>By month</h2><p className="muted">Shillings paid each month of {year}</p></div></header>
            <div className="month-chart">
              {MONTHS.map((m, i) => {
                const tzs = sumBy(months, 'TZS', (r) => r.month === i + 1)
                const usd = sumBy(months, 'USD', (r) => r.month === i + 1)
                return (
                  <div className={`mcol ${thisMonth === i + 1 ? 'now' : ''}`} key={m} title={`${m}: ${money(tzs, 'TZS')}${usd ? ` + ${money(usd, 'USD')}` : ''}`}>
                    <span className="mbar-wrap"><span className="mbar" style={{ height: `${tzs ? Math.max(4, (tzs / maxMonth) * 100) : 0}%` }} /></span>
                    <span className="mlabel">{m}</span>
                    {usd > 0 && <span className="musd">{money(usd, 'USD')}</span>}
                  </div>
                )
              })}
            </div>
          </section>

          <section className="card">
            <header className="card-head"><div><h2>Services</h2><p className="muted">Every service you have paid for</p></div></header>
            {data.services.length === 0
              ? <div className="empty"><strong>No services yet.</strong><span className="muted">Record your first payment: the server, the domain or an SMS bundle.</span></div>
              : (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Service</th><th className="hide-sm">Type</th><th className="num">{year}</th><th className="hide-sm">Last paid</th><th>Paid until</th></tr></thead>
                    <tbody>
                      {data.services.map((s) => (
                        <tr key={s.service + s.currency}>
                          <td><strong>{s.service}</strong></td>
                          <td className="muted hide-sm">{CAT[s.category]}</td>
                          <td className="num">{s.yearCents ? money(s.yearCents, s.currency) : <span className="muted">-</span>}</td>
                          <td className="muted hide-sm">{dateText(s.lastPaid)}</td>
                          <td className={s.paidUntil && daysTo(s.paidUntil) <= 14 ? 'warn-text' : 'muted'}>{dateText(s.paidUntil) || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </section>

          <section className="card">
            <header className="card-head"><div><h2>Payments in {year}</h2><p className="muted">{data.payments.length} recorded</p></div></header>
            {data.payments.length === 0
              ? <div className="empty"><strong>No payments in {year}.</strong></div>
              : <ul className="pays">{data.payments.map((p) => <Payment key={p.id} p={p} onDelete={remove} />)}</ul>}
          </section>
        </>
      )}
    </>
  )
}
