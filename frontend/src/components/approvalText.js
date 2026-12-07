// The approval line printed under the school calendar.
// On paper the date is written in full: "Today" means nothing on a printed sheet.
const onDate = (v) => new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' });

export function approvalText(a) {
  if (a?.status === 'approved') return `Approved by the Assistant Director${a.decidedBy ? `: ${a.decidedBy}` : ''}${a.decidedAt ? `, ${onDate(a.decidedAt)}` : ''}`;
  return 'Not yet approved by the Assistant Director';
}
