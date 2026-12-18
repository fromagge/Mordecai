import { describe, expect, it } from "vitest";
import { parseCompressNote } from "./CompressNote";

const ask =
  '[Switchboard] Compress this chat ("Rigid clamp, plus STL viewer"). It and the 2 sub-chat(s) ' +
  "below will be replaced by ONE fresh chat that carries a brief of all of them.\n" +
  "- 5425a9 | CarPlay base mount | sleeping | Printed mount works | mostly\n" +
  "- b1145b | FEA stress test | exited | \n" +
  "\nFor each sub-chat, call read_chat (summary mode). - not a sub-chat";

describe("parseCompressNote", () => {
  it("reads the compress ask", () => {
    expect(parseCompressNote(ask)).toEqual({
      kind: "ask",
      title: "Rigid clamp, plus STL viewer",
      subs: [
        {
          id: "5425a9",
          title: "CarPlay base mount",
          status: "sleeping",
          oneLine: "Printed mount works | mostly",
        },
        { id: "b1145b", title: "FEA stress test", status: "exited", oneLine: "" },
      ],
    });
  });

  it("reads the replacement's first message", () => {
    const text =
      'This chat replaces "Old \\"one\\"" and its 3 sub-chats, which were compressed into this ' +
      "brief:\n\n- goal: ship\n- next: test\n\nDon't start work. Reply with a 3-line summary.";
    expect(parseCompressNote(text)).toEqual({
      kind: "replaces",
      title: 'Old "one"',
      count: 3,
      brief: "- goal: ship\n- next: test",
    });
  });

  it("leaves other messages alone", () => {
    expect(parseCompressNote("Compress this chat please")).toBeNull();
  });
});
