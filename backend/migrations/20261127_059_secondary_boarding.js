// 059 (2026-11-27): Boys and Girls are boarding schools. Every secondary student is a boarder, there are no day scholars.
// A database trigger sets it, so every way of adding or changing a student (form, Excel, B-SMART) ends as "Boarding".
// Primary keeps the parent's choice of day or boarding.
exports.up = async (knex) => {
  await knex.raw(`
    CREATE OR REPLACE FUNCTION students_secondary_boarding() RETURNS trigger AS $$
    BEGIN
      IF NEW.school_id IN (SELECT id FROM schools WHERE code IN ('boys', 'girls')) THEN NEW.residence := 'boarding'; END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql`);
  await knex.raw('DROP TRIGGER IF EXISTS students_secondary_boarding ON students');
  await knex.raw('CREATE TRIGGER students_secondary_boarding BEFORE INSERT OR UPDATE ON students FOR EACH ROW EXECUTE FUNCTION students_secondary_boarding()');
  await knex.raw(`UPDATE students SET residence = 'boarding' WHERE residence IS DISTINCT FROM 'boarding' AND school_id IN (SELECT id FROM schools WHERE code IN ('boys', 'girls'))`);
};
exports.down = async (knex) => {
  await knex.raw('DROP TRIGGER IF EXISTS students_secondary_boarding ON students');
  await knex.raw('DROP FUNCTION IF EXISTS students_secondary_boarding()');
};
