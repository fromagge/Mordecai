import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Zap } from "lucide-react";
import { api } from "@/api/client";
import { toast } from "@/components/ui/Dialogs";
import { ProjectAvatar } from "@/components/ui/avatars";
import { ago } from "@/lib/format/time";
import { useStore } from "@/store/storeContext";
import type { Project } from "@/types";
import Composer, { useAttachments } from "./Composer";
import { useDraft } from "./draft";
import { quickRoute } from "./quickRoute";

const AUTO_START_MS = 4000;

/**
 * Project-less draft (mockup). Typing shows where the text would go; after Send the chat waits
 * in a pending view that either says where it is routing (with Change) or asks "Which project?".
 */
export default function QuickChat() {
  const store = useStore();
  const { state, refresh, draftStarted } = store;
  const [text, setText] = useDraft("new.quick", "");
  const att = useAttachments();
  const [sent, setSent] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const byName = (name: string) =>
    state.projects.find((project) => project.name.toLowerCase() === name.toLowerCase());
  // Most recently used first.
  const ordered = useMemo(() => {
    const last = new Map<string, number>();
    for (const session of state.sessions) {
      const at = Date.parse(session.updated_at ?? session.created_at) || 0;
      last.set(session.project_id, Math.max(last.get(session.project_id) ?? 0, at));
    }
    return [...state.projects].sort((a, b) => (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0));
  }, [state.projects, state.sessions]);
  const lastUse = (project: Project) => {
    const times = state.sessions
      .filter((session) => session.project_id === project.id)
      .map((session) => session.updated_at ?? session.created_at);
    return times.sort().at(-1);
  };

  const route = quickRoute(text);
  const routed = route && byName(route.project);
  const sentRoute = sent ? quickRoute(sent) : null;
  const sentProject = sentRoute && byName(sentRoute.project);

  const start = async (project: Project) => {
    try {
      const session = await api.createSession({ project_id: project.id, prompt: sent ?? "" });
      setText("");
      await refresh();
      draftStarted("quick", session.id);
    } catch (error: any) {
      toast(`Could not start the chat: ${error?.message ?? error}`, "error");
    }
  };
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    if (!sent || asking || !sentProject) return;
    const timer = window.setTimeout(() => void startRef.current(sentProject), AUTO_START_MS);
    return () => window.clearTimeout(timer);
  }, [sent, asking, sentProject?.id]);

  if (sent !== null) {
    const showAsk = asking || !sentProject;
    return (
      <div className="flex h-full flex-col overflow-y-auto px-4 pb-6" data-testid="quick-pending">
        <div
          data-testid="pending-chat"
          className="mt-3 flex gap-2.5 rounded-md border border-line bg-white/[0.035] px-3 py-2 text-ink"
        >
          <span aria-hidden className="shrink-0 select-none text-ink-4">
            ›
          </span>
          <div className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm leading-relaxed">
            {sent}
          </div>
        </div>
        {showAsk ? (
          <section aria-label="Which project?" className="card mt-3 p-3">
            <div className="text-sm font-medium text-ink">Which project?</div>
            <div className="mb-2 text-xs text-ink-3">Most recently used first.</div>
            <ul className="space-y-0.5">
              {ordered.map((project) => {
                const at = lastUse(project);
                return (
                  <li key={project.id}>
                    <button
                      type="button"
                      onClick={() => void start(project)}
                      className="list-row min-h-[2.75rem] w-full text-left"
                    >
                      <ProjectAvatar pick={project} size="xs" />
                      <span className="min-w-0 flex-1 truncate text-ink">{project.name}</span>
                      {at && <span className="shrink-0 text-2xs text-ink-3">{ago(at)}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : (
          <div
            role="status"
            className="mt-3 flex items-center gap-2 rounded-md bg-warn/10 px-3 py-2.5 text-sm text-warn"
          >
            <Loader2 size={14} className="shrink-0 animate-spin" />
            <span className="min-w-0 flex-1">
              Routing to {sentProject!.name} ({sentRoute!.reason})
            </span>
            <button
              type="button"
              className="min-h-[2.5rem] shrink-0 px-2 font-medium underline-offset-2 hover:underline"
              onClick={() => setAsking(true)}
            >
              Change
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col" data-draft="quick">
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center pb-16">
        <Zap size={22} className="text-accent" />
        <div className="text-lg font-medium text-ink">Quick chat</div>
        <div className="text-sm text-ink-3">Paste a link or just ask. I'll pick the project.</div>
      </div>
      <Composer
        text={text}
        setText={setText}
        att={att}
        onSend={() => text.trim() && setSent(text.trim())}
        canSend={!!text.trim()}
        placeholder="Message..."
        autoFocus
        above={
          route && (
            <div
              data-testid="quick-hint"
              className="mb-2 flex items-center gap-2 px-1 text-sm text-ink-2"
            >
              <span aria-hidden>→</span>
              {routed && <ProjectAvatar pick={routed} size="xs" />}
              <span className="min-w-0 truncate">
                <span className="font-medium" style={{ color: routed?.color }}>
                  {route.project}
                </span>
                <span className="text-ink-3"> · {route.reason}</span>
              </span>
            </div>
          )
        }
      />
    </div>
  );
}
