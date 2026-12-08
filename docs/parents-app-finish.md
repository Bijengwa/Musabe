| ✓ || ✓ || ✓ || ✓ || ✓ || ✓ |# Parents app: finish (December 2026)

The owner asked for the mobile part after the staff web app: the parents app first, then a staff app for some roles
(which roles: to ask when the parents app is done). The app is `Parents/` (Expo SDK 58, Expo Router), talking to
`/api/parent` (backend `src/routes/parent.js`). Kiswahili and English for every word.

Ports: Expo (Metro) 8310 for Parents, 8311 for mobile-staff (registered in `../PROFF-STANDARDS.md`).

## What the app has (before this work)

Sign in by phone and code, home (children by school, what needs attention), a child's page (details, school calendar,
receipts, control numbers with Lipa number payment claims, things given out), notices, account, request a missing child.
The home and child pages said "coming soon: school fees, exam results and progress reports".

## Paused (8 Dec 2026)

The owner asked to finish the academics part of the staff web app first; the parents app comes after. Done so far:
the fees endpoint GET /api/parent/children/:id/fees (with `parentStatement` in routes/fees.js) and its test
(`test/parent-school.test.js`). The app screen is not built yet.

## Order and plan

| # | Item | Plan | Status |
| --- | --- | --- | --- |
| 1 | School fees | Per child and year: the fees that apply (by line and term), scholarships / discounts, payments, refunds and the balance. Home shows the fees still to pay. | ○ |
| 2 | Results and report cards | The released report cards (primary and secondary) with subjects, grades, positions, division, remarks; the released exam results of the term. | ○ |
| 3 | Attendance | The morning roll call of each term: days present, late, absent, sick, with permission; the absent days listed. | ○ |
| 4 | Holiday work | The holiday packages of the child's class: each subject's work, the file to open, the day it comes back, the mark. | ○ |
| 5 | Notices | Every kind of notice (report card, support plan, discipline, holiday, absence, message) with its own label and icon; tapping one opens the right page. | ○ |
| 6 | Phone alerts | Push notifications for new notices (absence, report card, messages). Needs an Expo account for the app (ask the owner). | ○ |

## Log
- 2026-12-09: the owner said to go on to the end. Items 1-6 done. Server: /me feesDue, GET /children/:id/results (released report cards and exam marks), GET /children/:id/attendance (morning roll call of a term), one-time links for holiday-work files, POST /push-token, logout turns the phone off, `lib/push.js` sends new notices every 30 s through Expo (migration 085), dev-only CORS for Expo web (8310, 8311). App: tabs Ada, Matokeo, Mahudhurio, Kazi za likizo (`components/child-school.tsx`); home shows fees to pay; every notice kind has a label and icon and opens the right tab; `lib/push.ts` (expo-notifications). Phone alerts need an EAS project id and a development or store build (not Expo Go on Android). Port 8310 pinned. Tests: `test/parent-school.test.js`.
