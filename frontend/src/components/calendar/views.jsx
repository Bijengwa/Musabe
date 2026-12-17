// The four views of one school's calendar. They only present the items they are given: no view loads or changes data.
import { memo, useMemo, useState } from 'react';
import { Icon } from '../ui';
import {
  MONTHS, WEEKDAYS, GROUPS, STATUS, addDays, audienceText, categoryName, fmt, groupOf, inMonth, longDay, monthCells,
  onDay, range, shortDay, statusOf, times,
} from './model';

export const Legend = () => (
  <ul className="cal-legend" aria-label="Event categories">
    {GROUPS.map(([k, label]) => <li key={k} className={`t-${k}`}><i />{label}</li>)}
  </ul>
);

const shade = (periods, day) => {
  let kind = '';
  for (const p of periods) {
    if (day < p.from || day > p.to) continue;
    if (p.kind !== 'term') return p.kind;
    kind = 'term';
  }
  return kind;
};
const dayLabel = (day, list) => `${longDay(day)}${list.length ? `: ${list.map((e) => e.title).join(', ')}` : ', no events'}`;
const isBreak = (e) => e.kind === 'break' || e.kind === 'holiday';   // shown as shading, not as a mark

// ---------- Yearly: twelve compact months ----------
const MiniMonth = memo(function MiniMonth({ year, month, items, periods, today, onDay: pick, onMonth }) {
  return (
    <section className="cal-mini" aria-label={`${MONTHS[month]} ${year}`}>
      <h3><button type="button" onClick={() => onMonth(month)} title={`Open ${MONTHS[month]}`}>{MONTHS[month]}</button></h3>
      <div className="cal-minigrid">
        {WEEKDAYS.map((d) => <span key={d} className="cal-wd" aria-hidden="true">{d.slice(0, 2)}</span>)}
        {monthCells(year, month).map(({ day, inside }) => {
          if (!inside) return <span key={day} />;
          const here = onDay(items, day).filter((e) => !e.cancelled);
          const groups = [...new Set(here.filter((e) => !isBreak(e)).map(groupOf))];
          return (
            <button key={day} type="button" className={`cal-minicell ${shade(periods, day)}${day === today ? ' today' : ''}`} onClick={() => pick(day)} aria-label={dayLabel(day, here)} title={here.map((e) => e.title).join('\n')}>
              <span className={groups.length ? `cal-mark t-${groups[0]}` : ''}>{Number(day.slice(8))}</span>
              {groups.length > 1 && <span className="cal-dots">{groups.slice(1, 4).map((g) => <i key={g} className={`t-${g}`} />)}</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
});

export function YearView({ year, items, periods, today, school, onMonth, onDay: pick }) {
  const terms = periods.filter((p) => p.kind === 'term').sort((a, b) => a.term - b.term);
  const events = items.filter((e) => !isBreak(e)).length;
  return (
    <div className="cal-card cal-yearcard">
      <header>
        <div>
          <h2>Academic Calendar {year}</h2>
          <p>{school}</p>
        </div>
        <p className="cal-terms">
          {terms.map((t) => <span key={t.term}><b>{t.label}</b> {shortDay(t.from)} – {shortDay(t.to)}</span>)}
          {!terms.length && <span>The term dates are not written yet.</span>}
        </p>
        <span className="cal-badge">{terms.length} term{terms.length === 1 ? '' : 's'} · {events} event{events === 1 ? '' : 's'}</span>
      </header>
      <div className="cal-year">
        {MONTHS.map((_, m) => <MiniMonth key={m} year={year} month={m} items={items} periods={periods} today={today} onMonth={onMonth} onDay={pick} />)}
      </div>
      <Legend />
    </div>
  );
}

// ---------- Monthly ----------
const PER_DAY = 3;
export function MonthView({ year, month, items, periods, today, onMonth, onDay: pick, onEvent, onToday }) {
  const cells = useMemo(() => monthCells(year, month), [year, month]);
  const count = inMonth(items, year, month).length;
  return (
    <>
      <div className="cal-nav">
        <button type="button" className="btn sm" disabled={month === 0} onClick={() => onMonth(month - 1)} aria-label="Previous month">‹</button>
        <h2>{MONTHS[month]} {year}</h2>
        <button type="button" className="btn sm" disabled={month === 11} onClick={() => onMonth(month + 1)} aria-label="Next month">›</button>
        <span className="cal-count">{count} on the calendar</span>
        <button type="button" className="btn sm cal-push" onClick={onToday}>Today</button>
      </div>
      <div className="cal-month">
        {WEEKDAYS.map((d) => <div key={d} className="cal-head">{d}</div>)}
        {cells.map(({ day, inside }) => {
          const list = inside ? onDay(items, day) : [];
          return (
            <div key={day} className={`cal-cell ${inside ? shade(periods, day) : 'outside'}${day === today ? ' today' : ''}`}>
              <button type="button" className="cal-num" disabled={!inside} onClick={() => pick(day)} aria-label={dayLabel(day, list)}>{Number(day.slice(8))}</button>
              {list.slice(0, PER_DAY).map((e) => (
                <button key={e.key} type="button" className={`cal-chip t-${groupOf(e)}${e.cancelled ? ' cancelled' : ''}`} onClick={() => onEvent(e)} title={`${e.title} · ${times(e)}`}>{e.title}</button>
              ))}
              {list.length > PER_DAY && <button type="button" className="cal-more" onClick={() => pick(day)}>+{list.length - PER_DAY} more</button>}
              {list.length > 0 && <button type="button" className="cal-phone-dots" onClick={() => pick(day)} aria-label={dayLabel(day, list)}>{list.slice(0, 4).map((e) => <i key={e.key} className={`t-${groupOf(e)}`} />)}</button>}
            </div>
          );
        })}
      </div>
      <Legend />
    </>
  );
}

// ---------- One event as a compact row (daily and timeline) ----------
function Row({ e, today, onEvent }) {
  const s = statusOf(e, today);
  return (
    <button type="button" className={`cal-row t-${groupOf(e)}${e.cancelled ? ' cancelled' : ''}`} onClick={() => onEvent(e)}>
      <span className="cal-line1">
        <span className="cal-title">{e.title}</span>
        <span className="cal-tag cat">{categoryName(e)}</span>
        {s !== 'upcoming' && <span className={`cal-tag s-${s}`}>{STATUS[s]}</span>}
        {e.approval !== 'approved' && <span className="cal-tag s-draft">Not published</span>}
      </span>
      <span className="cal-line2">
        {e.startsOn !== e.endsOn && <b>{range(e)}</b>}
        <span>{times(e)}</span>
        {e.place && <span>{e.place}</span>}
        <span>{audienceText(e)}</span>
        {e.term && <span>Term {e.term}</span>}
      </span>
      {e.note && <span className="cal-note">{e.note}</span>}
    </button>
  );
}

// ---------- Daily ----------
export function DayView({ day, year, items, today, onDay: pick, onEvent, onToday }) {
  const list = onDay(items, day);
  const allDay = list.filter((e) => !e.startTime);
  const timed = list.filter((e) => e.startTime).sort((a, b) => a.startTime.localeCompare(b.startTime));
  const section = (title, rows) => rows.length > 0 && (
    <section className="cal-card">
      <h3 className="cal-sub">{title}</h3>
      <ul className="cal-day">{rows.map((e) => <li key={e.key}><span className="cal-time">{e.startTime || 'All day'}</span><Row e={e} today={today} onEvent={onEvent} /></li>)}</ul>
    </section>
  );
  return (
    <>
      <div className="cal-nav">
        <button type="button" className="btn sm" disabled={day <= `${year}-01-01`} onClick={() => pick(addDays(day, -1))} aria-label="Previous day">‹</button>
        <h2>{longDay(day)}</h2>
        <button type="button" className="btn sm" disabled={day >= `${year}-12-31`} onClick={() => pick(addDays(day, 1))} aria-label="Next day">›</button>
        <input type="date" aria-label="Choose a day" value={day} min={`${year}-01-01`} max={`${year}-12-31`} onChange={(e) => e.target.value && pick(e.target.value)} />
        <button type="button" className="btn sm cal-push" onClick={onToday}>Today</button>
      </div>
      {!list.length && <div className="cal-empty"><Icon name="clock" size={24} /><b>Nothing is planned for this day</b><span>Use the arrows to look at other days.</span></div>}
      {section('All day', allDay)}
      {section('Schedule', timed)}
    </>
  );
}

// ---------- Vertical timeline: every event of the year, January to December ----------
export function TimelineView({ year, items, today, onEvent }) {
  const [only, setOnly] = useState(null);   // one month, or the whole year
  const months = useMemo(() => MONTHS.map((name, m) => ({ name, m, list: items.filter((e) => Number((e.startsOn < `${year}-01-01` ? `${year}-01-01` : e.startsOn).slice(5, 7)) === m + 1) })), [items, year]);
  const shown = only === null ? months.filter((x) => x.list.length) : months.filter((x) => x.m === only);
  return (
    <>
      <nav className="cal-jump" aria-label="Choose a month">
        <button type="button" aria-pressed={only === null} onClick={() => setOnly(null)}>Whole year</button>
        {months.map(({ name, m, list }) => <button key={m} type="button" aria-pressed={only === m} className={list.length ? '' : 'none'} onClick={() => setOnly(m)}>{name.slice(0, 3)}<small>{list.length}</small></button>)}
      </nav>
      <div className="cal-card cal-timeline">
        {!shown.length && <p className="cal-none">No events to show.</p>}
        {shown.map(({ name, m, list }) => (
          <section key={m} className="cal-tmonth">
            <h3>{name}</h3>
            {list.length ? (
              <ol>
                {list.map((e) => (
                  <li key={e.key} className={`t-${groupOf(e)}${e.major || groupOf(e) === 'ceremony' ? ' major' : ''}`}>
                    <time dateTime={e.startsOn}><b>{fmt(e.startsOn, { day: 'numeric' })}</b> {fmt(e.startsOn, { weekday: 'short' })}</time>
                    <Row e={e} today={today} onEvent={onEvent} />
                  </li>
                ))}
              </ol>
            ) : <p className="cal-none">No events in {name}.</p>}
          </section>
        ))}
      </div>
    </>
  );
}
