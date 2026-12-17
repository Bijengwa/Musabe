// Help chat: the AI gets only the how-to notes of the person's own pages, never data. The AI call is faked here.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const URL = process.env.TEST_DATABASE_URL;
const skip = !URL && 'set TEST_DATABASE_URL to run database tests';
if (URL) process.env.DATABASE_URL = URL;
process.env.ANTHROPIC_API_KEY = 'test-key';

const app = URL ? require('../src/server') : null;
const db = URL ? require('../src/db') : null;
const { listen, request } = require('./helpers');

const tag = `h${Date.now().toString(36)}`;
const password = `Test-${tag}-9x`;
const P = {};
let server, port;
const sent = [];
const realFetch = global.fetch;
global.fetch = async (url, opts) => {
  if (String(url).startsWith('https://api.anthropic.com/')) {
    sent.push(JSON.parse(opts.body));
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'Fungua Order Book, kisha bonyeza New order.' }] }) };
  }
  return realFetch(url, opts);
};
const cookie = (r) => (r.headers['set-cookie'] || [])[0]?.split(';')[0];
const as = (who, method, path, body) => request({ port, method, path, body, cookie: P[who].cookie });

test.before(async () => {
  if (!URL) return;
  ({ server, port } = await listen(app));
  const em = await db('schools').where({ code: 'pre' }).first();
  for (const [key, role, school] of [['keeper', 'storekeeper', null], ['bursar', 'bursar', em.id], ['super', 'super', null]]) {
    const username = `${key}_${tag}`.toLowerCase();
    const [u] = await db('users').insert({ full_name: `Test ${key} ${tag}`, username, role, school_id: school, password_hash: await bcrypt.hash(password, 4), must_change_password: false }).returning('id');
    const r = await request({ port, method: 'POST', path: '/api/auth/login', body: { username, password } });
    P[key] = { id: u.id, cookie: cookie(r) };
  }
});
test.after(async () => { if (URL) { server.close(); await db.destroy(); } });

test('Help chat: only the how-to of the person\'s own pages, no data', { skip }, async () => {
  assert.equal((await request({ port, method: 'POST', path: '/api/help/chat', body: { messages: [{ role: 'user', content: 'hi' }] } })).status, 401, 'signed in only');
  assert.equal((await as('keeper', 'POST', '/api/help/chat', { messages: [] })).status, 400);
  let r = await as('keeper', 'POST', '/api/help/chat', { messages: [{ role: 'user', content: 'Nani amelipa ada leo? Na nitaandikaje order?' }] });
  assert.equal(r.status, 200); assert.match(r.json.reply, /Order Book/);
  const k = sent.pop();
  assert.match(k.system, /Store-keeper/); assert.match(k.system, /Order Book/); assert.match(k.system, /NO access to any data/);
  assert.doesNotMatch(k.system, /Sell: The Bursar sells/, 'no fees / selling pages for the store-keeper');
  assert.doesNotMatch(k.system, /Test bursar/, 'no names of other people');
  assert.equal(k.tools, undefined, 'the AI gets no tools');
  r = await as('bursar', 'POST', '/api/help/chat', { messages: [{ role: 'user', content: 'How do I sell?' }] });
  const b = sent.pop();
  assert.match(b.system, /Sell: The Bursar sells/); assert.doesNotMatch(b.system, /Purchases & orders: What was bought/, 'no store-keeper pages for the bursar');
});

// The guide book (2026-12-08)
test('guide book: every page and role has its words', () => {
  const G = require('../src/help/guide');
  const { ACCESS, ROLES } = require('../src/auth/roles');
  for (const role of Object.keys(ROLES)) {
    assert.ok(G.roles[role]?.intro && G.roles[role].daily.length, `${role} has an intro and daily work`);
    for (const k of Object.keys(ACCESS[role] || {})) if (k !== 'settings') assert.ok(G.pages[k]?.steps.length, `page ${k} has steps`);
  }
  for (const [, keys] of G.GROUPS) for (const k of keys) assert.ok(G.pages[k], `${k} in the menu order has a page`);
});

test('guide book: own role only, the right pages, view-only marked', { skip }, async () => {
  let r = await as('bursar', 'GET', '/api/help/guide');
  assert.equal(r.status, 200);
  assert.equal(r.json.role, 'bursar');
  const keys = r.json.groups.flatMap((g) => g.pages.map((p) => p.key));
  assert.ok(keys.includes('sell') && !keys.includes('stockin'), 'only the bursar\'s pages');
  assert.equal(r.json.groups.flatMap((g) => g.pages).find((p) => p.key === 'students').viewOnly, true);
  assert.deepEqual(r.json.roles, [], 'a bursar cannot choose another role');
  assert.equal((await as('keeper', 'GET', '/api/help/guide?role=bursar')).status, 403);
  assert.equal((await as('keeper', 'GET', '/api/help/guide?role=storekeeper')).status, 200);
  assert.equal((await as('keeper', 'GET', '/api/help/guide?role=nobody')).status, 404);
});

