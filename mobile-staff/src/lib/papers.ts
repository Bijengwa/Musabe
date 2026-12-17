// Exam paper labels shared by the marks screens.
export type Paper = { id: number; className: string; subject: string; teacher: string | null; year: number; term: number; title: string; totalMarks: number; status: string; checkedBy: string | null };
export const PAPER_STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'info' | 'muted' }> = {
  draft: { label: 'No marks yet', tone: 'muted' }, marks_pending: { label: 'Marks being typed', tone: 'warn' },
  submitted: { label: 'Sent for checking', tone: 'info' }, released: { label: 'Released', tone: 'ok' },
};
