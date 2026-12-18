import { describe, expect, it } from "vitest";
import { decodeClaudeDir, deriveHome, encodeClaudeDir, isUnder, tildify } from "./memdirs";

describe("encodeClaudeDir", () => {
  it("replaces every non-alphanumeric character with a dash", () => {
    expect(encodeClaudeDir("/home/me/projects/acme")).toBe("-home-me-projects-acme");
    expect(encodeClaudeDir("/home/me/.config/x_y")).toBe("-home-me--config-x-y");
  });
});

describe("deriveHome", () => {
  it("finds the home dir from absolute paths", () => {
    expect(deriveHome(["~/.claude", "/home/user/.claude"])).toBe("/home/user");
    expect(deriveHome(["/Users/gabe/work"])).toBe("/Users/gabe");
    expect(deriveHome(["/root"])).toBe("/root");
    expect(deriveHome(["~/.claude", undefined, "/opt/x"])).toBeUndefined();
  });
});

describe("decodeClaudeDir", () => {
  it("decodes under the home dir", () => {
    expect(decodeClaudeDir("-home-user-projects-acme", { home: "/home/user" })).toBe(
      "~/projects/acme",
    );
    expect(decodeClaudeDir("-home-user", { home: "/home/user" })).toBe("~");
  });
  it("guesses the home dir when none is given", () => {
    expect(decodeClaudeDir("-home-user-projects-acme")).toBe("~/projects/acme");
    expect(decodeClaudeDir("-Users-gabe-src-app")).toBe("~/src/app");
  });
  it("prefers known paths and keeps dashes in the remaining folder name", () => {
    const known = ["/home/g/work/acme", "~/projects/example/switchboard"];
    expect(
      decodeClaudeDir("-home-g-work-acme-sample-tracker-svc", { home: "/home/g", known }),
    ).toBe("~/work/acme/sample-tracker-svc");
    expect(
      decodeClaudeDir("-home-g-projects-example-switchboard", { home: "/home/g", known }),
    ).toBe("~/projects/example/switchboard");
    expect(
      decodeClaudeDir("-home-g-work-acme-ui-kit", {
        home: "/home/g",
        known: ["/home/g/work", "/home/g/work/acme-ui-kit"],
      }),
    ).toBe("~/work/acme-ui-kit");
  });
  it("turns a double dash into a dot folder", () => {
    expect(decodeClaudeDir("-home-g-projects-x--claude-worktrees-a", { home: "/home/g" })).toBe(
      "~/projects/x/.claude/worktrees/a",
    );
    expect(
      decodeClaudeDir("-home-g-projects-x--claude", {
        home: "/home/g",
        known: ["/home/g/projects/x"],
      }),
    ).toBe("~/projects/x/.claude");
  });
  it("falls back to splitting on dashes outside home", () => {
    expect(decodeClaudeDir("-tmp")).toBe("/tmp");
    expect(decodeClaudeDir("-opt-app-src", { home: "/home/g" })).toBe("/opt/app/src");
  });
  it("leaves names that are not encoded paths alone", () => {
    expect(decodeClaudeDir("memory")).toBe("memory");
  });
});

describe("tildify / isUnder", () => {
  it("shortens home and tests containment", () => {
    expect(tildify("/home/g/x", "/home/g")).toBe("~/x");
    expect(tildify("/home/gx", "/home/g")).toBe("/home/gx");
    expect(isUnder("~/work/acme/svc", ["~/work/acme"])).toBe(true);
    expect(isUnder("~/work/acme2", ["~/work/acme"])).toBe(false);
  });
});