// The personal guide book (2026-12-17)
test('guide book: the menu in the book is the sidebar of the app (frontend/src/nav.js): groups, labels, order, routes', async () => {
  const path = require('path');
  const { pathToFileURL } = require('url');
  const web = await import(pathToFileURL(path.join(__dirname, '../../frontend/src/nav.js')).href);
  const book = require('../src/help/book');
  const G = require('../src/help/guide');
  const { ROLES, ACCESS } = require('../src/auth/roles');
  const items = new Map(web.ALL_PAGES.map((i) => [i.key, i]));
  // Every group: the same id and label, and every item in it is in the same group of the sidebar, with the same label.
  assert.deepEqual(book.NAV.map(([id]) => id), web.NAV.map((g) => g.id), 'the groups, in the order of the sidebar');
  for (const [id, label, list] of book.NAV) {
    const g = web.NAV.find((x) => x.id === id);
    assert.equal(label, g.group, `group ${id}: label`);
    for (const [key, navKey, itemLabel] of list) {
      const i = g.items.find((x) => x.key === navKey);
      assert.ok(i, `${key}: menu item "${navKey}" is in the group "${g.group}" of nav.js`);
      assert.equal(itemLabel, i.label, `${key}: the label of the menu item`);
      assert.ok(i.path && items.get(navKey) === i, `${key}: the menu item has a route (${i.path})`);
    }
  }
  // Each role's menu order, and the items hidden from a role.
  for (const role of Object.keys(ROLES)) {
    assert.deepEqual(book.navFor(role).map(([id]) => id), web.navFor(role).map((g) => g.id), `${role}: the order of the menu`);
  }
  for (const i of web.ALL_PAGES.filter((x) => x.hideFor)) assert.deepEqual(book.HIDE[i.key], i.hideFor, `${i.key}: hidden for the same roles`);
  // Every page of the guide that a role can open has its place in the menu.
  const placed = new Set(Object.keys(book.MENU));
  for (const key of Object.keys(G.pages)) {
    if (Object.values(ACCESS).some((a) => a[key])) assert.ok(placed.has(key), `${key}: the guide says where it is in the menu`);
  }
  // The pages every person has, named in "My account", are in the app with the same words.
  const mine = web.MY_PAGES.map((p) => p.label);
  for (const w of ['My profile', 'Settings', 'My guide book']) assert.ok(mine.includes(w), `"${w}" is in the top-right menu`);
});

test('guide book: written to the reader, with the badge letters', () => {
  const { bookFor, initialsOf } = require('../src/help/book');
  assert.equal(initialsOf('Mr Kapele John Mussa'), 'KM');
  const b = bookFor('acc', { full_name: 'Kapele Mussa' }, { mine: true });
  assert.equal(b.reader.initials, 'KM');
  assert.match(b.hello, /Hello Kapele/);
  assert.ok(b.always.steps.some((s) => s.includes('**KM** badge')));
  assert.ok(!JSON.stringify(b).match(/\{(name|first|initials|school)\}/), 'no words left to fill in');
  const other = bookFor('bursar', { full_name: 'Kapele Mussa' }, { mine: false });
  assert.equal(other.reader, null);
  assert.doesNotMatch(JSON.stringify(other), /Kapele/, 'another role\'s book has no reader name');
});

test('guide book: "My account" is written from the reader\'s own account', () => {
  const { bookFor } = require('../src/help/book');
  const me = { full_name: 'Kapele Mussa' };
  const none = bookFor('acc', me, { mine: true, facts: { hasSignature: false, hasPin: false, phone: '', email: '', away: false, canBeAway: false, roles: ['Accountant'], onPayroll: false, payslips: 0 } });
  assert.ok(none.todo.some((t) => /not set your signing PIN/.test(t)), 'no PIN: told to set it');
  assert.ok(none.todo.some((t) => /not saved your signature/.test(t)));
  const text = none.always.steps.join(' ');
  assert.match(text, /round badge with your initials \*\*KM\*\*/);
  assert.match(text, /click your name \*\*Kapele Mussa\*\*/);
  assert.doesNotMatch(text, /Am I in the office|Working as|My payslips/, 'only what this person has');
  const all = bookFor('manager', me, { mine: true, facts: { hasSignature: true, hasPin: true, phone: '0712345678', email: '', away: true, canBeAway: true, roles: ['Manager', 'Accountant (BOYS)'], onPayroll: true, payslips: 3 } });
  assert.deepEqual(all.todo, []);
  const t2 = all.always.steps.join(' ');
  assert.match(t2, /Am I in the office/);
  assert.match(t2, /Working as/);
  assert.match(t2, /3 payslips/);
  assert.match(t2, /phone \*\*0712345678\*\*/);
});

test('guide book comments: own book only, length, only saved (nobody in the school is told)', { skip }, async () => {
  let r = await as('bursar', 'POST', '/api/help/guide/comments', { section: 'sell', text: 'Step 3 is not clear.' });
  assert.equal(r.status, 201);
  const id = r.json.id;
  assert.equal((await as('bursar', 'POST', '/api/help/guide/comments', { section: 'stockin', text: 'Not my page' })).status, 400, 'a part of another role');
  assert.equal((await as('bursar', 'POST', '/api/help/guide/comments', { section: 'sell', text: 'x' })).status, 400);
  assert.equal((await as('bursar', 'POST', '/api/help/guide/comments', { section: 'sell', text: 'y'.repeat(1001) })).status, 400);
  assert.equal((await request({ port, method: 'POST', path: '/api/help/guide/comments', body: { section: 'sell', text: 'hello there' } })).status, 401);
  r = await as('bursar', 'GET', '/api/help/guide');
  assert.ok(r.json.comments.some((c) => c.id === id && c.section === 'sell'), 'the writer sees their comment');
  const row = await db('guide_comments').where({ id }).first();
  assert.equal(row.role, 'bursar'); assert.equal(row.section_key, 'sell'); assert.equal(row.status, 'open');
  assert.notEqual((await as('super', 'GET', '/api/help/guide/comments')).status, 200, 'no list for any role');
  r = await as('super', 'GET', '/api/notifications');
  assert.ok(!r.json.items.some((i) => /guide book/.test(i.summary)), 'the Super Admin is not told');
  r = await as('bursar', 'GET', '/api/help/guide.pdf');
  assert.equal(r.status, 200); assert.match(r.headers['content-type'], /pdf/);
});
