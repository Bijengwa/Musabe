// Musabe Control Center sign-in (2026-12-18). The sign-in part needs no database; the lists need TEST_DATABASE_URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const PASSWORD = 'Test-mcc-2026-x9';
process.env.MCC_USERNAME = 'devtest';
process.env.MCC_PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);
process.env.MCC_SECRET = 'x'.repeat(48);
const URL = process.env.TEST_DATABASE_URL;
if (URL) process.env.DATABASE_URL = URL;
const app = require('../src/server');
const { listen, request } = require('./helpers');

let server; let port; let cookie;
test.before(async () => { ({ server, port } = await listen(app)); });
test.after(async () => { server?.close(); if (URL) await require('../src/db').destroy(); });

test('MCC: no cookie, no data', async () => {
  const r = await request({ port, path: '/api/mcc/me' });
  assert.equal(r.status, 401);
});

test('MCC: wrong password and wrong name get the same answer', async () => {
  const a = await request({ port, method: 'POST', path: '/api/mcc/login', body: { username: 'devtest', password: 'nope-nope-nope1' } });
  const b = await request({ port, method: 'POST', path: '/api/mcc/login', body: { username: 'someone', password: PASSWORD } });
  assert.equal(a.status, 401); assert.equal(b.status, 401);
  assert.equal(a.json.error, b.json.error);
});

test('MCC: a school session cookie or a forged cookie is refused', async () => {
  const r = await request({ port, path: '/api/mcc/me', cookie: `mcc_sid=${Date.now() + 99999}.${'A'.repeat(43)}` });
  assert.equal(r.status, 401);
});

test('MCC: sign in, see who, sign out', async () => {
  const r = await request({ port, method: 'POST', path: '/api/mcc/login', body: { username: 'DevTest', password: PASSWORD } });
  assert.equal(r.status, 200);
  const set = (r.headers['set-cookie'] || [])[0];
  assert.match(set, /HttpOnly/); assert.match(set, /SameSite=Strict/);
  cookie = set.split(';')[0];
  const me = await request({ port, path: '/api/mcc/me', cookie });
  assert.equal(me.status, 200); assert.equal(me.json.username, 'devtest');
});

test('MCC: changes from another website are refused', async () => {
  const r = await request({ port, method: 'PATCH', path: '/api/mcc/comments/1', cookie, body: { status: 'seen' }, headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});

test('MCC: bad status is refused before the database', async () => {
  const r = await request({ port, method: 'PATCH', path: '/api/mcc/feedback/1', cookie, body: { status: 'deleted' } });
  assert.equal(r.status, 400);
});

test('MCC: lists comments and suggestions', { skip: !URL && 'set TEST_DATABASE_URL' }, async () => {
  const c = await request({ port, path: '/api/mcc/comments', cookie });
  const f = await request({ port, path: '/api/mcc/feedback', cookie });
  const s = await request({ port, path: '/api/mcc/summary', cookie });
  assert.equal(c.status, 200); assert.ok(Array.isArray(c.json.comments));
  assert.equal(f.status, 200); assert.ok(Array.isArray(f.json.feedback));
  assert.equal(s.status, 200); assert.equal(typeof s.json.comments.open, 'number');
});

test('MCC costs: amounts become whole cents, never floats', () => {
  const { centsOf } = require('../src/routes/mcc');
  assert.equal(centsOf('150,000'), 15000000);
  assert.equal(centsOf('12.5'), 1250);
  assert.equal(centsOf('0.07'), 7);
  assert.equal(centsOf('1.234'), null);
  assert.equal(centsOf('-3'), null);
  assert.equal(centsOf('abc'), null);
});

test('MCC costs: a payment with no amount is refused before the database', async () => {
  const r = await request({ port, method: 'POST', path: '/api/mcc/costs', cookie, body: { service: 'VPS', category: 'hosting', amount: '', paidOn: '2026-12-01' } });
  assert.equal(r.status, 400);
});
