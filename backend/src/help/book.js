// The personal guide book (2026-12-17): the guide book of a role (help/guide.js), written to the person who reads it.
// - The parts follow the sidebar: the same groups, in the same order as this role's menu (frontend/src/nav.js; a test
//   keeps the labels, groups and order the same). Every page says where it is: "Menu → Fees & money → Payroll".
// - The words can hold {name}, {first}, {initials}, {role}, {school}: the reader's own name, the letters on the round
//   badge at the top right, the role and the school. A leader opening another role's book (to print it for staff)
//   gets plain words ("your name") instead.
// - "My account" is written from the reader's own account: signature and PIN set or not, phone and email, on the
//   payroll or not, several roles, "I am away" for the Manager. Only what this person can do is in it.
// - **words** are the names of buttons, tabs and menus, as the app shows them; the page and the PDF show them in bold.
// One builder for the page (GET /api/help/guide) and the PDF (GET /api/help/guide.pdf), so both say the same.
const GUIDE = require('./guide');
const { ROLES, ACCESS, roleLabelFor } = require('../auth/roles');

// The sidebar, as in frontend/src/nav.js: [group id, group label, [[guide page, nav key, menu label, sub (tab or sub item)]]].
// Guide pages with no item of their own point at the item they live in (the "nav key").
const NAV = [
  ['home', '', [['home', 'home', 'Home']]],
  ['teaching', 'Teaching & exams', [['teaching', 'teaching', 'My teaching'], ['marks', 'marks', 'Exam sets & marks'],
    ['academics', 'academics', 'Timetables, subjects & reports'], ['bank', 'bank', 'Question bank'], ['holiday', 'holiday', 'Holiday packages']]],
  ['progress', 'Progress', [['pupils', 'pupils', 'Pupil progress'], ['classes', 'classes', 'Class progress'], ['watch', 'watch', 'Students to watch'],
    ['support', 'support', 'Support plans'], ['acadprogress', 'acadprogress', 'Teachers & syllabus'], ['year', 'year', 'Year progress']]],
  ['students', 'Students', [['students', 'students', 'Students'], ['studentmoney', 'students', 'Students', 'Fees & receipts'], ['classlist', 'student-classes', 'Classes'], ['messages', 'messages', 'Messages to parents'],
    ['interviews', 'interviews', 'Admission interviews']]],
  ['school', 'School life', [['schoolyear', 'schoolyear', 'School year & calendar'], ['calendar', 'schoolyear', 'School year & calendar'], ['acyear', 'acyear', 'Academic year'],
    ['promotion', 'promotion', 'Promotion'], ['rollcall', 'rollcall', 'Roll call'], ['duty', 'duty', 'Teacher on Duty'], ['discipline', 'discipline', 'Discipline office'],
    ['prefects', 'prefects', 'Prefects']]],
  ['money', 'Fees & money', [['fees', 'fees', 'Fees'], ['payments', 'payments', 'Payment requests'], ['requisitions', 'requisitions', 'Payment requisitions'],
    ['cashbook', 'cashbook', 'Cash book'], ['payroll', 'payroll', 'Payroll'], ['intaudit', 'intaudit', 'Internal audit']]],
  ['sales', 'Library & sales', [['salesdash', 'salesdash', 'Sales dashboard'], ['sell', 'sell', 'Sell'], ['bills', 'bills', 'Control numbers'],
    ['receipts', 'receipts', 'Receipts'], ['money', 'money', 'Daily money'], ['give', 'give', 'Give items'], ['incoming', 'incoming', 'Incoming stock'],
    ['stockin', 'stockin', 'Send stock'], ['requests', 'requests', 'Stock requests'], ['stock', 'stock', 'Stock levels'], ['damage', 'damage', 'Damaged / lost'],
    ['items', 'items', 'Items & prices'], ['itemsupload', 'items', 'Items & prices']]],
  ['store', 'Store & barcodes', [['books', 'books', 'Store books'], ['orders', 'orders', 'Order Book'], ['notes', 'notes', 'Issue Notes'], ['grn', 'grn', 'GRN'],
    ['issue', 'issue', 'Scan out / return'], ['labels', 'labels', 'QR labels & ID cards'], ['idcards', 'labels', 'QR labels & ID cards', 'ID cards (tab)'],
    ['purchases', 'purchases', 'Purchases & orders'], ['useitems', 'useitems', 'Items to issue'], ['counts', 'counts', 'Weekly check']]],
  ['buying', 'Suppliers & vehicles', [['suppliers', 'suppliers', 'Suppliers & debts'], ['lpo', 'lpo', 'LPO'], ['contracts', 'contracts', 'Work agreements'],
    ['vehicles', 'vehicles', 'Vehicles']]],
  ['system', 'Staff & system', [['schools', 'schools', 'Schools'], ['staff', 'staff', 'Staff accounts'], ['reports', 'reports', 'Reports'], ['audit', 'audit', 'Activity log'], ['feedback', 'feedback', 'Suggestions']]],
];
// Menu items the sidebar hides for a role (nav.js hideFor), and the groups each role sees first (nav.js ORDER / ROLE_ORDER).
const HIDE = { items: ['storekeeper'] };
const ORDER = {
  school: ['teaching', 'progress', 'students', 'school'], leaders: ['progress', 'money', 'students', 'school'], money: ['money', 'sales', 'students'],
  stores: ['store', 'sales', 'buying'], office: ['students', 'money', 'sales'], admin: ['system', 'students', 'progress'],
};
const ROLE_ORDER = {
  teacher: 'school', acad: 'school', disc: 'school', second: 'school', patron: 'school', head: 'leaders', director: 'leaders', adirector: 'leaders', manager: 'leaders',
  fm: 'money', afm: 'money', acc: 'money', aacc: 'money', bursar: 'money', cashier: 'money', storekeeper: 'stores', sstore: 'stores', librarian: 'stores', amanager: 'stores',
  sadmin: 'office', secretary: 'office', mapokezi: 'office', super: 'admin', hr: 'admin',
};
const navFor = (role) => {
  const first = ['home', ...(ORDER[ROLE_ORDER[role]] || [])];
  const at = (g) => { const i = first.indexOf(g[0]); return i < 0 ? first.length + NAV.indexOf(g) : i; };
  return [...NAV].sort((a, b) => at(a) - at(b));
};
// Guide page → [menu group, menu item, sub] (for tests and the help chat).
const MENU = Object.fromEntries(NAV.flatMap(([, group, items]) => items.map(([key, , label, sub]) => [key, [group, label, sub].filter((x) => x !== undefined)])));

