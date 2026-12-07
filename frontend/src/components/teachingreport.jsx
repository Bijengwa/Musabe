// Teaching report download (2026-12-08): choose the period, then Excel or Print.
// path: 'me' (My teaching), 'school' or 'teacher/<id>' (Academic progress). school: '' or 'school=<id>' (Administration).
import { useState } from 'react';
import { Icon } from './ui';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });
const monthStart = (d) => `${d.slice(0, 8)}01`;
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

export function useReportPeriod(termFrom, termTo) {
  const t = today();
  const end = termTo && termTo < t ? termTo : t;
  const start = termFrom && termFrom <= end ? termFrom : monthStart(end);
  return useState({ from: start, to: end, term: { from: start, to: end } });
}

export function reportUrl(path, school, period, format) {
  const q = [school, `from=${period.from}`, `to=${period.to}`, `format=${format}`].filter(Boolean).join('&');
  return `/api/teaching-report/${path}?${q}`;
}

// The period picker and the two buttons.
export function ReportBar({ path, school = '', period, setPeriod, label = 'Teaching report' }) {
  const t = today();
  const bad = !period.from || !period.to || period.from > period.to;
  const presets = [['This term', period.term.from, period.term.to], ['This month', monthStart(t), t], ['Last 7 days', addDays(t, -6), t]];
  return (
    <div className="toolbar" role="group" aria-label={label}>
      <span className="small"><b>{label}</b></span>
      <div className="seg" role="group" aria-label="Quick period">{presets.map(([l, f, to]) => (
        <button key={l} type="button" className={period.from === f && period.to === to ? 'on' : ''} onClick={() => setPeriod({ ...period, from: f, to })}>{l}</button>))}</div>
      <input type="date" aria-label="From" value={period.from} max={period.to || t} onChange={(e) => setPeriod({ ...period, from: e.target.value })} />
      <span className="small muted">to</span>
      <input type="date" aria-label="To" value={period.to} min={period.from} onChange={(e) => setPeriod({ ...period, to: e.target.value })} />
      {bad ? <span className="small err-t">Choose the first and the last day.</span> : <>
        <a className="btn sm" href={reportUrl(path, school, period, 'xlsx')} download><Icon name="excel" /> Excel</a>
        <a className="btn sm" href={reportUrl(path, school, period, 'html')} target="_blank" rel="noreferrer"><Icon name="file" /> Print</a></>}
    </div>
  );
}
