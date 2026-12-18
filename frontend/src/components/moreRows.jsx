// Long tables (2026-12-17): a school list can hold 3,000 pupils. Drawing every row at once makes the browser measure
// the whole table again each time the page width changes (opening or closing the sidebar, resizing the window), which
// froze the screen for one to two seconds. Draw the first rows now and the next ones as the person scrolls near the end;
// the not-yet-drawn rows show as a skeleton row. Search and filters still work on the whole list.
import { useEffect, useRef, useState } from 'react';
import { Skeleton } from './ui';

const STEP = 150;

// The nearest box that scrolls up and down, so the next rows come in a little before the end is reached.
function scroller(el) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === 'auto' || y === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

// Returns the rows to draw now and a table row to put after them (null when every row is drawn).
export function useMoreRows(list, columns) {
  const [count, setCount] = useState(STEP);
  const [seen, setSeen] = useState(list);
  if (seen !== list) { setSeen(list); setCount(STEP); } // a new search or filter starts at the top again
  const ref = useRef(null);
  const total = list ? list.length : 0;
  const left = total > count;

  useEffect(() => {
    const el = ref.current;
    if (!left || !el) return undefined;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) setCount((c) => c + STEP);
    }, { root: scroller(el), rootMargin: '0px 0px 800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [left, count]);

  const shown = list && left ? list.slice(0, count) : list;
  const more = left ? (
    <tr ref={ref} className="morerow" aria-hidden="true">
      {Array.from({ length: columns }, (_, i) => <td key={i}><Skeleton width={`${50 + (i % 3) * 15}%`} height={12} /></td>)}
    </tr>
  ) : null;
  return [shown || [], more];
}
