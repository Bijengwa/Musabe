# Hosting plan: IONOS VPS and staff.musabeschools.ac.tz (2026-12-08)

How to put Musabe on the real server. The short checklist of settings is in `deployment.md`; this page is the whole plan.

## 1. What runs where

| Part | Where | Why |
|---|---|---|
| Staff website (`frontend/dist`) | The VPS (Nginx), at `https://staff.musabeschools.ac.tz` | One address for the page and the API: the sign-in cookie and the live updates work with no extra setup. |
| API (`backend`, port 4310) | The VPS, behind Nginx | It must run all the time: live updates (`/api/events`), the background jobs (phone alerts every 30 s, absence alerts, reminders, weekly tests every hour) and the sign-in limits live inside it. |
| PostgreSQL 18 | The same VPS at first | Enough for 3 schools. Move it to its own server only if the VPS gets busy. |
| Parents app and staff app (Expo) | Phones, pointing at `https://staff.musabeschools.ac.tz/api` | They use a token, not cookies. |

**Vercel** can hold the staff website for testing, but not the API: Vercel stops a function after each request, so live
updates, background jobs and the sign-in limits would not work. If the page is on Vercel, the API still has to be on the
VPS, and `APP_ORIGIN` must list the Vercel address.

## 2. Size of the server

One IONOS VPS with **2 vCPU, 4 GB RAM, 80 GB SSD** (for example "VPS M") is enough for the three schools:

- Tested on 2026-12-08 on a laptop: 25 people working at the same moment, 203 requests a second, slowest 5% in 336 ms;
  100 at the same moment, 138 a second, slowest 5% in 2.1 s, no errors. A normal page answers in about 7 ms.
- About 130 staff and 3,300 pupils' parents: at most a few dozen requests at the same moment, even on the first day of term.
- Replies are compressed: a class list of 677 pupils is 32 KB instead of 457 KB.

Take 4 vCPU / 8 GB ("VPS L") if the parents app is used by most parents at once (results day), or for 10,000 users
(see `scale-10000.md`).

## 3. Setting up the server (once)

1. **System:** Ubuntu 24.04 LTS. Make a user `musabe`, sign in with an SSH key only, turn off password sign-in, turn on the
   firewall: `ufw allow OpenSSH && ufw allow 'Nginx Full' && ufw enable`. Port 4310 and 5432 stay closed to the internet.
2. **Software:** Node.js 22 LTS, PostgreSQL 18, Nginx, PM2 (`npm i -g pm2`), certbot.
3. **Domain:** at the `.ac.tz` registrar, add an `A` record `staff` pointing at the VPS IP address. Wait until
   `ping staff.musabeschools.ac.tz` shows that address.
4. **HTTPS:** `certbot --nginx -d staff.musabeschools.ac.tz` (renews by itself).
5. **Database:** create `musabe_db` and the accounts in `database-roles.md` (`musabe_owner` for migrations, `musabe_app`
   for the running app). Never run the app as `postgres`.
6. **Code:** `git clone` into `/home/musabe/app`, then the steps of "After every update" in `deployment.md`.
7. **Settings:** `backend/.env` as in `deployment.md`, with `APP_ORIGIN=https://staff.musabeschools.ac.tz` and
   `TRUST_PROXY=127.0.0.1`. Fill in the SMS settings so sign-in codes and alerts reach phones.
8. **Nginx:** the `server` block in `deployment.md`, with `server_name staff.musabeschools.ac.tz;`.
9. **Start:** `pm2 start ecosystem.config.cjs && pm2 save && pm2 startup` (starts again after a reboot).

**One API process.** `ecosystem.config.cjs` runs one process. The background jobs (phone alerts, reminders, weekly tests)
run inside the API; two or more processes would each run them. Two vCPU are plenty for one process at this size.

## 4. Moving the data

1. On the current computer: `pg_dump -Fc musabe_db > musabe.dump`.
2. Copy it to the VPS (`scp`), then `pg_restore -d musabe_db --no-owner musabe.dump`, then
   `npm run migrate` and `db/provision-roles.sql`.
3. Before real use: remove the test schools and test accounts (`test.*`, `pg_*`, "Grade School …") and the test data
   loaded by `backend/scripts/load-2027.js` (the "DENI 2026" amounts are random).

## 5. Keeping it safe

- **Backups:** every night `pg_dump -Fc`, encrypted, copied off the VPS (IONOS backup space or another cloud). Keep 14
  days. Try one restore every month on a test database.
- **IONOS snapshot** of the whole VPS before each update.
- **Logs:** `pm2 install pm2-logrotate`. Look at `pm2 logs musabe-api` after each update.
- **Updates:** `apt upgrade` once a month; Node and PostgreSQL minor updates when they come.
- **Watch:** an uptime check (for example UptimeRobot, free) on `https://staff.musabeschools.ac.tz/api/health`.

## 6. Cost

See the VPS prices on ionos.com (they change). The `.ac.tz` domain is paid to the registrar each year.
