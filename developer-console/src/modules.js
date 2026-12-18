// The MCC modules. "source" says where each signal will come from once the developer-only API exists.
export const MODULES = [
  {
    key: 'health', name: 'Health and uptime', icon: 'pulse', live: true,
    about: 'Is the school system up, and how fast does it answer?',
    signals: [
      ['API answers', 'GET /api/health, checked every 15 seconds from this console'],
      ['Database reachable', 'The same health check runs "select 1"'],
      ['Response time', 'Measured here on each check'],
      ['Uptime history', 'Needs the developer API to keep checks while this page is closed'],
    ],
  },
  {
    key: 'server', name: 'Backend and server', icon: 'server',
    about: 'The Node process: memory, CPU, restarts and background jobs.',
    signals: [
      ['Memory and CPU', 'process.memoryUsage() and process.cpuUsage() in the API'],
      ['Process uptime and restarts', 'process.uptime(), PM2 restart count (ecosystem.config.cjs)'],
      ['Background jobs', 'Late receipts, reminders, phone alerts, weekly tests, absence alerts: last run and errors'],
      ['Live connections', 'Open live-update streams (src/realtime.js)'],
    ],
  },
  {
    key: 'database', name: 'PostgreSQL', icon: 'database',
    about: 'Connections, size, slow queries and whether migrations are up to date.',
    signals: [
      ['Connections', 'pg_stat_activity'],
      ['Database and table sizes', 'pg_database_size, pg_total_relation_size'],
      ['Slow queries', 'pg_stat_statements, if the extension is on'],
      ['Migrations', 'knex_migrations against the files in backend/migrations (90 today)'],
      ['Account safety', 'The same check as src/db-role.js: the app must not run as a powerful account'],
    ],
  },
  {
    key: 'sessions', name: 'Users and sessions', icon: 'people',
    about: 'Who is signed in now, on which device, and recent sign-ins.',
    signals: [
      ['Signed in now', 'sessions table: last_seen_at in the last few minutes'],
      ['Devices', 'sessions.user_agent, web or staff mobile app'],
      ['Sign-ins per day', 'audit_log sign-in actions'],
      ['Parents app', 'Parent sign-ins through /api/parent'],
    ],
  },
  {
    key: 'logs', name: 'Logs and errors', icon: 'terminal',
    about: 'Server errors as they happen, without opening the server.',
    signals: [
      ['Server errors', 'Errors the API now only prints to its log (500 replies, crashes)'],
      ['Database not up to date', 'The 503 "run npm run migrate" errors'],
      ['Job failures', 'Messages like "Reminders:" and "Phone alerts:" from background jobs'],
    ],
  },
  {
    key: 'api', name: 'API monitoring', icon: 'arrows',
    about: 'Requests per minute, slow routes and error rates for about 70 route groups.',
    signals: [
      ['Requests per minute', 'A small counter added in the API'],
      ['Slowest routes', 'Timing per route group (/api/fees, /api/students, ...)'],
      ['Error rate', '4xx and 5xx replies per route group'],
      ['Rate limit hits', 'Replies blocked by the API limit (600 per minute per person)'],
    ],
  },
  {
    key: 'security', name: 'Security and audit', icon: 'shield',
    about: 'Locked accounts, failed sign-ins and important changes.',
    signals: [
      ['Failed and locked sign-ins', 'audit_log and the account lock fields'],
      ['Refused requests', 'Requests refused by guard.js (wrong website address)'],
      ['Role and password changes', 'audit_log'],
      ['Production settings', 'The same checks as guard.checkConfig()'],
    ],
  },
  {
    key: 'deploy', name: 'Git and deployments', icon: 'branch',
    about: 'Which version is running, and what changed.',
    signals: [
      ['Running version', 'Commit id given to the API at start'],
      ['Recent commits', 'github.com/Bijengwa/Musabe'],
      ['Deployments', 'Each start of the API, with its version'],
    ],
  },
  {
    key: 'alerts', name: 'Alerts', icon: 'bell',
    about: 'Tell the developer when something goes wrong.',
    signals: [
      ['Rules', 'For example: API down for 2 minutes, database over 80 connections, many errors'],
      ['Where to send', 'SMS or email to the developer only'],
      ['History', 'Every alert sent, and when it cleared'],
    ],
  },
]
