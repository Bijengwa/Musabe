# Staff mobile app (mobile-staff)

The phone app for staff who work away from a desk. It signs in with the same account as the website and calls the same
`/api` routes, so every role rule is the website's rule. Port 8311 (Expo).

## What it has (9 Dec 2026)

| Job | Who sees it (from the role's pages on the website) | What it does |
| --- | --- | --- |
| Roll call | `rollcall`: Teacher on Duty of the week, Second Master, Discipline, Academic; Head and Director look only | Classes of today (morning, evening, night) with taken or not; one class: tap each pupil Present / Absent / Late / Sick / Permission (all start as Present), a note, save. Warns about pupils absent many days in a row. |
| Exam marks | `marks`: subject teachers (own papers only), Academic Master, Discipline | Papers still to type or all; one paper: marks question by question, absent tick, checks each mark is 0 to the question's maximum, save, send for checking. |
| Discipline | `discipline` | Open or closed cases; report a case (find the pupil, today or yesterday, kind, how serious, what happened, place, witnesses). |
| Duty report | `duty` | The Teacher on Duty (or the Second Master) writes today's or yesterday's report until the Second Master reads it; the last two weeks of reports. |
| Stock levels | `stock`: Finance Manager, Accountant, store-keeper, Manager, Director | Items of each school, low and out of stock, search. |
| Notifications | everyone | The same list as the bell on the website; opening it marks them seen. |

Everything else stays on the website. A role with none of these jobs sees only notifications.

## How sign-in works

- `POST /api/mobile/login { username, password }` checks the password like the website (same rate limit and lock-out) and
  gives a session token instead of a cookie. A temporary password is refused: set your own on the website first.
- The token is kept in the phone's secure storage and sent as `Authorization: Bearer <token>`. `requireAuth` accepts
  the cookie or the token, so the token works on every route the role may use, and nowhere else.
- `POST /api/mobile/logout` ends the session. Changing the password or "sign out everywhere" ends phone sessions too.
- Tests: `backend/test/mobile.test.js`.

## Address of the system

`EXPO_PUBLIC_API_URL` (for example `https://musabe.example.com`) when building for real phones. While developing with
Expo Go the app uses the computer's address from the Expo link and port 4310.

## Log

- 2026-12-09: replaced the old web-view wrapper with native screens (roll call, marks, discipline, duty, stock,
  notifications). Bearer sessions in `auth/session.js`, `routes/mobile.js`. Port 8311 pinned. Lint and typecheck clean.
