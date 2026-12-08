// What the help chat knows: HOW each page is used. Only the pages a role can open are given to the AI for that role,
// so a store-keeper's help never talks about fees, receipts or students. No data from the database is ever given to it.
// Since 2026-12-08 the notes are made from the guide book (src/help/guide.js): change the words there.
const { pages, ALWAYS } = require('./guide');

const note = (p) => [`${p.title}: ${p.what}`, ...p.steps, ...(p.tips || [])].join(' ');

module.exports = {
  ...Object.fromEntries(Object.entries(pages).map(([k, p]) => [k, note(p)])),
  _always: note(ALWAYS),
};
