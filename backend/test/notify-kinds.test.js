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

// The owner's rule (2026-12-17): approve, sign, check buttons only OPEN the record.
test('work waiting for you gets an "Open to …" button, never an approve button', () => {
  const { openLabel, withOpen } = require('../src/lib/notify-actions');
  assert.equal(openLabel('Requisitions to approve', true), 'Open to approve');
  assert.equal(openLabel('Requisitions to sign', true), 'Open to sign');
  assert.equal(openLabel('Fee payments to confirm', true), 'Open to confirm');
  assert.equal(openLabel('Prices you work with changed', false), 'Open');
  const [b] = withOpen([], { to: '/orders/7' }, 'Orders to approve', true);
  assert.deepEqual([b.type, b.to, b.tone], ['open', '/orders/7', 'primary']);
  const [g] = withOpen([], { to: '/orders', gone: true }, 'Orders to approve', true);
  assert.deepEqual([g.label, g.tone], ['Open the list', undefined]);
});
