# Finishing the staff web app (December 2026)

The owner's list from 7 Dec 2026. Goal: every item below works in the staff web app this week, then mobile
(parents app first, then chosen staff roles only).

How each item is done: build it, test it (automatic tests on a test database + frontend build + a run in the
browser), commit it on the branch, tick it here, then start the next one. A box is ticked only when it works end to end.

Branch: `claude/project-thread-kuzb3q` (not pushed to `main` without asking).

## Order and plan

| # | Item | Plan | Status |
| --- | --- | --- | --- |
| 1 | Decimal marks | Exam marks accept halves and decimals (up to 2 places, e.g. 7.5) in Excel upload, on-screen entry and corrections. On-screen marks entry per paper (no Excel needed). Correction picks the student by name. | ✅ 8 Dec |
| 2 | Payroll | Staff pay details (basic pay, allowances, bank / mobile money), monthly payroll run with statutory deductions (PAYE, NSSF, WCF, SDL, HESLB) set in one settings screen, other deductions (loans, advances), Accountant prepares, Finance Manager checks, Director approves, payslips (print / PDF), bank list Excel, locked after approval. Money in whole shillings (integers). | ○ |
| 3 | Cash book, cashier day book, bank reconciliation | Cash book and bank book per account (money in / out, running balance) fed from receipts, fee payments, requisition payments and payroll; cashier day book (opening, in, out, counted cash, difference, Accountant confirms the day); bank reconciliation (upload or type the statement, tick matched lines, show unmatched and the difference, lock the month). | ○ |
| 4 | Fee refunds and scholarships | Scholarships / discounts per student (full, percent or amount, reason, years), approved before they reduce the fee balance. Refunds: request with reason, approval chain, paid out (cash / bank / mobile), shown in the fee statement and the cash book. | ○ |
| 5 | Academics menu pages | Year progress (school year at a glance: terms, syllabus covered, exams done, results released), Students to watch (low marks, falling marks, many absences, discipline cases), Class progress (each class stream: syllabus, lessons, marks, attendance). Built on data the system already has. | ○ |
| 6 | Question bank | Questions saved per subject, class level and topic (type, marks, answer, difficulty); teachers add, Academic Master approves; build a paper from chosen questions and print it; reuse in exam papers. | ○ |
| 7 | Support plans | For a student to watch: the problem, the plan, who helps, review dates, progress notes, closed with an outcome; parents can be told. | ○ |
| 8 | Teaching report download | Excel / print of a teacher's lessons, absences and syllabus covered for a chosen period (from Academic progress and My teaching). | ○ |
| 9 | Discipline office and prefects | Discipline cases (what happened, witnesses, action, punishment, parent told, follow up), the Discipline Master's register; prefect elections (candidates, votes, results) and the prefects list by post and term. | ○ |
| 10 | Holiday packages | Work for the holiday per class and subject (file or typed), given out before the holiday, marked when it comes back. | ○ |
| 11 | Absence alerts to parents | From the roll call: when a child is marked absent (or absent N days in a row) the parent gets a notice in the parents app (and SMS / WhatsApp when switched on). Once per child per day. | ○ |
| 12 | WhatsApp messages | Messages to parents (one class, one school, chosen parents) with templates, sent through the provider the school chooses; a log of every message and whether it was delivered. Falls back to the parents app notice. | ○ |
| 13 | Guide book for each role | A printable guide per role: what the role can do, step by step for its daily work, built from the help pages; opened from Help and the profile menu. | ○ |
| 14 | Secondary report card | Built last, from the school's own sample. | ○ (needs the sample) |

## Questions for the owner

- Secondary report card: a photo or PDF of the sample the school uses.
- Payroll: are the Tanzania statutory deductions (PAYE, NSSF 10% + 10%, WCF, SDL, HESLB) what the schools use? Who prepares, checks and approves the payroll?
- Scholarships: what kinds are given (full, half, staff child, sibling, best student) and who approves them?
- WhatsApp: does the school have a WhatsApp Business number, and which provider (Meta WhatsApp Cloud API or another)?

## Log

- 2026-12-08: plan written. The calendar work already in the folder was committed first (tests pass).
- 2026-12-08: 1 Decimal marks done. Marks take up to 2 decimal places (7.5; 7,5 also read) in Excel, on the screen and in corrections; max marks of a question may be 12.5. New "Type marks" screen (`pages/academic/MarksEntry.jsx`, `GET/PUT /api/academic/papers/:id/marks`). Fixed: with several papers, "Upload Excel" sent the file to the last paper in the list. Correction now picks the student by name. Excel marks column no longer shown as a whole number. Test: `academic.test.js` "decimal marks".