const whereOf = (group, label, sub) => `Menu → ${[group, label, sub].filter(Boolean).map((x) => `**${x}**`).join(' → ')}`;

// The letters on the round badge (top right): the same rule as the web app (components/ui.jsx initials()).
const TITLE = /^(mr|mrs|ms|miss|dr|prof|rev|sr|fr)\.?\s+/i;
function initialsOf(name = '') {
  const p = String(name).replace(TITLE, '').trim().split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}

// The reader's words, or plain words when the book is opened for another role.
function wordsFor(user, mine, roleLabel, schoolName) {
  if (!mine) return { name: 'your name', first: '', initials: 'your initials', role: roleLabel, school: 'your school' };
  const name = String(user.full_name || user.username || '').trim();
  return { name, first: name.replace(TITLE, '').split(/\s+/)[0] || '', initials: initialsOf(name) || 'your initials', role: roleLabel, school: schoolName || 'Head office' };
}
const fill = (s, w) => String(s ?? '').replace(/\{(name|first|initials|role|school)\}/g, (_, k) => w[k] || '');

// "My account", from the reader's own account. `f` = facts (help.js factsFor); null when the book is for another role.
function accountPart(f) {
  const me = !!f;
  const badge = '**{initials}**';
  const steps = [];
  const todo = [];
  if (me && !f.hasSignature) todo.push('You have not saved your signature yet. You need it to sign papers: see "Signature and PIN" in My account.');
  if (me && !f.hasPin) todo.push('You have not set your signing PIN yet. You need it to sign papers: see "Signature and PIN" in My account.');
  if (me && !f.phone) todo.push('Your phone number is not in your account yet: see "Phone and email" in My account.');
  steps.push(`Open your profile, two ways: (1) at the top right, click the round badge with your initials ${badge} → **My profile**; or (2) at the top of the menu, click your name **{name}** (with **{role}** under it). On a phone, press the ☰ button at the top left first to open the menu.`);
  steps.push(`Phone and email: **My profile** → **Contact** → **Edit** → change them → **Save**.${me ? ` Now: ${f.phone ? `phone **${f.phone}**` : 'no phone'}, ${f.email ? `email **${f.email}**` : 'no email'}.` : ''}`);
  steps.push(`Signature and PIN (to sign papers): **My profile** → **My signature and PIN** → under **1. Signature** press **Photo of my signature on paper** (sign on white paper, then choose the photo) or **Draw it here** → under **2. Signing PIN** type 4 to 6 digits (not 1234) → type **Your account password (to confirm)** → **Save**.${me ? ` Now: ${f.hasSignature ? 'signature saved' : '**no signature yet**'}, ${f.hasPin ? 'PIN set' : '**no PIN yet**'}.` : ''}`);
  if (!me || f.canBeAway) steps.push(`When you are out of the office${me ? '' : ' (Manager and Assistant Manager)'}: **My profile** → **Am I in the office?** → **I am away**. Money approval then goes to the next person. Back again: **I am back**.${me ? ` Now: ${f.away ? '**away**' : 'in the office'}.` : ''}`);
  if (!me || f.roles.length > 1) steps.push(`Several roles${me ? ` (you have ${f.roles.length}: ${f.roles.join(', ')})` : ''}: under your name in the menu, choose the role in **Working as**. The menu, the pages and this book follow the role chosen.`);
  if (!me || f.onPayroll) steps.push(`My payslips${me ? '' : ' (staff on the payroll)'}: **My profile** → **My payslips** → **Open** on the month. A month shows once the Accountant approves it.${me ? ` Now: ${f.payslips ? `${f.payslips} payslip${f.payslips === 1 ? '' : 's'}` : 'none approved yet'}.` : ''}`);
  steps.push(`Settings, two ways: ${badge} badge → **Settings**, or **Settings** at the bottom of the menu. On the left is a list of parts: **Appearance**, **Language**, **Notifications**, **Password & devices**, **Help** and **Danger zone**. Click one and only that part shows on the right (on a phone the list is a row of buttons at the top; slide it sideways to see them all). Settings opens on **Appearance**. Your name, photo, phone and signature are not in Settings: they are in **My profile**.`);
  steps.push('**Appearance**: **Theme** **Light**, **Dark** or **System**; **Text size** **Normal** or **Large**; **Movement** **Normal** or **Less movement** (stops pages and menus from sliding, good on slow phones).');
  steps.push(`Language, two ways: ${badge} badge → **Language** (its icon is a globe with two speech bubbles, one with **A**; on the right it says the language you use now), or **Settings** → **Language** (the same globe icon) → **English** or **Kiswahili**. Every page, menu, button and message changes at once, on all your devices. Paper forms (receipts, requisitions, vouchers, LPOs) keep the words of the printed forms. Before you sign in, the sign-in page has the same globe icon with **English** / **Kiswahili** at the top right.`);
  steps.push('**Notifications**: **Sound** **On** or **Off** (**Test** plays it); **Pop-ups on this device** → **Turn on** to see messages even when the app is in the background.');
  steps.push('Change your password: **Settings** → **Password & devices** → **Change password** → type the old one and the new one → **Save new password**. (Or **My profile** → **Account** → **Change password**.)');
  steps.push('Signed in on a phone or computer you do not use now: **Settings** → **Password & devices** → **Where you are signed in** → **Sign out** on that line.');
  steps.push('**Danger zone** (the last part in the list on the left, in red; it opens in a red frame; each button asks you first): **Sign out others** signs out all your other devices; **Put back** returns theme, text size, movement, language and sound to the start; **Sign out** leaves this device.');
  steps.push('Signing in: on the sign-in page choose **Phone**, **Email** or **Username**, type it and your password → **Sign in** (or press **User guide** on the sign-in page for step-by-step help before signing in). After 5 wrong passwords the page says **This account is locked for … more minutes**: wait that long, then type the right password (your password has not changed). If your phone number is on two accounts, the page asks you to choose **Username** instead.');
  steps.push('Forgot your password: on the sign-in page press **Forgot password?** → type your phone, email or username → **Send request**. The administrator gives you a temporary password in person; sign in with it and choose your own.');
  steps.push('Notifications: click **Notifications** in the menu (under **Home**), or the bell at the top right. Tabs: **Inbox**, **Unread**, **Needs you** and **Done**. Opening one marks only that one as read; **Mark all as read** is its own button. Work waiting for you has **Open to approve**, **Open to sign**, **Open to check**…: it opens the paper, and you approve it there.');
  steps.push(`Ask for something new or report a problem: **Toa maoni** at the bottom of the menu, or ${badge} badge → **Toa maoni** → write a **Title** and a **Description** → **Send**.`);
  steps.push(`This book: ${badge} badge → **My guide book**. Type in the search box (or press **/**) to find a step; **Contents** shows where you are. Press **Comment** under a part to write what is wrong or not clear (it is saved for the developers). **Download PDF** keeps it as a file; **Print** prints it.`);
  return { title: 'My account (everyone)', what: 'Your notifications, profile, signature and PIN, settings, password and this book.', todo, steps,
    tips: ['Never share your password or PIN. Nobody from the school will ask for it.'] };
}

