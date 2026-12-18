import { useState } from "react";
import { Check, ShieldQuestion, X } from "lucide-react";
import { cn } from "@/lib/util";
import { ToolInput } from "./ToolInput";
import type { PermissionBlock } from "@/types/trace";

export type Answer = (
  requestId: string,
  behavior: "allow" | "deny",
  opts?: {
    message?: string;
    always?: boolean;
    chat?: boolean;
    answers?: Record<string, string>;
  },
) => void;

export function PermissionControls({
  permissionBlock: permissionBlock,
  onAnswer,
  sent,
  setSent,
}: {
  permissionBlock: PermissionBlock;
  onAnswer: Answer;
  sent: string | null;
  setSent: (text: string) => void;
}) {
  const [msg, setMsg] = useState("");
  const answered = permissionBlock.response?.behavior ?? sent;
  if (answered)
    return permissionBlock.response?.message ? (
      <div className="text-xs text-ink-2">“{permissionBlock.response.message}”</div>
    ) : null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        className="btn btn-primary"
        onClick={() => {
          setSent("allow");
          onAnswer(permissionBlock.requestId, "allow");
        }}
      >
        Allow
      </button>
      <button
        className="btn"
        title="Allow this exact request again without asking"
        onClick={() => {
          setSent("allow");
          onAnswer(permissionBlock.requestId, "allow", { always: true });
        }}
      >
        Allow always
      </button>
      <button
        className="btn"
        title="Approve every tool request in this chat from now on"
        onClick={() => {
          setSent("allow");
          onAnswer(permissionBlock.requestId, "allow", { chat: true });
        }}
      >
        Approve all in chat
      </button>
      <input
        className="input min-w-[10rem] flex-1"
        placeholder="Message to Claude (optional, for deny)"
        value={msg}
        onChange={(event) => setMsg(event.target.value)}
      />
      <button
        className="btn btn-danger"
        onClick={() => {
          setSent("deny");
          onAnswer(permissionBlock.requestId, "deny", { message: msg.trim() || undefined });
        }}
      >
        Deny
      </button>
    </div>
  );
}

export default function PermissionCard({
  permissionBlock: permissionBlockItem,
  onAnswer,
  cwd,
}: {
  permissionBlock: PermissionBlock;
  onAnswer: Answer;
  cwd?: string;
}) {
  const [sent, setSent] = useState<string | null>(null);
  const answered = permissionBlockItem.response?.behavior ?? sent;
  return (
    <div
      className={cn(
        "rounded-md border p-3",
        answered ? "border-line bg-raised" : "border-warn/70 bg-warn/20",
      )}
    >
      <div className="mb-2 flex items-center gap-2 text-sm">
        <ShieldQuestion size={15} className={answered ? "text-ink-3" : "text-warn"} />
        <span className="font-medium">
          {answered ? "Permission" : "Permission requested"}: {permissionBlockItem.toolName}
        </span>
        {answered && (
          <span className={cn("badge ml-auto", answered === "deny" ? "text-err" : "text-ok")}>
            {answered === "deny" ? <X size={11} /> : <Check size={11} />}
            {answered === "deny" ? "Denied" : "Allowed"}
          </span>
        )}
      </div>
      <ToolInput name={permissionBlockItem.toolName} input={permissionBlockItem.input} cwd={cwd} />
      <div className="mt-3">
        <PermissionControls
          permissionBlock={permissionBlockItem}
          onAnswer={onAnswer}
          sent={sent}
          setSent={setSent}
        />
      </div>
    </div>
  );
}
