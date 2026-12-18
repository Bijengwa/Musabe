// Sidebar items. Which ones a person sees comes from the server (/api/auth/me -> pages).
// "ready: false" pages show a "coming in a later step" screen for now.
// The menu, in groups (2026-12-08: regrouped by the work people do; each role sees its own main work first).
export const NAV = [
  { id: 'home', group: '', items: [
    { key: 'home', label: 'Home', icon: 'home', path: '/', ready: true },
    // Every role (2026-12-17): what needs you and what happened in your work. Its own page, apart from the Activity log.
    { key: 'notifications', label: 'Notifications', icon: 'bell', path: '/notifications', ready: true, always: true },
  ] },
  { id: 'teaching', group: 'Teaching & exams', items: [
    { key: 'teaching', label: 'My teaching', icon: 'pen', path: '/teaching', ready: true },
    { key: 'marks', label: 'Exam sets & marks', icon: 'pen', path: '/marks', ready: true },
    { key: 'academics', label: 'Timetables, subjects & reports', icon: 'grid', path: '/academics', ready: true },
    { key: 'bank', label: 'Question bank', icon: 'book', path: '/bank', ready: true },
    { key: 'holiday', label: 'Holiday packages', icon: 'book', path: '/holiday', ready: true },
  ] },
  { id: 'progress', group: 'Progress', items: [
    { key: 'pupils', label: 'Pupil progress', icon: 'trend', path: '/pupils', ready: true },
    { key: 'classes', label: 'Class progress', icon: 'grid', path: '/classes', ready: true },
    { key: 'watch', label: 'Students to watch', icon: 'flag', path: '/watch', ready: true },
    { key: 'support', label: 'Support plans', icon: 'heart', path: '/support', ready: true },
    { key: 'acadprogress', label: 'Teachers & syllabus', icon: 'list', path: '/academic-progress', ready: true },
    { key: 'year', label: 'Year progress', icon: 'trend', path: '/year', ready: true },
  ] },
  { id: 'students', group: 'Students', items: [
    { key: 'students', label: 'Students', icon: 'users', path: '/students', ready: true },
    { key: 'student-add', perm: 'students', level: 'f', sub: true, label: 'Add student', icon: 'plus', path: '/students/new' },
    { key: 'student-upload', perm: 'students', level: 'f', sub: true, label: 'Upload class list', icon: 'upload', path: '/students/upload' },
    { key: 'student-bulk', perm: 'students', level: 'f', sub: true, label: 'Edit many', icon: 'edit', path: '/students/bulk' },
    { key: 'student-move', perm: 'students', level: 'f', sub: true, label: 'Move / promote', icon: 'swap', path: '/students/move' },
    { key: 'student-classes', perm: 'students', editPerm: 'classlist', sub: true, label: 'Classes', icon: 'grid', path: '/students/classes' },
    { key: 'student-parents', perm: 'students', sub: true, label: "Parents' app requests", icon: 'users', path: '/students/parents' },
    { key: 'messages', label: 'Messages to parents', icon: 'chat', path: '/messages', ready: true },
    { key: 'interviews', label: 'Admission interviews', icon: 'pen', path: '/interviews', ready: true },
  ] },
  { id: 'school', group: 'School life', items: [
    { key: 'schoolyear', label: 'School year & calendar', icon: 'file', path: '/school-year', ready: true },
    { key: 'acyear', label: 'Academic year', icon: 'grid', path: '/academic-year', ready: true },
    { key: 'promotion', label: 'Promotion', icon: 'check', path: '/promotion', ready: true },
    { key: 'rollcall', label: 'Roll call', icon: 'check', path: '/rollcall', ready: true },
    { key: 'duty', label: 'Teacher on Duty', icon: 'shield', path: '/duty', ready: true },
    { key: 'discipline', label: 'Discipline office', icon: 'flag', path: '/discipline', ready: true },
    { key: 'prefects', label: 'Prefects', icon: 'users', path: '/prefects', ready: true },
  ] },
  { id: 'money', group: 'Fees & money', items: [
    { key: 'fees', label: 'Fees', icon: 'receipt', path: '/fees', ready: true },
    { key: 'payments', label: 'Payment requests', icon: 'check', path: '/payments', ready: true },
    { key: 'requisitions', label: 'Payment requisitions', icon: 'file', path: '/requisitions', ready: true },
    { key: 'cashbook', label: 'Cash book', icon: 'book', path: '/cashbook', ready: true },
    { key: 'payroll', label: 'Payroll', icon: 'users', path: '/payroll', ready: true },
    { key: 'intaudit', label: 'Internal audit', icon: 'receipt', path: '/intaudit', ready: true },
  ] },
  { id: 'sales', group: 'Library & sales', items: [
    { key: 'salesdash', label: 'Sales dashboard', icon: 'trend', path: '/sales-dashboard', ready: true },
    { key: 'sell', label: 'Sell', icon: 'cart', path: '/sell', ready: true },
    { key: 'bills', label: 'Control numbers', icon: 'key', path: '/control-numbers', ready: true },
    { key: 'receipts', label: 'Receipts', icon: 'receipt', path: '/receipts', ready: true },
    { key: 'money', label: 'Daily money', icon: 'check', path: '/money', ready: true },
    { key: 'give', label: 'Give items', icon: 'hand', path: '/give', ready: true },
    { key: 'incoming', label: 'Incoming stock', icon: 'down', path: '/incoming', ready: true },
    { key: 'stockin', label: 'Send stock', icon: 'up', path: '/stock-in', ready: true },
    { key: 'requests', label: 'Stock requests', icon: 'inbox', path: '/requests', ready: true },
    { key: 'stock', label: 'Stock levels', icon: 'box', path: '/stock', ready: true },
    { key: 'damage', label: 'Damaged / lost', icon: 'alert', path: '/damage', ready: true },
    { key: 'items', label: 'Items & prices', icon: 'tag', path: '/items', ready: true, hideFor: ['storekeeper'] },
  ] },
  { id: 'store', group: 'Store & barcodes', items: [
    { key: 'books', label: 'Store books', icon: 'book', path: '/store-books', ready: true },
    { key: 'orders', label: 'Order Book', icon: 'inbox', path: '/orders', ready: true },
    { key: 'notes', label: 'Issue Notes', icon: 'hand', path: '/notes', ready: true },
    { key: 'grn', label: 'GRN', icon: 'receipt', path: '/grn', ready: true },
    { key: 'issue', label: 'Scan out / return', icon: 'scan', path: '/issue', ready: true },
    { key: 'labels', label: 'QR labels & ID cards', icon: 'tag', path: '/labels', ready: true },
    { key: 'purchases', label: 'Purchases & orders', icon: 'cart', path: '/purchases', ready: true },
    { key: 'useitems', label: 'Items to issue', icon: 'box', path: '/store', ready: true },
    { key: 'counts', label: 'Weekly check', icon: 'check', path: '/counts', ready: true },
  ] },
  { id: 'buying', group: 'Suppliers & vehicles', items: [
    { key: 'suppliers', label: 'Suppliers & debts', icon: 'building', path: '/suppliers', ready: true },
    { key: 'lpo', label: 'LPO', icon: 'file', path: '/lpo', ready: true },
    { key: 'contracts', label: 'Work agreements', icon: 'pen', path: '/contracts', ready: true },
    { key: 'vehicles', label: 'Vehicles', icon: 'key', path: '/vehicles', ready: true },
  ] },
  { id: 'system', group: 'Staff & system', items: [
    { key: 'schools', label: 'Schools', icon: 'building', path: '/schools', ready: true },
    { key: 'staff', label: 'Staff accounts', icon: 'key', path: '/staff', ready: true },
    { key: 'reports', label: 'Reports', icon: 'file', path: '/reports', ready: true },
    // The full record of everything done (who, what, when). Not notifications: those have their own page (2026-12-17).
    { key: 'audit', label: 'Activity log', icon: 'list', path: '/audit', ready: true },
    { key: 'feedback', label: 'Suggestions', icon: 'chat', path: '/feedback', ready: true },
  ] },
];

