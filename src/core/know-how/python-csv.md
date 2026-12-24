Read and write CSV files in Python
Rules that are often broken:
- Use the csv module. Splitting lines at commas breaks on `"Smith, John"` and on line breaks inside a cell.
- Open with `newline=""` (else Windows writes empty lines between rows) and `encoding="utf-8-sig"` for reading (files saved by Excel start with a hidden mark that otherwise sticks to the first column's name).
- Every value read is text, also numbers: "10" + "5" is "105". Turn them into numbers, and expect empty cells.
- Files from Germany and other countries often use ";" between cells and "," in numbers. Look at the first lines before you decide.
- For large files go row by row instead of reading everything into a list.

```python
import csv


def read_rows(path, delimiter=None):
    """All rows as dictionaries, keyed by the first line. delimiter=None: found out from the first line."""
    with open(path, newline="", encoding="utf-8-sig") as f:
        if delimiter is None:
            first = f.readline()
            f.seek(0)
            delimiter = max(",;\t|", key=first.count)
        return [{(k or "").strip(): (v or "").strip() if isinstance(v, str) else v for k, v in row.items()} for row in csv.DictReader(f, delimiter=delimiter)]


def number(text, decimal=".", default=None):
    """ "1,234.50" as 1234.5. With decimal="," the text "1.234,50" as 1234.5. An empty or odd cell gives default."""
    cleaned = str(text or "").strip().replace(" ", "")
    cleaned = cleaned.replace(".", "").replace(",", ".") if decimal == "," else cleaned.replace(",", "")
    try:
        return float(cleaned)
    except ValueError:
        return default


def write_rows(path, rows, columns):
    """rows: dictionaries. columns: the names for the first line, in order."""
    with open(path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)
```

Using it:

```python
rows = read_rows("sales.csv")
total = sum(number(r["amount"], default=0) for r in rows)
by_city = {}
for r in rows:
    by_city[r["city"]] = by_city.get(r["city"], 0) + number(r["amount"], default=0)
write_rows("by_city.csv", [{"city": c, "amount": f"{a:.2f}"} for c, a in sorted(by_city.items())], ["city", "amount"])
```

To check it: print the first two rows and the number of rows, and compare them with the file.
