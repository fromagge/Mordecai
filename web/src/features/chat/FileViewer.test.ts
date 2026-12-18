import { describe, expect, it } from "vitest";
import { parseCsv, viewable } from "./FileViewer";

describe("quick file viewer", () => {
  it("parses quoted cells, escaped quotes and embedded newlines", () => {
    expect(parseCsv('sku,name,qty\r\nA-1,"Desk, oak",3\nB-2,"Say ""hi""\nthere",10\n')).toEqual([
      ["sku", "name", "qty"],
      ["A-1", "Desk, oak", "3"],
      ["B-2", 'Say "hi"\nthere', "10"],
    ]);
  });
  it("detects semicolon and tab separated files", () => {
    expect(parseCsv("a;b;c\n1;2;3")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
  it("only offers the viewer for CSV and PDF", () => {
    expect(viewable("report.PDF")).toBe("pdf");
    expect(viewable("inventory.csv")).toBe("csv");
    expect(viewable("data", "text/csv")).toBe("csv");
    expect(viewable("notes.xlsx")).toBeUndefined();
  });
});
