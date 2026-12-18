import { useEffect, useRef, useState } from "react";
import { ChevronDown, Sparkles, X } from "lucide-react";
import { api } from "@/api/client";
import { encodeAttached } from "./images";
import type { NewSession, Session } from "@/types";
import { GitHubIcon, JiraIcon, SlackIcon } from "@/components/ui/BrandIcons";
import Composer, { useAttachments } from "./Composer";
import { Lightbox } from "./Lightbox";
import { toast } from "@/components/ui/Dialogs";
import { useDraft } from "./draft";
import { agentKind, ModelSelect } from "./ModelSelect";
import { useStore } from "@/store/storeContext";
import { agentLabel } from "@/lib/format/agent";

const contextIcon = { slack: SlackIcon, jira: JiraIcon, github: GitHubIcon } as const;

export default function DraftChat({ projectId }: { projectId: string }) {
  const store = useStore();
  const { project, drafts, draftStarted, refresh } = store;
  const projectItem = project(projectId);
  const preset = drafts[projectId] ?? { projectId };
  const [text, setText] = useDraft(`new.${projectId}`, preset.prompt ?? "");
  const [context, setContext] = useState(preset.context);
  const [model, setModel] = useState(projectItem?.default_model ?? "");
  const att = useAttachments();
  const [busy, setBusy] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [picked, setPicked] = useState("");

  // A new preset (e.g. "Ask about this" from Slack) replaces the text; reopening keeps what was
  // typed.
  const seenPrompt = useRef(preset.prompt);
  useEffect(() => {
    if (preset.prompt !== seenPrompt.current) {
      seenPrompt.current = preset.prompt;
      setText(preset.prompt ?? "");
    }
    setContext(preset.context);
  }, [preset.prompt, preset.context]);
  useEffect(() => {
    setModel(projectItem?.default_model ?? "");
  }, [projectItem?.default_model]);

  if (!projectItem) return <div className="p-6 text-ink-3">Project not found.</div>;
  const node = store.state.nodes.find((node) => node.id === projectItem.node_id);
  const agents = node?.agents ?? [];
  // New chats start on whichever agent this project used last (falling back to its default).
  const lastUsedAgent = store.state.sessions
    .filter(
      (session) =>
        session.project_id === projectItem.id &&
        agents.some((agentInfo) => agentInfo.name === session.agent),
    )
    .reduce<Session | undefined>(
      (latest, session) => (!latest || session.created_at > latest.created_at ? session : latest),
      undefined,
    )?.agent;
  const defaultAgent = lastUsedAgent || projectItem.default_agent || agents[0]?.name || "";
  const agent = picked && agents.some((agent) => agent.name === picked) ? picked : defaultAgent;
  const kind = agentKind(store.state, projectItem.node_id, agent);
  const ws = preset.workstream_id ? store.workstream(preset.workstream_id) : undefined;

  const start = async (typed: string, voice?: Partial<NewSession>) => {
    const prompt = [context?.text, typed.trim()].filter(Boolean).join("\n\n");
    if (!prompt && !voice) return;
    const session = await api.createSession({
      project_id: projectItem.id,
      prompt,
      ...(await encodeAttached(att.imgs)),
      ...(agent !== defaultAgent ? { agent } : {}),
      ...(model && (agent !== defaultAgent || model !== projectItem.default_model)
        ? { model }
        : {}),
      ...(preset.workstream_id ? { workstream_id: preset.workstream_id } : {}),
      ...(preset.ticket_keys?.length ? { ticket_keys: preset.ticket_keys } : {}),
      ...voice,
    });
    setText("");
    att.clear();
    await refresh();
    draftStarted(projectItem.id, session.id);
  };
  const send = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await start(text);
    } catch (error: any) {
      toast(`Could not start the chat: ${error?.message ?? error}`, "error");
    } finally {
      setBusy(false);
    }
  };
  // One tap: the note is uploaded and the chat opens at once. The hub transcribes it in the GPU
  // queue ("Transcribing… (2nd in queue)" in the chat) and starts the chat when the words are in.
  const sendVoice = async (
    audio: Blob,
    clip: { peaks: number[]; duration: number; url: string },
  ) => {
    if (busy) return;
    setBusy(true);
    try {
      const type = audio.type.split(";")[0] || "audio/webm";
      const file = new File([audio], `voice.${type.split("/")[1] || "webm"}`, { type });
      const uploaded = await api.upload(file);
      await start(text, {
        audio_id: uploaded.id,
        audio_type: type,
        audio_peaks: clip.peaks.map((peak) => Math.round(peak * 100) / 100),
        audio_duration: clip.duration,
      });
    } catch (error: any) {
      toast(`Could not start the chat: ${error?.message ?? error}`, "error");
    } finally {
      setBusy(false);
    }
  };
  const Icon =
    context?.icon && context.icon in contextIcon
      ? contextIcon[context.icon as keyof typeof contextIcon]
      : null;

  return (
    <div className="flex h-full flex-col" data-draft={projectItem.id}>
      <div
        className={
          "flex min-h-0 flex-1 flex-col items-center " + "justify-center gap-3 px-4 text-center"
        }
      >
        <span
          className={
            "flex h-12 w-12 items-center justify-center rounded-xl " +
            "text-lg font-bold text-canvas shadow-card"
          }
          style={{ backgroundColor: projectItem.color || "#a277ff" }}
        >
          {projectItem.logo ? (
            <img
              src={`/api/images/${projectItem.logo}`}
              alt=""
              className="h-full w-full rounded-xl object-cover"
            />
          ) : (
            projectItem.name.charAt(0).toUpperCase()
          )}
        </span>
        <div className="text-lg font-medium text-ink">New chat in {projectItem.name}</div>
        <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-ink-3">
          {agents.length > 1 ? (
            <label
              className="badge relative cursor-pointer pr-1 hover:border-white/25"
              title="Which agent runs this chat"
            >
              <span className="text-ink-3">Agent</span>
              <select
                aria-label="Agent"
                className="cursor-pointer appearance-none bg-transparent pr-4 text-ink outline-none"
                value={agent}
                onChange={(event) => {
                  setPicked(event.target.value);
                  setModel(
                    event.target.value === defaultAgent ? (projectItem.default_model ?? "") : "",
                  );
                }}
              >
                {agents.map((agent) => (
                  <option key={agent.name} value={agent.name} className="bg-raised">
                    {agentLabel(agent.name, agents)}
                    {agent.name === defaultAgent ? " (default)" : ""}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={11}
                className="pointer-events-none absolute right-1.5 text-ink-2"
              />
            </label>
          ) : (
            <span className="badge">
              {agent}
              {kind === "copilot" ? " · Copilot" : ""}
            </span>
          )}
          {ws ? (
            <span className="badge">{ws.name}</span>
          ) : (
            <span className="badge">
              <Sparkles size={11} />
              Auto-sorts into a workstream
            </span>
          )}
          {preset.ticket_keys?.map((ticket_key) => (
            <span key={ticket_key} className="badge font-mono">
              {ticket_key}
            </span>
          ))}
        </div>
      </div>

      <Composer
        text={text}
        setText={setText}
        att={att}
        onSend={send}
        onVoice={sendVoice}
        canSend={!!(text.trim() || context)}
        busy={busy}
        placeholder={`Message ${projectItem.name}…`}
        autoFocus
        onImage={setLightbox}
        tools={
          <ModelSelect
            value={model}
            onChange={setModel}
            kind={kind}
            fallback={agent === defaultAgent ? projectItem.default_model : undefined}
            up
            className="w-auto"
          />
        }
        above={
          context && (
            <div
              className={
                "mb-2 flex items-start gap-2 rounded-lg border " +
                "border-white/[0.08] bg-white/[0.03] px-3 py-2 " +
                "text-left text-xs text-ink-2"
              }
            >
              {Icon ? <Icon size={14} className="mt-0.5 shrink-0" /> : null}
              <div className="min-w-0 flex-1">
                <div className="mb-0.5 font-medium text-ink-2">{context.label}</div>
                <div className="line-clamp-3 whitespace-pre-wrap">{context.text}</div>
              </div>
              <button
                aria-label="Remove context"
                className="icon-btn h-5 w-5"
                onClick={() => setContext(undefined)}
              >
                <X size={12} />
              </button>
            </div>
          )
        }
      />
      {lightbox && <Lightbox src={lightbox} onClose={() => setLightbox(null)} />}
    </div>
  );
}
