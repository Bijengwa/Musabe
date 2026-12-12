// One source of truth for the four calendar views: the feed of a year (GET /calendar/feed), its categories and date helpers.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import { useLive } from '../../live';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// The colour groups shown in the legend and the filter. Colours are in calendar.css (.t-<group>).
export const GROUPS = [
  ['academic', 'Academic / Terms'], ['exam', 'Examinations / Sets'], ['parents', "Parents' Events"], ['activity', 'School Activities'], ['ceremony', 'Ceremonies / Graduation'],
  ['holiday', 'Holidays / Breaks'], ['staff', 'Staff Events'], ['admission', 'Admissions'], ['other', 'Other'],
];
// [label, group]. "break" comes only from terms and holidays; it cannot be chosen for an event.
export const CATEGORIES = {
  term: ['Academic calendar', 'academic'], study: ['Academic event', 'academic'], academic: ['Examination', 'exam'], parents: ["Parents' event", 'parents'],
  activity: ['School activity', 'activity'], sports: ['Sports or culture', 'activity'], trip: ['Trip or visit', 'activity'], worship: ['Worship or prayer', 'activity'],
  ceremony: ['Ceremony', 'ceremony'], staff: ['Staff activity', 'staff'], admission: ['Admissions', 'admission'], holiday: ['Holiday', 'holiday'],
  break: ['School holiday or break', 'holiday'], other: ['Other', 'other'],
};
export const AUDIENCE = [['parents', 'Parents'], ['students', 'Students'], ['teachers', 'Teachers'], ['staff', 'Other staff']];
export const LEVELS = ['BABY', 'PP1', 'PP2', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6'];
export const groupOf = (e) => CATEGORIES[e.category]?.[1] || 'other';
export const categoryName = (e) => CATEGORIES[e.category]?.[0] || 'Other';

const at = (d) => new Date(`${d}T12:00:00`);
export const iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const fmt = (d, o) => at(d).toLocaleDateString('en-GB', o);
export const shortDay = (d) => fmt(d, { day: 'numeric', month: 'short' });
export const longDay = (d) => fmt(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const range = (e) => (e.startsOn === e.endsOn ? shortDay(e.startsOn) : `${shortDay(e.startsOn)} – ${shortDay(e.endsOn)}`);
export const times = (e) => (e.startTime ? `${e.startTime}${e.endTime ? ` – ${e.endTime}` : ''}` : 'All day');
export const onDay = (items, day) => items.filter((e) => e.startsOn <= day && e.endsOn >= day);
export const inMonth = (items, y, m) => items.filter((e) => e.startsOn <= iso(y, m + 1, 0) && e.endsOn >= iso(y, m, 1));
// The cells of a month grid, Monday first, with the days of the neighbour months.
export function monthCells(y, m) {
  const lead = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => ({ day: iso(y, m, i - lead + 1), inside: i >= lead && i < lead + days }));
}

export const STATUS = { upcoming: 'Upcoming', ongoing: 'Ongoing', completed: 'Completed', cancelled: 'Cancelled' };
export const statusOf = (e, today) => (e.cancelled ? 'cancelled' : e.endsOn < today ? 'completed' : e.startsOn > today ? 'upcoming' : 'ongoing');
export const APPROVAL = { approved: 'Published', submitted: 'Waiting for approval', draft: 'Draft', returned: 'Sent back' };

export const audienceText = (e) => {
  const who = e.audience.length ? e.audience.map((a) => AUDIENCE.find((x) => x[0] === a)?.[1] || a).join(', ') : 'Everyone';
  const which = [e.levels.length ? e.levels.join(', ') : '', e.residence === 'boarding' ? 'Boarding pupils' : e.residence === 'day' ? 'Day pupils' : ''].filter(Boolean).join(' · ');
  return which ? `${who} · ${which}` : who;
};

export const PRINT_KINDS = [['year', 'Full academic year'], ['month', 'Monthly calendar'], ['day', 'Daily schedule'], ['timeline', 'Vertical annual timeline'], ['category', 'One category only']];
export const NO_FILTER = { group: '', audience: '', status: '', text: '' };
export function applyFilters(items, f, today) {
  const text = f.text.trim().toLowerCase();
  return items.filter((e) => (!f.group || groupOf(e) === f.group)
    && (!f.audience || !e.audience.length || e.audience.includes(f.audience))
    && (!f.status || statusOf(e, today) === f.status)
    && (!text || `${e.title} ${e.note || ''} ${e.place || ''} ${categoryName(e)}`.toLowerCase().includes(text)));
}

// Feeds already read are kept, so going back to a year or institution shows at once while it refreshes.
const cache = new Map();
export function useFeed(year, school, userId) {
  const key = `${userId}:${year}:${school}`;
  const [state, setState] = useState({ key, feed: cache.get(key) || null, error: '' });
  const load = useCallback(() => api.get(`/calendar/feed?year=${year}&school=${school}`)
    .then((feed) => { cache.set(key, feed); setState({ key, feed, error: '' }); })
    .catch((e) => setState({ key, feed: cache.get(key) || null, error: e.message })), [key, year, school]);
  useEffect(() => { load(); }, [load]);
  useLive(['calendar', 'academic'], load);
  const current = state.key === key ? state : { feed: cache.get(key) || null, error: '' };
  return { feed: current.feed, error: current.error, reload: load };
}

// The Assistant Director's comments on a school's year. Only those who write or approve the calendar ask for them.
export function useComments(year, school, wanted) {
  const key = `${year}:${school}`;
  const [state, setState] = useState({ key, list: null, error: '' });
  const load = useCallback(() => {
    if (!wanted) return Promise.resolve();
    return api.get(`/calendar/comments?year=${year}&school=${school}`)
      .then((r) => setState({ key, list: r.comments, error: '' }))
      .catch((e) => setState({ key, list: [], error: e.message }));
  }, [key, year, school, wanted]);
  useEffect(() => { load(); }, [load]);
  useLive(['calendar'], load);
  const current = state.key === key ? state : { list: null, error: '' };
  return { list: current.list, error: current.error, reload: load };
}
