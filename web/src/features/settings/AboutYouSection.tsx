import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Heart, Plus, Scale, Sparkles } from "lucide-react";
import { SettingsLink, SettingsSubpage } from "./SettingsSubpage";
import { api } from "@/api/client";
import { getHub } from "@/api/wsHub";
import type { YouMemory, YouRepeat, YouState } from "@/types";
import { cn } from "@/lib/util";
import { reportMemoryError } from "@/features/memory/MemoryShared";

type Suggestion = { key: string; title: string; body: string; hint: string };

const styles = [
  { value: "brief", label: "Brief" },
  { value: "balanced", label: "Balanced" },
  { value: "detailed", label: "Detailed" },
];

function hint(seen: string[], copies: number) {
  const names =
    seen.length > 1 ? `${seen.slice(0, -1).join(", ")} and ${seen[seen.length - 1]}` : seen[0];
  return `Seen in ${names} · ${copies} copies`;
}

function suggestions(state: YouState): Suggestion[] {
  return [
    ...state.suggestions.map((row: YouMemory) => ({
      key: row.id,
      title: row.title,
      body: row.body_md,
      hint: "Suggested from your chats",
    })),
    ...state.repeats.map((row: YouRepeat) => ({
      key: row.key,
      title: row.title,
      body: row.body_md,
      hint: hint(row.seen_in, row.copies),
    })),
  ];
}

