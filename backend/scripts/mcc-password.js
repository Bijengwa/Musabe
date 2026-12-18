// Sets the one Control Center (MCC) account in backend/.env. Run it yourself, in the backend folder:
//   node scripts/mcc-password.js
// It asks for a username and a password (the password is not shown while you type), then writes
// MCC_USERNAME, MCC_PASSWORD_HASH (bcrypt, never the password itself) and MCC_SECRET (once) into .env.
// Run it again to change the password: every open Control Center is signed out. Restart the API afterwards.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const bcrypt = require('bcryptjs');

const ENV = path.join(__dirname, '..', '.env');

function ask(question, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a); });
  });
}

function setVar(text, name, value) {
  const line = `${name}=${value}`;
  const re = new RegExp(`^${name}=.*$`, 'm');
  return re.test(text) ? text.replace(re, () => line) : `${text.replace(/\s*$/, '')}\n${line}\n`;
}

(async () => {
  const username = (await ask('Control Center username: ')).trim();
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) { console.error('Username: 3 to 40 letters, numbers, dot, dash or underscore.'); process.exit(1); }
  const password = await ask('Password (at least 12 characters): ', true);
  if (password.length < 12 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) { console.error('Password: at least 12 characters, with letters and numbers.'); process.exit(1); }
  if (password.toLowerCase().includes(username.toLowerCase()) || /musabe|admin|password/i.test(password)) { console.error('Password must not contain the username, "musabe", "admin" or "password".'); process.exit(1); }
  const again = await ask('Password again: ', true);
  if (again !== password) { console.error('The two passwords are not the same. Nothing changed.'); process.exit(1); }
  let text = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
  if (!/^# Musabe Control Center/m.test(text)) text = `${text.replace(/\s*$/, '')}\n\n# Musabe Control Center (developer console). Set by scripts/mcc-password.js\n`;
  text = setVar(text, 'MCC_USERNAME', username);
  text = setVar(text, 'MCC_PASSWORD_HASH', `'${await bcrypt.hash(password, 12)}'`);
  if (!/^MCC_SECRET=.{32,}$/m.test(text)) text = setVar(text, 'MCC_SECRET', crypto.randomBytes(48).toString('base64url'));
  fs.writeFileSync(ENV, text);
  console.log('Saved in backend/.env. Restart the API, then sign in at the Control Center.');
})();
