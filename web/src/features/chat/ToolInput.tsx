import { Check, Circle, CircleDot } from "lucide-react";
import { cn } from "@/lib/util";
import { Diff } from "./ToolCard";
import { PatchView, box, SUBAGENT } from "./ToolOutput";
import { relPath } from "./traceUtil";

export function ToolInput({
  name,
  input: i,
  cwd,
}: {
  name: string;
  input: Record<string, any>;
  cwd?: string;
}) {
  if (name === "Edit" && typeof i.old_string === "string")
    return (
      <Diff
        path={relPath(i.file_path, cwd)}
        oldText={i.old_string}
        newText={typeof i.new_string === "string" ? i.new_string : ""}
      />
    );
  if (name === "MultiEdit" && Array.isArray(i.edits))
    return (
      <div className="space-y-2">
        {i.edits.map((edit: any, index: number) => (
          <Diff
            key={index}
            path={index === 0 ? relPath(i.file_path, cwd) : undefined}
            oldText={String(edit?.old_string ?? "")}
            newText={String(edit?.new_string ?? "")}
          />
        ))}
      </div>
    );
  if (name === "Write" && typeof i.content === "string")
    return <Diff path={relPath(i.file_path, cwd)} oldText="" newText={i.content} />;
  if (name === "TodoWrite" && Array.isArray(i.todos))
    return (
      <ul className="space-y-0.5 text-sm">
        {i.todos.map((td: any, index: number) => (
          <li
            key={index}
            className={cn(
              "flex items-start gap-2",
              td?.status === "completed" && "text-ink-3 line-through",
            )}
          >
            {td?.status === "completed" ? (
              <Check size={13} className="mt-[3px] shrink-0 text-ok" />
            ) : td?.status === "in_progress" ? (
              <CircleDot size={13} className="mt-[3px] shrink-0 text-warn" />
            ) : (
              <Circle size={13} className="mt-[3px] shrink-0 text-ink-3" />
            )}
            <span className="min-w-0 break-words">{String(td?.content ?? "")}</span>
          </li>
        ))}
      </ul>
    );
  if (name === "ApplyPatch" && typeof i.patch === "string") return <PatchView patch={i.patch} />;
  if (name === "AskUser" && typeof i.question === "string")
    return <div className={box}>{i.question}</div>;
  if (name === "Bash" && typeof i.command === "string")
    return <pre className={cn(box, "text-ink")}>$ {i.command}</pre>;
  if (SUBAGENT.has(name) && typeof i.prompt === "string")
    return <div className={box}>{i.prompt}</div>;
  let json = "";
  const shown = Object.fromEntries(Object.entries(i).filter(([text]) => !text.startsWith("__")));
  try {
    json = JSON.stringify(shown, null, 2);
  } catch {
    json = String(i);
  }
  return <pre className={cn(box, "overflow-x-auto whitespace-pre break-normal")}>{json}</pre>;
}
