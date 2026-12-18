// Fees (2026-11-24): the Finance Office. Fee structure (Finance Manager writes, Manager / Director approves),
// payments (Bursar records, Accountant confirms) and balances.
// 2026-12-08: scholarships and discounts (the school asks, the Finance Manager decides in the Director's name) and refunds
// (the Bursar asks, the Finance Manager approves, the Accountant pays out).
import { useCallback, useEffect, useState } from 'react';
import { useAcademicYear } from '../academicYear';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useLive } from '../live';
import { useSchools, useScope } from '../layout/scope';
import { Btn, Empty, ErrorNote, ExcelButton, Icon, Kpi, Loading, Modal, PageHead, Panel, Tabs, tsh, useToast } from '../components/ui';
import { todayStr } from '../components/common';

const RES = { all: 'Everyone', day: 'Day', boarding: 'Boarding' };
// When a fee is paid: the parts of the year on the opening-payment letter (3 parts, or 4 with September).
const PARTS = ['Whole year', 'January', 'April', 'July', 'September'];
const PART_OPTIONS = PARTS.map((p, i) => <option key={i} value={i}>{p}</option>);

export default function Fees() {
  const { user } = useAuth();
  const schools = useSchools();
  const [sp, setSp] = useSearchParams();
  const TABS = [['structure', 'Fee structure'], ['payments', 'Payments'], ['balances', 'Balances'], ['awards', 'Scholarships'], ['refunds', 'Refunds'], ['bsmart', 'B-SMART (CRDB)']];
  const tab = TABS.some(([k]) => k === sp.get('tab')) ? sp.get('tab') : (user.role === 'fm' || ['manager', 'director'].includes(user.role) ? 'structure' : 'payments');
  const setTab = (t) => setSp({ tab: t }, { replace: true });
  const [scope, setScope] = useScope();   // the school chosen at the top of the page, else the first one
  const admin = !user.school?.id;
  const school = admin ? String(scope || schools[0]?.id || '') : String(user.school.id);
  const [year, setYear] = useState(null);
  useAcademicYear(school, year, setYear);
  return (
    <>
      <PageHead title="Fees" sub="The Finance Manager sets the fees, the Manager approves, the Bursar records what parents pay, the Accountant confirms.">
        {admin && <select value={school} onChange={(e) => setScope(e.target.value)} aria-label="School">{schools.map((s) => <option key={s.id} value={s.id}>{s.shortName}</option>)}</select>}
        <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: 90 }} aria-label="Year" />
      </PageHead>
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {school && year && tab === 'structure' && <Structure school={school} year={year} />}
      {school && year && tab === 'payments' && <Payments school={school} year={year} />}
      {school && year && tab === 'balances' && <Balances school={school} year={year} />}
      {school && year && tab === 'awards' && <Awards school={school} year={year} />}
      {school && year && tab === 'refunds' && <Refunds school={school} year={year} />}
      {school && year && tab === 'bsmart' && <Bsmart school={school} year={year} />}
    </>
  );
}

// The fee structure (2026-12-08): one class at a time, laid out like the fee letter, with and without NHIF.
function Structure({ school, year }) {
  const toast = useToast();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [add, setAdd] = useState(false);
  const [hist, setHist] = useState(false);
  const [nhif, setNhif] = useState('without');
  const [pick, setPick] = useState('');
  const load = useCallback(() => api.get(`/fees/structure?school=${school}&year=${year}${hist ? '&history=1' : ''}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [school, year, hist]);
  useEffect(() => { load(); }, [load]);
  useLive(['fees'], load);
  const act = async (fn, msg) => { setError(''); try { await fn(); toast(msg); load(); } catch (e) { setError(e.message); } };
  const live = (d?.lines || []).filter((l) => l.status === 'approved' || l.status === 'draft');
  const old = (d?.lines || []).filter((l) => l.status === 'closed' || l.status === 'withdrawn');
  const classes = (d?.levels || []).filter((c) => live.some((l) => !l.level || l.level === c.key));
  const level = classes.some((c) => c.key === pick) ? pick : classes[0]?.key;
  const mine = live.filter((l) => !l.level || l.level === level);
  const split = mine.some((l) => l.residence !== 'all');
  const groups = (split ? ['boarding', 'day'] : ['all']).map((r) => ({ key: r, lines: mine.filter((l) => l.residence === 'all' || l.residence === r) }));
  const extra = nhif === 'with' ? d?.nhif : null;
  const totalOf = (g) => g.lines.reduce((t, l) => t + l.amount, 0) + (extra?.amount || 0);
  const day = groups.find((g) => g.key === 'day');
  const boarding = groups.find((g) => g.key === 'boarding');
  const withdraw = (id) => act(() => api.post(`/fees/structure/${id}/withdraw`), 'Withdrawn');
  return (
    <>
      <div className="toolbar">
        {d?.canWrite && <button className="btn p" onClick={() => setAdd(true)}><Icon name="plus" /> Add fee</button>}
        {d?.canApprove && <button className="btn p" disabled={!d.drafts} onClick={() => act(() => api.post('/fees/structure/approve', { schoolId: Number(school), year }), 'Fees approved')}>Approve {d.drafts || ''} waiting</button>}
        <label className="small" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}><input type="checkbox" style={{ width: 'auto' }} checked={hist} onChange={(e) => setHist(e.target.checked)} />Show old and withdrawn lines</label>
      </div>
      <ErrorNote error={error} />
      {!d ? <Panel flush><Loading /></Panel> : !classes.length ? <Panel flush><Empty icon="tag" title={`No fees for ${year} yet`} steps={['The Finance Manager adds each fee: class, day or boarding, term, amount.', 'The Manager or the Director approves them.', 'Then the Bursar can record payments.']} /></Panel> : (
        <>
          <Tabs tabs={[['without', 'Without NHIF'], ['with', 'With NHIF']]} value={nhif} onChange={setNhif} />
          <div className="seg" role="group" aria-label="Class" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
            {classes.map((c) => <button key={c.key} type="button" className={c.key === level ? 'on' : ''} aria-pressed={c.key === level} onClick={() => setPick(c.key)}>{c.name}</button>)}
          </div>
          <p className="small muted" style={{ marginTop: 0 }}>{nhif === 'without' ? 'For a child who does not pay health insurance through the school.'
            : extra ? `For a child who pays health insurance through the school: TSh ${tsh(extra.amount)} more, paid in January. The Accountant adds it on the child's own fee page (Balances).`
              : `No NHIF amount is set for ${year}.`}</p>
          {day && boarding && totalOf(day) > totalOf(boarding) && <div className="warnnote" role="alert"><Icon name="alert" /><span>Day ({tsh(totalOf(day))}) is more than boarding ({tsh(totalOf(boarding))}) for this class. Please check it against the fee letter.</span></div>}
          {groups.map((g) => <ClassFees key={g.key} title={`${classes.find((c) => c.key === level)?.name}${g.key === 'all' ? '' : ` · ${RES[g.key]}`}`} lines={g.lines} extra={extra} canWrite={d.canWrite} onWithdraw={withdraw} />)}
        </>
      )}
      {hist && old.length > 0 && (
        <Panel title="Old and withdrawn lines" flush>
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Fee</th><th>Class</th><th>Who</th><th>When paid</th><th className="n">Amount (TSh)</th><th>Status</th></tr></thead>
            <tbody>{old.map((l) => <tr key={l.id}><td className="stick">{l.name}</td><td>{l.levelName}</td><td>{RES[l.residence]}</td><td>{l.termLabel}</td><td className="n">{tsh(l.amount)}</td><td>{l.status}</td></tr>)}</tbody></table></div>
        </Panel>
      )}
      {add && <AddFee school={school} year={year} levels={d.levels} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); toast('Fee saved: waiting for approval'); load(); }} />}
    </>
  );
}

