// What the user downloads as PDF (or prints): a branded sheet of ONE school, built from the same items as the screen.
import { createPortal } from 'react-dom';
import { MONTHS, WEEKDAYS, GROUPS, audienceText, categoryName, groupOf, inMonth, longDay, monthCells, onDay, range, shortDay, times } from './model';

const startMonth = (e, year) => (e.startsOn < `${year}-01-01` ? 0 : Number(e.startsOn.slice(5, 7)) - 1);
const marks = (e) => `${e.cancelled ? ' (cancelled)' : ''}${e.approval !== 'approved' ? ' (not yet approved)' : ''}`;

function Table({ list }) {
  return (
    <table>
      <colgroup><col style={{ width: '14%' }} /><col style={{ width: '32%' }} /><col style={{ width: '18%' }} /><col style={{ width: '11%' }} /><col style={{ width: '11%' }} /><col style={{ width: '14%' }} /></colgroup>
      <thead><tr><th>Date</th><th>Event</th><th>Category</th><th>Time</th><th>Venue</th><th>For</th></tr></thead>
      <tbody>{list.map((e) => (
        <tr key={e.key} className={`t-${groupOf(e)}`}>
          <td>{range(e)}</td>
          <td><b className={e.cancelled ? 'cancelled' : ''}>{e.title}</b>{marks(e)}{e.note && <div>{e.note}</div>}</td>
          <td><span className="cal-plabel">{categoryName(e)}</span></td>
          <td>{times(e)}</td>
          <td>{e.place || '—'}</td>
          <td>{audienceText(e)}</td>
        </tr>
      ))}</tbody>
    </table>
  );
}

const Months = ({ items, year }) => MONTHS.map((name, m) => {
  const list = items.filter((e) => startMonth(e, year) === m);
  return list.length ? <section key={m}><h2>{name} {year}</h2><Table list={list} /></section> : null;
});

const Timeline = ({ items, year }) => MONTHS.map((name, m) => {
  const list = items.filter((e) => startMonth(e, year) === m);
  return list.length ? (
    <section key={m}>
      <h2>{name}</h2>
      <ol className="cal-pline">{list.map((e) => (
        <li key={e.key} className={`t-${groupOf(e)}`}>
          <time>{range(e)}</time>
          <div>
            <b className={e.cancelled ? 'cancelled' : ''}>{e.title}</b>{marks(e)} <span className="cal-plabel">{categoryName(e)}</span>
            <div>{[times(e), e.place, audienceText(e)].filter(Boolean).join(' · ')}</div>
            {e.note && <div>{e.note}</div>}
          </div>
        </li>
      ))}</ol>
    </section>
  ) : null;
});

function Grid({ year, month, items, small }) {
  return (
    <div className={`cal-pgrid${small ? ' small' : ''}`}>
      {small && <b>{MONTHS[month]}</b>}
      <div>
        {WEEKDAYS.map((d) => <span key={d} className="h">{small ? d.slice(0, 2) : d}</span>)}
        {monthCells(year, month).map(({ day, inside }) => {
          const list = inside ? onDay(items, day) : [];
          return (
            <span key={day}>
              <em className={small && list.length ? `mark t-${groupOf(list[0])}` : ''}>{inside ? Number(day.slice(8)) : ''}</em>
              {!small && list.slice(0, 4).map((e) => <small key={e.key} className={`t-${groupOf(e)}`}>{e.title}</small>)}
              {!small && list.length > 4 && <small>+{list.length - 4} more</small>}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function Terms({ periods }) {
  const terms = periods.filter((p) => p.kind === 'term').sort((a, b) => a.term - b.term);
  if (!terms.length) return null;
  const breaks = periods.filter((p) => p.kind !== 'term').sort((a, b) => a.from.localeCompare(b.from));
  return (
    <div className="cal-pterms">
      {[...terms, ...breaks].map((p) => <span key={`${p.label}${p.from}`}><b>{p.label}:</b> {shortDay(p.from)} – {shortDay(p.to)}</span>)}
    </div>
  );
}

export function PrintSheet({ kind, year, month, day, category, items, periods, school, approval, approved, filtered }) {
  const group = GROUPS.find(([k]) => k === category)?.[1];
  const list = category ? items.filter((e) => groupOf(e) === category) : items;
  const title = kind === 'month' ? `${MONTHS[month]} ${year}` : kind === 'day' ? longDay(day) : kind === 'timeline' ? `Annual timeline ${year}`
    : kind === 'category' ? `${group} · ${year}` : `Full academic year ${year}`;
  return createPortal(
    <div className="cal-print print-root sheet">
      <header>
        <img src="/musabe-logo.png" alt="" />
        <div>
          <h1>{school}</h1>
          <p>School Calendar · Academic year {year}</p>
          <p><b>{title}</b>{group && kind !== 'category' ? ` · ${group} only` : ''}{filtered ? ' · filtered' : ''}</p>
        </div>
        {!approved && <strong>Not yet approved</strong>}
      </header>
      <Terms periods={periods} />
      <ul className="cal-legend">{GROUPS.map(([k, l]) => <li key={k} className={`t-${k}`}><i />{l}</li>)}</ul>
      {kind === 'year' && <>
        <div className="cal-pyear">{MONTHS.map((_, m) => <Grid key={m} year={year} month={m} items={list} small />)}</div>
        <div className="cal-pbreak" />
        <Months items={list} year={year} />
      </>}
      {kind === 'month' && <><Grid year={year} month={month} items={list} /><h2>Events in {MONTHS[month]}</h2><Table list={inMonth(list, year, month)} /></>}
      {kind === 'day' && (onDay(list, day).length ? <Table list={onDay(list, day)} /> : <p>Nothing is planned for this day.</p>)}
      {kind === 'timeline' && <Timeline items={list} year={year} />}
      {kind === 'category' && <Months items={list} year={year} />}
      {!list.length && kind !== 'day' && <p>No events to show.</p>}
      <footer>{school} · {approval}</footer>
    </div>,
    document.body,
  );
}
