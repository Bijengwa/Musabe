// The pages that used to be a long strip of tabs on a child's screen.
import type { IconName } from '@/components/icons';
import type { Key } from '@/lib/i18n';

export const CHILD_TABS = ['overview', 'fees', 'results', 'attendance', 'holiday', 'calendar', 'receipts', 'bills', 'issued'] as const;
export type ChildTab = (typeof CHILD_TABS)[number];

export function oneParam(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v;
}

export function isChildTab(v: string | undefined | null): v is ChildTab {
  return !!v && (CHILD_TABS as readonly string[]).includes(v);
}

export const SECTION_META: Record<ChildTab, { icon: IconName; hint: Key }> = {
  overview: { icon: 'overview', hint: 'overviewHint' },
  fees: { icon: 'card', hint: 'feesHint' },
  results: { icon: 'book', hint: 'resultsHint' },
  attendance: { icon: 'check', hint: 'attendanceHint' },
  holiday: { icon: 'clock', hint: 'holidayHint' },
  calendar: { icon: 'calendar', hint: 'calendarHint' },
  receipts: { icon: 'receipt', hint: 'receiptsHint' },
  bills: { icon: 'card', hint: 'billsHint' },
  issued: { icon: 'hand', hint: 'issuedHint' },
};

// Drawer entries that are not already the two big shortcuts (fees and academics).
export const DRAWER_CHILD_TABS: ChildTab[] = ['overview', 'calendar', 'receipts', 'bills', 'issued'];
