#!/usr/bin/env python3
"""bill-split: split a restaurant bill per person from a JSON list of items.

Input JSON (file path or - for stdin):
{
  "items": [{"name": "Burger", "price": 32000, "who": ["Ana"]},
            {"name": "Nachos", "price": 28000, "who": ["Ana", "Luis"]},
            {"name": "Beer", "price": 12000, "qty": 2, "who": ["Luis"]}],
  "remove": ["Beer"],          # optional: items that never arrived
  "tip": 0.10,                 # optional: fraction of subtotal (default 0.10); or "tip_amount"
  "total": 85800               # optional: printed total to check against
}
Shared items split evenly among "who". Tip is shared in proportion to each person's subtotal.
"""
import json
import sys

def main():
    src = sys.argv[1] if len(sys.argv) > 1 else "-"
    data = json.load(sys.stdin if src == "-" else open(src))
    removed = set(data.get("remove", []))
    per, subtotal = {}, 0.0
    for it in data["items"]:
        if it["name"] in removed:
            continue
        amount = float(it["price"]) * float(it.get("qty", 1))
        who = it.get("who") or ["(unassigned)"]
        for person in who:
            per[person] = per.get(person, 0.0) + amount / len(who)
        subtotal += amount
    tip = float(data["tip_amount"]) if "tip_amount" in data else subtotal * float(data.get("tip", 0.10))
    total = subtotal + tip
    width = max(len(p) for p in per) if per else 4
    print(f"{'person':<{width}}  subtotal        tip      total")
    for person, sub in sorted(per.items(), key=lambda kv: -kv[1]):
        share = tip * sub / subtotal if subtotal else 0
        print(f"{person:<{width}}  {sub:>10,.0f} {share:>10,.0f} {sub + share:>10,.0f}")
    print(f"{'TOTAL':<{width}}  {subtotal:>10,.0f} {tip:>10,.0f} {total:>10,.0f}")
    if removed:
        print("removed:", ", ".join(sorted(removed)))
    if "total" in data:
        diff = total - float(data["total"])
        print("matches the bill" if abs(diff) < 1 else f"MISMATCH: computed {total:,.0f} vs bill {float(data['total']):,.0f} ({diff:+,.0f})")

if __name__ == "__main__":
    main()
