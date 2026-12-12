# Putting Musabe on an IONOS Ubuntu VPS

The school site is `musabeschools.ac.tz`. The system itself is planned at `web.musabeschools.ac.tz`. There is no production database yet. Everything below is for a new Ubuntu server. Do it in a quiet moment, with the passwords in a password manager, never in Git.

## 1. Server

- Ubuntu LTS on the IONOS VPS.
- DNS: `web.musabeschools.ac.tz` points at the VPS.
- Open ports 22, 80 and 443 only. PostgreSQL stays on the machine (no public 5432).

```bash
sudo apt update
sudo apt install -y nginx postgresql certbot python3-certbot-nginx
# Node 22 from NodeSource or the Node binary you already trust, then:
sudo npm install -g pm2
```

## 2. Database

```bash
sudo -u postgres psql -c "CREATE DATABASE musabe_db;"
sudo -u postgres psql -d musabe_db -v ON_ERROR_STOP=1 -f backend/db/provision-roles.sql
sudo -u postgres psql -d musabe_db -c "\password musabe_owner"
sudo -u postgres psql -d musabe_db -c "\password musabe_app"
```

`backend/.env` on the server (not in Git):

```
NODE_ENV=production
PORT=4310
APP_ORIGIN=https://web.musabeschools.ac.tz
TRUST_PROXY=
DATABASE_NAME=musabe_db
DATABASE_HOST=127.0.0.1
DATABASE_USER=musabe_app
DATABASE_PASSWORD=...
MIGRATION_DATABASE_USER=musabe_owner
MIGRATION_DATABASE_PASSWORD=...
COOKIE_SECURE=true
```

Leave `SMS_PROVIDER` unset until Africa's Talking exists. Parents cannot sign in on production until it is set; staff still sign in with a password. Leave `ANTHROPIC_API_KEY` unset. The Help button stays off.

```bash
cd backend && npm ci && npm run setup
sudo -u postgres psql -d musabe_db -v ON_ERROR_STOP=1 -f db/provision-roles.sql
```

Run `provision-roles.sql` again after every migration. The app refuses to start in production if it is connected as a superuser.

Sign in as Super Admin once, choose a new password, then delete `SUPERADMIN_PASSWORD` from `.env`.

## 3. Website and process

```bash
cd frontend && npm ci && npm run build
sudo mkdir -p /var/www/musabe
sudo rsync -a dist/ /var/www/musabe/
cd .. && pm2 start ecosystem.config.cjs && pm2 save
```

Nginx: copy the headers and `/api` proxy from `docs/deployment.md`. Set `server_name web.musabeschools.ac.tz` and `root /var/www/musabe`. Then:

```bash
sudo certbot --nginx -d web.musabeschools.ac.tz
```

`GET https://web.musabeschools.ac.tz/api/health` must say `"database":"connected"`.

## 4. Encrypted backup off the machine

`scripts/vps/backup.sh` dumps the database, encrypts it with `age`, and can copy the file off the VPS (another disk, or `scp`). Run it from cron as a user who can read the database, and keep the age private key **off** this server.

```cron
15 2 * * * /var/www/musabe-app/scripts/vps/backup.sh
```

Once a term, copy a backup back and restore it into an empty database (`musabe_restore`) with `scripts/vps/restore-check.sh`. Write down that the totals matched. A backup that has never been restored is not a backup.

## 5. What is still not on this server

- Africa's Talking (parents' SMS sign-in).
- Help chat.
- Play Store or an APK. Parents and staff use the website, or a later phone build pointed at `https://web.musabeschools.ac.tz`.
- The CRDB control-number folder (`docs/crdb control numbers/musabe primary`) is not in the repo.
