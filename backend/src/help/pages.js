// What the help chat knows: HOW each page is used. The words live in book.js (My guide book).
// Only the pages a role can open are given to the AI, so a store-keeper's help never talks about selling.
// No data from the database is ever given to it.
module.exports = require('./book').NOTES;
