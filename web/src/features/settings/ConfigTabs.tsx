// Settings tabs for hub options that used to live only in hub.toml. The hub keeps what is saved
// here (internal/hub/settings.go); hub.toml only supplies the defaults.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronRight,
  Mic,
  MessagesSquare,
  PanelLeft,
  Play,
  RouteOff,
  Sparkles,
  Wrench,
} from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "@/api/client";
import { useStore } from "@/store/storeContext";
import { setSingleProject, useSingleProject } from "@/lib/singleProject";
import { capitalize } from "@/lib/format/text";
import { ago } from "@/lib/format/time";
import { joinCommand, mergeSkills, skillsBySpread, splitCommand } from "./settingsUtil";
import { ProjectAvatar } from "@/components/ui/avatars";
import { OnlineDot } from "@/components/ui/indicators";
import { toast } from "@/components/ui/Dialogs";
import type {
  AIHealth,
  HubSettings,
  SettingsPayload,
  SettingsSection,
  TranscribeSettings,
  TranscribeTestResult,
} from "@/types";

export type SettingsTab = "general" | "voice" | "jeff" | "skills" | "chats" | "toolbox" | "sidebar";

export const SETTINGS_TABS: { id: SettingsTab; label: string; icon?: ReactNode }[] = [
  { id: "general", label: "General" },
  { id: "voice", label: "Voice notes", icon: <Mic size={13} /> },
  { id: "jeff", label: "Jeff", icon: <Bot size={13} /> },
  { id: "skills", label: "Skills", icon: <Sparkles size={13} /> },
  { id: "chats", label: "Chats", icon: <MessagesSquare size={13} /> },
  { id: "toolbox", label: "Toolbox", icon: <Wrench size={13} /> },
  { id: "sidebar", label: "Sidebar", icon: <PanelLeft size={13} /> },
];