// One class as on its letter: each fee on a row, each part of the year in a column, totals at the foot.
function ClassFees({ title, lines, extra, canWrite, onWithdraw }) {
  const all = extra ? [...lines, { id: 'nhif', name: extra.name, term: extra.term, amount: extra.amount, status: 'approved' }] : lines;
  const parts = [0, 1, 2, 3, 4].filter((t) => all.some((l) => l.term === t));
  const names = [...new Set(all.map((l) => l.name))].sort((a, b) => (a === 'ADA' ? -1 : b === 'ADA' ? 1 : Math.min(...all.filter((l) => l.name === a).map((l) => l.term)) - Math.min(...all.filter((l) => l.name === b).map((l) => l.term)) || a.localeCompare(b)));
  const sum = (list) => list.reduce((t, l) => t + l.amount, 0);
  const waiting = lines.filter((l) => l.status === 'draft').length;
  return (
    <Panel title={title} sub={`Whole year TSh ${tsh(sum(all))}${waiting ? ` · ${waiting} waiting for approval` : ''}`} flush>
      <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Fee</th>{parts.map((t) => <th key={t} className="n">{PARTS[t]}</th>)}<th className="n">Total (TSh)</th></tr></thead>
        <tbody>{names.map((name) => {
          const row = all.filter((l) => l.name === name);
          return (
            <tr key={name}><td className="stick"><b>{name}</b></td>
              {parts.map((t) => (
                <td key={t} className="n">{row.filter((l) => l.term === t).map((l) => (
                  <div key={l.id}>{tsh(l.amount)}{l.status === 'draft' && <div><span className="pill sm warn">Waiting</span>{canWrite && <button type="button" className="linkbtn" onClick={() => onWithdraw(l.id)}>Withdraw</button>}</div>}</div>
                ))}</td>
              ))}
              <td className="n"><b>{tsh(sum(row))}</b></td></tr>
          );
        })}</tbody>
        <tfoot><tr><td className="stick"><b>JUMLA</b></td>{parts.map((t) => <td key={t} className="n"><b>{tsh(sum(all.filter((l) => l.term === t)))}</b></td>)}<td className="n"><b>{tsh(sum(all))}</b></td></tr></tfoot>
      </table></div>
    </Panel>
  );
}

function AddFee({ school, year, levels, onClose, onSaved }) {
  const [f, setF] = useState({ name: '', level: '', residence: 'all', term: 0, amount: '' });
  const [error, setError] = useState('');
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (e) => { e.preventDefault(); setError(''); try { await api.post('/fees/structure', { ...f, schoolId: Number(school), year, term: Number(f.term), amount: Number(f.amount), level: f.level || null }); onSaved(); } catch (err) { setError(err.message); } };
  return (
    <Modal title={`Add fee ${year}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" form="ffee">Save</button></>}>
      <form id="ffee" className="stack" onSubmit={save}>
        <div className="fg"><label>Name of the fee<input value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="TUITION, BOARDING, EXAMS…" required autoFocus /></label>
          <label>Amount (TSh)<input type="number" min="1" value={f.amount} onChange={(e) => set('amount', e.target.value)} required /></label></div>
        <div className="fg"><label>Class<select value={f.level} onChange={(e) => set('level', e.target.value)}><option value="">All classes</option>{levels.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}</select></label>
          <label>Who pays<select value={f.residence} onChange={(e) => set('residence', e.target.value)}>{Object.entries(RES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label></div>
        <label>When paid<select value={f.term} onChange={(e) => set('term', e.target.value)}>{PART_OPTIONS}</select></label>
        <p className="small muted" style={{ margin: 0 }}>A new amount for a fee that is already approved takes over only when the Manager approves it.</p>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

function Payments({ school, year }) {
  const { user } = useAuth();
  const toast = useToast();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [rec, setRec] = useState(false);
  const load = useCallback(() => api.get(`/fees/payments?school=${school}${status ? `&status=${status}` : ''}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [school, status]);
  useEffect(() => { load(); }, [load]);
  useLive(['fees'], load);
  const confirm = async (p) => { setError(''); try { await api.post(`/fees/payments/${p.id}/confirm`); toast('Confirmed'); load(); } catch (e) { setError(e.message); } };
  return (
    <>
      <div className="toolbar">
        <div className="seg">{[['', 'All'], ['recorded', 'Waiting for the Accountant'], ['confirmed', 'Confirmed']].map(([k, t]) => <button key={k} type="button" className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{t}</button>)}</div>
        <ExcelButton href={`/api/fees/payments/export.xlsx?school=${school}`} />
        {d?.canRecord && <button className="btn p" onClick={() => setRec(true)}><Icon name="plus" /> Record payment</button>}
      </div>
      {d && <div className="kpis"><Kpi tone={d.waiting ? 'warn' : 'ok'} label="Waiting for the Accountant" value={d.waiting} sub={`TSh ${tsh(d.waitingSum)}`} /></div>}
      <ErrorNote error={error} />
      <Panel flush>
        {!d ? <Loading /> : !d.payments.length ? <Empty icon="receipt" title="No fee payments here" steps={['The Bursar records each payment with the bank slip or mobile money number.', 'The Accountant confirms it.']} /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Number</th><th>Date</th><th>Student</th><th>For</th><th>Amount (TSh)</th><th>How</th><th>Status</th><th /></tr></thead>
            <tbody>{d.payments.map((p) => (
              <tr key={p.id}><td className="stick nowrap"><b className="mono">{p.number}</b></td><td className="nowrap">{p.paidOn}</td><td><b>{p.student}</b><div className="small muted">{p.admissionNo}</div></td><td className="small">{p.term} {p.year}</td>
                <td><b>{tsh(p.amount)}</b></td><td className="small">{p.method}{p.reference && <div className="mono">{p.reference}</div>}</td>
                <td><span className={`pill ${p.status === 'confirmed' ? 'ok' : 'warn'}`}>{p.status === 'confirmed' ? 'Confirmed' : 'Waiting'}</span>{p.confirmedBy && <div className="small muted">{p.confirmedBy}</div>}</td>
                <td>{p.status === 'recorded' && d.canConfirm && <button className="btn sm p" onClick={() => confirm(p)}>Confirm</button>}</td></tr>
            ))}</tbody></table></div>
        )}
      </Panel>
      {rec && <Record year={year} onClose={() => setRec(false)} onSaved={() => { setRec(false); toast('Payment recorded'); load(); }} />}
    </>
  );
}

