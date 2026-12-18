# B-SMART (CRDB) import

B-SMART is the fee system the primary school already uses. Musabe does not replace its control numbers. The Bursar uploads B-SMART's own Excel reports. A second person (Accountant, Assistant Accountant, Manager or Director) approves them. Nothing is written into bills or students until that approval.

The screen is **Fees → B-SMART (CRDB)**. The School Admin can look, not upload or approve.

## The three reports

The header row is found by its column names. These are the names B-SMART writes:

| Report | How it is recognised | Columns used |
|---|---|---|
| Student details | `Admission No.` and `Student Name`, plus `Parent Mobile` and `Gender` | Admission No., Student Name, Class, Stream / Combination, Academic Year, Parent, Parent Mobile, Gender, Admission Date, PREM No. |
| Fee details | `Reference No.` and `Fee Amount` | Reference No. (the control number), Admission No., Student Name, Class, Fee Amount, date the number was made |
| Payments | `Reference No.` and `Paid Amount` | Reference No., Admission No., Paid Amount, receipt number, date, channel, payer, term |

Fee details and payments do not contain the academic year. The Bursar chooses it on the upload (for example `2026-2027`). Student details carry the year on each row.

Uploading shows the count, the row mistakes, and the admission numbers that do not match a student here. That is the check before approval. Discard throws the upload away. Approve writes it.

For a student-details file, **Compare** shows who is the same, who differs, who is only in B-SMART, and who is only in Musabe. The class in B-SMART is often next year's class, so the same class or the next class here counts as correct.

## Practice students

Before the real list is loaded, the School Admin (or Super Admin) can open **Practice students** on the same tab. It lists active students with no receipt, no fee payment, no exam mark and no B-SMART row. Ticked names are marked **left**. They are not deleted, so any later history can still point at them. A real child who has never paid appears in that list too. Read the names.

Real student files and bank statements stay off this public repository.
