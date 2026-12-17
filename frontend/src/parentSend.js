// Parent-message activity.
// True while this browser is sending a notice to parents (a receipt, a give, an issue,
// a return, released results, or a school announcement), and for a few seconds after
// the server says notices were just written (the live "parentmsg" event). Calm otherwise.
import { useSyncExternalStore } from 'react';

let inflight = 0;
let until = 0;
let timer = 0;
const subs = new Set();
const emit = () => subs.forEach((fn) => fn());

function hold(ms) {
  until = Math.max(until, Date.now() + ms);
  emit();
  clearTimeout(timer);
  timer = setTimeout(emit, Math.max(0, until - Date.now()) + 30);
}

export function parentSending() {
  return inflight > 0 || Date.now() < until;
}

// Call when a parent-notice request starts. Call the returned function with true if it saved.
export function trackParentSend() {
  inflight += 1;
  emit();
  return (ok) => {
    inflight = Math.max(0, inflight - 1);
    if (ok) hold(5200);
    else emit();
  };
}

// Server told us notices were written (other people, or this tab after the save).
export function pulseParentSend(ms = 5200) {
  hold(ms);
}

const subscribe = (fn) => {
  subs.add(fn);
  return () => subs.delete(fn);
};

export function useParentSending() {
  return useSyncExternalStore(subscribe, parentSending, () => false);
}
