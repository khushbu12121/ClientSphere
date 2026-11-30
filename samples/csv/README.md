# Sample CSV files (100% synthetic data)

| File | Purpose | Expected result (default mapping) |
|---|---|---|
| `leads-valid.csv` | Happy path: messy-but-valid formatting (spaces, case, national phone numbers, URLs) | 4 valid, 0 invalid |
| `leads-mixed.csv` | Every failure type in one file | see table below |

`leads-mixed.csv` rows (row 1 = first data row):

| Row | What is wrong | Status |
|---|---|---|
| 1 | nothing | VALID |
| 2 | same email as row 1 (different case) | DUPLICATE (blocking, email) |
| 3 | missing first name | INVALID |
| 4 | bad email, no phone | INVALID |
| 5 | phone only, UAE number | VALID |
| 6 | email already exists in CRM (seed contact Priya Sharma) | DUPLICATE (blocking, existing) |
| 7 | phone too short + employees not a number | INVALID |
| 8 | name+company very similar to existing lead "Arjun Mehta / BlueSky Retail" | VALID with fuzzy duplicate warning (non-blocking) |
| 9 | first name starts with `=` (CSV/formula injection attempt) | VALID with warning; stored as plain text |