export function TabBar({ tab, onTab }: { tab: SettingsTab; onTab: (tab: SettingsTab) => void }) {
  // On phones the bar scrolls sideways; keep the open tab visible (e.g. arriving on Toolbox).
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);
  return (
    <div
      role="tablist"
      className="-mx-1 flex gap-1 overflow-x-auto border-b border-white/[0.07] px-1"
    >
      {SETTINGS_TABS.map((item) => (
        <button
          key={item.id}
          role="tab"
          ref={tab === item.id ? active : undefined}
          aria-selected={tab === item.id}
          onClick={() => onTab(item.id)}
          className={
            "-mb-px flex min-h-10 shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm " +
            (tab === item.id
              ? "border-ink text-ink"
              : "border-transparent text-ink-3 hover:text-ink-2")
          }
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({
  on,
  onChange,
  label,
  disabled,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <input
      type="checkbox"
      role="switch"
      aria-label={label}
      checked={on}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

/** One flat row: title + muted detail on the left, control on the right. */
function SettingRow({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-10 items-center gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-sm text-ink">{title}</div>
        {detail && <div className="text-2xs text-ink-3">{detail}</div>}
      </div>
      {children}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1 px-3 py-2.5">
      <label className="label">{label}</label>
      {children}
      {hint && <p className="text-2xs text-ink-3">{hint}</p>}
    </div>
  );
}

function Status({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span className={"flex items-center gap-1 text-2xs " + (ok ? "text-ok" : "text-warn")}>
      {ok ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
      {children}
    </span>
  );
}

/** What the hub's passive monitor saw of Jeff or Whisper lately. */
function HealthRow({ health }: { health?: AIHealth }) {
  if (!health || health.status === "off") return null;
  const ok = health.status === "ok";
  const speed = health.median_ms ? ` · median ${health.median_ms} ms` : "";
  return (
    <SettingRow title="Recent calls" detail={health.error && capitalize(health.error)}>
      <Status ok={ok}>
        {ok ? "Healthy" : health.status === "down" ? "Down" : "Slow"}
        {speed}
      </Status>
    </SettingRow>
  );
}

const message = (error: unknown) => (error as Error)?.message ?? String(error);

/** The hub's settings, loaded once per tab. */
export function useSettingsPayload() {
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api.settings().then(
      (payload) => live && setData(payload),
      (failure) => live && setError(message(failure)),
    );
    return () => {
      live = false;
    };
  }, []);
  return { data, setData, error };
}

function Loading({ error }: { error: string }) {
  return (
    <p className={"text-xs " + (error ? "text-err" : "text-ink-3")}>
      {error || "Loading settings…"}
    </p>
  );
}

/** A section's draft: edit freely, Save sends it to the hub and applies it at once. */
function useSection<S extends SettingsSection>(
  section: S,
  data: SettingsPayload,
  onData: (payload: SettingsPayload) => void,
  after?: () => void,
) {
  const [draft, setDraft] = useState<HubSettings[S]>(data.settings[section]);
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(data.settings[section]);
  const patch = (change: Partial<HubSettings[S]>) => setDraft((prev) => ({ ...prev, ...change }));
  const commit = async () => {
    setSaving(true);
    try {
      const next = await api.saveSettings(section, draft);
      onData(next);
      setDraft(next.settings[section]);
      toast("Saved", "ok");
      after?.();
    } catch (error) {
      toast(message(error), "error");
    } finally {
      setSaving(false);
    }
  };
  return { draft, patch, dirty, saving, commit };
}

function SaveBar({
  dirty,
  saving,
  onSave,
}: {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
}) {
  return (
    <div className="flex items-center justify-end gap-2">
      <span className="text-2xs text-ink-3">
        {dirty ? "Unsaved changes" : "Saved to the hub, no restart needed"}
      </span>
      <button className="btn btn-primary" disabled={!dirty || saving} onClick={onSave}>
        {saving ? "Saving…" : "Save"}
      </button>
    </div>
  );
}

export function VoiceTab() {
  const page = useSettingsPayload();
  if (!page.data) return <Loading error={page.error} />;
  return <VoiceForm data={page.data} onData={page.setData} />;
}

function VoiceForm({
  data,
  onData,
}: {
  data: SettingsPayload;
  onData: (payload: SettingsPayload) => void;
}) {
  const store = useStore();
  const { draft, patch, dirty, saving, commit } = useSection(
    "transcribe",
    data,
    onData,
    () => void store.refresh(), // the mic button follows the new setting
  );
  const defaults = data.defaults.transcribe;
  const [command, setCommand] = useState(() => joinCommand(draft.cmd));
  const [test, setTest] = useState<TranscribeTestResult | null>(null);
  const [testing, setTesting] = useState(false);
  const setCmd = (text: string) => {
    setCommand(text);
    patch({ cmd: splitCommand(text) });
  };
  const runTest = async () => {
    setTesting(true);
    try {
      const sample: TranscribeSettings = { ...draft, enabled: true };
      setTest(await api.testTranscribe(sample));
    } catch (error) {
      setTest({ ok: false, ms: 0, error: message(error) });
    } finally {
      setTesting(false);
    }
  };
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h2 className="section-heading">Voice notes</h2>
        <p className="text-xs text-ink-3">
          Record on the phone, the hub turns it into text with Whisper.
        </p>
        <div className="card divide-y divide-white/[0.05]">
          <SettingRow title="Transcribe voice notes" detail="Off hides the mic button in chats">
            <Switch
              on={draft.enabled}
              onChange={(enabled) => patch({ enabled })}
              label="Transcribe voice notes"
            />
          </SettingRow>
          {draft.enabled && (
            <>
              <SettingRow
                title="Engine"
                detail="A Whisper server on your network, or a local command"
              >
                <select
                  className="input w-40"
                  value={draft.mode}
                  onChange={(event) => patch({ mode: event.target.value as "url" | "cmd" })}
                >
                  <option value="url">Whisper server</option>
                  <option value="cmd">Local command</option>
                </select>
              </SettingRow>
              {draft.mode === "url" ? (
                <>
                  <Field
                    label="Server URL"
                    hint="whisper.cpp /inference, or OpenAI-style /v1/audio/transcriptions"
                  >
                    <input
                      className="input font-mono"
                      value={draft.url}
                      placeholder={defaults.url || "http://host:8080/inference"}
                      onChange={(event) => patch({ url: event.target.value })}
                    />
                  </Field>
                  <Field label="Model" hint="Optional, sent as the model field">
                    <input
                      className="input font-mono"
                      placeholder="whisper-1"
                      value={draft.model}
                      onChange={(event) => patch({ model: event.target.value })}
                    />
                  </Field>
                </>
              ) : (
                <Field label="Command" hint="{file} is replaced with the audio path">
                  <input
                    className="input font-mono"
                    value={command}
                    placeholder="/opt/switchboard/transcribe.sh {file}"
                    onChange={(event) => setCmd(event.target.value)}
                  />
                </Field>
              )}
              <SettingRow title="Timeout" detail="Give up after this long">
                <input
                  className="input w-24 font-mono"
                  value={draft.timeout}
                  placeholder="120s"
                  onChange={(event) => patch({ timeout: event.target.value })}
                />
              </SettingRow>
              <HealthRow health={data.status.ai_health?.find((s) => s.service === "whisper")} />
              <SettingRow title="Test" detail="Sends half a second of silence with these values">
                {test && (
                  <Status ok={test.ok}>
                    {test.ok
                      ? `Works · ${(test.ms / 1000).toFixed(1)} s`
                      : (test.error ?? "Failed")}
                  </Status>
                )}
                <button className="btn btn-sm" disabled={testing} onClick={runTest}>
                  <Play size={12} />
                  {testing ? "Testing…" : "Run test"}
                </button>
              </SettingRow>
            </>
          )}
        </div>
      </section>
      <SaveBar dirty={dirty} saving={saving} onSave={commit} />
    </div>
  );
}

export function JeffTab() {
  const page = useSettingsPayload();
  if (!page.data) return <Loading error={page.error} />;
  return <JeffForm data={page.data} onData={page.setData} />;
}

function JeffForm({
  data,
  onData,
}: {
  data: SettingsPayload;
  onData: (payload: SettingsPayload) => void;
}) {
  const { draft, patch, dirty, saving, commit } = useSection("jeff", data, onData);
  const defaults = data.defaults.jeff;
  const jeff = data.status.jeff;
  const { agree, total } = jeff.accuracy;
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h2 className="section-heading">Jeff</h2>
        <p className="text-xs text-ink-3">
          A small local model that sorts new chats. Folder rules always run first.
        </p>
        <div className="card divide-y divide-white/[0.05]">
          <SettingRow title="Route new chats with Jeff" detail="Off uses folder rules only">
            <Switch
              on={draft.enabled}
              onChange={(enabled) => patch({ enabled })}
              label="Route new chats with Jeff"
            />
          </SettingRow>
          {draft.enabled && (
            <>
              <SettingRow
                title="Status"
                detail={jeff.url ? `Saved server ${jeff.url}` : "No server set"}
              >
                {jeff.url && (
                  <Status ok={jeff.reachable}>
                    {jeff.reachable
                      ? `Running · ${jeff.ms} ms to answer`
                      : `Not reachable${jeff.error ? ` · ${jeff.error}` : ""}`}
                  </Status>
                )}
              </SettingRow>
              <HealthRow health={data.status.ai_health?.find((s) => s.service === "jeff")} />
              <Field label="Server URL" hint="Leave as is unless Jeff runs on another machine">
                <input
                  className="input font-mono"
                  value={draft.url}
                  placeholder={defaults.url || "http://127.0.0.1:8095"}
                  onChange={(event) => patch({ url: event.target.value })}
                />
              </Field>
              <SettingRow
                title="Timeout"
                detail="Per pick; on timeout the chat falls back to rules"
              >
                <input
                  className="input w-24 font-mono"
                  value={draft.timeout}
                  placeholder="500ms"
                  onChange={(event) => patch({ timeout: event.target.value })}
                />
              </SettingRow>
              {(
                [
                  ["pick_workstream", "Pick the workstream", "Groups the chat with related work"],
                  ["pick_role", "Pick the role", "e.g. Mordecai Engineer, Generalist"],
                  ["pick_skill", "Pick a skill", "Hints one skill in the first turn"],
                ] as const
              ).map(([key, title, detail]) => (
                <SettingRow key={key} title={title} detail={detail}>
                  <Switch
                    on={draft[key]}
                    onChange={(value) => patch({ [key]: value })}
                    label={title}
                  />
                </SettingRow>
              ))}
            </>
          )}
        </div>
        {total > 0 && (
          <p className="text-2xs text-ink-3">
            Accuracy so far: {agree} of {total} workstream picks matched the later analysis (
            {Math.round((agree / total) * 100)}%).
          </p>
        )}
      </section>
      <SaveBar dirty={dirty} saving={saving} onSave={commit} />
    </div>
  );
}

const LOG_DAYS = [30, 90, 365, 0];
const TITLE_MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5"];

export function ChatsTab() {
  const page = useSettingsPayload();
  if (!page.data) return <Loading error={page.error} />;
  return <ChatsForm data={page.data} onData={page.setData} />;
}

function ChatsForm({
  data,
  onData,
}: {
  data: SettingsPayload;
  onData: (payload: SettingsPayload) => void;
}) {
  const { draft, patch, dirty, saving, commit } = useSection("chats", data, onData);
  const days = LOG_DAYS.includes(draft.chat_log_days)
    ? LOG_DAYS
    : [...LOG_DAYS, draft.chat_log_days].sort((first, second) => first - second);
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h2 className="section-heading">Chats</h2>
        <div className="card divide-y divide-white/[0.05]">
          <SettingRow
            title="Early titles"
            detail="Haiku names the chat after the 3rd and 10th message"
          >
            <Switch
              on={draft.early_titles}
              onChange={(early_titles) => patch({ early_titles })}
              label="Early titles"
            />
          </SettingRow>
          {draft.early_titles && (
            <SettingRow title="Title model" detail="A full model id, not an alias">
              <input
                className="input w-52 font-mono"
                list="title-models"
                value={draft.title_model}
                onChange={(event) => patch({ title_model: event.target.value })}
              />
              <datalist id="title-models">
                {TITLE_MODELS.map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
            </SettingRow>
          )}
          <SettingRow
            title="Keep a chat log"
            detail="Deleted chats leave a row with summary, cost and routing"
          >
            <Switch
              on={draft.chat_log}
              onChange={(chat_log) => patch({ chat_log })}
              label="Keep a chat log"
            />
          </SettingRow>
          {draft.chat_log && (
            <SettingRow title="Keep log rows for" detail="Older rows are removed once a day">
              <select
                className="input w-32"
                value={draft.chat_log_days}
                onChange={(event) => patch({ chat_log_days: Number(event.target.value) })}
              >
                {days.map((count) => (
                  <option key={count} value={count}>
                    {count === 0 ? "Forever" : `${count} days`}
                  </option>
                ))}
              </select>
            </SettingRow>
          )}
          <SettingRow
            title="Generalist role"
            detail="Adds a catch-all role to the Personal project; turning it off keeps existing roles"
          >
            <Switch
              on={draft.generalist}
              onChange={(generalist) => patch({ generalist })}
              label="Generalist role"
            />
          </SettingRow>
          <SettingRow
            title="Route Personal chats with Qwen"
            detail="The local Qwen model picks the role, workstream and model; off falls back to Jeff when the GPU is free"
          >
            <Switch
              on={draft.qwen_routing}
              onChange={(qwen_routing) => patch({ qwen_routing })}
              label="Route Personal chats with Qwen"
            />
          </SettingRow>
        </div>
      </section>
      <SaveBar dirty={dirty} saving={saving} onSave={commit} />
    </div>
  );
}

export function SidebarTab() {
  const { state } = useStore();
  const pinned = useSingleProject();
  // A project that was deleted counts as no pin: the rail falls back to its normal view.
  const single = state.projects.some((project) => project.id === pinned) ? pinned : "";
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h2 className="section-heading">Sidebar</h2>
        <p className="text-xs text-ink-3">
          For a one-project setup: hide the project header and show its tabs at the top. Saved in
          this browser.
        </p>
        <div className="card divide-y divide-white/[0.05]">
          <SettingRow title="Single project" detail="Other projects stay reachable from Settings">
            <Switch
              on={!!single}
              onChange={(on) => setSingleProject(on ? (state.projects[0]?.id ?? "") : "")}
              label="Single project"
              disabled={!state.projects.length}
            />
          </SettingRow>
          {single &&
            state.projects.map((project) => (
              <label
                key={project.id}
                className="flex min-h-10 cursor-pointer items-center gap-3 px-3 py-2"
              >
                <ProjectAvatar pick={project} size="sm" />
                <span className="min-w-0 flex-1 truncate text-sm text-ink">{project.name}</span>
                <input
                  type="radio"
                  name="single-project"
                  checked={single === project.id}
                  onChange={() => setSingleProject(project.id)}
                />
              </label>
            ))}
        </div>
      </section>
    </div>
  );
}

export function SkillsTab() {
  const { state } = useStore();
  const page = useSettingsPayload();
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [closed, setClosed] = useState<string[]>([]);
  const disabled = page.data?.settings.skills.disabled;
  const routeSkills = page.data?.route_skills;
  const spread = useMemo(
    () => skillsBySpread(state.nodes, routeSkills ?? [], filter),
    [state.nodes, routeSkills, filter],
  );
  const orphans = useMemo(
    () =>
      page.data
        ? mergeSkills(state.nodes, page.data.route_skills, disabled ?? []).filter(
            (skill) => !skill.installed && skill.name.includes(filter.trim().toLowerCase()),
          )
        : [],
    [state.nodes, page.data, disabled, filter],
  );
  if (!page.data) return <Loading error={page.error} />;
  const toggle = async (name: string, on: boolean) => {
    const next = on
      ? page.data!.settings.skills.disabled.filter((item) => item !== name)
      : [...page.data!.settings.skills.disabled, name];
    setBusy(true);
    try {
      page.setData(await api.saveSettings("skills", { disabled: next }));
    } catch (error) {
      toast(message(error), "error");
    } finally {
      setBusy(false);
    }
  };
  const reporting = state.nodes.filter((node) => node.skills?.length);
  const silent = state.nodes
    .filter((node) => !node.skills?.length)
    .map((node) => ({ label: node.hostname || node.id }));
  const shown = spread.filter((set) => set.skills.length);
  const distinct = new Set(
    state.nodes.flatMap((node) => (node.skills ?? []).map((skill) => skill.name)),
  ).size;
  const flip = (id: string) =>
    setClosed((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  const row = (skill: { name: string; description: string; jeff: boolean }) => {
    const on = !disabled!.includes(skill.name);
    const used = page.data?.skill_usage?.[skill.name.split(":").pop()!];
    return (
      <div key={skill.name}>
        <div className="flex min-h-10 items-center gap-3 px-4 py-2">
          <Link
            to={`/settings/skills/${encodeURIComponent(skill.name)}`}
            className="min-w-0 flex-1 text-left"
          >
            <div className="flex items-center gap-1.5">
              <span className={`truncate font-mono text-[13px] ${on ? "text-ink" : "text-ink-3"}`}>
                {skill.name}
              </span>
              {!skill.jeff && on && (
                <span title="Jeff doesn't route to it" className="shrink-0 text-ink-4">
                  <RouteOff size={12} strokeWidth={1.75} aria-hidden />
                  <span className="sr-only">Jeff doesn't route to it</span>
                </span>
              )}
            </div>
            {skill.description && (
              <div className="truncate text-2xs text-ink-3">{skill.description}</div>
            )}
          </Link>
          <span
            className={`w-16 shrink-0 text-right text-2xs leading-tight tabular-nums ${
              used ? "text-ink-3" : "text-ink-4"
            }`}
          >
            {used ? (
              <>
                <span className="text-ink-2">{used.count}×</span>
                <br />
                {ago(used.last)}
              </>
            ) : (
              "Not used"
            )}
          </span>
          <Switch
            on={on}
            onChange={(next) => toggle(skill.name, next)}
            label={`Use ${skill.name} on every node`}
            disabled={busy}
          />
        </div>
      </div>
    );
  };
  return (
    <div className="space-y-4">
      <section className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="section-heading">Skills</h2>
            <p className="text-xs text-ink-3">
              What each node can use. Off applies to every node: Jeff stops suggesting it and new
              Claude chats can't load it.{" "}
              <RouteOff size={11} strokeWidth={1.75} className="inline align-[-1px]" aria-hidden />{" "}
              Jeff doesn't route to it.
            </p>
          </div>
          <input
            className="input w-48 max-sm:w-full"
            placeholder="Filter skills…"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        </div>
        {shown.map((set) => {
          const open = !closed.includes(set.key) || !!filter.trim();
          return (
            <section key={set.key} className="card overflow-hidden">
              <button
                type="button"
                onClick={() => flip(set.key)}
                aria-expanded={open}
                className={`card-header w-full text-left transition-colors hover:bg-white/[0.02] ${
                  open ? "" : "border-b-0"
                }`}
              >
                <ChevronRight
                  size={14}
                  className={`shrink-0 text-ink-4 transition-transform ${open ? "rotate-90" : ""}`}
                />
                <span className="shrink-0 text-sm text-ink">
                  {set.everywhere ? "Every node" : set.nodes.length === 1 ? "Only on" : "On"}
                </span>
                <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
                  {set.nodes.map((node) => (
                    <span
                      key={node.id}
                      className="flex items-center gap-1.5 text-xs text-ink-2"
                      title={node.online ? node.agents.join(", ") : "offline · last list it sent"}
                    >
                      <OnlineDot online={node.online} />
                      {node.label}
                    </span>
                  ))}
                </span>
                <span className="ml-auto shrink-0 text-2xs tabular-nums text-ink-3">
                  {filter.trim() ? `${set.count} of ${set.total}` : set.total}{" "}
                  {set.total === 1 ? "skill" : "skills"}
                </span>
              </button>
              {open && <div className="divide-y divide-white/[0.04]">{set.skills.map(row)}</div>}
            </section>
          );
        })}
        {orphans.length > 0 && (
          <section className="card overflow-hidden">
            <div className="card-header">
              <span className="text-sm text-ink">Not on any node</span>
              <span className="text-2xs text-ink-3">
                switched off earlier, kept so you can undo
              </span>
            </div>
            <div className="divide-y divide-white/[0.04]">
              {orphans.map((skill) => row({ name: skill.name, description: "", jeff: skill.jeff }))}
            </div>
          </section>
        )}
        {!shown.length && !orphans.length && (
          <p className="card px-4 py-4 text-xs text-ink-3">
            {reporting.length
              ? "No skill matches that filter."
              : "No skills reported yet. Nodes list them when they connect; update a node that stays empty."}
          </p>
        )}
        <p className="text-2xs text-ink-3">
          {distinct} {distinct === 1 ? "skill" : "skills"} across {reporting.length}{" "}
          {reporting.length === 1 ? "node" : "nodes"}.
          {silent.length > 0 &&
            ` ${silent.map((node) => node.label).join(", ")} ${
              silent.length === 1 ? "reports" : "report"
            } none.`}{" "}
          Install new ones on a node with the agent's plugin command.
        </p>
      </section>
    </div>
  );
}
