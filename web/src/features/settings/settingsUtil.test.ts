import { describe, expect, it } from "vitest";
import { joinCommand, mergeSkills, skillsBySpread, splitCommand } from "./settingsUtil";

describe("command line", () => {
  it("splits on spaces and keeps quoted arguments together", () => {
    expect(splitCommand(`/opt/stt.sh --lang "en us" {file}`)).toEqual([
      "/opt/stt.sh",
      "--lang",
      "en us",
      "{file}",
    ]);
    expect(splitCommand("   ")).toEqual([]);
  });
  it("joins a missing command to empty text", () => {
    expect(joinCommand(null)).toBe("");
  });
  it("round-trips through joinCommand", () => {
    const cmd = ["stt", "a b", "{file}"];
    expect(splitCommand(joinCommand(cmd))).toEqual(cmd);
  });
});

describe("mergeSkills", () => {
  const nodes = [
    { id: "a", hostname: "alpha", skills: [{ name: "pdf", description: "PDFs", source: "user" }] },
    {
      id: "b",
      hostname: "beta",
      skills: [
        { name: "pdf", description: "", source: "docs" },
        { name: "gsap", description: "Animate", source: "user" },
      ],
    },
    { id: "c", hostname: "old node" },
  ];
  it("merges by name across nodes and marks Jeff routes", () => {
    const merged = mergeSkills(nodes, ["pdf"], []);
    expect(merged.map((skill) => skill.name)).toEqual(["gsap", "pdf"]);
    const pdf = merged[1];
    expect(pdf.nodes).toEqual(["alpha", "beta"]);
    expect(pdf.sources).toEqual(["user", "docs"]);
    expect(pdf.detail).toBe("PDFs");
    expect(pdf.jeff).toBe(true);
    expect(merged[0].jeff).toBe(false);
  });
  it("keeps disabled skills no node reports, so they can be switched back on", () => {
    const merged = mergeSkills(nodes, [], ["gone"]);
    expect(merged.find((skill) => skill.name === "gone")?.installed).toBe(false);
  });
});

describe("skillsBySpread", () => {
  it("lists each skill once, grouped by the nodes that have it", () => {
    const spread = skillsBySpread(
      [
        {
          id: "a",
          hostname: "alpha",
          skills: [
            { name: "pdf", description: "", source: "repo" },
            { name: "tdd", description: "", source: "repo" },
          ],
        },
        { id: "b", hostname: "beta", skills: [{ name: "pdf", description: "", source: "repo" }] },
        { id: "c", hostname: "gamma", skills: [] },
      ],
      ["pdf"],
    );
    expect(spread.map((set) => [set.everywhere, set.nodes.map((node) => node.label)])).toEqual([
      [true, ["alpha", "beta"]],
      [false, ["alpha"]],
    ]);
    expect(spread[0].skills[0]).toMatchObject({ name: "pdf", jeff: true });
    expect(spread[1].skills.map((skill) => skill.name)).toEqual(["tdd"]);
  });

  it("lists a card's skills flat, A to Z, and filters them", () => {
    const nodes = [
      {
        id: "a",
        hostname: "alpha",
        skills: [
          { name: "zeta", description: "", source: "repo" },
          { name: "beta", description: "Tests first", source: "plugin" },
          { name: "alpha", description: "", source: "unmanaged" },
        ],
      },
    ];
    const [all] = skillsBySpread(nodes, []);
    expect(all.skills.map((skill) => skill.name)).toEqual(["alpha", "beta", "zeta"]);
    const [some] = skillsBySpread(nodes, [], "tests");
    expect(some.skills.map((skill) => skill.name)).toEqual(["beta"]);
    expect([some.count, some.total]).toEqual([1, 3]);
  });
});
