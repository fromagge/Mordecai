import { describe, expect, it, vi } from "vitest";
import { keyedStore } from "./sessionCaches";
describe("per-chat subscriptions", () => {
  it("only notifies the changed chat and releases closed histories", () => {
    const keyedStoreItem = keyedStore(0),
      fnItem = vi.fn(),
      currentFn = vi.fn();
    const off = keyedStoreItem.subscribe("a", fnItem);
    keyedStoreItem.subscribe("b", currentFn);
    keyedStoreItem.update("a", () => 1);
    expect(fnItem).toHaveBeenCalledTimes(1);
    expect(currentFn).not.toHaveBeenCalled();
    keyedStoreItem.update("a", (count) => count);
    expect(fnItem).toHaveBeenCalledTimes(1);
    keyedStoreItem.retain(new Set(["b"]));
    expect(keyedStoreItem.get("a")).toBe(0);
    expect(fnItem).toHaveBeenCalledTimes(2);
    off();
    keyedStoreItem.update("a", () => 2);
    expect(fnItem).toHaveBeenCalledTimes(2);
  });
});
