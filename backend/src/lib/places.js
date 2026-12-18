// School places. The item category decides the place.
// - Library: books and exercise books (the Librarian). Not food.
// - School store: uniforms (things students buy), stationery, school-use books' companions, cleaning, laboratory, equipment (the School Store-keeper).
// - Main store: food. The administration store-keeper issues it to a place such as the kitchen. It is not a school GRN place.
const LIBRARY_CATEGORIES = ['book', 'exercise_book'];
const FOOD_CATEGORY = 'food';
const PLACES = {
  library: { label: 'Library', code: 'LIB', keeper: 'librarian' },
  school_store: { label: 'School store', code: 'ST', keeper: 'sstore' },
};
const placeOf = (category) => (category === FOOD_CATEGORY ? 'main' : LIBRARY_CATEGORIES.includes(category) ? 'library' : 'school_store');
const categoriesOf = (place) => (place === 'library' ? LIBRARY_CATEGORIES : place === 'main' ? [FOOD_CATEGORY] : ['uniform', 'stationery', 'laboratory', 'cleaning', 'equipment', 'other']);

// Which places a person works in (only the keepers; everybody else sees both).
function placesOfRole(role, roles = [role]) {
  const mine = [];
  if (roles.includes('librarian')) mine.push('library');
  if (roles.includes('sstore')) mine.push('school_store');
  return mine;
}

// Paper numbers per school and place: BS/ST/ISN.0001, BS/LIB/GRN.0003.
const placeNo = (prefix, place, kind, seq) => `${prefix}/${PLACES[place].code}/${kind}.${String(seq).padStart(4, '0')}`;

// Next number in a series: one transaction at a time per school + place + paper kind.
async function nextSeq(trx, table, schoolId, place) {
  await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`${table}:${schoolId}:${place}`]);
  const [{ n }] = await trx(table).where({ school_id: schoolId, place }).max('seq as n');
  return (Number(n) || 0) + 1;
}

// When a delivery has been fully confirmed, each place that received lines gets its GRN (Goods Received Note).
// The receiving place writes it; the Bursar checks it; the Head Master approves it.
async function makeGrns(trx, delivery, school, by) {
  const lines = await trx('delivery_lines as l').join('items as i', 'i.id', 'l.item_id').where('l.delivery_id', delivery.id)
    .select('l.id', 'l.item_id', 'l.item_name', 'l.qty', 'l.received_qty', 'l.note', 'i.category', 'i.unit');
  const byPlace = {};
  for (const l of lines) (byPlace[placeOf(l.category)] ||= []).push(l);
  const made = [];
  for (const [place, ls] of Object.entries(byPlace)) {
    if (place === 'main' || !PLACES[place]) continue; // food stays in the main store; it has no school GRN
    if (await trx('grns').where({ delivery_id: delivery.id, place }).first()) continue;
    const seq = await nextSeq(trx, 'grns', delivery.school_id, place);
    const number = placeNo(school.receipt_prefix, place, 'GRN', seq);
    const [{ id }] = await trx('grns').insert({ school_id: delivery.school_id, place, seq, number, delivery_id: delivery.id, delivery_number: delivery.number, prepared_by: by }).returning('id');
    await trx('grn_lines').insert(ls.map((l) => ({ grn_id: id, item_id: l.item_id, item_name: l.item_name, unit: l.unit, sent_qty: l.qty, received_qty: l.received_qty ?? 0, note: l.note })));
    made.push({ id, number, place });
  }
  return made;
}

module.exports = { PLACES, LIBRARY_CATEGORIES, FOOD_CATEGORY, placeOf, categoriesOf, placesOfRole, placeNo, nextSeq, makeGrns };
