import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Wrench } from "lucide-react";
import { api } from "@/api/client";
import type { Tool, ToolScope } from "@/types";
import { confirmDialog, toast, toastError } from "@/components/ui/Dialogs";
import { Empty } from "@/components/ui/layout";
import Markdown from "@/components/ui/Markdown";
import { ago } from "@/lib/format/time";
import {
  CodeBlock,
  ScopeChooser,
  ScopeLabel,
  TOOLBOX_PATH,
  ToolPageFrame,
  formatSize,
  platformsText,
} from "./toolParts";

const heading = "px-1 text-2xs font-medium uppercase tracking-[0.08em] text-ink-3";
const rowBtn =
  "flex min-h-9 w-full min-w-0 items-baseline gap-2 px-3 py-2 text-left hover:bg-white/[0.03] max-md:min-h-10";

function Back() {
  return (
    <Link
      to={TOOLBOX_PATH}
      className="flex h-8 w-fit items-center gap-1.5 text-sm text-ink-3 hover:text-ink max-md:min-h-10"
    >
      <ArrowLeft size={14} />
      Toolbox
    </Link>
  );
}

export default function ToolDetailPage() {
  const { name = "" } = useParams();
  const navigate = useNavigate();
  const [tool, setTool] = useState<Tool | null>();
  const [editing, setEditing] = useState(false);
  const [scope, setScope] = useState<ToolScope>("shared");
  const [projectId, setProjectId] = useState("");
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [openVersion, setOpenVersion] = useState<number>();

  const load = useCallback(() => api.tool(name).then(setTool, () => setTool(null)), [name]);
  useEffect(() => {
    setTool(undefined);
    setFile(undefined);
    setEditing(false);
    void load();
  }, [load]);

  if (tool === undefined)
    return (
      <ToolPageFrame testId="tool-detail">
        <Back />
        <div className="skeleton h-8 w-48 rounded" />
        <div className="skeleton h-4 w-2/3 rounded" />
        <div className="skeleton h-24 rounded-lg" />
      </ToolPageFrame>
    );
  if (tool === null)
    return (
      <ToolPageFrame testId="tool-detail">
        <Back />
        <Empty icon={Wrench} title="Tool not found">
          There is no tool called {name}. It may have been deleted.
        </Empty>
      </ToolPageFrame>
    );

  const startEdit = () => {
    setScope(tool.scope);
    setProjectId(tool.project_id);
    setEditing(true);
  };
  const saveScope = () =>
    api
      .updateTool(tool.name, { scope, project_id: scope === "project" ? projectId : "" })
      .then((next) => {
        setTool(next);
        setEditing(false);
        toast("Scope updated", "ok");
      }, toastError);
  const openFile = (fileName: string) => {
    if (file?.name === fileName) return setFile(undefined);
    api
      .toolFile(tool.name, fileName)
      .then((res) => setFile({ name: fileName, text: res.content }), toastError);
  };
  const remove = async () => {
    const ok = await confirmDialog({
      title: `Delete ${tool.name}?`,
      body: "Agents lose this tool and its files. This cannot be undone.",
      confirmLabel: "Delete tool",
      danger: true,
    });
    if (!ok) return;
    api.deleteTool(tool.name).then(() => {
      toast(`Deleted ${tool.name}`, "ok");
      navigate(TOOLBOX_PATH, { replace: true });
    }, toastError);
  };
  const uses = tool.uses_30d === 1 ? "1 use" : `${tool.uses_30d} uses`;

  return (
    <ToolPageFrame testId="tool-detail">
      <Back />
      <header className="min-w-0 space-y-1.5">
        <h1 className="break-words font-mono text-2xl text-ink max-md:text-xl">{tool.name}</h1>
        <p className="text-sm leading-6 text-ink-2">{tool.summary}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-ink-3">
          <ScopeLabel tool={tool} />
          <span>{platformsText(tool.platforms)}</span>
          <span className="font-mono">v{tool.version}</span>
          <span>{uses} in 30 days</span>
          <span className="min-w-0 max-w-full truncate">
            Updated {ago(tool.updated_at)} by {tool.updated_by.title}
          </span>
        </div>
      </header>

      <section className="card space-y-2 p-3" aria-label="Scope">
        <div className="flex min-h-8 items-center gap-3 text-[0.8125rem]">
          <span className="text-ink-3">Scope</span>
          <span className="min-w-0 flex-1">
            <ScopeLabel tool={editing ? { scope, project_id: projectId } : tool} />
          </span>
          {!editing && (
            <button className="btn max-md:min-h-10" onClick={startEdit}>
              Change
            </button>
          )}
        </div>
        {editing && (
          <>
            <ScopeChooser
              scope={scope}
              projectId={projectId}
              onChange={(next, id) => {
                setScope(next);
                setProjectId(id);
              }}
            />
            <p className="text-2xs leading-4 text-ink-3">
              Shared tools show up in every project. Project-only tools stay out of other projects.
            </p>
            <div className="flex justify-end gap-2">
              <button className="btn max-md:min-h-10" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button
                className="btn btn-primary max-md:min-h-10"
                disabled={
                  (scope === "project" && !projectId) ||
                  (scope === tool.scope && projectId === tool.project_id) ||
                  (scope === "shared" && tool.scope === "shared")
                }
                onClick={saveScope}
              >
                Save
              </button>
            </div>
          </>
        )}
      </section>

      <section className="space-y-2" aria-label="Run">
        <h2 className={heading}>Run</h2>
        <CodeBlock text={tool.run} copy wrap />
      </section>

      <section className="space-y-2" aria-label="TOOL.md">
        <h2 className={heading}>TOOL.md</h2>
        <div className="card min-w-0 overflow-x-auto p-4 max-md:p-3">
          {tool.tool_md.trim() ? (
            <Markdown text={tool.tool_md} />
          ) : (
            <p className="text-sm text-ink-3">No TOOL.md yet.</p>
          )}
        </div>
      </section>

      <section className="space-y-2" aria-label="Files">
        <h2 className={heading}>Files · {tool.files.length}</h2>
        <ul className="card divide-y divide-line overflow-hidden">
          {tool.files.map((entry) => (
            <li key={entry.name} className="min-w-0">
              <button className={rowBtn} onClick={() => openFile(entry.name)}>
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink">
                  {entry.name}
                </span>
                <span className="shrink-0 font-mono text-2xs text-ink-4">
                  {formatSize(entry.size)}
                </span>
              </button>
              {file?.name === entry.name && (
                <div className="px-3 pb-3">
                  <CodeBlock text={file.text} copy />
                </div>
              )}
            </li>
          ))}
          {tool.files.length === 0 && <li className="px-3 py-2 text-sm text-ink-3">No files.</li>}
        </ul>
      </section>

      <section className="space-y-2" aria-label="Versions">
        <h2 className={heading}>Versions · {tool.versions.length}</h2>
        <ul className="card divide-y divide-line overflow-hidden">
          {tool.versions.map((entry) => {
            const open = openVersion === entry.version;
            return (
              <li key={entry.version} className="min-w-0">
                <button
                  className={rowBtn}
                  aria-expanded={open}
                  onClick={() => setOpenVersion(open ? undefined : entry.version)}
                >
                  <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-ink">
                    <span className="font-mono text-ink-3">v{entry.version}</span> · {entry.note}
                  </span>
                  <span className="shrink-0 text-2xs text-ink-4">{ago(entry.at)}</span>
                </button>
                {open && (
                  <div className="space-y-1 px-3 pb-3 text-[0.8125rem] leading-5 text-ink-2">
                    {entry.detail && (
                      <p className="whitespace-pre-wrap break-words">{entry.detail}</p>
                    )}
                    <p className="text-2xs text-ink-3">
                      By{" "}
                      <Link to={`/s/${entry.chat_id}`} className="text-amber-400 hover:underline">
                        {entry.chat_title}
                      </Link>
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="space-y-2" aria-label="Used by">
        <h2 className={heading}>Used by · {tool.used_by.length}</h2>
        <ul className="card divide-y divide-line overflow-hidden">
          {tool.used_by.map((chat) => (
            <li key={chat.chat_id}>
              {chat.deleted ? (
                <div className={rowBtn}>
                  <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-ink-3">
                    {chat.title || "Untitled chat"}
                  </span>
                  <span className="shrink-0 text-2xs text-ink-4">deleted · {ago(chat.at)}</span>
                </div>
              ) : (
                <Link to={`/s/${chat.chat_id}`} className={rowBtn}>
                  <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-ink">
                    {chat.title}
                  </span>
                  <span className="shrink-0 text-2xs text-ink-4">{ago(chat.at)}</span>
                </Link>
              )}
            </li>
          ))}
          {tool.used_by.length === 0 && (
            <li className="px-3 py-2 text-sm text-ink-3">No chat has used it yet.</li>
          )}
        </ul>
      </section>

      <footer className="border-t border-line pt-4">
        <button className="btn btn-danger max-md:min-h-10" onClick={remove}>
          Delete tool
        </button>
      </footer>
    </ToolPageFrame>
  );
}
