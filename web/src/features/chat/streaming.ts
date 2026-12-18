import type { StoredEvent } from "@/types";
import { type Block, type Item, type ToolCall, type Trace } from "@/types/trace";
import { isRecord, str } from "./traceUtil";

export function groupItems(blocks: Block[], seqs?: Map<Block, number>): Item[] {
  const keys = new Map<Block, string>();
  const perSeq = new Map<number | string, number>();
  blocks.forEach((block, i) => {
    const value = seqs?.get(block) ?? `i${i}`;
    const count = perSeq.get(value) ?? 0;
    perSeq.set(value, count + 1);
    keys.set(block, block.kind === "tool" ? `t:${block.id}` : `${value}:${count}`);
  });
  const out: Item[] = [];
  let i = 0;
  while (i < blocks.length) {
    const blocksItem = blocks[i];
    if (blocksItem.kind !== "tool" || blocksItem.name === "Skill") {
      out.push({ kind: "block", key: keys.get(blocksItem)!, block: blocksItem });
      i++;
      continue;
    }
    let j = i + 1;
    let end = i;
    while (j < blocks.length) {
      const blocksItem = blocks[j];
      if (blocksItem.kind === "tool" && blocksItem.name !== "Skill") {
        end = j;
        j++;
        continue;
      }
      if (blocksItem.kind === "thinking") {
        j++;
        continue;
      }
      break;
    }
    const run = blocks.slice(i, end + 1);
    const tools = run.filter((block): block is ToolCall => block.kind === "tool");
    if (tools.length < 2)
      out.push({ kind: "block", key: keys.get(blocksItem)!, block: blocksItem });
    else out.push({ kind: "group", key: `g:${keys.get(blocksItem)}`, tools, blocks: run });
    i = end + 1;
  }
  return out;
}
export function blockSig(block: Block): string {
  switch (block.kind) {
    case "tool": {
      const last = block.children.length ? blockSig(block.children[block.children.length - 1]) : "";
      return (
        `t|${block.id}|${block.result ? (block.result.isError ? "e" : "o") + block.result.text.length : "-"}|` +
        `${block.liveOutput?.length ?? 0}|${block.children.length}|${last}|` +
        `${block.permission ? (block.permission.response?.behavior ?? "?") : ""}|${block.endedAt ?? ""}|` +
        `${block.display?.title ?? ""}`
      );
    }
    case "permission":
      return `p|${block.requestId}|${block.response?.behavior ?? ""}`;
    case "user":
      return (
        `u|${block.pending ? 1 : 0}|${block.text.length}|${block.images?.length ?? 0}|` +
        `${block.files?.length ?? 0}|${block.text.slice(0, 40)}`
      );
    case "assistant":
    case "thinking":
      return (
        `${block.kind[0]}|${block.text.length}|${block.text.slice(-24)}|` +
        `${"durationMs" in block ? (block.durationMs ?? "") : ""}`
      );
    case "result":
      return `r|${block.isError}|${block.stopped ? "s" : ""}|${block.durationMs}|${block.costUsd}|${block.premiumRequests}`;
    default:
      return `${block.kind}|${JSON.stringify(block).length}`;
  }
}
export function splitStreamTail(events: StoredEvent[]): {
  head: StoredEvent[];
  tail: StoredEvent[];
} {
  let cut = events.length;
  while (cut > 0 && events[cut - 1]?.event?.type === "stream_delta") cut--;
  return cut === events.length
    ? { head: events, tail: [] }
    : { head: events.slice(0, cut), tail: events.slice(cut) };
}
export function tailStreaming(
  pick: Pick<Trace, "streaming" | "streamingId">,
  tail: StoredEvent[],
): string | undefined {
  let text = pick.streaming ?? "";
  let id = pick.streamingId;
  for (const se of tail) {
    const eventItem = se?.event;
    if (!isRecord(eventItem) || eventItem.type !== "stream_delta") continue;
    if (str(eventItem.message_id) !== id) {
      text = "";
      id = str(eventItem.message_id);
    }
    text += str(eventItem.text) ?? "";
  }
  return text || undefined;
}
export function sortedEvents(events: Iterable<StoredEvent>): StoredEvent[] {
  const arr = [...events];
  for (let i = 1; i < arr.length; i++)
    if (arr[i - 1].seq > arr[i].seq) return arr.sort((first, second) => first.seq - second.seq);
  return arr;
}
