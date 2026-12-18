require('dotenv').config({ quiet: true });
const express = require('express');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const db = require('./db');
const { loadUser, requireAuth } = require('./auth/session');
const realtime = require('./realtime');
const { parseTrustProxy } = require('./lib/proxy');
const { checkDbRole } = require('./db-role');
const guard = require('./lib/guard');
const { cleanSessions } = require('./auth/session');

const app = express();
// Only the configured proxy (Nginx) may say what the client IP is. See src/lib/proxy.js.
// req.ip is then the real client address; the rate limiter, audit log and sessions all use req.ip.
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
app.set('trust proxy', trustProxy);
app.disable('x-powered-by');
app.use(guard.headers);
// The Control Center (/api/mcc) checks its own address (MCC_ORIGIN), see routes/mcc.js.
app.use('/api', (req, res, next) => (/^\/mcc(\/|$)/.test(req.path) ? next() : guard.sameOrigin(req, res, next)));
// Replies are sent gzip-compressed (a class list of 2,000 pupils: about 1.9 MB becomes about 0.2 MB). Not the live
// updates stream (/api/events), which must reach the page at once.
app.use(compression({ threshold: 2048, filter: (req, res) => !req.path.startsWith('/api/events') && compression.filter(req, res) }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
// Musabe Control Center: the developer's own console and sign-in, apart from the school accounts (routes/mcc.js).
app.use('/api/mcc', require('./routes/mcc'));

app.get('/api/health', async (_req, res) => {
  try {
    await db.raw('select 1');
    res.json({ ok: true, database: 'connected' });
  } catch (e) {
    console.error('Health check:', e.message); // details only in the server log, never to the public
    res.status(500).json({ ok: false, database: 'not connected' });
  }
});

// While developing only: the mobile apps opened in a web browser by Expo (Parents 8310, staff 8311) call the API from
// another address. They sign in with a Bearer token, never cookies, so no credentials are allowed across addresses.
if (process.env.NODE_ENV !== 'production') {
  const DEV_APPS = new Set(['http://localhost:8310', 'http://localhost:8311', 'http://127.0.0.1:8310', 'http://127.0.0.1:8311']);
  app.use('/api', (req, res, next) => {
    const o = req.headers.origin;
    // The parents app only uses /api/parent; the staff app uses every staff route with its token.
    if (o && DEV_APPS.has(o) && (o.endsWith(':8311') || req.originalUrl.startsWith('/api/parent'))) {
      res.set({ 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Lang, Accept', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE' });
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    }
    next();
  });
}
app.use('/api', loadUser);
// Parents' mobile app: its own sign-in (SMS code + token) and its own limits (many parents share one mobile address).
app.use('/api/parent', require('./routes/parent').router);
// Staff mobile app: sign in for a token (then the same routes as the web).
app.use('/api/mobile', require('./routes/mobile'));
app.use('/api', guard.apiLimit);
app.get('/api/events', requireAuth, realtime.stream); // live updates (see src/realtime.js)
app.use('/api/auth', require('./routes/auth').router);
app.use('/api/me', require('./routes/me'));
app.use('/api/users', require('./routes/users'));
app.use('/api/schools', require('./routes/schools'));
app.use('/api/audit', require('./routes/audit'));
app.use('/api/items', require('./routes/items'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/receipts', require('./routes/receipts'));
app.use('/api/students', require('./routes/students'));
app.use('/api/bsmart', require('./routes/bsmart'));
app.use('/api/interviews', require('./routes/interviews'));
app.use('/api/academic', require('./routes/academic'));
app.use('/api/secondary-cards', require('./routes/secondary-cards'));
app.use('/api/exam-sets', require('./routes/exam-sets'));
app.use('/api/learn', require('./routes/learn'));
app.use('/api/academic-years', require('./routes/academic-years'));
app.use('/api/curriculum', require('./routes/curriculum'));
app.use('/api/class-subjects', require('./routes/class-subjects'));
app.use('/api/class-streams', require('./routes/class-streams'));
app.use('/api/duty', require('./routes/duty'));
app.use('/api/notes', require('./routes/notes'));
app.use('/api/grns', require('./routes/grn'));
app.use('/api/fees', require('./routes/fees'));
app.use('/api/intaudit', require('./routes/intaudit'));
app.use('/api/calendar', require('./routes/calendar'));
app.use('/api/teaching', require('./routes/teaching'));
app.use('/api/progress', require('./routes/progress'));
app.use('/api/pupil-progress', require('./routes/pupil-progress'));
app.use('/api/bank', require('./routes/bank'));
app.use('/api/support', require('./routes/support'));
app.use('/api/teaching-report', require('./routes/teaching-report'));
app.use('/api/discipline', require('./routes/discipline'));
app.use('/api/prefects', require('./routes/prefects'));
app.use('/api/holiday', require('./routes/holiday'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api/years', require('./routes/years'));
app.use('/api/plans', require('./routes/plans'));
app.use('/api/timetable', require('./routes/timetable'));
app.use('/api/exam-timetable', require('./routes/exam-timetable'));
app.use('/api/lipa', require('./routes/lipa'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/stock', require('./routes/stock'));
app.use('/api/requests', require('./routes/requests'));
app.use('/api/damage', require('./routes/damage'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/bills', require('./routes/bills'));
app.use('/api/money', require('./routes/money'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/store', require('./routes/store'));
app.use('/api/purchases', require('./routes/purchases'));
app.use('/api/suppliers', require('./routes/suppliers'));
app.use('/api/lpos', require('./routes/lpos'));
app.use('/api/contracts', require('./routes/contracts'));
app.use('/api/payroll', require('./routes/payroll'));
app.use('/api/cashbook', require('./routes/cashbook'));
app.use('/api/vehicles', require('./routes/vehicles'));
app.use('/api/counts', require('./routes/counts'));
app.use('/api/idcards', require('./routes/idcards'));
app.use('/api/requisitions', require('./routes/requisitions'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/help', require('./routes/help'));
app.use('/api/feedback', require('./routes/feedback'));
app.use('/api/store-books', require('./routes/storebooks'));
app.use('/api/parent-requests', require('./routes/parent-requests'));
app.use('/api/verify', require('./routes/verify'));

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

// Errors: known ones go to the user, unknown ones are logged.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  // 503 is a planned answer (SMS not set up, code could not be sent), not an unexpected crash.
  if (err.status && (err.status < 500 || err.status === 503)) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request.' });
  // Values the database cannot read (letters where a number belongs, a number too big, a broken date or character)
  // and objects sent where text belongs: a wrong request, not a server fault.
  if (['22P02', '22003', '22007', '22008', '22021', '2201W', '2201X'].includes(err.code)
    || (err instanceof TypeError && /Cannot convert object to primitive value/.test(err.message)))
    return res.status(400).json({ error: 'Bad request. Check what you typed and try again.' });
  // A table or column the code needs is missing: the database was not updated after pulling new code.
  if (err.code === '42P01' || err.code === '42703') {
    console.error(`Database not up to date: ${err.message}. Run "npm run migrate" (and db/provision-roles.sql), then restart.`);
    return res.status(503).json({ error: 'The database is not up to date. In the backend folder run "npm run migrate", then run db/provision-roles.sql again and restart the server.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server. Try again.' });
});

// Warn at start when the database is behind the code (migrations not run).
async function checkTables() {
  const need = ['receipts', 'students', 'deliveries', 'bills', 'money_checks', 'alerts_sent', 'issues', 'purchases', 'stock_counts', 'id_cards', 'requisitions', 'parents', 'fee_charges', 'weekly_test_plans'];
  try {
    const { rows } = await db.raw(`SELECT t FROM unnest(?::text[]) t WHERE to_regclass('public.' || t) IS NULL`, [need]);
    if (rows.length) console.error(`\n*** DATABASE NOT UP TO DATE: missing ${rows.map((r) => r.t).join(', ')}. In backend run "npm run migrate", then db/provision-roles.sql, then restart. ***\n`);
  } catch { /* the health check will show the connection problem */ }
}

// Start the server. Both start files (src/server.js and backend/server.js) come here.
async function start(defaultPort = 3001) {
  guard.checkConfig();  // refuses unsafe settings in production (see src/lib/guard.js)
  await checkTables();
  await checkDbRole(); // refuses a PostgreSQL superuser in production (see src/db-role.js)
  realtime.listen();
  // Receipts paid but not given for too long: alert once each (see routes/receipts.js).
  const late = () => require('./routes/receipts').alertLate().catch((e) => console.error('Late receipts check:', e.message));
  setTimeout(late, 10000).unref();
  setInterval(late, 5 * 60 * 1000).unref();
  // Reminders for work waiting too long (see src/lib/reminders.js), and old sessions removed.
  const remind = () => require('./lib/reminders').run().catch((e) => console.error('Reminders:', e.message));
  setTimeout(remind, 20000).unref();
  setInterval(remind, 15 * 60 * 1000).unref();
  // Parents are reminded of school events 3 days before (see src/lib/calendar-parents.js).
  const events = () => require('./lib/calendar-parents').remindEvents().catch((e) => console.error('Event reminders:', e.message));
  setTimeout(events, 30000).unref();
  setInterval(events, 60 * 60 * 1000).unref();
  // Absence alerts to parents from the morning roll call, a little after it is taken (see src/lib/absence.js).
  const absent = () => require('./lib/absence').run().catch((e) => console.error('Absence alerts:', e.message));
  setTimeout(absent, 40000).unref();
  setInterval(absent, 5 * 60 * 1000).unref();
  // Phone alerts to the parents app for new notices (see src/lib/push.js).
  const push = () => require('./lib/push').run().catch((e) => console.error('Phone alerts:', e.message));
  setTimeout(push, 15000).unref();
  setInterval(push, 30 * 1000).unref();
  // Candidate classes: this week's weekly test is opened (see routes/exam-sets.js).
  const weekly = () => require('./routes/exam-sets').runWeekly().catch((e) => console.error('Weekly tests:', e.message));
  setTimeout(weekly, 45000).unref();
  setInterval(weekly, 60 * 60 * 1000).unref();
  setInterval(() => cleanSessions().catch((e) => console.error('Session cleanup:', e.message)), 60 * 60 * 1000).unref();
  const port = Number(process.env.PORT) || defaultPort;
  console.log(`Trusted proxy for client IP: ${trustProxy === false ? 'none' : trustProxy.join(', ')}`);
  const server = app.listen(port, () => console.log(`Musabe API running on http://localhost:${port}`));
  // Node closes idle keep-alive sockets after 5 s. A proxy (Vite, Nginx) that reuses such a socket gets
  // ECONNRESET. Keep them open longer than any proxy's idle timeout.
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  // Stop cleanly (node --watch restart, PM2, Ctrl+C): end the live connections so browsers reconnect
  // quietly, and free the port before the new process starts.
  // Requests in progress finish first (up to 4 s); idle keep-alive sockets close at once.
  let stopping = false;
  const stop = () => {
    if (stopping) return; stopping = true;
    realtime.closeAll();
    server.close(() => process.exit(0));
    // A keep-alive socket becomes idle when its request ends: keep closing them so the exit is quick.
    server.closeIdleConnections();
    setInterval(() => server.closeIdleConnections(), 50).unref();
    setTimeout(() => process.exit(0), 4000).unref();
  };
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  // Windows has no real SIGTERM (it kills at once), so the dev runner (backend/dev.js) asks by message.
  process.on('message', (m) => { if (m === 'shutdown') stop(); });
  // One bad request must not take the whole API down.
  process.on('unhandledRejection', (e) => console.error('Unhandled rejection:', e));
  // If the API does die, the reason and the time must be in the log (it used to vanish with a bare ECONNRESET in Vite).
  process.on('uncaughtException', (e) => { console.error(`\n*** API CRASHED ${new Date().toLocaleTimeString()} ***\n`, e); process.exit(1); });
  return server;
}

if (require.main === module) {
  start().catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = app;
module.exports.start = start;
