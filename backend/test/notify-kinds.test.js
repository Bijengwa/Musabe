// Notifications page (2026-12-17): every notification has a type (icon), and the "Needs you" ones are found. No database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { RULES, KINDS, kindOf, whyFor, todoActions } = require('../src/lib/notify');

test('every notification rule has a type with an icon', () => {
  for (const r of RULES) for (const a of r.actions) {
    const k = kindOf(a);
    assert.ok(k.key && k.label && k.icon, `${a} has a type`);
  }
  assert.equal(new Set(KINDS.map((k) => k.key)).size, KINDS.length, 'type keys are unique');
});

test('messages are their own type; a parent request needs the School Admin', () => {
  assert.equal(kindOf('calendar.comment').key, 'messages');
  assert.equal(kindOf('calendar.reply').key, 'messages');
  assert.equal(kindOf('duty.report').key, 'messages');
  assert.equal(whyFor('parent.request', ['sadmin']).todo, true);
  assert.ok(todoActions(['sadmin']).includes('parent.request'));
});