function Row({ item, onChanged }: { item: YouMemory; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(item.title);
  const [body, setBody] = useState(item.body_md);
  const run = (job: Promise<unknown>) => job.then(onChanged).catch(reportMemoryError);
  return (
    <div className="border-b border-line last:border-b-0">
      <div className="flex min-h-10 min-w-0 items-center gap-2 py-1.5">
        <button
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Heart size={14} className={cn("shrink-0", item.enabled ? "text-ink-3" : "text-ink-4")} />
          <span
            className={cn(
              "shrink-0 text-sm font-medium max-md:max-w-[55%] max-md:truncate",
              item.enabled ? "text-ink" : "text-ink-3 line-through",
            )}
          >
            {item.title}
          </span>
          {!open && (
            <span className="min-w-0 flex-1 truncate text-xs text-ink-3">{item.body_md}</span>
          )}
          <ChevronRight
            size={12}
            className={cn("ml-auto shrink-0 text-ink-4 transition-transform", open && "rotate-90")}
          />
        </button>
        <input
          type="checkbox"
          role="switch"
          aria-label={`Use ${item.title}`}
          checked={item.enabled}
          onChange={(event) => run(api.updateYou(item.id, { enabled: event.target.checked }))}
        />
      </div>
      {open && (
        <div className="space-y-2 pb-2.5 pl-[22px]">
          <input
            className="input"
            aria-label="Title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          <textarea
            className="input min-h-16"
            aria-label="Details"
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
          <div className="flex justify-end gap-1.5">
            <button className="btn btn-ghost" onClick={() => run(api.deleteYou(item.id))}>
              Delete
            </button>
            <button
              className="btn"
              disabled={!title.trim() || !body.trim()}
              onClick={() => {
                setOpen(false);
                if (title !== item.title || body !== item.body_md)
                  void run(api.updateYou(item.id, { title, body_md: body }));
              }}
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function AddRow({ onDone }: { onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  return (
    <div className="card space-y-2 p-3">
      <input
        className="input"
        aria-label="Title"
        placeholder="Title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <textarea
        className="input min-h-16"
        aria-label="Details"
        placeholder="Details"
        value={body}
        onChange={(event) => setBody(event.target.value)}
      />
      <div className="flex justify-end gap-1.5">
        <button className="btn btn-ghost" onClick={onDone}>
          Cancel
        </button>
        <button
          className="btn btn-primary"
          disabled={!title.trim() || !body.trim()}
          onClick={() =>
            api
              .addYou({ title: title.trim(), body_md: body.trim() })
              .then(onDone)
              .catch(reportMemoryError)
          }
        >
          Save
        </button>
      </div>
    </div>
  );
}

function Setup({ onDone }: { onDone: () => void }) {
  const [style, setStyle] = useState("brief");
  const [work, setWork] = useState("");
  const [tools, setTools] = useState("");
  return (
    <div className="card space-y-3 p-3">
      <div>
        <div className="label">How should replies read?</div>
        <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Reply style">
          {styles.map((option) => (
            <button
              key={option.value}
              role="radio"
              aria-checked={style === option.value}
              className={cn("btn", style === option.value && "border-warn/50 text-warn")}
              onClick={() => setStyle(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <label className="label" htmlFor="ay-work">
          What do you mostly work on?
        </label>
        <input
          id="ay-work"
          className="input"
          value={work}
          onChange={(event) => setWork(event.target.value)}
        />
      </div>
      <div>
        <label className="label" htmlFor="ay-tools">
          Tools you use daily
        </label>
        <input
          id="ay-tools"
          className="input"
          value={tools}
          onChange={(event) => setTools(event.target.value)}
        />
      </div>
      <div className="flex justify-end">
        <button
          className="btn btn-primary"
          onClick={() =>
            api.setupYou({ reply_style: style, work, tools }).then(onDone).catch(reportMemoryError)
          }
        >
          Save
        </button>
      </div>
    </div>
  );
}

export function AboutYouLink() {
  const [state, setState] = useState<YouState | null>(null);
  useEffect(() => {
    const load = () => api.you().then(setState).catch(reportMemoryError);
    void load();
    return getHub().subscribe("sessions", (serverMsg) => {
      if (serverMsg.type === "memory.updated" && !serverMsg.project_id) void load();
    });
  }, []);
  const on = state?.memories.filter((item) => item.enabled).length ?? 0;
  const total = state?.memories.length ?? 0;
  const pending = state ? suggestions(state).length : 0;
  return (
    <SettingsLink
      id="about-you"
      heading="About you"
      to="/settings/about-you"
      icon={<Heart size={14} />}
      title="Notes for every chat"
      detail={
        !state
          ? "Loading…"
          : total === 0
            ? "Not set up yet"
            : `${on} on${total > on ? ` · ${total - on} off` : ""}`
      }
      badge={
        pending > 0 && (
          <span className="flex shrink-0 items-center gap-1 text-xs text-warn">
            <Sparkles size={12} />
            {pending} suggested
          </span>
        )
      }
    />
  );
}

export default function AboutYouPage() {
  return (
    <SettingsSubpage title="About you">
      <AboutYouSection />
    </SettingsSubpage>
  );
}

export function AboutYouSection() {
  const [state, setState] = useState<YouState | null>(null);
  const [adding, setAdding] = useState(false);
  const reload = useCallback(() => api.you().then(setState).catch(reportMemoryError), []);
  useEffect(() => {
    void reload();
    return getHub().subscribe("sessions", (serverMsg) => {
      if (serverMsg.type === "memory.updated" && !serverMsg.project_id) void reload();
    });
  }, [reload]);
  if (!state) return null;
  const pending = suggestions(state);
  const settle = (job: Promise<unknown>) => job.then(reload).catch(reportMemoryError);
  return (
    <section id="about-you" className="space-y-2">
      <div className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-ink-3">Applies to every chat in every project.</p>
        </div>
        {state.memories.length > 0 && !adding && (
          <button className="btn" onClick={() => setAdding(true)}>
            <Plus size={13} />
            Add
          </button>
        )}
      </div>
      {adding && (
        <AddRow
          onDone={() => {
            setAdding(false);
            void reload();
          }}
        />
      )}
      {pending.length > 0 && (
        <div className="card px-3 py-2">
          <h3 className="flex items-center gap-1.5 text-xs font-medium text-warn">
            <Sparkles size={12} />
            Suggested
          </h3>
          {pending.map((item) => (
            <div key={item.key} className="border-b border-line py-2 last:border-b-0">
              <div className="flex min-w-0 items-center gap-2">
                <Scale size={14} className="shrink-0 text-warn" />
                <span className="min-w-0 truncate text-sm font-medium text-ink">{item.title}</span>
              </div>
              <p className="truncate pl-[22px] text-xs text-ink-3">{item.hint}</p>
              <div className="flex gap-1.5 pl-[22px] pt-1.5">
                <button className="btn" onClick={() => settle(api.acceptYou(item.key))}>
                  Move to You
                </button>
                <button className="btn btn-ghost" onClick={() => settle(api.dismissYou(item.key))}>
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {state.memories.length === 0 && !adding ? (
        <Setup onDone={reload} />
      ) : (
        <div>
          {state.memories.map((item) => (
            <Row key={item.id} item={item} onChanged={reload} />
          ))}
        </div>
      )}
    </section>
  );
}
