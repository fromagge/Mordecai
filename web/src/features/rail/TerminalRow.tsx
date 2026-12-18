import { Link } from "react-router-dom";
import { SquareTerminal, X } from "lucide-react";
import type { Terminal } from "@/types";
import { type Store } from "@/lib/actions/actionHelpers";
import { menuAt } from "@/components/ui/ContextMenu";
import { Row, Slot } from "./RailRow";
import { deleteTerminal, terminalMenu } from "@/lib/actions/terminalActions";

export function TerminalRow({
  terminal: terminal,
  depth,
  active,
  ctx: ctx,
}: {
  terminal: Terminal;
  depth: number;
  active: boolean;
  ctx: Store;
}) {
  return (
    <Row
      gutter
      depth={depth}
      active={active}
      dim={terminal.status === "exited"}
      onContextMenu={(event) => menuAt(event, terminalMenu(ctx, terminal))}
    >
      <Slot>
        <SquareTerminal
          size={12}
          className={terminal.status === "open" ? "text-ok/80" : "text-ink-4"}
        />
      </Slot>
      <Link
        to={`/t/${terminal.id}`}
        draggable={false}
        onClick={() => ctx.openTab({ kind: "term", id: terminal.id })}
        className="min-w-0 flex-1 truncate"
      >
        {terminal.title}
      </Link>
      {terminal.status === "exited" && <span className="shrink-0 text-3xs text-ink-3">Exited</span>}
      <button
        title="Delete terminal"
        aria-label="Delete terminal"
        className="icon-btn hover-reveal hidden h-5 w-5 group-hover:flex"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          deleteTerminal(ctx, terminal);
        }}
      >
        <X size={12} />
      </button>
    </Row>
  );
}