// Which groups come first for a role. Groups not named follow in the order above.
const ORDER = {
  school: ['teaching', 'progress', 'students', 'school'],
  leaders: ['progress', 'money', 'students', 'school'],
  money: ['money', 'sales', 'students'],
  stores: ['store', 'sales', 'buying'],
  office: ['students', 'money', 'sales'],
  admin: ['system', 'students', 'progress'],
};
const ROLE_ORDER = {
  teacher: 'school', acad: 'school', disc: 'school', second: 'school', patron: 'school',
  head: 'leaders', director: 'leaders', adirector: 'leaders', manager: 'leaders',
  fm: 'money', afm: 'money', acc: 'money', aacc: 'money', bursar: 'money', cashier: 'money',
  storekeeper: 'stores', sstore: 'stores', librarian: 'stores', amanager: 'stores',
  sadmin: 'office', secretary: 'office', mapokezi: 'office',
  super: 'admin', hr: 'admin',
};
export const navFor = (role) => {
  const first = ['home', ...(ORDER[ROLE_ORDER[role]] || [])];
  const at = (g) => { const i = first.indexOf(g.id); return i < 0 ? first.length + NAV.indexOf(g) : i; };
  return [...NAV].sort((a, b) => at(a) - at(b));
};

export const ALL_PAGES = NAV.flatMap((g) => g.items);