function Record({ year, onClose, onSaved }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [st, setSt] = useState(null);
  const [f, setF] = useState({ term: 0, amount: '', method: 'bank', reference: '', paidOn: todayStr(), payer: '' });
  const [error, setError] = useState('');
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  useEffect(() => { if (q.trim().length < 2) { setFound([]); return; } const t = setTimeout(() => api.get(`/fees/balances?year=${year}&q=${encodeURIComponent(q)}`).then((x) => setFound(x.rows.slice(0, 8))).catch(() => {}), 250); return () => clearTimeout(t); }, [q, year]);
  const pick = (id) => api.get(`/fees/student/${id}?year=${year}`).then((x) => { setSt(x); setFound([]); }).catch((e) => setError(e.message));
  const setRes = async (residence) => { try { await api.post(`/fees/student/${st.student.id}/residence`, { residence }); await pick(st.student.id); } catch (e) { setError(e.message); } };
  const save = async (e) => { e.preventDefault(); setError(''); try { await api.post('/fees/payments', { ...f, studentId: st.student.id, year, term: Number(f.term), amount: Number(f.amount) }); onSaved(); } catch (err) { setError(err.message); } };
  return (
    <Modal wide title={`Record fee payment ${year}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button>{st && <button className="btn p" form="fpay">Save payment</button>}</>}>
      {!st ? (
        <>
          <label>Find the student<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type the name" autoFocus /></label>
          {found.map((r) => <button key={r.id} type="button" className="btn" style={{ display: 'block', width: '100%', textAlign: 'left', marginTop: 4 }} onClick={() => pick(r.id)}>{r.name} · {r.class} · balance TSh {tsh(r.balance)}</button>)}
        </>
      ) : (
        <form id="fpay" className="stack" onSubmit={save}>
          <p style={{ margin: 0 }}><b>{st.student.name}</b> · {st.student.class} · {st.student.admissionNo} <button type="button" className="btn sm" onClick={() => setSt(null)}>Change</button></p>
          <p className="small" style={{ margin: 0 }}>Fees TSh <b>{tsh(st.due)}</b>{st.off > 0 && <> · scholarship / discount TSh <b>{tsh(st.off)}</b></>} · paid TSh <b>{tsh(st.paid)}</b> · balance TSh <b>{tsh(Math.max(0, st.balance))}</b></p>
          {st.warning && <div className="small"><span className="err">{st.warning}</span> <button type="button" className="btn sm" onClick={() => setRes('day')}>Day</button> <button type="button" className="btn sm" onClick={() => setRes('boarding')}>Boarding</button></div>}
          <div className="fg"><label>Amount (TSh)<input type="number" min="1" value={f.amount} onChange={(e) => set('amount', e.target.value)} required autoFocus /></label>
            <label>When paid<select value={f.term} onChange={(e) => set('term', e.target.value)}>{PART_OPTIONS}</select></label></div>
          <div className="fg"><label>How<select value={f.method} onChange={(e) => set('method', e.target.value)}><option value="bank">Bank</option><option value="mobile">Mobile money</option><option value="cash">Cash</option></select></label>
            <label>{f.method === 'cash' ? 'Reference (optional)' : 'Slip / transaction number'}<input value={f.reference} onChange={(e) => set('reference', e.target.value)} required={f.method !== 'cash'} /></label></div>
          <div className="fg"><label>Date paid<input type="date" max={todayStr()} value={f.paidOn} onChange={(e) => set('paidOn', e.target.value)} /></label><label>Paid by<input value={f.payer} onChange={(e) => set('payer', e.target.value)} placeholder="Parent name" /></label></div>
          <ErrorNote error={error} />
        </form>
      )}
      {!st && <ErrorNote error={error} />}
    </Modal>
  );
}

function Balances({ school, year }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [show, setShow] = useState('owing');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const load = useCallback(() => api.get(`/fees/balances?school=${school}&year=${year}${show ? `&${show}=1` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [school, year, show, q]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useLive(['fees'], load);
  return (
    <>
      <div className="toolbar">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a student" />
        <div className="seg">{[['owing', 'Those who owe'], ['credit', 'Paid too much'], ['', 'All']].map(([k, t]) => <button key={k} type="button" className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{t}</button>)}</div>
        <ExcelButton href={`/api/fees/balances/export.xlsx?school=${school}&year=${year}`} />
      </div>
      {d && <div className="kpis"><Kpi label="Fees" value={tsh(d.totals.due)} />{d.totals.off > 0 && <Kpi label="Scholarships and discounts" value={tsh(d.totals.off)} />}<Kpi tone="ok" label="Paid" value={tsh(d.totals.paid)} />
        <Kpi tone={d.totals.balance > 0 ? 'warn' : 'ok'} label="Balance" value={tsh(d.totals.balance)} sub={`${d.totals.owing} students owe${d.totals.credit ? ` · ${d.totals.credit} paid too much` : ''}`} /></div>}
      <ErrorNote error={error} />
      <Panel flush>
        {!d ? <Loading /> : !d.approved ? <Empty icon="tag" title={`No approved fees for ${year}`} steps={['The Finance Manager writes the fee structure; the Manager approves it.']} /> : !d.rows.length ? <Empty icon="check" title={show === 'credit' ? 'Nobody paid too much' : show === 'owing' ? 'Nobody owes' : 'No students'} /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Student</th><th>Class</th><th>Day / boarding</th><th className="n">Fees</th><th className="n">Scholarship / discount</th><th className="n">Paid</th><th className="n">Balance</th></tr></thead>
            <tbody>{d.rows.map((r) => <tr key={r.id}><td className="stick"><button type="button" className="linkbtn" onClick={() => setOpen(r.id)} title="Fees of this child, amounts for this child only, and the payment letter"><b>{r.name}</b></button><div className="small muted">{r.admissionNo}</div></td><td>{r.class}</td><td>{r.residence ? RES[r.residence] : <span className="muted">not set</span>}</td>
              <td className="n">{tsh(r.due)}</td><td className="n">{r.off ? tsh(r.off) : ''}</td><td className="n">{tsh(r.paid)}{r.refunded > 0 && <div className="small muted">after {tsh(r.refunded)} refunded</div>}</td>
              <td className="n"><b>{r.balance < 0 ? <span title="The school holds this money of the parent">{tsh(-r.balance)} over</span> : tsh(r.balance)}</b></td></tr>)}</tbody></table></div>
        )}
      </Panel>
      {open && <StudentFees id={open} year={year} onClose={() => setOpen(null)} onChanged={load} />}
    </>
  );
}

// One child (2026-12-10): fees by part of the year, amounts for this child only (a debt from last year, NHIF ...),
// and the opening-payment letter to print for the parent.
function StudentFees({ id, year, onClose, onChanged }) {
  const toast = useToast();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ name: `DENI ${year - 1}`, amount: '', term: 1, note: '' });
  const [off, setOff] = useState(null);
  const load = useCallback(() => api.get(`/fees/student/${id}?year=${year}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [id, year]);
  useEffect(() => { load(); }, [load]);
  const save = async (e) => {
    e.preventDefault(); setError('');
    try { await api.post('/fees/charges', { studentId: id, year, name: f.name, amount: Number(f.amount), term: Number(f.term), note: f.note }); toast('Added'); setAdd(false); setF((x) => ({ ...x, amount: '', note: '' })); load(); onChanged(); }
    catch (err) { setError(err.message); }
  };
  return (
    <Modal title={d ? `${d.student.name} · ${year}` : 'Fees of the child'} onClose={onClose} wide>
      <ErrorNote error={error} />
      {!d ? <Loading /> : (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>{d.student.admissionNo} · {d.student.class}{d.student.residence ? ` · ${RES[d.student.residence]}` : ''}</p>
          <div className="kpis"><Kpi label="Fees and amounts" value={tsh(d.due)} />{d.off > 0 && <Kpi label="Scholarship / discount" value={tsh(d.off)} />}<Kpi tone="ok" label="Paid" value={tsh(d.paid)} /><Kpi tone={d.balance > 0 ? 'warn' : 'ok'} label="Balance" value={tsh(d.balance)} /></div>
          {d.nhif && (() => {
            const has = d.chargeList.some((x) => x.status === 'active' && /NHIF|BIMA/i.test(x.name));
            return (
              <p className="small"><span className={`pill ${has ? 'ok' : ''}`}>{has ? 'With NHIF' : 'Without NHIF'}</span>{' '}
                {d.canCharge && !has && <Btn className="sm" onClick={async () => { setError(''); try { await api.post('/fees/charges', { studentId: id, year, name: d.nhif.name, amount: d.nhif.amount, term: d.nhif.term }); toast('NHIF added'); load(); onChanged(); } catch (err) { setError(err.message); } }}>Add NHIF TSh {tsh(d.nhif.amount)}</Btn>}</p>
            );
          })()}
          {d.parts.length > 0 && <p className="small"><b>By part of the year:</b> {d.parts.map((p) => `${p.label} ${tsh(p.amount)}`).join(' · ')}</p>}
          <div className="tw"><table className="stafftable"><thead><tr><th>Fee</th><th>When paid</th><th className="n">Amount</th></tr></thead>
            <tbody>{d.lines.map((l) => <tr key={l.id}><td>{l.name}</td><td>{l.termLabel}</td><td className="n">{tsh(l.amount)}</td></tr>)}
              {!d.lines.length && <tr><td colSpan={3} className="muted">No approved fees for this class yet.</td></tr>}</tbody></table></div>
          <h4 style={{ margin: '14px 0 6px' }}>For this child only</h4>
          {!d.chargeList.length ? <p className="small muted">Nothing (no debt from last year, no NHIF through the school).</p> : (
            <div className="tw"><table className="stafftable"><thead><tr><th>What</th><th>When paid</th><th className="n">Amount</th><th>Added by</th><th /></tr></thead>
              <tbody>{d.chargeList.map((x) => <tr key={x.id} style={x.status === 'removed' ? { opacity: 0.6 } : undefined}><td><b>{x.name}</b>{x.note && <div className="small muted">{x.note}</div>}{x.status === 'removed' && <div className="small">Taken off by {x.removedBy}: {x.removedReason}</div>}</td>
                <td>{x.termLabel}</td><td className="n">{x.status === 'removed' ? <s>{tsh(x.amount)}</s> : tsh(x.amount)}</td><td className="small">{x.by}</td>
                <td>{d.canCharge && x.status === 'active' && <button type="button" className="btn sm" onClick={() => setOff(x)}>Take off</button>}</td></tr>)}</tbody></table></div>
          )}
          {d.canCharge && !add && <p><Btn icon="plus" onClick={() => setAdd(true)}>Add an amount for this child</Btn></p>}
          {add && (
            <form onSubmit={save} className="grid2" style={{ marginTop: 8 }}>
              <label>What<input value={f.name} onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))} maxLength={60} required placeholder="DENI 2026, NHIF ..." /></label>
              <label>Amount (TSh)<input type="number" min="1" step="1" value={f.amount} onChange={(e) => setF((x) => ({ ...x, amount: e.target.value }))} required /></label>
              <label>When paid<select value={f.term} onChange={(e) => setF((x) => ({ ...x, term: e.target.value }))}>{PART_OPTIONS}</select></label>
              <label>Note (optional)<input value={f.note} onChange={(e) => setF((x) => ({ ...x, note: e.target.value }))} maxLength={200} /></label>
              <div className="row" style={{ gap: 8 }}><button className="btn p" type="submit">Add</button><button type="button" className="btn" onClick={() => setAdd(false)}>Cancel</button></div>
            </form>
          )}
          <p style={{ marginTop: 14 }}><a className="btn" href={`/api/fees/student/${id}/letter.html?year=${year}`} target="_blank" rel="noreferrer"><Icon name="file" /> Payment letter (Malipo ya kufungua shule)</a></p>
        </>
      )}
      {off && <NoteForm title={`Take off: ${off.name}`} label="Why is it taken off?" run={(n) => api.post(`/fees/charges/${off.id}/remove`, { reason: n })} onClose={() => setOff(null)} onDone={() => { setOff(null); toast('Taken off'); load(); onChanged(); }} />}
    </Modal>
  );
}

// B-SMART (CRDB): upload the two B-SMART reports (Fee details, Payments); a second person approves; then see who paid.
const STATE = { paid: ['ok', 'Paid'], part: ['warn', 'Part paid'], unpaid: ['', 'Not paid'] };
function Bsmart({ school, year }) {
  const toast = useToast();
  const [files, setFiles] = useState(null);
  const [st, setSt] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [show, setShow] = useState('all');
  const [cmp, setCmp] = useState(null);
  const load = useCallback(() => {
    api.get(`/bsmart/files?school=${school}`).then(setFiles).catch((e) => setError(e.message));
    api.get(`/bsmart/status?school=${school}&year=${year}`).then((x) => { setSt(x); setError(''); }).catch((e) => setError(e.message));
  }, [school, year]);
  useEffect(() => { load(); }, [load]);
  useLive(['bsmart'], load);
  const send = async (file) => {
    if (!file) return;
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api/bsmart/files?school=${school}&year=${year}`, { method: 'POST', credentials: 'include', headers: { 'X-File-Name': encodeURIComponent(file.name).slice(0, 200) }, body: file });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Upload failed.');
      toast(`${d.summary.rows} rows are waiting for approval`); load();
    } catch (e) { setError(e.message); }
    setBusy(false);
  };
  const act = async (fn, msg) => { setError(''); try { const r = await fn(); toast(typeof msg === 'function' ? msg(r) : msg); load(); } catch (e) { setError(e.message); } };
  const t = st?.totals;
  const rows = (st?.students || []).filter((s) => (show === 'all' || s.state === show) && (!q || `${s.name} ${s.adm} ${s.cls}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <>
      <ErrorNote error={error} />
      {t && <div className="kpis"><Kpi label="Students with a number" value={t.students} /><Kpi tone="ok" label="Paid in full" value={t.paid} /><Kpi tone="warn" label="Part paid" value={t.part} /><Kpi label="Not paid" value={t.unpaid} />
        <Kpi label="Billed (TSh)" value={tsh(t.billed)} /><Kpi tone="ok" label="Received (TSh)" value={tsh(t.received)} /><Kpi tone={t.balance ? 'warn' : 'ok'} label="Balance (TSh)" value={tsh(t.balance)} /></div>}
      {t && (t.twoNumbers > 0 || t.unlinked > 0 || t.paymentsWithoutBill > 0 || t.overpaid > 0) && <div className="warnnote"><Icon name="alert" /><span>
        {t.twoNumbers > 0 && <>{t.twoNumbers} students have 2 control numbers (the newest is used). </>}
        {t.unlinked > 0 && <>{t.unlinked} B-SMART admission numbers do not match any student here. </>}
        {t.paymentsWithoutBill > 0 && <>{t.paymentsWithoutBill} payments have no fee line. </>}
        {t.overpaid > 0 && <>{t.overpaid} students paid more than billed.</>}</span></div>}
      {files && !files.canUpload && <p className="small muted">The school Bursar uploads the B-SMART reports. You approve them here and download the reports.</p>}
      {files?.canUpload && <Panel title="Upload a B-SMART report (Excel)">
        <p className="small muted">Order: 1) "Student details", 2) "Fee details" (control numbers), 3) "Payment" (money received, every Friday). The system knows which one it is. The head office must approve before it is saved. Uploading the same file again is safe.</p>
        <input type="file" accept=".xlsx" disabled={busy} onChange={(e) => { send(e.target.files[0]); e.target.value = ''; }} />
      </Panel>}
      {cmp && <CompareModal id={cmp} onClose={() => setCmp(null)} />}
      <Panel title="Uploads" flush>
        {!files ? <Loading /> : !files.files.length ? <Empty icon="upload" title="No B-SMART uploads yet">Upload the Fee details report first, then the Payment report.</Empty> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">File</th><th>Report</th><th>Rows</th><th>Not matched</th><th>Status</th><th>By</th><th /></tr></thead>
            <tbody>{files.files.map((f) => (
              <tr key={f.id}><td className="stick">{f.fileName}<div className="small muted">{f.year}</div></td><td>{{ students: 'Student details', fees: 'Fee details', payments: 'Payments' }[f.kind]}</td>
                <td>{f.summary.rows}{f.summary.mistakes > 0 && <span className="small" style={{ color: 'var(--bad, #b00020)' }}> · {f.summary.mistakes} bad rows</span>}</td>
                <td>{f.summary.unmatched}</td><td><span className={`pill ${f.status === 'approved' ? 'ok' : f.status === 'pending' ? 'warn' : ''}`}>{f.status === 'pending' ? 'Waiting' : f.status}</span></td>
                <td className="small">{f.mine ? 'You' : f.by}</td>
                <td><div className="row" style={{ gap: 6 }}>
                  {f.kind === 'students' && f.status !== 'discarded' && <button className="btn sm" onClick={() => setCmp(f.id)}>Compare</button>}
                  {f.status === 'pending' && <>
                  {files.canApprove && !f.mine && <button className="btn sm p" onClick={() => act(() => api.post(`/bsmart/files/${f.id}/approve`), (r) => `Saved: ${r.added} new, ${r.same} already there${r.changed ? `, ${r.changed} amounts changed` : ''}`)}>Approve</button>}
                  {(f.mine || files.canApprove) && <button className="btn sm" onClick={() => act(() => api.post(`/bsmart/files/${f.id}/discard`), 'Discarded')}>Discard</button>}</>}</div></td></tr>
            ))}</tbody></table></div>)}
      </Panel>
      <div className="toolbar">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, admission no. or class" />
        <select value={show} onChange={(e) => setShow(e.target.value)} aria-label="Show"><option value="all">All</option><option value="unpaid">Not paid</option><option value="part">Part paid</option><option value="paid">Paid</option></select>
        <ExcelButton href={`/api/bsmart/status/export.xlsx?school=${school}&year=${year}`} />
      </div>
      <Panel flush>
        {!st ? <Loading /> : !st.students.length ? <Empty icon="receipt" title={`No control numbers for ${year}`}>Upload the Fee details report from B-SMART and have it approved.</Empty> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Student</th><th>Class</th><th>Control number</th><th>Billed</th><th>Paid</th><th>Balance</th><th>State</th><th>Last payment</th></tr></thead>
            <tbody>{rows.slice(0, 500).map((s) => (
              <tr key={s.numbers[s.numbers.length - 1]}><td className="stick"><b>{s.name}</b><div className="small muted">{s.adm}{!s.studentId && ' · not matched'}</div></td><td>{s.cls}</td>
                <td className="small">{s.numbers[s.numbers.length - 1]}{s.twoNumbers && <div className="muted">+{s.numbers.length - 1} old</div>}</td>
                <td>{tsh(s.billed)}</td><td>{tsh(s.paid)}</td><td><b>{tsh(s.balance)}</b></td><td><span className={`pill ${STATE[s.state][0]}`}>{STATE[s.state][1]}</span></td><td className="small">{s.last || ''}</td></tr>
            ))}</tbody></table>{rows.length > 500 && <p className="small muted" style={{ padding: 8 }}>Showing 500 of {rows.length}. Search or use Excel to see all.</p>}</div>)}
      </Panel>
    </>
  );
}

// Student details from B-SMART against our students. Nothing here is changed: it only shows what is different.
function CompareModal({ id, onClose }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get(`/bsmart/files/${id}/compare`).then(setD).catch((e) => setError(e.message)); }, [id]);
  return (
    <Modal title="B-SMART students and our students" onClose={onClose} wide>
      <ErrorNote error={error} />
      {!d ? <Loading /> : (
        <>
          <div className="kpis"><Kpi label="In B-SMART" value={d.total} /><Kpi tone="ok" label="Same" value={d.same} /><Kpi tone={d.differCount ? 'warn' : 'ok'} label="Different" value={d.differCount} />
            <Kpi tone={d.missingCount ? 'warn' : 'ok'} label="In B-SMART only" value={d.missingCount} /><Kpi tone={d.notInBsmartCount ? 'warn' : 'ok'} label="Here only" value={d.notInBsmartCount} /></div>
          {d.duplicateAdm > 0 && <div className="warnnote"><Icon name="alert" /><span>{d.duplicateAdm} admission numbers are used twice in this B-SMART file.</span></div>}
          <p className="small muted">B-SMART shows the class of the new year, so the same class or the next class here is counted as correct. Fix the students on the Students page, then open this again.</p>
          <ExcelButton href={`/api/bsmart/files/${id}/compare.xlsx`} label="Full list in Excel" />
          {d.differCount > 0 && <><h4>Different ({d.differCount})</h4><div className="tw"><table className="stafftable"><tbody>{d.differ.slice(0, 50).map((x) => (
            <tr key={x.adm}><td className="stick"><b>{x.name}</b><div className="small muted">{x.adm} · {x.cls}</div></td><td className="small">{x.why.join(' · ')}</td></tr>))}</tbody></table></div></>}
          {d.missingCount > 0 && <><h4>In B-SMART, not here ({d.missingCount})</h4><div className="tw"><table className="stafftable"><tbody>{d.missing.slice(0, 50).map((x) => (
            <tr key={x.adm}><td className="stick"><b>{x.name}</b></td><td className="small">{x.adm} · {x.cls}</td></tr>))}</tbody></table></div></>}
          {d.notInBsmartCount > 0 && <><h4>Here, not in B-SMART ({d.notInBsmartCount})</h4><div className="tw"><table className="stafftable"><tbody>{d.notInBsmart.slice(0, 50).map((x) => (
            <tr key={x.adm}><td className="stick"><b>{x.name}</b></td><td className="small">{x.adm} · {x.cls}</td></tr>))}</tbody></table></div></>}
        </>)}
    </Modal>
  );
}

// ---------- Scholarships and discounts ----------
const AWARD_TONE = { asked: 'warn', approved: 'ok', rejected: 'bad', cancelled: '' };
const AWARD_LABEL = { asked: 'Waiting for the Finance Manager', approved: 'Approved', rejected: 'Refused', cancelled: 'Cancelled' };

function Awards({ school, year }) {
  const toast = useToast();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [ask, setAsk] = useState(false);
  const [note, setNote] = useState(null);   // { title, label, run }
  const load = useCallback(() => api.get(`/fees/awards?school=${school}&year=${year}${status ? `&status=${status}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [school, year, status, q]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useLive(['fees'], load);
  const act = async (fn, msg) => { setError(''); try { await fn(); toast(msg); load(); } catch (e) { setError(e.message); } };
  return (
    <>
      <p className="small muted" style={{ margin: '8px 0' }}>The Bursar or the Head asks; the Finance Manager approves in the Director's name. An approved one comes off the child's fees at once.</p>
      <div className="toolbar">
        <div className="seg">{[['', 'All'], ['asked', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Refused'], ['cancelled', 'Cancelled']].map(([k, t]) => <button key={k} type="button" className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{t}</button>)}</div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a student or sponsor" aria-label="Search" />
        <ExcelButton href={`/api/fees/awards/export.xlsx?school=${school}&year=${year}`} />
        {d?.canAsk && <button className="btn p" onClick={() => setAsk(true)}><Icon name="plus" /> Ask for a scholarship or discount</button>}
      </div>
      {d && <div className="kpis"><Kpi tone={d.waiting ? 'warn' : 'ok'} label="Waiting for a decision" value={d.waiting} /><Kpi label={`Taken off the fees ${year} (TSh)`} value={tsh(d.totalOff)} /></div>}
      <ErrorNote error={error} />
      <Panel flush>
        {!d ? <Loading /> : !d.awards.length ? <Empty icon="tag" title={`No scholarships or discounts for ${year}${status ? ' here' : ''}`} steps={['The Bursar or the Head asks: the child, a part of the fees (e.g. 50% of TUITION) or an amount, and why.', "The Finance Manager approves it in the Director's name.", 'It comes off the balance of the child.']} /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Student</th><th>Kind</th><th>What</th><th className="n">Takes off (TSh)</th><th>Why</th><th>Status</th><th /></tr></thead>
            <tbody>{d.awards.map((w) => (
              <tr key={w.id}><td className="stick"><b>{w.student}</b><div className="small muted">{w.admissionNo} · {w.school}</div></td>
                <td>{w.kindLabel}{w.sponsor && <div className="small muted">{w.sponsor}</div>}</td><td>{w.what}</td><td className="n">{w.off != null ? tsh(w.off) : ''}</td>
                <td className="small" style={{ maxWidth: 260 }}>{w.reason}{w.decideNote && <div className="muted">Decision: {w.decideNote}</div>}{w.cancelNote && <div className="muted">Cancelled: {w.cancelNote}</div>}</td>
                <td><span className={`pill ${AWARD_TONE[w.status]}`}>{AWARD_LABEL[w.status]}</span><div className="small muted">asked by {w.mine ? 'you' : w.askedBy}{w.decidedBy && <><br />{w.status === 'approved' ? 'approved' : 'decided'} by {w.decidedBy}</>}</div></td>
                <td><div className="row" style={{ gap: 6 }}>
                  {w.status === 'asked' && d.canDecide && <>
                    <button className="btn sm p" onClick={() => act(() => api.post(`/fees/awards/${w.id}/decide`, { approve: true }), 'Approved')}>Approve</button>
                    <button className="btn sm" onClick={() => setNote({ title: `Refuse: ${w.student}`, label: 'Why is it refused?', run: (n) => api.post(`/fees/awards/${w.id}/decide`, { approve: false, note: n }), done: 'Refused' })}>Refuse</button></>}
                  {((d.canDecide && ['asked', 'approved'].includes(w.status)) || (w.mine && w.status === 'asked')) &&
                    <button className="btn sm" onClick={() => setNote({ title: `Cancel: ${w.student}`, label: 'Why is it cancelled?', run: (n) => api.post(`/fees/awards/${w.id}/cancel`, { note: n }), done: 'Cancelled' })}>{w.status === 'asked' && w.mine && !d.canDecide ? 'Take back' : 'Cancel'}</button>}
                </div></td></tr>
            ))}</tbody></table></div>
        )}
      </Panel>
      {ask && <AwardForm school={school} year={year} onClose={() => setAsk(false)} onSaved={() => { setAsk(false); toast('Sent to the Finance Manager'); load(); }} />}
      {note && <NoteForm {...note} onClose={() => setNote(null)} onDone={() => { toast(note.done); setNote(null); load(); }} />}
    </>
  );
}

// Find a child of the school (name or admission number) and see the fees of the year.
function StudentPick({ school, year, picked, onPick }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return undefined; }
    const t = setTimeout(() => api.get(`/fees/balances?school=${school}&year=${year}&q=${encodeURIComponent(q)}`).then((x) => { setFound(x.rows.slice(0, 8)); setError(''); }).catch((e) => setError(e.message)), 250);
    return () => clearTimeout(t);
  }, [q, school, year]);
  const pick = (id) => api.get(`/fees/student/${id}?year=${year}`).then((x) => { onPick(x); setFound([]); setQ(''); }).catch((e) => setError(e.message));
  if (picked) {
    return (
      <div className="kvlist">
        <p style={{ margin: 0 }}><b>{picked.student.name}</b> · {picked.student.class} · {picked.student.admissionNo} <button type="button" className="btn sm" onClick={() => onPick(null)}>Change</button></p>
        <p className="small" style={{ margin: '4px 0 0' }}>Fees {year}: TSh <b>{tsh(picked.due)}</b>{picked.off > 0 && <> · scholarship / discount TSh <b>{tsh(picked.off)}</b></>} · paid TSh <b>{tsh(picked.paid)}</b> ·{' '}
          {picked.balance < 0 ? <>paid TSh <b>{tsh(-picked.balance)}</b> too much</> : <>balance TSh <b>{tsh(picked.balance)}</b></>}</p>
        {picked.lines.length > 0 && <p className="small muted" style={{ margin: '2px 0 0' }}>{picked.lines.map((l) => `${l.name} ${tsh(l.amount)}`).join(' · ')}</p>}
      </div>
    );
  }
  return (
    <>
      <label>Find the student<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type the name or admission number" autoFocus /></label>
      {found.map((r) => <button key={r.id} type="button" className="btn" style={{ display: 'block', width: '100%', textAlign: 'left', marginTop: 4 }} onClick={() => pick(r.id)}>{r.name} · {r.class} · {r.admissionNo}</button>)}
      {q.trim().length >= 2 && !found.length && !error && <p className="small muted">No student found yet.</p>}
      <ErrorNote error={error} />
    </>
  );
}

function AwardForm({ school, year, onClose, onSaved }) {
  const [st, setSt] = useState(null);
  const [f, setF] = useState({ kind: 'scholarship', feeName: '', by: 'percent', percent: '', amount: '', sponsor: '', reason: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const names = st ? [...new Set(st.lines.map((l) => l.name))] : [];
  const base = st ? st.lines.filter((l) => !f.feeName || l.name === f.feeName).reduce((s, l) => s + l.amount, 0) : 0;
  const pc = Number(String(f.percent).replace(',', '.'));
  const off = f.by === 'percent' ? (pc > 0 && pc <= 100 ? Math.round((base * pc) / 100) : 0) : Math.min(Number(String(f.amount).replace(/\D/g, '')) || 0, base);
  const save = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      await api.post('/fees/awards', { studentId: st.student.id, year, kind: f.kind, feeName: f.feeName || null, sponsor: f.sponsor, reason: f.reason, ...(f.by === 'percent' ? { percent: f.percent } : { amount: f.amount }) });
      onSaved();
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal wide title={`Scholarship or discount ${year}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button>{st && <Btn className="p" form="faward" busy={busy}>Send for approval</Btn>}</>}>
      <StudentPick school={school} year={year} picked={st} onPick={setSt} />
      {st && (
        <form id="faward" className="stack" onSubmit={save} style={{ marginTop: 12 }}>
          <div className="fg"><label>Kind<select value={f.kind} onChange={(e) => set('kind', e.target.value)}><option value="scholarship">Scholarship</option><option value="discount">Discount (e.g. third child, staff child)</option></select></label>
            <label>On which fees<select value={f.feeName} onChange={(e) => set('feeName', e.target.value)}><option value="">All the fees of the year</option>{names.map((n) => <option key={n} value={n}>{n} only</option>)}</select></label></div>
          <div className="seg" role="group" aria-label="Part or amount">{[['percent', 'A part (%)'], ['amount', 'An amount (TSh)']].map(([k, t]) => <button key={k} type="button" className={f.by === k ? 'on' : ''} onClick={() => set('by', k)}>{t}</button>)}</div>
          <div className="fg">{f.by === 'percent'
            ? <label>Part of the fees (%)<input inputMode="decimal" value={f.percent} onChange={(e) => set('percent', e.target.value)} placeholder="50" required /></label>
            : <label>Amount (TSh)<input inputMode="numeric" value={f.amount} onChange={(e) => set('amount', e.target.value)} placeholder="150,000" required /></label>}
            <label>Sponsor (optional)<input value={f.sponsor} onChange={(e) => set('sponsor', e.target.value)} placeholder="Who pays for it, if anyone" /></label></div>
          <label>Why this child gets it<textarea rows={3} value={f.reason} onChange={(e) => set('reason', e.target.value)} required minLength={5} maxLength={300} /></label>
          <p className="small" style={{ margin: 0 }}>{base ? <>This takes TSh <b>{tsh(off)}</b> off TSh {tsh(base)} ({f.feeName || 'all the fees'}).</> : <span className="muted">No approved fees for this child yet: the amount is worked out when they are approved.</span>}</p>
          <ErrorNote error={error} />
        </form>
      )}
    </Modal>
  );
}

