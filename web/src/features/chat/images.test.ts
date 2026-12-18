import { describe, expect, it } from "vitest";
import { pickAttachments, MAX_ATTACHED_BYTES, MAX_IMAGE_BYTES, type Attached } from "./images";

const callback = (type: string, size = 10, name = "a") => ({ type, size, name }) as File;
const had = (kind: Attached["kind"], count: number, size = 10): Attached[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `${kind}${i}`,
    file: callback("x", size),
    url: "",
    kind,
  }));

describe("pickAttachments", () => {
  it("sends small images as images and anything else as files", () => {
    const pickAttachmentsItem = pickAttachments(
      [
        callback("image/png"),
        callback("application/pdf"),
        callback("text/csv"),
        callback("image/webp", MAX_IMAGE_BYTES + 1),
        callback("image/svg+xml"),
      ],
      [],
    );
    expect(pickAttachmentsItem.ok.map((data) => data.kind)).toEqual([
      "image",
      "file",
      "file",
      "file",
      "file",
    ]);
    expect(pickAttachmentsItem.errors).toEqual([]);
  });
  it("a sixth image becomes a file", () => {
    const pickAttachmentsItem = pickAttachments(
      [callback("image/png"), callback("image/gif")],
      had("image", 4),
    );
    expect(pickAttachmentsItem.ok.map((data) => data.kind)).toEqual(["image", "file"]);
  });
  it("caps files and total size, counting what is already attached", () => {
    expect(
      pickAttachments([callback("text/csv"), callback("text/csv")], had("file", 9)).errors[0],
    ).toMatch(/At most 10/);
    const pickAttachmentsItem = pickAttachments(
      [callback("application/pdf", 2), callback("application/pdf", MAX_ATTACHED_BYTES)],
      had("file", 1, 1),
    );
    expect(pickAttachmentsItem.ok).toHaveLength(1);
    expect(pickAttachmentsItem.errors[0]).toMatch(/1 GB/);
  });
});
