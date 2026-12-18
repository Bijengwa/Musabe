// One student's payments (2026-12-16): only for the money offices (Bursar, Finance Manager and Assistant, Accountant and
// Assistant, Manager, Director, Super Admin). The server refuses everyone else.
// School fees of the year by fee line (graduation, trips, exams ...), how far the payments reach in each part of the year,
// every payment, scholarships, refunds, B-SMART (bank) payments, and what the child bought from the bursar.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import { useLive } from '../../live';
import { Empty, ErrorNote, Kpi, Loading, Panel, fmtWhen, tsh } from '../../components/ui';
import { STATUS_TONE } from '../../components/receipt';

const RSTATUS = { waiting: 'Waiting at library', part: 'Partly given', given: 'Given' };
const BILL = { pending: ['info', 'Waiting for payment'], expired: ['', 'Expired'], paid: ['ok', 'Paid'], cancelled: ['', 'Cancelled'] };
const day = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const partState = (p) => (p.covered >= p.amount ? ['ok', 'Paid'] : p.covered > 0 ? ['warn', `${tsh(p.amount - p.covered)} left`] : ['', 'Not yet']);

export default function StudentMoney({ id, receipts, onReceipt }) {
  const [year, setYear] = useState(null);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(`/students/${id}/money${year ? `?year=${year}` : ''}`).then((x) => { setD({ key: `${id}|${year}`, ...x }); setError(''); }).catch((e) => setError(e.message)), [id, year]);
  useEffect(() => { load(); }, [load]);
  useLive(['fees', 'bsmart', 'receipt', 'bill'], load);

  if (!d || d.key !== `${id}|${year}`) return <><ErrorNote error={error} />{!error && <Loading rows={6} columns={4} />}</>;
  const spent = receipts.reduce((n, r) => n + r.total, 0);
  const owes = d.balance > 0;

  return (
    <div className="stack">
      <ErrorNote error={error} />
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0 }}>School fees {d.year}</h3>
        {d.years.length > 1 && (
          <div className="seg" role="group" aria-label="Year">{d.years.map((y) => <button key={y} type="button" className={y === d.year ? 'on' : ''} onClick={() => setYear(y)}>{y}</button>)}</div>
        )}
      </div>
      <div className="kpis">
        <Kpi label="To pay" value={`TSh ${tsh(d.net)}`} sub={d.off > 0 ? `${tsh(d.due)} less ${tsh(d.off)} scholarship` : d.residence ? (d.residence === 'boarding' ? 'Boarding' : 'Day scholar') : 'Day or boarding not set'} />
        <Kpi tone="ok" label="Paid" value={`TSh ${tsh(d.paid)}`} sub={`${d.payments.length} payment${d.payments.length === 1 ? '' : 's'}${d.refunded ? ` · ${tsh(d.refunded)} refunded` : ''}`} />
        <Kpi tone={owes ? 'warn' : 'ok'} label={d.balance < 0 ? 'Paid too much' : 'Balance'} value={`TSh ${tsh(Math.abs(d.balance))}`}
          sub={!d.net ? 'No approved fees' : owes ? `${Math.round((d.paid / d.net) * 100)}% paid` : 'Fully paid'} />
      </div>

      {!d.lines.length ? (
        <Panel><Empty icon="tag" title={`No approved fees for ${d.year}`} steps={['The Finance Manager writes the fee structure; the Manager approves it.']} /></Panel>
      ) : (
        <div className="grid2">
          <Panel title="Fees" sub="Each fee of this class, with when it is paid" flush>
            <div className="tw"><table className="stafftable">
              <thead><tr><th>Fee</th><th>When paid</th><th className="n">Amount</th></tr></thead>
              <tbody>
                {d.lines.map((l) => (
                  <tr key={l.id}><td>{l.name}{l.own && <span className="pill sm info">This child only</span>}</td><td>{l.termLabel}</td><td className="n">{tsh(l.amount)}</td></tr>
                ))}
                {d.awards.map((w) => (
                  <tr key={`a${w.id}`}><td>{w.kind === 'scholarship' ? 'Scholarship' : 'Discount'}{w.feeName ? ` on ${w.feeName}` : ''}{w.percent ? ` (${w.percent}%)` : ''}{w.sponsor && <div className="small muted">{w.sponsor}</div>}</td><td /><td className="n">−{tsh(w.off)}</td></tr>
                ))}
                <tr><td><b>Total to pay</b></td><td /><td className="n"><b>{tsh(d.net)}</b></td></tr>
              </tbody>
            </table></div>
          </Panel>
          <Panel title="By part of the year" sub="What was paid covers the parts in order, the first one first" flush>
            <div className="tw"><table className="stafftable">
              <thead><tr><th>Part</th><th className="n">Amount</th><th className="n">Covered</th><th>State</th></tr></thead>
              <tbody>{d.parts.map((p) => { const [tone, text] = partState(p); return (
                <tr key={p.term}><td>{p.label}</td><td className="n">{tsh(p.amount)}</td><td className="n">{tsh(p.covered)}</td><td><span className={`pill ${tone}`}>{text}</span></td></tr>
              ); })}</tbody>
            </table></div>
          </Panel>
        </div>
      )}

      <Panel title="Payments" sub={d.payments.length ? `${d.payments.length} in the school fee book · TSh ${tsh(d.payments.reduce((n, p) => n + p.amount, 0))}` : `School fee book, ${d.year}`} flush>
        {!d.payments.length ? <Empty>No fee payment recorded for {d.year}.</Empty> : (
          <div className="tw"><table className="stafftable">
            <thead><tr><th>Number</th><th>Date</th><th>For</th><th>How</th><th className="n">Amount</th><th>Received by</th><th>State</th></tr></thead>
            <tbody>{d.payments.map((p) => (
              <tr key={p.id}>
                <td className="mono">{p.number}</td><td>{day(p.paidOn)}</td><td>{p.termLabel}</td>
                <td>{p.methodLabel}{p.reference && <div className="small muted mono">{p.reference}</div>}</td>
                <td className="n">{tsh(p.amount)}</td><td className="small">{p.by}{p.payer && <div className="muted">Paid by {p.payer}</div>}</td>
                <td>{p.confirmed ? <span className="pill ok" title={p.confirmedBy ? `Confirmed by ${p.confirmedBy}` : undefined}>Confirmed</span> : <span className="pill warn">Waiting for the accountant</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Panel>

      {d.refunds.length > 0 && (
        <Panel title="Refunds" flush>
          <div className="tw"><table className="stafftable"><thead><tr><th>Number</th><th className="n">Amount</th><th>State</th></tr></thead>
            <tbody>{d.refunds.map((r) => <tr key={r.id}><td className="mono">{r.number}</td><td className="n">{tsh(r.amount)}</td><td><span className={`pill ${r.paid ? 'ok' : 'info'}`}>{r.paid ? 'Paid out' : 'Approved'}</span></td></tr>)}</tbody></table></div>
        </Panel>
      )}

      {d.bsmart && (
        <Panel title="B-SMART (bank)" sub={`${d.bsmart.numbers.join(', ')} · billed TSh ${tsh(d.bsmart.billed)} · paid TSh ${tsh(d.bsmart.paid)}`} flush>
          {!d.bsmart.payments.length ? <Empty>No bank payment on this number yet.</Empty> : (
            <div className="tw"><table className="stafftable"><thead><tr><th>Date</th><th>Control number</th><th>Channel</th><th className="n">Amount</th></tr></thead>
              <tbody>{d.bsmart.payments.map((p) => <tr key={p.id}><td>{day(p.paidOn)}</td><td className="mono">{p.controlNo}</td><td>{p.channel || ''}</td><td className="n">{tsh(p.amount)}</td></tr>)}</tbody></table></div>
          )}
        </Panel>
      )}

      <div className="grid2">
        <Panel title="Bought from the bursar" sub={receipts.length ? `${receipts.length} receipt${receipts.length === 1 ? '' : 's'} · TSh ${tsh(spent)}` : 'Uniforms, books and other things sold'} flush>
          {!receipts.length ? <Empty>Nothing bought yet.</Empty> : (
            <div className="list">
              {receipts.map((r) => (
                <button key={r.id} type="button" className="li libtn" onClick={() => onReceipt(r.id)}>
                  <div className="grow"><b><span className="rnum sm">{r.number}</span> · TSh {tsh(r.total)}</b><span>{r.items} · {fmtWhen(r.soldAt)}</span></div>
                  <span className={`pill ${STATUS_TONE[r.status]}`}>{RSTATUS[r.status]}</span>
                </button>
              ))}
            </div>
          )}
        </Panel>
        <Panel title="Control numbers" sub="Made by the bursar for things bought" flush>
          {!d.bills.length ? <Empty>None made.</Empty> : (
            <div className="list">
              {d.bills.map((b) => (
                <div className="li" key={b.id}>
                  <div className="grow"><b className="mono">{b.controlNo || '—'}</b><span>TSh {tsh(b.total)} · {fmtWhen(b.createdAt)}</span></div>
                  <span className={`pill ${BILL[b.status]?.[0] || ''}`}>{BILL[b.status]?.[1] || b.status}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
