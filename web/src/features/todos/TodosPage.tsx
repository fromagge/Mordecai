import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckSquare,
  ChevronRight,
  MessageSquare,
  PenLine,
  Pencil,
  Play,
  Plus,
  Square,
  Trash2,
} from "lucide-react";
import { api } from "@/api/client";
import type { Session, Todo } from "@/types";
import Markdown from "@/components/ui/Markdown";
import { confirmDialog, toastError } from "@/components/ui/Dialogs";
import { cn, load, save } from "@/lib/util";
import { useStore } from "@/store/storeContext";
import { Empty, Segmented } from "@/components/ui/layout";
import { ProjectAvatar } from "@/components/ui/avatars";

type Filter = "open" | "done" | "all";

export function todoPrompt(todo: Todo, source?: Session) {
  return [
    "Pick up this saved todo: turn it into concrete, actionable steps, then work on them.",
    `Todo #${todo.id}: ${todo.title}`,
    todo.body_md.trim(),
    source &&
      `It was saved from the chat "${source.title}" (chat_id ${source.id}). ` +
        "Before starting, use read_chat with that chat_id " +
        "(summary first, then recent events if needed) " +
        "to recover its context and decisions.",
    `When the work is done, call complete_todo with id ${todo.id}.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// Plain text for the collapsed preview: drop Markdown marks, join list items with " · ".
function plainPreview(markdown: string) {
  return markdown
    .replace(/^#+\s+/gm, "")
    .replace(/\n\s*[-*]\s+/g, " · ")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function useTodoActions(todo: Todo) {
  const store = useStore();
  const source = todo.session_id ? store.session(todo.session_id) : undefined;
  const done = todo.status === "done";
  return {
    source,
    done,
    start: () =>
      store.openNewChat({
        projectId: todo.project_id,
        workstream_id: todo.workstream_id || undefined,
        ticket_keys: todo.ticket_key ? [todo.ticket_key] : undefined,
        context: { label: `Todo: ${todo.title}`, text: todoPrompt(todo, source) },
      }),
    toggle: () => api.updateTodo(todo.id, { status: done ? "open" : "done" }).catch(toastError),
    remove: async () => {
      if (
        await confirmDialog({
          title: "Delete this todo?",
          body: todo.title,
          confirmLabel: "Delete",
          danger: true,
        })
      ) {
        await api.deleteTodo(todo.id).catch(toastError);
        return true;
      }
      return false;
    },
  };
}

function TodoMeta({ todo, source }: { todo: Todo; source?: Session }) {
  const done = todo.status === "done";
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-ink-3">
      {!todo.session_id && (
        <span className="flex items-center gap-1">
          <PenLine size={11} />
          Manual
        </span>
      )}
      {todo.ticket_key && (
        <Link
          to={`/k/${encodeURIComponent(`${todo.project_id}:${todo.ticket_key}`)}`}
          className="font-mono hover:text-ink-2"
        >
          {todo.ticket_key}
        </Link>
      )}
      {todo.session_id &&
        (source ? (
          <Link
            to={`/s/${source.id}`}
            className="flex min-w-0 max-w-full items-center gap-1 hover:text-ink-2"
            title="Open the chat this came from"
          >
            <MessageSquare size={11} className="shrink-0" />
            <span className="truncate">{source.title}</span>
          </Link>
        ) : (
          <span className="italic">Source chat deleted</span>
        ))}
      <span title={new Date(todo.created_at).toLocaleString()}>
        {done && todo.done_at ? `Done ${shortDate(todo.done_at)}` : shortDate(todo.created_at)}
      </span>
    </div>
  );
}

function CheckButton({ done, onClick }: { done: boolean; onClick: () => void }) {
  return (
    <button
      aria-label={done ? "Reopen" : "Mark done"}
      title={done ? "Reopen" : "Mark done"}
      className={
        "flex h-6 w-6 shrink-0 items-center justify-center text-ink-3 hover:text-ink " +
        "max-md:-mt-2 max-md:h-10 max-md:w-10"
      }
      onClick={onClick}
    >
      {done ? <CheckSquare size={16} className="text-ok" /> : <Square size={16} />}
    </button>
  );
}

function TodoRow({ todo, onOpen }: { todo: Todo; onOpen: () => void }) {
  const { source, done, start, toggle } = useTodoActions(todo);
  return (
    <li className="flex gap-3 px-4 py-3 max-md:gap-2 max-md:px-2" data-testid="todo-row">
      <CheckButton done={done} onClick={toggle} />
      <div className="min-w-0 flex-1">
        <button
          className="!min-h-0 !min-w-0 block w-full text-left"
          title="Open todo"
          onClick={onOpen}
        >
          <span
            className={cn(
              "line-clamp-2 pt-0.5 text-sm font-medium leading-5 text-ink",
              done && "text-ink-3 line-through",
            )}
          >
            {todo.title}
          </span>
          {todo.body_md && (
            <span className="mt-1 line-clamp-2 text-[0.8125rem] leading-5 text-ink-3">
              {plainPreview(todo.body_md)}
            </span>
          )}
        </button>
        <div className="mt-1.5 flex items-center gap-2">
          <TodoMeta todo={todo} source={source} />
          <div className="flex shrink-0 items-center gap-1">
            {!done && (
              <button
                className="btn btn-sm max-md:!min-h-8 max-md:h-8 max-md:px-2.5"
                title="Open a new chat with this todo and its source chat as context"
                onClick={start}
              >
                <Play size={11} />
                Start
              </button>
            )}
            <button
              className={
                "!min-h-0 !min-w-0 flex h-6 items-center gap-0.5 px-1 text-2xs text-ink-3 " +
                "hover:text-ink max-md:h-8"
              }
              onClick={onOpen}
            >
              Show more
              <ChevronRight size={12} />
            </button>
          </div>
        </div>
      </div>
    </li>
  );
}

function TodoDetail({ todo, onBack }: { todo: Todo; onBack: () => void }) {
  const { source, done, start, toggle, remove } = useTodoActions(todo);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(todo.title);
  const [body, setBody] = useState(todo.body_md);
  const saveEdit = () =>
    api.updateTodo(todo.id, { title, body_md: body }).then(() => setEditing(false), toastError);
  return (
    <div className="space-y-4" data-testid="todo-detail">
      <button
        className="!min-h-0 !min-w-0 flex h-8 items-center gap-1.5 text-sm text-ink-3 hover:text-ink"
        onClick={onBack}
      >
        <ArrowLeft size={14} />
        Todos
      </button>
      {editing ? (
        <div className="card space-y-2 p-3">
          <input
            className="input"
            value={title}
            autoFocus
            onChange={(event) => setTitle(event.target.value)}
            aria-label="Title"
          />
          <textarea
            className="input min-h-[14rem] font-mono text-xs"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            aria-label="Details"
          />
          <div className="flex gap-2">
            <button className="btn btn-primary" disabled={!title.trim()} onClick={saveEdit}>
              Save
            </button>
            <button
              className="btn"
              onClick={() => {
                setEditing(false);
                setTitle(todo.title);
                setBody(todo.body_md);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-start gap-2">
            <CheckButton done={done} onClick={toggle} />
            <h1
              className={cn(
                "text-lg font-medium leading-snug text-ink",
                done && "text-ink-3 line-through",
              )}
            >
              {todo.title}
            </h1>
          </div>
          <TodoMeta todo={todo} source={source} />
          <div className="flex flex-wrap items-center gap-2">
            {!done && (
              <button className="btn btn-primary" onClick={start}>
                <Play size={12} />
                Start chat
              </button>
            )}
            <button className="btn" onClick={toggle}>
              {done ? <Square size={12} /> : <CheckSquare size={12} />}
              {done ? "Reopen" : "Mark done"}
            </button>
            <button className="btn" onClick={() => setEditing(true)}>
              <Pencil size={12} />
              Edit
            </button>
            <button
              className="btn"
              onClick={async () => {
                if (await remove()) onBack();
              }}
            >
              <Trash2 size={12} />
              Delete
            </button>
          </div>
          {todo.body_md ? (
            <div className="card p-4 max-md:p-3">
              <Markdown
                text={todo.body_md}
                className={
                  "text-[0.8125rem] text-ink-2 prose-p:my-1.5 prose-p:!leading-6 " +
                  "prose-ul:my-1.5 prose-li:my-0"
                }
              />
            </div>
          ) : (
            <p className="text-sm text-ink-3">No details.</p>
          )}
        </>
      )}
    </div>
  );
}

function AddTodo({ projectId }: { projectId: string }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const add = () => {
    if (title.trim())
      api.addTodo(projectId, { title: title.trim(), body_md: body.trim() }).then(() => {
        setTitle("");
        setBody("");
      }, toastError);
  };
  const submitKeys = (event: React.KeyboardEvent) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      add();
    }
  };
  const typing = title.trim() !== "" || body !== "";
  return (
    <div className="card px-3 py-2" aria-label="New todo">
      <div className="flex min-h-9 items-center gap-2.5">
        <Plus size={15} className="shrink-0 text-ink-3" />
        <input
          className={
            "todo-add min-w-0 flex-1 bg-transparent py-1.5 text-sm text-ink outline-none " +
            "placeholder:text-ink-3"
          }
          placeholder="Add a todo…"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          aria-label="New todo title"
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229
            ) {
              event.preventDefault();
              add();
            }
          }}
        />
        {typing && (
          <button className="btn btn-primary max-md:!min-h-8 max-md:h-8" onClick={add}>
            Add
          </button>
        )}
      </div>
      {typing && (
        <textarea
          className="todo-add input mb-1 mt-2 min-h-[4rem] text-xs"
          placeholder="Details, links, context (optional, Markdown) · Ctrl+Enter to add"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={submitKeys}
          aria-label="New todo details"
        />
      )}
    </div>
  );
}

export default function TodosPage({ projectId }: { projectId: string }) {
  const { state } = useStore();
  const project = state.projects.find((project) => project.id === projectId);
  const [params, setParams] = useSearchParams();
  const [filter, setFilterState] = useState<Filter>(() => load("sw.todoFilter", "open"));
  const setFilter = (kind: Filter) => {
    setFilterState(kind);
    save("sw.todoFilter", kind);
  };
  const mine = useMemo(
    () => state.todos.filter((todo) => todo.project_id === projectId),
    [state.todos, projectId],
  );
  const open = mine.filter((todo) => todo.status === "open").length;
  const shown = mine.filter((todo) => filter === "all" || todo.status === filter);
  const openId = Number(params.get("todo"));
  const opened = openId ? mine.find((todo) => todo.id === openId) : undefined;
  // A query param keeps the phone's back gesture working: it closes the todo page.
  const openTodo = (id: number) => {
    const next = new URLSearchParams(params);
    next.set("todo", String(id));
    setParams(next);
  };
  const closeTodo = () => {
    const next = new URLSearchParams(params);
    next.delete("todo");
    setParams(next);
  };
  if (!project) return <Empty icon={CheckSquare} title="Project not found" />;
  return (
    <div className="h-full overflow-y-auto" data-testid="todos">
      <div
        className={
          "mx-auto w-full max-w-[48rem] space-y-4 px-6 pb-24 " + "pt-7 max-md:px-3 max-md:pt-3"
        }
      >
        {opened ? (
          <TodoDetail key={opened.id} todo={opened} onBack={closeTodo} />
        ) : (
          <>
            <header className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="max-md:hidden">
                  <ProjectAvatar pick={project} size="lg" />
                </span>
                <div className="min-w-0">
                  <h1 className="page-title truncate text-2xl max-md:hidden">
                    Todos · {project.name}
                  </h1>
                  <p className="text-sm text-ink-3 md:mt-0.5">
                    <span className="text-ink-2">{open} open</span>
                    <span className="max-md:hidden">
                      {" "}
                      · add one below, or ask a chat to “put this in a todo”.
                    </span>
                  </p>
                </div>
              </div>
              <Segmented
                label="Which todos"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "open", label: "Open" },
                  { value: "done", label: "Done" },
                  { value: "all", label: "All" },
                ]}
              />
            </header>
            <AddTodo projectId={projectId} />
            {shown.length === 0 ? (
              <Empty icon={CheckSquare} title={filter === "done" ? "Nothing done yet" : "No todos"}>
                Write one above, or tell a chat “add this to my todos”.
              </Empty>
            ) : (
              <ul className="card divide-y divide-line">
                {shown.map((todoItem) => (
                  <TodoRow key={todoItem.id} todo={todoItem} onOpen={() => openTodo(todoItem.id)} />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
