// WhatsApp links (2026-12-08). The schools have no WhatsApp Business number, so nothing is sent by the server:
// a wa.me link opens WhatsApp on the phone or computer of the person who clicks it, with the text ready.
// - chatLink(phone, text): a chat with one parent.
// - shareLink(text): WhatsApp asks where to send it (a group or a person).

// A Tanzanian phone as WhatsApp wants it: 255 and 9 digits. Returns null when it is not a phone number.
function intl(phone) {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^0[67]\d{8}$/.test(d)) d = `255${d.slice(1)}`;
  else if (/^[67]\d{8}$/.test(d)) d = `255${d}`;
  return /^\d{11,15}$/.test(d) ? d : null;
}

const chatLink = (phone, text) => { const p = intl(phone); return p ? `https://wa.me/${p}?text=${encodeURIComponent(text)}` : null; };
const shareLink = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;

module.exports = { intl, chatLink, shareLink };
