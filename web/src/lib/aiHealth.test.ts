import { describe, expect, it } from "vitest";
import { aiErrorText, formatGB, formatMs, gpuModels } from "./aiHealth";

describe("aiErrorText", () => {
  it("puts common failures in plain words", () => {
    expect(aiErrorText("jeff is unavailable: context deadline exceeded")).toBe(
      "Answering too slowly",
    );
    expect(aiErrorText("dial tcp 127.0.0.1:8178: connect: connection refused")).toBe("Not running");
    expect(aiErrorText("transcription service returned 500: boom")).toBe(
      "Transcription service returned 500: boom",
    );
  });
});

describe("GPU formatting", () => {
  it("names every model and formats sizes and times", () => {
    expect(Object.keys(gpuModels)).toEqual(["whisper", "jeff", "qwen"]);
    expect(gpuModels.qwen.name).toBe("Qwen");
    expect(formatGB(1.6 * 2 ** 30)).toBe("1.6 GB");
    expect(formatMs(310)).toBe("310 ms");
    expect(formatMs(2100)).toBe("2.1 s");
  });
});
