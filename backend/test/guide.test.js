// My guide book matches the roles and the pages. No database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ROLES, ACCESS } = require('../src/auth/roles');
const { NOTES, INTRO, STEPS, guideFor, PAGES } = require('../src/help/book');

const textOf = (g) => [g.intro, ...g.steps, ...g.sections.map((s) => s.body), ...g.account.map((s) => s.body)].join('\n');

test('every page a role can open is explained, and the stale "coming later" notes are gone', () => {
  const keys = new Set();
  for (const access of Object.values(ACCESS)) for (const k of Object.keys(access)) keys.add(k);
  for (const k of keys) assert.ok(NOTES[k], `missing guide note for ${k}`);
  for (const k of ['year', 'watch', 'classes', 'marks', 'bank', 'support']) {
    assert.doesNotMatch(NOTES[k], /coming in the academic/i, k);
  }
  assert.match(NOTES.counts, /Assistant Accountant/);
  assert.doesNotMatch(NOTES.counts, /accountant office confirms/);
  assert.match(NOTES.calendar, /School Admin/);
  assert.match(NOTES.incoming, /school store-keeper/i);
  assert.match(NOTES.stockin, /only the administration store-keeper/i);
  assert.match(NOTES.payments, /Finance Manager when the Manager is away/);
  assert.match(NOTES.acyear, /Head Master or the Super Admin/);
  assert.match(NOTES.year, /announcement/);
  assert.match(NOTES._always, /My guide book/);
});

test('each role has its own book, and it does not leak another role\'s work', () => {
  for (const role of Object.keys(ROLES)) {
    const g = guideFor(role);
    assert.equal(g.label, ROLES[role].label);
    assert.ok(INTRO[role]);
    assert.ok(STEPS[role].length >= 3, role);
    const keys = new Set(g.sections.map((s) => s.key));
    for (const k of Object.keys(ACCESS[role])) {
      if (k === 'settings') continue;
      if (role === 'storekeeper' && k === 'items') {
        assert.equal(keys.has('items'), false, 'store-keeper must not be sent to selling prices');
        continue;
      }
      assert.equal(keys.has(k), true, `${role} missing ${k}`);
    }
    for (const s of g.sections) assert.equal(s.viewOnly, ACCESS[role][s.key] === 'v');
  }

  const bursar = textOf(guideFor('bursar'));
  assert.match(bursar, /Sell \(bursar\)/);
  assert.doesNotMatch(bursar, /Purchases & orders: the buyer/);

  const keeper = textOf(guideFor('storekeeper'));
  assert.match(keeper, /Order Book/);
  assert.doesNotMatch(keeper, /Sell \(bursar\)/);

  const teacher = guideFor('teacher');
  assert.ok(teacher.sections.some((s) => s.key === 'teaching'));
  assert.equal(teacher.sections.some((s) => s.key === 'students'), false);
  assert.equal(teacher.sections.some((s) => s.key === 'fees'), false);

  const patron = guideFor('patron').sections.map((s) => s.key).sort();
  // A patron also teaches, writes holiday work, and can look at the school year.
  assert.deepEqual(patron, ['calendar', 'holiday', 'home', 'orders', 'schoolyear', 'teaching']);

  const head = guideFor('head');
  assert.equal(head.sections.find((s) => s.key === 'fees').viewOnly, true);
  assert.equal(guideFor('fm').sections.find((s) => s.key === 'fees').viewOnly, false);
  assert.match(head.sections.find((s) => s.key === 'year').body, /Head, the Director or the Super Admin/);
  assert.doesNotMatch(head.sections.find((s) => s.key === 'year').body, /Second Master/);
  assert.match(textOf(guideFor('second')), /not on this account/);
  assert.doesNotMatch(guideFor('second').steps.join(' '), /Year progress/);
  assert.match(textOf(guideFor('sadmin')), /not on this account/);
  assert.doesNotMatch(guideFor('sadmin').steps.join(' '), /announcement/);
  assert.equal(head.sections.find((s) => s.key === 'idcards').path, '/students');
  assert.equal(guideFor('director').sections.find((s) => s.key === 'idcards').path, '/students');
  assert.equal(guideFor('adirector').sections.find((s) => s.key === 'idcards').path, '/students');
  assert.equal(guideFor('sadmin').sections.find((s) => s.key === 'idcards').path, '/labels');
  assert.match(guideFor('bursar').steps[1], /do not mark it paid/);
  assert.match(guideFor('acc').steps.join(' '), /control number paid/);

  const narrowed = guideFor('teacher', { home: 'f', teaching: 'f' });
  assert.deepEqual(narrowed.sections.map((s) => s.key), ['home', 'teaching']);
});

test('guide notes stay the help-chat notes', () => {
  assert.equal(require('../src/help/pages').sell, PAGES.sell.body);
  assert.equal(require('../src/help/pages')._always, NOTES._always);
});
