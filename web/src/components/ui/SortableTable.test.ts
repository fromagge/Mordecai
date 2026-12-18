import { describe, expect, it } from "vitest";
import { cellNumber, compareCells, groupableColumns } from "./SortableTable";

describe("SortableTable keys", () => {
  it("reads the first number with units and commas", () => {
    expect(cellNumber("3.5M")).toBe(3_500_000);
    expect(cellNumber("~$2,000-2,500 abroad")).toBe(2000);
    expect(cellNumber("~45 t/s")).toBe(45);
    expect(cellNumber("24GB")).toBe(24);
    expect(cellNumber("can't fit")).toBeNull();
    expect(cellNumber("Arc Pro B50")).toBeNull();
  });
  it("sorts numbers numerically and keeps text-only cells last both ways", () => {
    const cells = ["~45 t/s", "can't fit", "~22 t/s", "~70 t/s"];
    expect([...cells].sort((a, b) => compareCells(a, b, 1))).toEqual([
      "~22 t/s",
      "~45 t/s",
      "~70 t/s",
      "can't fit",
    ]);
    expect([...cells].sort((a, b) => compareCells(a, b, -1))).toEqual([
      "~70 t/s",
      "~45 t/s",
      "~22 t/s",
      "can't fit",
    ]);
    expect(compareCells("Arc Pro B60", "Arc Pro B50")).toBeGreaterThan(0);
  });
  it("offers only columns whose values repeat enough to group", () => {
    const keys = [
      ["RTX 3090", "NVIDIA", "24GB", "~45 t/s"],
      ["RTX 4060 Ti", "NVIDIA", "16GB", "can't fit"],
      ["Arc Pro B50", "Intel", "16GB", "can't fit"],
      ["Arc Pro B60", "Intel", "24GB", "~22 t/s"],
      ["RX 7900 XTX", "AMD", "24GB", "~38 t/s"],
    ];
    expect(groupableColumns(keys, 4)).toEqual([1, 2]);
    expect(
      groupableColumns(
        [
          ["a", "x"],
          ["b", "x"],
        ],
        2,
      ),
    ).toEqual([]);
  });
});
