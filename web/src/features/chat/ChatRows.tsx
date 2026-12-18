import { memo, useMemo } from "react";
import { externalAction, slackLinksInText } from "./unfurl";
import { cn } from "@/lib/util";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import { type Answer } from "./PermissionCard";
import LinkPreview from "./LinkPreview";
import { type SendToTab } from "./SendMenu";
import { BlockView, dense } from "./ChatBlocks";
import { ToolGroup } from "./ToolGroup";
import { blockSig, groupItems } from "./streaming";
import { type Block, type Item } from "@/types/trace";

export interface RowCtx {
  sessionId?: string;
  answer: Answer;
  cwd?: string;
  nodeId?: string;
  projectId?: string;
  onImage: (src: string) => void;
  onSend?: SendToTab;
}
const Row = memo(
  function Row({
    item,
    ctx,
    seq,
    gap,
  }: {
    item: Item;
    ctx: RowCtx;
    seq?: number;
    sig: string;
    gap: string;
  }) {
    // Approvals, comments and posts on other services show as link previews outside the
    // (collapsible) tool group.
    const tools =
      item.kind === "group" ? item.tools : item.block.kind === "tool" ? [item.block] : [];
    const actions = tools.map(externalAction).filter((externalActionItem) => !!externalActionItem);
    // Slack message links in the reply text get the same preview.
    if (item.kind === "block" && item.block.kind === "assistant")
      actions.push(...slackLinksInText(item.block.text));
    return (
      <div data-seq={seq} className={cn(gap, "transcript-row")}>
        <ErrorBoundary compact label="event row">
          {item.kind === "group" ? (
            <ToolGroup
              tools={item.tools}
              blocks={item.blocks}
              sig={item.blocks.map(blockSig).join("~")}
              renderBlock={(blockItem, inGroup) => (
                <BlockView block={blockItem} ctx={ctx} inGroup={inGroup} />
              )}
            />
          ) : (
            <BlockView block={item.block} ctx={ctx} />
          )}
          {actions.map((actionItem, i) => (
            <LinkPreview
              key={i}
              action={actionItem}
              nodeId={ctx.nodeId}
              projectId={ctx.projectId}
            />
          ))}
        </ErrorBoundary>
      </div>
    );
  },
  (readonly, readonlyItem) =>
    readonly.sig === readonlyItem.sig &&
    readonly.ctx === readonlyItem.ctx &&
    readonly.seq === readonlyItem.seq &&
    readonly.gap === readonlyItem.gap,
);
export function Rows({
  blocks,
  ctx,
  seqs,
}: {
  blocks: Block[];
  ctx: RowCtx;
  seqs?: Map<Block, number>;
}) {
  const items = useMemo(() => groupItems(blocks, seqs), [blocks, seqs]);
  return (
    <>
      {items.map((it, i) => {
        const prev = items[i - 1];
        const gap = !prev ? "" : dense(it) && dense(prev) ? "pt-0.5" : "pt-4";
        const first = it.kind === "group" ? it.blocks[0] : it.block;
        return (
          <Row
            key={it.key}
            item={it}
            ctx={ctx}
            seq={seqs?.get(first)}
            gap={gap}
            sig={it.kind === "group" ? `g${it.blocks.map(blockSig).join("~")}` : blockSig(it.block)}
          />
        );
      })}
    </>
  );
}
