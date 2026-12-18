import { Fragment, memo, useContext, useState, type ReactNode } from "react";
import { ChevronRight, ShieldQuestion } from "lucide-react";
import { cn } from "@/lib/util";
import { ToolLive, StatusMark } from "./ToolCard";
import type { Block, ToolCall } from "@/types/trace";
import { fmtShort } from "./traceFormat";
import { toolLabel } from "./toolSummary";
import { ServiceIcon } from "@/components/ui/serviceIcons";

export const ToolGroup = memo(
  function ToolGroup({
    tools,
    blocks,
    renderBlock,
  }: {
    tools: ToolCall[];
    blocks: Block[];
    renderBlock: (block: Block, inGroup: boolean) => ReactNode;
    sig?: string;
  }) {
    const live = useContext(ToolLive);
    const [openState, setOpen] = useState<boolean | null>(null);
    const waiting = tools.some((tool) => tool.permission && !tool.permission.response);
    const open = openState ?? waiting;
    const failed = tools.filter((tool) => tool.result?.isError).length;
    const running = tools.find((tool) => !tool.result);
    const services = [
      ...new Set(
        tools.filter((tool) => !toolLabel(tool).muted).map((tool) => toolLabel(tool).service),
      ),
    ].slice(0, 4);
    const titles = [
      ...new Set(
        tools.filter((tool) => !toolLabel(tool).muted).map((tool) => toolLabel(tool).title),
      ),
    ];
    const starts = tools
      .map((tool) => tool.startedAt)
      .filter((count): count is number => count != null);
    const ends = tools
      .map((tool) => tool.endedAt)
      .filter((count): count is number => count != null);
    const span =
      starts.length && ends.length && !running
        ? Math.max(...ends) - Math.min(...starts)
        : undefined;
    const now = running && live ? toolLabel(running) : undefined;
    return (
      <div>
        <button
          className={
            "flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-[3px] " +
            "text-left hover:bg-white/[0.035]"
          }
          onClick={() => setOpen(!open)}
          aria-expanded={open}
        >
          <span className="flex w-[13px] shrink-0 items-center justify-center">
            <ChevronRight
              size={12}
              className={cn("text-ink-3 transition-transform", open && "rotate-90")}
            />
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {services.map((serviceItem) => (
              <ServiceIcon key={serviceItem} service={serviceItem} size={12} />
            ))}
          </span>
          <span className="shrink-0 text-ink">{tools.length} steps</span>
          <span className="min-w-0 flex-1 truncate text-ink-4">
            {now ? `${now.title} ${now.detail ?? ""}` : titles.join(" · ")}
          </span>
          {failed > 0 && <span className="shrink-0 text-2xs text-err">{failed} failed</span>}
          {waiting && (
            <span className="pill pill-warn">
              <ShieldQuestion size={11} />
              Approval needed
            </span>
          )}
          {span != null && span > 0 && (
            <span className="shrink-0 text-2xs tabular-nums text-ink-4">{fmtShort(span)}</span>
          )}
          <StatusMark
            running={live && !!running}
            error={failed > 0 && !running}
            done={!running && !failed}
          />
        </button>
        {open && (
          <div className="expand-in ml-[0.6rem] border-l border-line pl-2">
            <div className="space-y-px">
              {blocks.map((block, i) => (
                <Fragment key={block.kind === "tool" ? block.id : `x${i}`}>
                  {renderBlock(block, true)}
                </Fragment>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  },
  (readonly, readonlyItem) =>
    readonly.sig === readonlyItem.sig && readonly.renderBlock === readonlyItem.renderBlock,
);
