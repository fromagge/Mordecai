# bill-split

Split a restaurant bill between people. You (or a model) only read the receipt into items and who had what; the script does the math and checks it against the printed total.

## Setup

Write the files from `get_tool` into `~/.cache/toolbox/bill-split/`. Needs only Python 3.

## Run

```sh
python3 ~/.cache/toolbox/bill-split/bill_split.py bill.json   # or - for stdin
```

## Input

```json
{
  "items": [
    {"name": "Burger", "price": 32000, "who": ["Ana"]},
    {"name": "Nachos", "price": 28000, "who": ["Ana", "Luis"]},
    {"name": "Beer", "price": 12000, "qty": 2, "who": ["Luis"]}
  ],
  "remove": ["Beer"],
  "tip": 0.10,
  "total": 66000
}
```

- Shared items split evenly among `who`.
- `remove` drops items that never arrived.
- `tip` is a fraction of the subtotal (default 0.10, the usual local tipping custom); use `tip_amount` for a fixed amount, or `"tip": 0` for none.
- The tip is shared in proportion to each person's subtotal.
- `total` is optional; it prints "matches the bill" or the mismatch.

## Output

A table per person (subtotal, tip, total) and a TOTAL row.