// A short reason, asked before refusing or cancelling.
function NoteForm({ title, label, run, onClose, onDone }) {
  const [n, setN] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { await run(n); onDone(); } catch (err) { setError(err.message); setBusy(false); } };
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fnote" busy={busy}>Save</Btn></>}>
      <form id="fnote" className="stack" onSubmit={save}>
        <label>{label}<textarea rows={3} value={n} onChange={(e) => setN(e.target.value)} required minLength={3} maxLength={300} autoFocus /></label>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

// ---------- Refunds ----------
const REF_TONE = { asked: 'warn', approved: 'warn', rejected: 'bad', paid: 'ok', cancelled: '' };
const REF_LABEL = { asked: 'Waiting for the Finance Manager', approved: 'Approved: to pay out', rejected: 'Refused', paid: 'Paid out', cancelled: 'Cancelled' };

function Refunds({ school, year }) {
  const toast = useToast();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [ask, setAsk] = useState(false);
  const [pay, setPay] = useState(null);
  const [note, setNote] = useState(null);
  const load = useCallback(() => api.get(`/fees/refunds?school=${school}${status ? `&status=${status}` : ''}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [school, status]);
  useEffect(() => { load(); }, [load]);
  useLive(['fees'], load);
  const act = async (fn, msg) => { setError(''); try { await fn(); toast(msg); load(); } catch (e) { setError(e.message); } };
  return (
    <>
      <p className="small muted" style={{ margin: '8px 0' }}>Money given back to a parent. The Bursar asks, the Finance Manager approves in the Director's name, the Accountant pays it out. Never more than the parent paid.</p>
      <div className="toolbar">
        <div className="seg">{[['', 'All'], ['asked', 'Waiting'], ['approved', 'To pay out'], ['paid', 'Paid out'], ['rejected', 'Refused'], ['cancelled', 'Cancelled']].map(([k, t]) => <button key={k} type="button" className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{t}</button>)}</div>
        {d?.canAsk && <button className="btn p" onClick={() => setAsk(true)}><Icon name="plus" /> Ask for a refund</button>}
      </div>
      {d && <div className="kpis"><Kpi tone={d.waiting ? 'warn' : 'ok'} label="Waiting for a decision" value={d.waiting} /><Kpi tone={d.toPay ? 'warn' : 'ok'} label="Approved, to pay out (TSh)" value={tsh(d.toPay)} /></div>}
      <ErrorNote error={error} />
      <Panel flush>
        {!d ? <Loading /> : !d.refunds.length ? <Empty icon="receipt" title="No refunds here" steps={['A parent paid too much, a scholarship came after paying, or a child left: the Bursar asks for a refund.', 'The Finance Manager approves it.', 'The Accountant pays it out and prints the voucher for the parent to sign.']} /> : (
          <div className="tw"><table className="stafftable"><thead><tr><th className="stick">Number</th><th>Student</th><th className="n">Amount (TSh)</th><th>To</th><th>Why</th><th>Status</th><th /></tr></thead>
            <tbody>{d.refunds.map((r) => (
              <tr key={r.id}><td className="stick nowrap"><b className="mono">{r.number}</b><div className="small muted">fees {r.year}</div></td><td><b>{r.student}</b><div className="small muted">{r.admissionNo} · {r.school}</div></td>
                <td className="n"><b>{tsh(r.amount)}</b></td><td className="small">{r.payTo}<div className="muted">{r.methodLabel}{r.payAccount ? `: ${r.payAccount}` : ''}</div></td>
                <td className="small" style={{ maxWidth: 240 }}>{r.reason}{r.decideNote && <div className="muted">Note: {r.decideNote}</div>}</td>
                <td><span className={`pill ${REF_TONE[r.status]}`}>{REF_LABEL[r.status]}</span><div className="small muted">asked by {r.mine ? 'you' : r.askedBy}{r.decidedBy && <><br />decided by {r.decidedBy}</>}{r.paidOn && <><br />paid {r.paidOn}{r.payRef ? `, ${r.payRef}` : ''}</>}</div></td>
                <td><div className="row" style={{ gap: 6 }}>
                  {r.status === 'asked' && d.canDecide && <>
                    <button className="btn sm p" onClick={() => act(() => api.post(`/fees/refunds/${r.id}/decide`, { approve: true }), 'Approved')}>Approve</button>
                    <button className="btn sm" onClick={() => setNote({ title: `Refuse ${r.number}`, label: 'Why is it refused?', run: (n) => api.post(`/fees/refunds/${r.id}/decide`, { approve: false, note: n }), done: 'Refused' })}>Refuse</button></>}
                  {r.status === 'approved' && d.canPay && <button className="btn sm p" onClick={() => setPay(r)}>Pay out</button>}
                  {((d.canDecide && ['asked', 'approved'].includes(r.status)) || (r.mine && r.status === 'asked')) &&
                    <button className="btn sm" onClick={() => setNote({ title: `Cancel ${r.number}`, label: 'Why is it cancelled?', run: (n) => api.post(`/fees/refunds/${r.id}/cancel`, { note: n }), done: 'Cancelled' })}>Cancel</button>}
                  <a className="btn sm" href={`/api/fees/refunds/${r.id}/voucher.html`} target="_blank" rel="noreferrer"><Icon name="file" /> Voucher</a>
                </div></td></tr>
            ))}</tbody></table></div>
        )}
      </Panel>
      {ask && <RefundForm school={school} year={year} onClose={() => setAsk(false)} onSaved={(x) => { setAsk(false); toast(`${x.number} sent to the Finance Manager`); load(); }} />}
      {pay && <PayRefund r={pay} onClose={() => setPay(null)} onSaved={() => { setPay(null); toast('Paid out: it shows in the cash book'); load(); }} />}
      {note && <NoteForm {...note} onClose={() => setNote(null)} onDone={() => { toast(note.done); setNote(null); load(); }} />}
    </>
  );
}

function RefundForm({ school, year, onClose, onSaved }) {
  const [st, setSt] = useState(null);
  const [f, setF] = useState({ amount: '', reason: '', payTo: '', method: 'mobile', payAccount: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const onPick = (x) => { setSt(x); if (x && x.balance < 0) set('amount', String(-x.balance)); };
  const held = st ? st.refunds.filter((r) => ['asked', 'approved'].includes(r.status)).reduce((s, r) => s + r.amount, 0) : 0;
  const most = st ? Math.max(0, st.paid - held) : 0;
  const amount = Number(String(f.amount).replace(/\D/g, '')) || 0;
  const save = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { onSaved(await api.post('/fees/refunds', { ...f, studentId: st.student.id, year })); } catch (err) { setError(err.message); setBusy(false); } };
  return (
    <Modal wide title={`Refund of fees ${year}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button>{st && <Btn className="p" form="frefund" busy={busy} disabled={!most}>Send for approval</Btn>}</>}>
      <StudentPick school={school} year={year} picked={st} onPick={onPick} />
      {st && (
        <form id="frefund" className="stack" onSubmit={save} style={{ marginTop: 12 }}>
          {!most ? <p className="err" role="alert">Nothing can go back: the parent has paid nothing for {year}{held ? ', or refunds were already asked for all of it' : ''}.</p> : <>
            <div className="fg"><label>Amount (TSh)<input inputMode="numeric" value={f.amount} onChange={(e) => set('amount', e.target.value)} required autoFocus /></label>
              <label>Paid to (the parent)<input value={f.payTo} onChange={(e) => set('payTo', e.target.value)} required minLength={3} /></label></div>
            <div className="fg"><label>How<select value={f.method} onChange={(e) => set('method', e.target.value)}><option value="mobile">Mobile money</option><option value="bank">Bank</option><option value="cash">Cash</option></select></label>
              {f.method !== 'cash' && <label>{f.method === 'bank' ? 'Bank and account number' : 'Phone number'}<input value={f.payAccount} onChange={(e) => set('payAccount', e.target.value)} required minLength={6} /></label>}</div>
            <label>Why the money goes back<textarea rows={3} value={f.reason} onChange={(e) => set('reason', e.target.value)} required minLength={5} maxLength={300} /></label>
            <p className="small" style={{ margin: 0 }}>At most TSh <b>{tsh(most)}</b>.{amount > Math.max(0, -st.balance) && amount <= most && <span className="err"> This is more than was paid over the fees: after it the child will owe TSh {tsh(amount + st.balance)}.</span>}</p>
          </>}
          <ErrorNote error={error} />
        </form>
      )}
    </Modal>
  );
}

