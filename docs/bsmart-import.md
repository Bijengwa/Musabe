# B-SMART import

Musabe English Medium keeps fee history in B-SMART. That export does not match Musabe's tables, so the import is a mapping, not a copy.

Open **Students → B-SMART import** (School Admin of the school, or Super Admin with a school chosen at the top).

1. Optional: **Show them** under practice students, tick the fake test names, and remove them. They are marked as left school (Musabe does not delete a student row). A student is listed only when they have no receipt, no fee payment and no exam mark. Read the names. A real child who has never paid is on that list too.
2. Choose the Excel (`.xlsx`) or CSV file and press **Check file**. Nothing is saved.
3. Read the preview (new or update, class found or not, guardians, payments). Press **Import**.

Students already in Musabe are updated (class, names, sex, guardians). They are not deleted when they are missing from the file.

## Expected columns

The header row is the first row that contains an admission number or a student name. Extra columns are ignored. You can send extra aliases as `?map=` JSON, for example `{"admissionNo":["reg number"]}` on the preview and import requests. Built-in names:

| Musabe field | Accepted headers |
|---|---|
| Admission number | admission no, admission number, adm no, reg no, registration no, student id |
| First / middle / last name | first name, middle name, last name, surname |
| Full name (used when the three name columns are empty) | full name, student name, name, jina |
| Sex | sex, gender (M/F, male/female, boy/girl) |
| Class | class, class name, darasa, form, standard |
| Stream | stream, section |
| Day or boarding | residence, day/boarding, boarding |
| Guardian | guardian, guardian name, parent name, parent |
| Guardian phone | guardian phone, parent phone, phone, mobile |
| Relationship | relationship, relation (father, mother, guardian, …) |
| Amount paid | amount, amount paid, paid, fee paid |
| Payment date | payment date, paid on, date (YYYY-MM-DD or DD/MM/YYYY) |
| Method | payment method, method (cash, bank, CRDB, mobile, M-Pesa) |
| Reference | reference, receipt no, slip, transaction |
| Fee year | fee year, year |
| Fee name | fee name, fee, description |

The class must already exist in Musabe (short name or full name). A row with no class, no sex or no admission number is skipped and listed.

Each payment is saved as a confirmed fee payment with the note "Imported from B-SMART". It does not wait for this year's fee structure. The same bank or mobile reference cannot be used twice in one school.

One row can be one student. Several rows with the same admission number add more guardians and more payments.

## CRDB control numbers

The folder `docs/crdb control numbers/musabe primary` is not in this repository. The control-number screen already stores a school's lipa numbers and prints the 12-digit control number. When that CRDB export is available it can be checked against the lipa numbers, not against this importer.
