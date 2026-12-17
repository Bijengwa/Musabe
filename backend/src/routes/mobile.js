// Staff mobile app (2026-12-09): sign in with the same phone / email / username and password as the web, and get a
// token instead of a cookie. The app then calls the same /api routes as the web pages with "Authorization: Bearer",
// so every page and role rule stays the same. A temporary password must first be changed on the web.
const express = require('express');
const db = require('../db');
const { HttpError, audit } = require('../lib/util');
const { startSession, endSession } = require('../auth/session');
const { checkLogin, loginLimit } = require('./auth');

const router = express.Router();

router.post('/login', loginLimit, async (req, res) => {
  const u = await checkLogin(req);
  if (u.must_change_password) throw new HttpError(403, 'Choose your own password on the website first, then sign in here.');
  await db('users').where({ id: u.id }).update({ failed_logins: 0, locked_until: null, last_login_at: db.fn.now() });
  const token = await startSession(req, res, u.id, true, { cookie: false });
  await audit(req, 'auth.login', `${u.full_name} signed in on the staff mobile app`, { userId: u.id, schoolId: u.school_id });
  res.json({ token });
});

router.post('/logout', async (req, res) => {
  await endSession(req, res);
  res.json({ ok: true });
});

module.exports = router;
