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
| 2 | Payroll | Staff pay details (basic pay, allowances, bank / mobile money), monthly payroll run with statutory deductions (PAYE, NSSF, WCF, SDL, HESLB) set in one settings screen, other deductions (loans, advances), the Accountant alone prepares, approves and records payment (others look), payslips (print / PDF), bank list Excel, locked after approval. Money in whole shillings (integers). | ✅ 8 Dec |
| 3 | Cash book, cashier day book, bank reconciliation | Cash book and bank book per account (money in / out, running balance) fed from receipts, fee payments, requisition payments and payroll; cashier day book (opening, in, out, counted cash, difference, Accountant confirms the day); bank reconciliation (upload or type the statement, tick matched lines, show unmatched and the difference, lock the month). | ✅ 8 Dec |
| 4 | Fee refunds and scholarships | Scholarships / discounts per student (full, percent or amount, reason, years), the Finance Manager approves (in the Director's name; the Director looks) before they reduce the fee balance. Refunds: request with reason, approval chain, paid out (cash / bank / mobile), shown in the fee statement and the cash book. | ✅ 8 Dec |
| 5 | Academics menu pages | Year progress (school year at a glance: terms, syllabus covered, exams done, results released), Students to watch (low marks, falling marks, many absences, discipline cases), Class progress (each class stream: syllabus, lessons, marks, attendance). Built on data the system already has. | ✅ 8 Dec |
| 6 | Question bank | Questions saved per subject, class level and topic (type, marks, answer, difficulty); teachers add, Academic Master approves; build a paper from chosen questions and print it; reuse in exam papers. | ○ |
| 7 | Support plans | For a student to watch: the problem, the plan, who helps, review dates, progress notes, closed with an outcome; parents can be told. | ○ |
| 8 | Teaching report download | Excel / print of a teacher's lessons, absences and syllabus covered for a chosen period (from Academic progress and My teaching). | ○ |
| 9 | Discipline office and prefects | Discipline cases (what happened, witnesses, action, punishment, parent told, follow up), the Discipline Master's register; prefect elections (candidates, votes, results) and the prefects list by post and term. | ○ |
| 10 | Holiday packages | Work for the holiday per class and subject (file or typed), given out before the holiday, marked when it comes back. | ○ |
| 11 | Absence alerts to parents | From the roll call: when a child is marked absent (or absent N days in a row) the parent gets a notice in the parents app (and SMS / WhatsApp when switched on). Once per child per day. | ○ |
| 12 | WhatsApp messages | Messages to parents (one class, one school, chosen parents) with templates, made ready to share into the school's WhatsApp groups (copy / share button, wa.me link), with a log of what was sent; the same message also goes to the parents app. | ○ |
| 13 | Guide book for each role | A printable guide per role: what the role can do, step by step for its daily work, built from the help pages; opened from Help and the profile menu. | ○ |
| 14 | Secondary report card | Built last, from the school's own sample. | ○ (needs the sample) |

## Owner's answers (8 Dec 2026)

- Secondary report card: use the one of the student Deocarius that is already in the system as the sample.
- Payroll: the normal Tanzania deductions (PAYE, NSSF, WCF, SDL, HESLB). The payroll is the Accountant's work only, not the Assistant Accountant.
- Scholarships: approved in the Director's name, but the Finance Manager does the work; the Director only looks.
- WhatsApp: no WhatsApp Business number or provider. The schools use WhatsApp groups, so messages are made ready to copy / share into the groups.

## Log

- 2026-12-08: plan written. The calendar work already in the folder was committed first (tests pass).
- 2026-12-08: 1 Decimal marks done. Marks take up to 2 decimal places (7.5; 7,5 also read) in Excel, on the screen and in corrections; max marks of a question may be 12.5. New "Type marks" screen (`pages/academic/MarksEntry.jsx`, `GET/PUT /api/academic/papers/:id/marks`). Fixed: with several papers, "Upload Excel" sent the file to the last paper in the list. Correction now picks the student by name. Excel marks column no longer shown as a whole number. Test: `academic.test.js` "decimal marks".
- 2026-12-08: 2 Payroll done (migration 073, `routes/payroll.js`, `lib/payroll.js`, `pages/Payroll.jsx`, menu Money office > Payroll). Accountant only: staff pay records (with or without a system account), monthly allowances and deductions (loans stop when paid off), rates screen (PAYE bands, NSSF, WCF, SDL, HESLB), prepare a month, this-month extras (overtime, fines), approve (locked), record payment (date + reference). Director, FM, Manager, HR, Super Admin look. Payslips to print, payroll Excel with a TRA/NSSF/WCF sheet, bank list. Staff see their own approved payslips in My profile. Test: `test/payroll.test.js`. After pulling: `npm run migrate`, re-run `db/provision-roles.sql`.
- 2026-12-08: 3 Cash book done (migration 074, `routes/cashbook.js`, `lib/cashbook.js`, `pages/CashBook.jsx`, menu Money office > Cash book). Money accounts (cash box, bank, mobile money) per school; each account takes its money from fee payments, sales receipts, payroll, supplier, work-agreement and requisition payments by itself, plus lines typed by hand (never changed; a wrong line is reversed). Transfers between accounts. Cashier day book: the Cashier counts the notes, short or over needs a reason, the Accountant confirms (not the same person). Bank reconciliation: statement from Excel or typed, match automatically or by hand, bank charges put in the book from the statement, lock the month when the difference is zero. Accountant and Assistant Accountant keep the books; the Cashier only cash accounts; Director, FM, AFM, Manager, Super Admin look. Test: `test/cashbook.test.js`. After pulling: `npm run migrate`, re-run `db/provision-roles.sql`.
- 2026-12-08: 4 Fee refunds and scholarships done (migration 075, `routes/fees.js`, Fees page tabs Scholarships and Refunds). Scholarships and discounts: a part of the fees (e.g. 50% of TUITION) or an amount, asked by the Bursar, the Head or the Finance Manager, decided by the Finance Manager in the Director's name; the Director is told and only looks. They come off the balance at once; the Bursar cannot take more than what is left. Refunds: the Bursar or FM asks (never more than paid), FM approves, the Accountant pays out (date, reference) and prints a voucher for the parent to sign; refunds show in the cash book (new sources: fee refunds by cash, bank, mobile). Balances show fees, scholarship, paid and 'paid too much'. Nothing is changed or deleted: cancel with a reason. Test: `test/fee-awards.test.js`. After pulling: `npm run migrate`, re-run `db/provision-roles.sql`.
- 2026-12-08: 5 Academics pages done (`routes/progress.js` at /api/progress, `pages/Progress.jsx`). Year progress: term by term exams released, average mark, grades A-E, pupils below 40%, attendance at the roll call, report cards released, syllabus covered, each class level, attendance month by month. Class progress: each class (average, grades, below 40%, attendance, syllabus, exams) and one class subject by subject and pupil by pupil with position, the term before and Excel. Students to watch: average below 40%, two or more subjects below 40%, a fall of 10 points or more, present at less than 80% of roll calls, 3 or more absences without permission; filters, Excel; a teacher sees only the classes he/she teaches. Marks counted: papers the teacher sent (submitted or released). No new tables. Test: `test/progress.test.js`.
