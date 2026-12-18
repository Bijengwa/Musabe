// Cash book, cashier day book and bank reconciliation (2026-12-08). Server: routes/cashbook.js.
// The accountant office keeps the accounts and reconciles the bank; the Cashier writes in cash books and closes each day;
// the Accountant confirms the days. Leaders look.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Route, Routes, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useLive } from '../live';
import { useSchools } from '../layout/scope';
import { Btn, DetailSkeleton, Empty, ErrorNote, ExcelButton, Icon, Kpi, Loading, Modal, PageHead, Panel, Tabs, tsh, useToast } from '../components/ui';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const digits = (v) => String(v).replace(/[^\d-]/g, '');
const commas = (v) => { const d = digits(v); if (!d || d === '-') return d; return Number(d).toLocaleString('en-GB'); };
const money = (n) => `TSh ${tsh(n)}`;
const signed = (n) => (n < 0 ? `−${tsh(-n)}` : tsh(n));
const monthStart = (d) => `${d.slice(0, 8)}01`;

export default function CashBook() {
  return <Routes><Route index element={<Home />} /><Route path="statement/:id" element={<StatementPage />} /></Routes>;
}

function useAccounts() {
  const [d, setD] = useState(null); const [error, setError] = useState('');
  const load = useCallback(() => api.get('/cashbook/accounts').then(setD).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  useLive(['cashbook', 'fee', 'receipt', 'payroll'], load);
  return { d, error, load };
}

function Home() {
  const [sp, setSp] = useSearchParams();
  const acc = useAccounts();
  const asked = sp.get('tab') || 'accounts';
  const tab = acc.d?.cashOnly && asked === 'bank' ? 'accounts' : asked;
  const tabs = [['accounts', 'Accounts'], ['book', 'Cash book'], ['day', 'Cashier day book'], ...(acc.d?.cashOnly ? [] : [['bank', 'Bank reconciliation']])];
  return (
    <>
      <PageHead title="Cash book" sub={acc.d?.cashOnly ? 'The cash boxes, and closing the day. Bank and mobile-money books are kept by the Accountant office.' : 'Money in and out of every cash box, bank account and mobile-money number; the cashier\'s day; the bank reconciliation.'} />
      <Tabs tabs={tabs} value={tab} onChange={(t) => setSp({ tab: t })} label="Cash book sections" />
      <div role="tabpanel" aria-labelledby={`tab-${tab}`} style={{ marginTop: 16 }}>
        <ErrorNote error={acc.error} />
        {!acc.d ? <Loading rows={5} columns={4} /> : tab === 'accounts' ? <Accounts {...acc} /> : tab === 'book' ? <Book {...acc} /> : tab === 'day' ? <DayBook {...acc} /> : <Bank {...acc} />}
      </div>
    </>
  );
}

// ---------- Accounts ----------
function Accounts({ d, load }) {
  const [edit, setEdit] = useState(null);
  const total = (k) => d.accounts.filter((a) => a.active && a.kind === k).reduce((s, a) => s + a.balance, 0);
  return (
    <>
      <div className="kpis">
        <Kpi tone="hi" label="Cash in hand" value={money(total('cash'))} />
        {!d.cashOnly && <Kpi label="In the bank" value={money(total('bank'))} />}
        {!d.cashOnly && <Kpi label="Mobile money" value={money(total('mobile'))} />}
      </div>
      <Panel flush title="Accounts" sub="Balances today, from the opening balance and every line since." right={d.canManage && <button className="btn p" onClick={() => setEdit({})}><Icon name="plus" />Add account</button>}>
        {!d.accounts.length ? <Empty title="No accounts yet" steps={d.canManage ? ['Add each cash box (Administration cash, the bursar of each school), bank account and mobile-money number.', 'Tick which money already recorded in the system goes through it (fees in cash, salaries by bank...).', 'Give the opening balance on the day the book starts.'] : undefined}>{d.canManage ? 'Add the first account.' : 'The Accountant adds the accounts.'}</Empty> : (
          <div className="tw"><table>
            <thead><tr><th>Account</th><th>Kind</th><th>School</th><th>Money from the system</th><th className="n">Balance</th><th /></tr></thead>
            <tbody>{d.accounts.map((a) => (
              <tr key={a.id} className={a.active ? '' : 'muted'}>
                <td><b className="fw5">{a.name}</b>{a.accountNo && <div className="small muted">{a.bankName ? `${a.bankName} ` : ''}{a.accountNo}</div>}{!a.active && <div className="small">Closed</div>}</td>
                <td>{a.kindLabel}</td><td>{a.school}</td>
                <td className="small">{a.sources.map((s) => d.sources[s]).join(' · ') || <span className="muted">Typed by hand only</span>}</td>
                <td className="n fw5">{signed(a.balance)}</td>
                <td><div className="row nowrap"><Link className="btn sm" to={`?tab=book&account=${a.id}`}>Book</Link>{d.canManage && <button className="btn sm" onClick={() => setEdit(a)}>Edit</button>}</div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Panel>
      {edit && <AccountForm a={edit} d={d} onClose={() => setEdit(null)} done={load} />}
    </>
  );
}

function AccountForm({ a, d, onClose, done }) {
  const schools = useSchools(); const toast = useToast(); const fresh = !a.id;
  const [f, setF] = useState({ name: a.name || '', kind: a.kind || 'cash', schoolId: a.schoolId || '', bankName: a.bankName || '', accountNo: a.accountNo || '', openingOn: a.openingOn || d.today,
    openingBalance: a.openingBalance != null ? commas(a.openingBalance) : '0', sources: a.sources || [], active: a.active !== false });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const set = (k, v) => setF({ ...f, [k]: v });
  const fits = (s) => (f.kind === 'cash' ? /:cash$/.test(s) || ['requisitions', 'contracts'].includes(s) : f.kind === 'mobile' ? /:mobile$/.test(s) : /:bank$/.test(s) || ['suppliers', 'contracts'].includes(s));
  const save = async () => {
    setBusy(true); setError('');
    try {
      const body = { ...f, openingBalance: digits(f.openingBalance), schoolId: f.schoolId || null, sources: f.sources.filter(fits) };
      if (fresh) await api.post('/cashbook/accounts', body); else await api.put(`/cashbook/accounts/${a.id}`, body);
      toast(fresh ? 'Account added' : 'Saved'); done(); onClose();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={fresh ? 'Add a money account' : a.name} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><Btn className="p" busy={busy} onClick={save}>{fresh ? 'Add' : 'Save'}</Btn></>}>
      <div className="stack">
        <ErrorNote error={error} />
        <div className="fg">
          <label>Name<input value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="CRDB collection account" /></label>
          <label>Kind<select value={f.kind} onChange={(e) => set('kind', e.target.value)}>{Object.entries(d.kinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        </div>
        {f.kind !== 'cash' && <div className="fg">
          {f.kind === 'bank' && <label>Bank<input value={f.bankName} onChange={(e) => set('bankName', e.target.value)} placeholder="CRDB" /></label>}
          <label>{f.kind === 'bank' ? 'Account No.' : 'Number'}<input value={f.accountNo} onChange={(e) => set('accountNo', e.target.value)} /></label>
        </div>}
        <div className="fg">
          <label>School<select value={f.schoolId} onChange={(e) => set('schoolId', e.target.value)}><option value="">Administration (all schools)</option>{schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Book starts on<input type="date" value={f.openingOn} onChange={(e) => set('openingOn', e.target.value)} /></label>
          <label>Balance on that day (TSh)<input inputMode="numeric" value={f.openingBalance} onChange={(e) => set('openingBalance', commas(e.target.value))} /></label>
        </div>
        <fieldset className="stack" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 12 }}>
          <legend className="small muted">Money the system already records that goes through this account</legend>
          {Object.entries(d.sources).filter(([s]) => fits(s)).map(([s, label]) => (
            <label key={s} className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.sources.includes(s)} onChange={(e) => set('sources', e.target.checked ? [...f.sources, s] : f.sources.filter((x) => x !== s))} />{label}</label>
          ))}
          <span className="small muted">These lines appear in the book by themselves. Other money is typed by hand.</span>
        </fieldset>
        {!fresh && <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} />Account in use</label>}
      </div>
    </Modal>
  );
}

// ---------- The book ----------
function AccountPicker({ d, value, onChange, kinds }) {
  const list = d.accounts.filter((a) => a.active && (!kinds || kinds.includes(a.kind)));
  return <select aria-label="Account" value={value} onChange={(e) => onChange(e.target.value)}><option value="">Choose the account</option>{list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>;
}

function Book({ d, load: reloadAccounts }) {
  const [sp, setSp] = useSearchParams();
  const accountId = sp.get('account') || (d.accounts.find((a) => a.active)?.id ?? '');
  const [from, setFrom] = useState(monthStart(d.today)); const [to, setTo] = useState(d.today);
  const [b, setB] = useState(null); const [error, setError] = useState('');
  const [adding, setAdding] = useState(false); const [moving, setMoving] = useState(false); const [reversing, setReversing] = useState(null);
  const load = useCallback(() => { if (!accountId) return; setB(null); api.get(`/cashbook/accounts/${accountId}/book?from=${from}&to=${to}`).then(setB).catch((e) => setError(e.message)); }, [accountId, from, to]);
  useEffect(() => { load(); }, [load]);
  useLive(['cashbook', 'fee', 'receipt', 'payroll'], load);
  const after = () => { load(); reloadAccounts(); };
  if (!d.accounts.length) return <Empty>No accounts yet. Add them in Accounts.</Empty>;
  const writable = d.accounts.filter((a) => a.active && a.canWrite);
  return (
    <>
      <div className="filters">
        <AccountPicker d={d} value={accountId} onChange={(v) => setSp({ tab: 'book', account: v })} />
        <label className="row small" style={{ gap: 6 }}>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="row small" style={{ gap: 6 }}>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {accountId && <ExcelButton href={`/api/cashbook/accounts/${accountId}/book.xlsx?from=${from}&to=${to}`} />}
        {b?.account.canWrite && <button className="btn p" onClick={() => setAdding(true)}><Icon name="plus" />Write a line</button>}
        {writable.length > 1 && <button className="btn" onClick={() => setMoving(true)}><Icon name="swap" />Move money</button>}
      </div>
      <ErrorNote error={error} />
      {!accountId ? <Empty>Choose the account.</Empty> : !b ? <Loading rows={8} columns={6} /> : (
        <>
          <div className="kpis">
            <Kpi label={`Balance on ${b.from}`} value={signed(b.opening)} />
            <Kpi tone="ok" label="Money in" value={tsh(b.moneyIn)} />
            <Kpi tone="warn" label="Money out" value={tsh(b.moneyOut)} />
            <Kpi tone="hi" label={`Balance on ${b.to}`} value={signed(b.closing)} />
          </div>
          <Panel flush title={b.account.name}>
            {!b.lines.length ? <Empty>No money in or out in these days.</Empty> : (
              <div className="tw"><table>
                <thead><tr><th>Date</th><th>Details</th><th>Ref.</th><th className="n">In</th><th className="n">Out</th><th className="n">Balance</th><th /></tr></thead>
                <tbody>
                  <tr className="muted"><td>{b.from}</td><td colSpan={4}>Balance brought forward</td><td className="n">{signed(b.opening)}</td><td /></tr>
                  {b.lines.map((l) => (
                    <tr key={l.key}>
                      <td>{l.day}</td>
                      <td>{l.description}{l.by && <div className="small muted">Written by {l.by}{l.reversed ? ' · reversed' : ''}</div>}{l.source !== 'entry' && <div className="small muted">From {l.source}</div>}</td>
                      <td className="small">{l.ref || ''}</td>
                      <td className="n">{l.direction === 'in' ? tsh(l.amount) : ''}</td><td className="n">{l.direction === 'out' ? tsh(l.amount) : ''}</td>
                      <td className="n fw5">{signed(l.balance)}</td>
                      <td>{b.account.canWrite && l.entryId && !l.reverses && !l.reversed && !l.transfer && <button className="btn sm" onClick={() => setReversing(l)}>Reverse</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
          </Panel>
        </>
      )}
      {adding && <EntryForm account={b.account} d={d} onClose={() => setAdding(false)} done={after} />}
      {moving && <TransferForm d={d} accounts={writable} onClose={() => setMoving(false)} done={after} />}
      {reversing && <ReverseForm line={reversing} onClose={() => setReversing(null)} done={after} />}
    </>
  );
}

function EntryForm({ account, d, onClose, done }) {
  const [f, setF] = useState({ day: d.today, direction: 'out', category: '', amount: '', description: '', ref: '' });
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const toast = useToast();
  const set = (k, v) => setF({ ...f, [k]: v, ...(k === 'direction' ? { category: '' } : {}) });
  const save = async () => { setBusy(true); setError(''); try { await api.post(`/cashbook/accounts/${account.id}/entries`, { ...f, amount: digits(f.amount) }); toast('Written in the book'); done(); onClose(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal title={`Write in ${account.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><Btn className="p" busy={busy} onClick={save}>Write</Btn></>}>
      <div className="stack">
        <ErrorNote error={error} />
        <div className="seg" role="group" aria-label="Money in or out">{[['in', 'Money in'], ['out', 'Money out']].map(([k, l]) => <button key={k} type="button" className={f.direction === k ? 'on' : ''} onClick={() => set('direction', k)}>{l}</button>)}</div>
        <div className="fg">
          <label>Day<input type="date" value={f.day} max={d.today} onChange={(e) => set('day', e.target.value)} /></label>
          <label>Amount (TSh)<input inputMode="numeric" value={f.amount} onChange={(e) => set('amount', commas(e.target.value).replace('-', ''))} /></label>
        </div>
        <label>Kind<select value={f.category} onChange={(e) => set('category', e.target.value)}><option value="">Choose</option>{d.categories[f.direction].map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Details<input value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="Who, what for" /></label>
        <label>Reference (voucher, receipt, slip)<input value={f.ref} onChange={(e) => set('ref', e.target.value)} /></label>
        <p className="small muted">Fee payments, sales, salaries and supplier payments already in the system come in by themselves: do not type them again.</p>
      </div>
    </Modal>
  );
}

function TransferForm({ d, accounts, onClose, done }) {
  const [f, setF] = useState({ fromId: '', toId: '', day: d.today, amount: '', description: '', ref: '' });
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const toast = useToast();
  const set = (k, v) => setF({ ...f, [k]: v });
  const save = async () => { setBusy(true); setError(''); try { await api.post('/cashbook/transfers', { ...f, amount: digits(f.amount) }); toast('Money moved'); done(); onClose(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal title="Move money between accounts" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><Btn className="p" busy={busy} onClick={save}>Move</Btn></>}>
      <div className="stack">
        <ErrorNote error={error} />
        <div className="fg">
          <label>From<select value={f.fromId} onChange={(e) => set('fromId', e.target.value)}><option value="">Choose</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <label>To<select value={f.toId} onChange={(e) => set('toId', e.target.value)}><option value="">Choose</option>{accounts.filter((a) => String(a.id) !== String(f.fromId)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        </div>
        <div className="fg">
          <label>Day<input type="date" value={f.day} max={d.today} onChange={(e) => set('day', e.target.value)} /></label>
          <label>Amount (TSh)<input inputMode="numeric" value={f.amount} onChange={(e) => set('amount', commas(e.target.value).replace('-', ''))} /></label>
        </div>
        <label>Details<input value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="Cash banked" /></label>
        <label>Reference (deposit slip)<input value={f.ref} onChange={(e) => set('ref', e.target.value)} /></label>
      </div>
    </Modal>
  );
}

function ReverseForm({ line, onClose, done }) {
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const toast = useToast();
  const save = async () => { setBusy(true); setError(''); try { await api.post(`/cashbook/entries/${line.entryId}/reverse`, { reason }); toast('Reversed with a new line today'); done(); onClose(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal title="Reverse a line" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><Btn className="p" busy={busy} disabled={reason.trim().length < 3} onClick={save}>Reverse</Btn></>}>
      <div className="stack">
        <ErrorNote error={error} />
        <p>{line.day}: {line.description}, <b>{money(line.amount)}</b> {line.direction === 'in' ? 'in' : 'out'}.</p>
        <p className="small muted">Nothing is deleted. A new line the other way is written today.</p>
        <label>Why<input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></label>
      </div>
    </Modal>
  );
}

// ---------- Cashier day book ----------
function DayBook({ d }) {
  const cashAccounts = d.accounts.filter((a) => a.active && a.kind === 'cash');
  const [accountId, setAccountId] = useState(cashAccounts[0]?.id ? String(cashAccounts[0].id) : '');
  const [day, setDay] = useState(d.today);
  const [info, setInfo] = useState(null); const [days, setDays] = useState(null); const [error, setError] = useState('');
  const [count, setCount] = useState({}); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(null);
  const toast = useToast();
  const load = useCallback(() => {
    if (!accountId) return;
    setInfo(null); setError('');
    Promise.all([api.get(`/cashbook/accounts/${accountId}/days/${day}`), api.get(`/cashbook/accounts/${accountId}/days`)])
      .then(([x, y]) => { setInfo(x); setDays(y.days); }).catch((e) => setError(e.message));
  }, [accountId, day]);
  useEffect(() => { load(); setCount({}); setNote(''); }, [load]);
  useLive(['cashbook', 'fee', 'receipt'], load);
  const counted = useMemo(() => Object.entries(count).reduce((s, [n, k]) => s + Number(n) * (Number(k) || 0), 0), [count]);
  if (!cashAccounts.length) return <Empty>No cash account yet. The Accountant adds it in Accounts.</Empty>;
  const f = info?.figures; const diff = f ? counted - f.closing : 0;
  const close = async () => {
    setBusy(true);
    try { const r = await api.post(`/cashbook/accounts/${accountId}/days/${day}/close`, { notesCount: count, note }); toast(r.difference ? `Day closed: ${r.difference < 0 ? 'short' : 'over'} TSh ${tsh(Math.abs(r.difference))}` : 'Day closed: the cash matches the book'); load(); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="filters">
        <AccountPicker d={d} value={accountId} onChange={setAccountId} kinds={['cash']} />
        <input type="date" aria-label="Day" value={day} max={d.today} onChange={(e) => setDay(e.target.value)} />
      </div>
      <ErrorNote error={error} />
      {!info ? <Loading rows={5} columns={3} /> : (
        <div className="grid2">
          <Panel title={`${info.account.name}, ${day}`} sub={info.lastClosed ? `Last day closed before this: ${info.lastClosed}` : 'No day closed before this one'}>
            <div className="kvlist">
              <div className="kv"><span>Cash at the start of the day</span><b>{money(f.opening)}</b></div>
              <div className="kv"><span>Money in</span><b>{money(f.moneyIn)}</b></div>
              <div className="kv"><span>Money out</span><b>{money(f.moneyOut)}</b></div>
              <div className="kv"><span>The book says there should be</span><b>{money(f.closing)}</b></div>
            </div>
            {f.lines.length > 0 && <div className="tw" style={{ marginTop: 12 }}><table><tbody>{f.lines.map((l) => <tr key={l.key}><td className="small">{l.description}</td><td className="n">{l.direction === 'in' ? '+' : '−'}{tsh(l.amount)}</td></tr>)}</tbody></table></div>}
          </Panel>
          {info.saved ? (
            <Panel title="Day closed" right={<span className={`pill ${info.saved.difference ? 'warn' : 'ok'}`}>{info.saved.difference ? `${info.saved.difference < 0 ? 'Short' : 'Over'} ${tsh(Math.abs(info.saved.difference))}` : 'Matches'}</span>}>
              <div className="kvlist">
                <div className="kv"><span>Counted</span><b>{money(info.saved.counted)}</b></div>
                <div className="kv"><span>Closed by</span><b>{info.saved.closedBy}</b></div>
                {info.saved.note && <div className="kv"><span>Note</span><b>{info.saved.note}</b></div>}
                <div className="kv"><span>Confirmed</span><b>{info.saved.confirmedBy ? `${info.saved.confirmedBy}${info.saved.confirmNote ? `: ${info.saved.confirmNote}` : ''}` : 'Waiting for the Accountant'}</b></div>
              </div>
              {info.changedSinceClosed && <p className="err" role="alert">The book for this day changed after it was closed (now {money(f.closing)}, then {money(info.saved.closing)}). Ask who wrote it.</p>}
              {info.can.confirm && <button className="btn p" style={{ marginTop: 12 }} onClick={() => setConfirming(info.saved)}><Icon name="check" />Confirm the day</button>}
            </Panel>
          ) : info.can.close ? (
            <Panel title="Count the cash" sub="How many of each note and coin are in the box.">
              <div className="tw"><table><tbody>{info.notes.map((n) => (
                <tr key={n}><td>{tsh(n)}</td><td style={{ width: 110 }}><input inputMode="numeric" aria-label={`Number of ${n}`} value={count[n] || ''} onChange={(e) => setCount({ ...count, [n]: e.target.value.replace(/\D/g, '') })} style={{ width: 90 }} /></td><td className="n">{tsh(n * (Number(count[n]) || 0))}</td></tr>
              ))}</tbody><tfoot><tr><td colSpan={2}><b>Counted</b></td><td className="n fw5">{tsh(counted)}</td></tr></tfoot></table></div>
              <p className={diff ? 'err' : 'muted'} role="status">{diff ? `${diff < 0 ? 'Short' : 'Over'} by TSh ${tsh(Math.abs(diff))}. Write why below.` : 'The cash matches the book.'}</p>
              <label>Note{diff !== 0 && ' (needed)'}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
              <Btn className="p" busy={busy} style={{ marginTop: 12 }} onClick={close}>Close the day</Btn>
            </Panel>
          ) : <Panel title="Not closed"><p className="muted">This day is not closed yet.</p></Panel>}
        </div>
      )}
      <Panel flush title="Days closed">
        {!days ? <Loading rows={4} columns={5} /> : !days.length ? <Empty>No day closed yet.</Empty> : (
          <div className="tw"><table>
            <thead><tr><th>Day</th><th className="n">Book</th><th className="n">Counted</th><th className="n">Difference</th><th>Closed by</th><th>Confirmed</th></tr></thead>
            <tbody>{days.map((x) => <tr key={x.id}><td><button className="btn sm" onClick={() => setDay(x.day)}>{x.day}</button></td><td className="n">{tsh(x.closing)}</td><td className="n">{tsh(x.counted)}</td>
              <td className="n" style={x.difference ? { color: 'var(--bad)' } : undefined}>{x.difference ? signed(x.difference) : '0'}</td><td>{x.closedBy}</td><td>{x.confirmedBy || <span className="pill warn">Waiting</span>}</td></tr>)}</tbody>
          </table></div>
        )}
      </Panel>
      {confirming && <ConfirmDay day={confirming} onClose={() => setConfirming(null)} done={load} />}
    </>
  );
}

function ConfirmDay({ day, onClose, done }) {
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const toast = useToast();
  const save = async () => { setBusy(true); setError(''); try { await api.post(`/cashbook/days/${day.id}/confirm`, { note }); toast('Day confirmed'); done(); onClose(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal title={`Confirm ${day.day}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><Btn className="p" busy={busy} onClick={save}>Confirm</Btn></>}>
      <div className="stack"><ErrorNote error={error} />
        <p>Book {money(day.closing)}, counted {money(day.counted)}{day.difference ? `, ${day.difference < 0 ? 'short' : 'over'} ${money(Math.abs(day.difference))}` : ''}.</p>
        <label>Note{day.difference ? ' (what was done about the difference)' : ' (optional)'}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </div>
    </Modal>
  );
}

// ---------- Bank reconciliation ----------
function Bank({ d }) {
  const banks = d.accounts.filter((a) => a.active && a.kind !== 'cash');
  const [accountId, setAccountId] = useState(banks[0]?.id ? String(banks[0].id) : '');
  const [list, setList] = useState(null); const [making, setMaking] = useState(false); const [error, setError] = useState('');
  const load = useCallback(() => { if (!accountId) return; api.get(`/cashbook/accounts/${accountId}/statements`).then(setList).catch((e) => setError(e.message)); }, [accountId]);
  useEffect(() => { load(); }, [load]);
  if (!banks.length) return <Empty>No bank or mobile-money account yet. The Accountant adds it in Accounts.</Empty>;
  return (
    <>
      <div className="filters">
        <AccountPicker d={d} value={accountId} onChange={setAccountId} kinds={['bank', 'mobile']} />
        {list?.canWork && <button className="btn p" onClick={() => setMaking(true)}><Icon name="plus" />Start a month</button>}
      </div>
      <ErrorNote error={error} />
      <Panel flush title="Months">
        {!list ? <Loading rows={4} columns={4} /> : !list.statements.length ? <Empty title="No month reconciled yet" steps={['Start a month with the opening and closing balance printed on the bank statement.', 'Upload the statement in Excel (or type the lines).', 'Match each bank line to the cash book, put bank charges in the book, then lock the month.']}>Start with the oldest month.</Empty> : (
          <div className="tw"><table>
            <thead><tr><th>Month</th><th className="n">Opening</th><th className="n">Closing</th><th>Status</th><th /></tr></thead>
            <tbody>{list.statements.map((s) => <tr key={s.id}><td>{MONTHS[s.month - 1]} {s.year}</td><td className="n">{signed(s.openingBalance)}</td><td className="n">{signed(s.closingBalance)}</td>
              <td>{s.status === 'locked' ? <span className="pill ok">Reconciled{s.lockedBy ? ` by ${s.lockedBy}` : ''}</span> : <span className="pill warn">Open</span>}</td>
              <td><Link className="btn sm" to={`statement/${s.id}`}>Open</Link></td></tr>)}</tbody>
          </table></div>
        )}
      </Panel>
      {making && <NewStatement accountId={accountId} today={d.today} onClose={() => setMaking(false)} done={load} />}
    </>
  );
}

function NewStatement({ accountId, today, onClose, done }) {
  const [f, setF] = useState({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)), openingBalance: '', closingBalance: '' });
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const toast = useToast();
  const set = (k, v) => setF({ ...f, [k]: v });
  const save = async () => { setBusy(true); setError(''); try { await api.post(`/cashbook/accounts/${accountId}/statements`, { ...f, openingBalance: digits(f.openingBalance), closingBalance: digits(f.closingBalance) }); toast('Month started'); done(); onClose(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal title="Start a month" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><Btn className="p" busy={busy} onClick={save}>Start</Btn></>}>
      <div className="stack"><ErrorNote error={error} />
        <div className="fg">
          <label>Month<select value={f.month} onChange={(e) => set('month', Number(e.target.value))}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
          <label>Year<input type="number" value={f.year} onChange={(e) => set('year', Number(e.target.value))} /></label>
        </div>
        <div className="fg">
          <label>Opening balance on the statement<input inputMode="numeric" value={f.openingBalance} onChange={(e) => set('openingBalance', commas(e.target.value))} /></label>
          <label>Closing balance on the statement<input inputMode="numeric" value={f.closingBalance} onChange={(e) => set('closingBalance', commas(e.target.value))} /></label>
        </div>
      </div>
    </Modal>
  );
}

function StatementPage() {
  const { id } = useParams();
  const [r, setR] = useState(null); const [error, setError] = useState(''); const [pick, setPick] = useState(null); const [toBook, setToBook] = useState(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const load = useCallback(() => api.get(`/cashbook/statements/${id}`).then(setR).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  if (error) return <><PageHead title="Bank reconciliation" /><ErrorNote error={error} /></>;
  if (!r) return <DetailSkeleton />;
  const open = r.statement.status === 'open' && r.canWork; const s = r.sums;
  const post = async (path, body, msg) => { setBusy(true); try { const x = await api.post(`/cashbook/statements/${id}/${path}`, body); toast(typeof msg === 'function' ? msg(x) : msg); load(); } catch (e) { toast(e.message); } finally { setBusy(false); } };
  const upload = async (file) => {
    if (!file) return; setBusy(true);
    try {
      const res = await fetch(`/api/cashbook/statements/${id}/upload`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': file.name }, body: file });
      const x = await res.json(); if (!res.ok) throw new Error(x.error || 'Upload failed');
      toast(`${x.added} lines read${x.problems?.length ? `; ${x.problems.length} skipped` : ''}`); load();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const bookByKey = new Map(r.book.map((b) => [b.key, b]));
  const free = r.book.filter((b) => !b.matched);
  return (
    <>
      <PageHead title={`${r.account.name}, ${MONTHS[r.statement.month - 1]} ${r.statement.year}`} sub={<span><Link to="/cashbook?tab=bank">Bank reconciliation</Link> · {r.statement.status === 'locked' ? <span className="pill ok">Reconciled and locked</span> : <span className="pill warn">Open</span>}</span>}>
        {open && <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <label className="btn"><Icon name="upload" />Upload statement (Excel)<input type="file" accept=".xlsx" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} /></label>
          <Btn busy={busy} onClick={() => post('auto-match', {}, (x) => `${x.matched} line${x.matched === 1 ? '' : 's'} matched`)}><Icon name="check" />Match automatically</Btn>
          <Btn className="p" busy={busy} onClick={() => post('lock', {}, 'Month reconciled and locked')}><Icon name="lock" />Lock the month</Btn>
        </div>}
      </PageHead>
      {s.statementCheck !== 0 && r.lines.length > 0 && <p className="err" role="alert">The statement lines do not add up: opening + lines is TSh {tsh(Math.abs(s.statementCheck))} {s.statementCheck > 0 ? 'more' : 'less'} than the closing balance. A line is missing or wrong.</p>}
      <div className="kpis">
        <Kpi label="Bank statement closing" value={signed(r.statement.closingBalance)} />
        <Kpi label="Cash book closing" value={signed(s.bookClosing)} />
        <Kpi tone={s.difference === 0 ? 'ok' : 'bad'} label="Difference" value={signed(s.difference)} sub={s.difference === 0 ? 'Reconciled' : 'Match the lines'} />
      </div>
      <Panel title="Reconciliation statement">
        <div className="kvlist">
          <div className="kv"><span>Balance as per bank statement</span><b>{signed(r.statement.closingBalance)}</b></div>
          <div className="kv"><span>Add: money in the book not yet in the bank (deposits in transit)</span><b>{tsh(s.inTransit)}</b></div>
          <div className="kv"><span>Less: payments in the book not yet out of the bank (unpresented)</span><b>({tsh(s.outstanding)})</b></div>
          <div className="kv"><span>Adjusted bank balance</span><b>{signed(s.adjustedBank)}</b></div>
          <div className="kv"><span>Balance as per cash book</span><b>{signed(s.bookClosing)}</b></div>
          <div className="kv"><span>Bank lines not in the book yet (charges, interest...)</span><b>{signed(s.bankOnly)}</b></div>
          <div className="kv"><span>Adjusted cash book balance</span><b>{signed(s.adjustedBook)}</b></div>
        </div>
      </Panel>
      <div className="grid2">
        <Panel flush title="Bank statement" sub={`${r.lines.filter((l) => l.bookKey).length} of ${r.lines.length} matched`} right={open && <button className="btn sm" onClick={() => setPick({ typing: true })}><Icon name="plus" />Type lines</button>}>
          {!r.lines.length ? <Empty>No lines yet. Upload the statement or type the lines.</Empty> : (
            <div className="tw"><table>
              <thead><tr><th>Date</th><th>Details</th><th className="n">Amount</th><th>Cash book</th></tr></thead>
              <tbody>{r.lines.map((l) => {
                const b = l.bookKey && bookByKey.get(l.bookKey);
                return <tr key={l.id}><td>{l.day}</td><td>{l.description}{l.ref && <div className="small muted">{l.ref}</div>}</td><td className="n">{signed(l.amount)}</td>
                  <td>{l.bookKey ? <div className="small"><span className="pill ok">Matched</span> {b ? `${b.day}, ${b.description}` : l.bookKey}{open && <button className="btn sm" style={{ marginLeft: 6 }} onClick={() => post('match', { lineId: l.id, key: null }, 'Unmatched')}>Undo</button>}</div>
                    : open ? <div className="row nowrap"><button className="btn sm" onClick={() => setPick(l)}>Match</button><button className="btn sm" onClick={() => setToBook(l)}>Put in book</button><button className="btn sm" aria-label="Delete line" onClick={() => post(`lines/${l.id}/delete`, {}, 'Line removed')}><Icon name="trash" /></button></div> : <span className="pill warn">Not matched</span>}</td></tr>;
              })}</tbody>
            </table></div>
          )}
        </Panel>
        <Panel flush title="Cash book lines not yet in the bank" sub="Older lines stay here until the bank shows them.">
          {!free.length ? <Empty>Every cash-book line is matched.</Empty> : (
            <div className="tw"><table>
              <thead><tr><th>Date</th><th>Details</th><th className="n">Amount</th></tr></thead>
              <tbody>{free.map((b) => <tr key={b.key}><td>{b.day}{b.older && <div className="small muted">earlier month</div>}</td><td>{b.description}{b.ref && <div className="small muted">{b.ref}</div>}</td><td className="n">{b.direction === 'out' ? '−' : ''}{tsh(b.amount)}</td></tr>)}</tbody>
            </table></div>
          )}
        </Panel>
      </div>
      {pick && !pick.typing && <MatchForm line={pick} free={free} onClose={() => setPick(null)} save={(key) => post('match', { lineId: pick.id, key }, 'Matched').then(() => setPick(null))} />}
      {pick?.typing && <TypeLines id={id} onClose={() => setPick(null)} done={load} />}
      {toBook && <ToBookForm line={toBook} onClose={() => setToBook(null)} save={(category) => post(`lines/${toBook.id}/to-book`, { category }, 'Written in the cash book and matched').then(() => setToBook(null))} />}
    </>
  );
}

function MatchForm({ line, free, onClose, save }) {
  const same = free.filter((b) => (b.direction === 'in' ? b.amount : -b.amount) === line.amount);
  const [key, setKey] = useState(same[0]?.key || '');
  return (
    <Modal title="Match a bank line" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={!key} onClick={() => save(key)}>Match</button></>}>
      <div className="stack">
        <p>{line.day}: {line.description}, <b>{signed(line.amount)}</b></p>
        {!same.length ? <p className="muted">No cash-book line has this amount. If the bank line is a charge or interest, use "Put in book".</p> : (
          <label>Cash-book line with the same amount<select value={key} onChange={(e) => setKey(e.target.value)}>{same.map((b) => <option key={b.key} value={b.key}>{b.day}: {b.description}{b.ref ? ` (${b.ref})` : ''}</option>)}</select></label>
        )}
      </div>
    </Modal>
  );
}

const IN_KINDS = ['Bank interest', 'Other income', 'Donation', 'Refund received', 'Correction'];
const OUT_KINDS = ['Bank charges', 'Statutory (PAYE, SDL, NSSF, WCF)', 'Other spending', 'Correction'];
function ToBookForm({ line, onClose, save }) {
  const kinds = line.amount > 0 ? IN_KINDS : OUT_KINDS; const [c, setC] = useState(kinds[0]);
  return (
    <Modal title="Put a bank line in the cash book" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" onClick={() => save(c)}>Write and match</button></>}>
      <div className="stack">
        <p>{line.day}: {line.description}, <b>{signed(line.amount)}</b></p>
        <label>Kind<select value={c} onChange={(e) => setC(e.target.value)}>{kinds.map((k) => <option key={k}>{k}</option>)}</select></label>
      </div>
    </Modal>
  );
}

function TypeLines({ id, onClose, done }) {
  const blank = { day: '', description: '', ref: '', amount: '' };
  const [rows, setRows] = useState([{ ...blank }]); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const toast = useToast();
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = async () => { setBusy(true); setError(''); try { const x = await api.post(`/cashbook/statements/${id}/lines`, { lines: rows.filter((r) => r.day || r.amount).map((r) => ({ ...r, amount: digits(r.amount) })) }); toast(`${x.added} lines added`); done(); onClose(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal wide title="Type statement lines" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><Btn className="p" busy={busy} onClick={save}>Add lines</Btn></>}>
      <div className="stack"><ErrorNote error={error} />
        <p className="small muted">Money into the bank as a plus amount, money out with a minus in front (for example −5,000).</p>
        {rows.map((r, i) => (
          <div className="fg" key={i}>
            <label>Date<input type="date" value={r.day} onChange={(e) => set(i, 'day', e.target.value)} /></label>
            <label>Details<input value={r.description} onChange={(e) => set(i, 'description', e.target.value)} /></label>
            <label>Ref.<input value={r.ref} onChange={(e) => set(i, 'ref', e.target.value)} /></label>
            <label>Amount<input inputMode="numeric" value={r.amount} onChange={(e) => set(i, 'amount', commas(e.target.value))} /></label>
          </div>
        ))}
        <button className="btn sm" type="button" onClick={() => setRows([...rows, { ...blank }])}><Icon name="plus" />Another line</button>
      </div>
    </Modal>
  );
}
