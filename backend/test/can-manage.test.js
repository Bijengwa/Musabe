// Who may manage (edit, reset the password of, switch off) whose account: every role the person holds counts (2026-12-18).
// A School Admin must never reset the password of a colleague who also holds an administration role (even Super Admin),
// because the temporary password would let the School Admin sign in as that person and use the extra role.
// Pure checks of canManage: no database needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { canManage } = require('../src/auth/roles');

const A = 1, B = 2;   // two schools
const sadminA = { id: 10, role: 'sadmin', school_id: A };
const superAdmin = { id: 11, role: 'super', school_id: null };
const teacherA = (extra = []) => ({ id: 20, role: 'teacher', school_id: A, extra_roles: extra });

test('School Admin manages a plain teacher of the same school', () => {
  assert.equal(canManage(sadminA, teacherA()), true);
});

test('School Admin cannot manage a teacher of another school', () => {
  assert.equal(canManage(sadminA, { ...teacherA(), school_id: B }), false);
});

test('School Admin cannot manage a teacher who also holds an administration role', () => {
  for (const role of ['super', 'director', 'manager', 'fm', 'acc', 'aacc', 'cashier', 'storekeeper', 'hr']) {
    assert.equal(canManage(sadminA, teacherA([{ role, school_id: null }])), false, `teacher who is also ${role}`);
  }
});

test('School Admin cannot manage a teacher who is also School Admin', () => {
  assert.equal(canManage(sadminA, teacherA([{ role: 'sadmin', school_id: A }])), false);
});

test('School Admin cannot manage a teacher whose extra school role is in another school', () => {
  assert.equal(canManage(sadminA, teacherA([{ role: 'librarian', school_id: B }])), false);
});

test('School Admin manages a teacher whose extra school roles are all in the same school', () => {
  assert.equal(canManage(sadminA, teacherA([{ role: 'librarian', school_id: A }, { role: 'disc', school_id: A }])), true);
});

test('Without the extra roles loaded the answer is no (a forgotten load never lets anyone through)', () => {
  const { extra_roles: _gone, ...noRoles } = teacherA();
  assert.equal(canManage(sadminA, noRoles), false);
  assert.equal(canManage(superAdmin, noRoles), false);
});

test('Super Admin still manages every account, also one with extra administration roles', () => {
  assert.equal(canManage(superAdmin, teacherA([{ role: 'super', school_id: null }])), true);
  assert.equal(canManage(superAdmin, { id: 30, role: 'acc', school_id: null, extra_roles: [] }), true);
});

test('Nobody manages their own account here, and roles without the right manage nobody', () => {
  assert.equal(canManage(sadminA, { ...sadminA, extra_roles: [] }), false);
  assert.equal(canManage({ id: 40, role: 'head', school_id: A }, teacherA()), false);
  assert.equal(canManage({ id: 41, role: 'director', school_id: null }, teacherA()), false);
});
