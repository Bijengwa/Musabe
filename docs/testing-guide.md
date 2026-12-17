# Testing guide: staff web, parents app, staff app (Dec 2026)

## 1. Update the database (once)

From `backend`:

```
npm run migrate
```

Then re-run `db/provision-roles.sql` as the database owner (it gives the app account rights on the new tables:
`primary_grade_scales` and `parent_push_tokens`). See `docs/database-roles.md`.

## 2. Start everything

| What | Folder | Command | Address |
| --- | --- | --- | --- |
| API | `backend` | `npm run dev` | http://localhost:4310 |
| Staff website | `frontend` | `npm run dev` | http://localhost:5190 |
| Parents app | `Parents` | `npm start` (press `w` for the browser, or scan with Expo Go) | port 8310 |
| Staff app | `mobile-staff` | `npm start` (press `w`, or scan with Expo Go) | port 8311 |

The phone and the computer must be on the same Wi-Fi for Expo Go. In development, parent sign-in codes are written in
the API window instead of being sent by SMS.

## 3. What to try

Staff website
- Academic Master: Exam sets: make a set for a class, papers are made for every subject. Marks entry: type marks, tick absent.
- Primary reports tab: the "Grading" button: change the A/B/C/D lines or press the PSLE preset, then make the report cards again.
- Syllabus tab: coverage per class.

Parents app (sign in with a guardian's phone number)
- Home: the fees still to pay for each child.
- A child: Ada (fees), Matokeo (report cards and exam results), Mahudhurio (roll call of a term), Kazi za likizo (holiday work and its files).
- Notices: each opens the right page.

Staff app (sign in with a staff username and password)
- Teacher on Duty: Roll call: take a class, change one mark, save again. Duty report: write and save.
- Subject teacher: Exam marks: type marks, a mark above the maximum is refused, absent tick, send for checking.
- Anyone with discipline: report a case, see it in the list.
- Finance Manager / store-keeper: Stock levels.
- Sign out, and check a temporary password is refused.

## 4. Choices made for you (change any time)

- Primary grading stays A 75, B 65, C 50, D 40, E below. Each school can change it on the Primary reports tab, or pick the PSLE preset (A 81, B 61, C 41, D 21).
- Staff app jobs follow each role's pages on the website: teachers, Teacher on Duty, Second Master, Discipline, Academic, Head (looks), Finance and store roles (stock).
- Phone alerts for parents are built but switched off until there is an Expo (EAS) account: make one at expo.dev, run `npx eas init` in `Parents`, then build with `eas build`. Alerts do not work in Expo Go on Android.
