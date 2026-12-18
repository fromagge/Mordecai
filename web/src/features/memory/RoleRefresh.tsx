import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { api } from "@/api/client";
import type { RoleProposal } from "@/types";
import { cn } from "@/lib/util";
import { reportMemoryError } from "./MemoryShared";

type Line = { kind: "keep" | "add" | "del"; text: string; moveTo?: "You" | "Project memory" };

const clean = (line: string) =>
  line
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
    .trim()
    .toLowerCase();
const lines = (md: string) =>
  md
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").trim());

export function roleDiff(proposal: RoleProposal): Line[] {
  const before = lines(proposal.current_md).map((text) => ({ text, key: clean(text) }));
  const after = lines(proposal.instructions_md).map((text) => ({ text, key: clean(text) }));
  const table = Array.from({ length: before.length + 1 }, () =>
    new Array(after.length + 1).fill(0),
  );
  for (let i = before.length - 1; i >= 0; i--)
    for (let j = after.length - 1; j >= 0; j--)
      table[i][j] =
        before[i].key === after[j].key
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
  const out: Line[] = [];
  let i = 0,
    j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i].key === after[j].key) {
      out.push({ kind: "keep", text: after[j].text });
      i++;
      j++;
    } else if (j < after.length && (i === before.length || table[i][j + 1] >= table[i + 1][j])) {
      out.push({ kind: "add", text: after[j++].text });
    } else out.push({ kind: "del", text: before[i++].text });
  }
  const pending = [...proposal.moved];
  for (const line of out) {
    if (line.kind !== "del") continue;
    const at = pending.findIndex((move) => {
      const text = clean(move.text);
      return text && (text === clean(line.text) || clean(line.text).includes(text));
    });
    if (at >= 0) line.moveTo = pending.splice(at, 1)[0].to === "you" ? "You" : "Project memory";
  }
  for (const move of pending)
    out.push({
      kind: "del",
      text: move.text,
      moveTo: move.to === "you" ? "You" : "Project memory",
    });
  return out;
}

function summary(proposal: RoleProposal, diff: Line[]) {
  const changes = diff.filter((line) => line.kind !== "keep").length;
  const toYou = proposal.moved.filter((move) => move.to === "you").length;
  const toProject = proposal.moved.length - toYou;
  return [
    changes ? `${changes} change${changes > 1 ? "s" : ""}` : "No line changes",
    toYou ? `${toYou} move to You` : "",
    toProject ? `${toProject} to project` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

const tone = {
  keep: "text-ink-3",
  add: "bg-ok/10 text-ok",
  del: "bg-err/10 text-err/80",
};
const mark = { keep: " ", add: "+", del: "-" };

function Item({
  proposal,
  busy,
  onAct,
}: {
  proposal: RoleProposal;
  busy: boolean;
  onAct: (action: "accept" | "skip") => void;
}) {
  const [open, setOpen] = useState(false);
  const diff = roleDiff(proposal);
  return (
    <div className="border-b border-line py-1.5 last:border-b-0">
      <div className="flex min-h-10 items-center gap-2 max-md:flex-col max-md:items-stretch">
        <button
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ChevronRight
            size={12}
            className={cn("shrink-0 text-ink-4 transition-transform", open && "rotate-90")}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-ink">{proposal.name}</span>
            <span className="block text-xs text-ink-3">{summary(proposal, diff)}</span>
          </span>
        </button>
        <div className="flex gap-1.5 max-md:pl-5">
          <button className="btn" disabled={busy} onClick={() => onAct("accept")}>
            Accept
          </button>
          <button className="btn btn-ghost" disabled={busy} onClick={() => onAct("skip")}>
            Skip
          </button>
        </div>
      </div>
      {open && (
        <div className="mb-1 mt-1 ml-5 overflow-hidden rounded-md border border-line font-mono text-2xs">
          {diff.map((line, index) => (
            <div key={index} className={cn("flex items-start gap-1.5 px-2 py-1", tone[line.kind])}>
              <span className="shrink-0 select-none">{mark[line.kind]}</span>
              <span
                className={cn("min-w-0 flex-1 break-words", line.kind === "del" && "line-through")}
              >
                {line.text}
              </span>
              {line.moveTo && (
                <span className="shrink-0 rounded-sm bg-warn/15 px-1 text-warn">
                  {"→ " + line.moveTo}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function RoleRefresh({
  proposals,
  onChanged,
  onClose,
}: {
  proposals: RoleProposal[];
  onChanged: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const act = async (items: RoleProposal[], action: "accept" | "skip") => {
    setBusy(true);
    try {
      for (const item of items)
        await (action === "accept"
          ? api.acceptRoleProposal(item.id)
          : api.skipRoleProposal(item.id));
    } catch (error) {
      reportMemoryError(error);
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium text-ink">Review role changes</h3>
          <p className="text-xs text-ink-3">
            Rewritten from recent chats. Nothing applies until you accept.
          </p>
        </div>
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={() => act(proposals, "accept")}
        >
          Accept all
        </button>
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
      <div>
        {proposals.map((proposal) => (
          <Item
            key={proposal.id}
            proposal={proposal}
            busy={busy}
            onAct={(action) => act([proposal], action)}
          />
        ))}
      </div>
    </div>
  );
}