function PayRefund({ r, onClose, onSaved }) {
  const [f, setF] = useState({ paidOn: todayStr(), payRef: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { await api.post(`/fees/refunds/${r.id}/pay`, f); onSaved(); } catch (err) { setError(err.message); setBusy(false); } };
  return (
    <Modal title={`Pay out ${r.number}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Back</button><Btn className="p" form="fpayref" busy={busy}>Paid out</Btn></>}>
      <form id="fpayref" className="stack" onSubmit={save}>
        <p style={{ margin: 0 }}>TSh <b>{tsh(r.amount)}</b> to <b>{r.payTo}</b> by {r.methodLabel.toLowerCase()}{r.payAccount ? ` (${r.payAccount})` : ''}, for {r.student}.</p>
        <div className="fg"><label>Date paid<input type="date" max={todayStr()} value={f.paidOn} onChange={(e) => setF({ ...f, paidOn: e.target.value })} required /></label>
          <label>{r.method === 'cash' ? 'Reference (optional)' : 'Transaction number'}<input value={f.payRef} onChange={(e) => setF({ ...f, payRef: e.target.value })} required={r.method !== 'cash'} /></label></div>
        <p className="small muted" style={{ margin: 0 }}>It is written in the cash book of the account that takes fee refunds. Print the voucher for the parent to sign.</p>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}
