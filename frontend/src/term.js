// The school term of today (January to June is term 1). Pages that show exams and timetables open on it, so the running
// year is what people see first; another year or term is chosen on the page.
export const nowTerm = () => { const d = new Date(); return { year: d.getFullYear(), term: d.getMonth() >= 6 ? 2 : 1 }; };