// Can this person see a sidebar item? (me.pages comes from the server)
export const navAccess = (pages, i, role) => {
  if (i.hideFor?.includes(role)) return null;
  if (i.always) return 'f';
  const a = pages[i.perm || i.key];
  if (a && i.editPerm) return pages[i.editPerm] === 'f' ? 'f' : 'v';   // e.g. Classes: everyone looks, only the Academic Master changes them
  return a && (i.level !== 'f' || a === 'f') ? a : null;
};

// Pages every signed-in person has, whatever their role. Reached from the name card and the top-right menu.
export const MY_PAGES = [
  { key: 'profile', label: 'My profile', icon: 'user', path: '/profile' },
  { key: 'mysettings', label: 'Settings', icon: 'gear', path: '/settings' },
  { key: 'guide', label: 'My guide book', icon: 'book', path: '/guide' },
];

export const ADMIN_ROLES = ['super', 'director', 'adirector', 'manager', 'amanager', 'fm', 'afm', 'acc', 'aacc', 'storekeeper', 'cashier', 'mapokezi', 'secretary', 'hr'];
// The post name follows the person: "Head Master" for a man, "Head Mistress" for a woman (gender m / f).
export const roleLabelFor = (role, gender) => {
  const l = ROLE_LABELS[role];
  if (!l || !gender) return l;
  return l.replace('Master / Mistress', gender === 'f' ? 'Mistress' : 'Master').replace('Patron / Matron', gender === 'f' ? 'Matron' : 'Patron');
};

export const ROLE_LABELS = {
  patron: 'Patron / Matron',
  super: 'Super Admin', director: 'Director', adirector: 'Assistant Director', manager: 'Manager', amanager: 'Assistant Manager',
  fm: 'Finance Manager', afm: 'Assistant Finance Manager', acc: 'Accountant', aacc: 'Assistant Accountant', storekeeper: 'Store-keeper',
  cashier: 'Cashier', mapokezi: 'Mapokezi (reception)', secretary: 'Academic Secretary',
  sadmin: 'School Admin', head: 'Head Master / Mistress', second: 'Second Master / Mistress', acad: 'Academic Master / Mistress', disc: 'Discipline Master / Mistress', hr: 'HR (Human Resources)', teacher: 'Subject Teacher',
  bursar: 'Bursar', librarian: 'Librarian', sstore: 'School Store-keeper',
};