// The book of `role` for `user`. `mine`: the reader's own role (their name and account are used). `facts`: their account.
// `pages`: the pages this reader can open now, when narrower than the role's (a teacher not on duty, a leader with no class).
function bookFor(role, user, { mine, schoolName, facts, pages } = {}) {
  const roleLabel = (mine && roleLabelFor(role, user.gender)) || ROLES[role].label;
  const w = wordsFor(user, mine, roleLabel, schoolName);
  const f = (s) => fill(s, w);
  const access = pages || ACCESS[role] || {};
  const r = GUIDE.roles[role] || { intro: '', daily: [] };
  const entry = (key, p, extra = {}) => ({ key, title: p.title, what: f(p.what), steps: p.steps.map(f), tips: (p.tips || []).map(f), ...extra });
  const seen = new Set();
  const groups = navFor(role).map(([, group, items]) => ({
    group: group || 'Start',
    pages: items.filter(([key]) => {
      if (seen.has(key) || !access[key] || !GUIDE.pages[key] || HIDE[key]?.includes(role)) return false;
      seen.add(key);
      return true;
    }).map(([key, , label, sub]) => entry(key, GUIDE.pages[key], { viewOnly: access[key] === 'v', where: whereOf(group, label, sub) })),
  })).filter((g) => g.pages.length);
  const acc = accountPart(mine ? facts || null : null);
  return {
    role, roleLabel, scope: ROLES[role].scope, mine: !!mine,
    reader: mine ? { name: w.name, first: w.first, initials: w.initials, school: w.school } : null,
    hello: mine && w.first ? `Hello ${w.first}. This book is yours: the work of the ${roleLabel}, step by step.` : `The work of the ${roleLabel}, step by step.`,
    intro: f(r.intro), daily: (r.daily || []).map(f), weekly: (r.weekly || []).map(f),
    todo: acc.todo.map(f),
    howTo: 'The menu is on the left. On a computer, the round arrow button at the top edge of the menu makes it small (icons only) or big again; put the pointer on the menu and the button shows **Funga menyu** / **Fungua menyu** (Close menu / Open menu). When the menu is small, put the pointer on an icon to see its name. On a phone, press the ☰ button at the top left to open it. "Menu → A → B" means: click A in the menu, then B under it (a group opens when you click its name).',
    groups,
    always: entry('always', acc, { where: `Top right: the round badge **${w.initials}**, or your name at the top of the menu` }),
  };
}

// Every part of a book a comment can be about: key → title.
function partsOf(book) {
  return new Map([['work', 'Your work'], ...book.groups.flatMap((g) => g.pages.map((p) => [p.key, p.title])), ['always', book.always.title]]);
}

module.exports = { NAV, MENU, HIDE, ORDER, ROLE_ORDER, navFor, bookFor, partsOf, initialsOf, fill };
