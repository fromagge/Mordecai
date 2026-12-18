import { registerBackTarget } from "@/lib/gesture/backTarget";
import { InjectionProject } from "./ChatMemory";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Loader2,
  Hourglass,
  Mail,
  MoreHorizontal,
  PanelBottom,
  PanelRight,
  Pencil,
  Square,
  SquareTerminal,
  Star,
  Columns2,
  StopCircle,
  AppWindow,
} from "lucide-react";
import { api } from "@/api/client";
import type { Session } from "@/types";
import { buildBlocks } from "./trace";
import { ViewScreen } from "./ViewScreen";
import { chatViews, latestViews, usePublishViews, useTrackViews } from "./viewTrack";
import { encodeAttached, type Attached } from "./images";
import { useIsMobile, useIsTouch, useMedia } from "@/lib/media";
import { DRAWER_QUERY } from "@/features/rail/railConstants";
import { useMobileBarSlot } from "@/features/shell/mobileBarSlot";
import { primaryTicket } from "@/lib/tree";
import { getNetSpeed } from "@/lib/netSpeed";
import { cn, rid } from "@/lib/util";
import { type VoiceDraft, VoiceNoteRow } from "./VoiceNote";
import { PendingChat } from "./PendingChat";
import { notStarted, pendingLabel } from "./pending";
import Composer, { useAttachments } from "./Composer";
import QuestionCard from "./QuestionCard";
import DeleteChatsCard, { DELETE_CHATS } from "./DeleteChatsCard";
import CompressCard, { COMPRESS } from "./CompressCard";
import { menuAt, menuBelow, type MenuItem } from "@/components/ui/ContextMenu";
import { toast, toastError } from "@/components/ui/Dialogs";
import { LimitBanner } from "./LimitBanner";
import { SignInBanner } from "./SignInBanner";
import { ContextMeter } from "./ContextMeter";
import { LongChatBanner } from "./LongChatBanner";
import { CompressBanner } from "./CompressBanner";
import { ContinuedFrom, ContinuedIn } from "./ChatThread";
import { PlanTree } from "./PlanTree";
import { dismissLongChat, dismissedAt, longChatDue } from "@/lib/longChat";
import { agentKind, ModelSelect } from "./ModelSelect";
import { type Answer } from "./PermissionCard";
import { ToolLive } from "./ToolCard";
import { useDraft } from "./draft";
import { type SendToTab, sendTargets } from "./SendMenu";
import { type RowCtx, Rows } from "./ChatRows";
import { AgentSwitch, agentMenuItem } from "./AgentSwitch";
import { AssistantText } from "./ChatBlocks";
import { Lightbox } from "./Lightbox";
import { useSessionCache, useStore } from "@/store/storeContext";
import {
  cancelCompress,
  descendants,
  sessionMenu,
  setChatAutoApprove,
  star,
} from "@/lib/actions/sessionActions";
import { fmtMinutes } from "./traceFormat";
import { sortedEvents, splitStreamTail, tailStreaming } from "./streaming";
import { StatusDot, backgroundLabel, statusLabel } from "@/components/ui/status";
import { getHub } from "@/api/wsHub";

const ContextPanel = lazy(() => import("./ContextPanel"));
export default function ChatView({ sessionId }: { sessionId: string }) {
  const store = useStore();
  const {
    session,
    patchSession,
    resolvePerm,
    addPending,
    loadEarlier,
    state,
    openTab,
    openTui,
    ctxOpen,
    setCtxOpen,
  } = store;
  const sessionItem = session(sessionId);
  const project = state.projects.find((project) => project.id === sessionItem?.project_id);
  const { events, pending, earliest, loadingEarlier } = useSessionCache(sessionId);
  const mobile = useIsMobile();
  const drawer = useMedia(DRAWER_QUERY);
  const barSlot = useMobileBarSlot();
  const touch = useIsTouch();
  const [text, setText] = useDraft(`chat.${sessionId}`);
  const [uploading, setUploading] = useState(false);
  const [voices, setVoices] = useState<VoiceDraft[]>([]);
  const [atBottom, setAtBottom] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const att = useAttachments();
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const panelIsOpen = mobile ? sheet : ctxOpen;
  // The phone sheet stays mounted while it slides back down, unless a drag already took it away.
  const [sheetLeaving, setSheetLeaving] = useState(false);
  const wasOpen = useRef(false);
  const skipExit = useRef(false);
  useEffect(() => {
    const closed = wasOpen.current && !sheet;
    wasOpen.current = sheet;
    if (!closed || !mobile || skipExit.current) {
      skipExit.current = false;
      return;
    }
    setSheetLeaving(true);
    const timer = window.setTimeout(() => setSheetLeaving(false), 250);
    return () => window.clearTimeout(timer);
  }, [sheet, mobile]);
  useEffect(() => {
    if (!drawer) return;
    const setOpen = (open: boolean) => (mobile ? setSheet(open) : setCtxOpen(open));
    const left = () => setOpen(true);
    window.addEventListener("sw:swipe-left", left);
    // A right swipe closes the open panel instead of opening the nav drawer.
    const unregister = registerBackTarget(() =>
      panelIsOpen ? { commit: () => setOpen(false) } : undefined,
    );
    return () => {
      window.removeEventListener("sw:swipe-left", left);
      unregister();
    };
  }, [drawer, mobile, panelIsOpen, setCtxOpen]);
  const [params] = useSearchParams();
  const targetSeq = Number(params.get("seq")) || 0;
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const anchor = useRef<{ h: number; top: number } | null>(null);
  const scrolledTo = useRef(0);

  const [waited, setWaited] = useState(false);
  useEffect(() => {
    setWaited(false);
    const setTimeoutItem = window.setTimeout(() => setWaited(true), 1200);
    return () => window.clearTimeout(setTimeoutItem);
  }, [sessionId]);

  const sorted = useMemo(() => sortedEvents(events.values()), [events]);
  const { head, tail } = useMemo(() => splitStreamTail(sorted), [sorted]);
  const headKey = `${head.length}:${head[head.length - 1]?.seq ?? 0}`;
  const headRef = useRef(head);
  headRef.current = head;
  const trace = useMemo(() => buildBlocks(headRef.current, pending), [headKey, pending]);
  const { blocks, header, warning, stall, signIn, pendingPermissions, pendingQuestion, seqs } =
    trace;
  const streaming = tail.length ? tailStreaming(trace, tail) : trace.streaming;
  useTrackViews(sessionId, blocks);
  const views = useMemo(() => chatViews(blocks), [blocks]);
  usePublishViews(sessionId, views);

  useLayoutEffect(() => {
    stick.current = !targetSeq;
    scrolledTo.current = 0;
  }, [sessionId, targetSeq]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (anchor.current) {
      el.scrollTop = anchor.current.top + (el.scrollHeight - anchor.current.h);
      anchor.current = null;
      return;
    }
    if (targetSeq && scrolledTo.current !== targetSeq) {
      const hit = [...el.querySelectorAll<HTMLElement>("[data-seq]")]
        .filter((element) => Number(element.dataset.seq) <= targetSeq)
        .pop();
      if (hit) {
        hit.scrollIntoView({ block: "center" });
        scrolledTo.current = targetSeq;
        stick.current = false;
        return;
      }
    }
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, [blocks, streaming, targetSeq]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const pin = () => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    };
    const ro = new ResizeObserver(pin);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [sessionId, !!sessionItem]);

  const earlier = () => {
    const el = scroller.current;
    if (el) anchor.current = { h: el.scrollHeight, top: el.scrollTop };
    stick.current = false;
    loadEarlier(sessionId);
  };
  useEffect(() => {
    if (!loadingEarlier) anchor.current = null;
  }, [loadingEarlier]);

  const jump = () => {
    const el = scroller.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      stick.current = true;
      setAtBottom(true);
    }
  };

  const latest = useRef({ S: store, s: sessionItem });
  latest.current = { S: store, s: sessionItem };
  const [answered, setAnswered] = useState<string[]>([]);
  const answer = useCallback<Answer>(
    (requestId, behavior, opts) => {
      setAnswered((prev) => [...prev, requestId]);
      getHub().send({
        type: "session.permission",
        session_id: sessionId,
        request_id: requestId,
        behavior,
        message: opts?.message,
        always: opts?.always,
        answers: opts?.answers,
      });
      latest.current.S.resolvePerm(sessionId, requestId);
      const { S: ctx, s: session } = latest.current;
      if (opts?.chat && session) setChatAutoApprove(ctx, session, true);
    },
    [sessionId],
  );
  const onSend = useCallback<SendToTab>((text, anchorEl) => {
    const { S: ctx, s: session } = latest.current;
    if (!session) return;
    const sel = window.getSelection();
    const msg = anchorEl.parentElement;
    const picked =
      sel && !sel.isCollapsed && msg && sel.anchorNode && msg.contains(sel.anchorNode)
        ? sel.toString().trim()
        : "";
    const body = (picked || text).slice(0, 4000);
    const post = (target: Session | null) => {
      api
        .postNote(session.project_id, {
          body_md: `From “${session.title}”:\n\n${body}`,
          workstream_id: session.workstream_id || undefined,
          ticket_key: primaryTicket(session) || undefined,
          target_session_id: target?.id,
          author_session_id: session.id,
        })
        .then(
          () =>
            toast(
              target
                ? `Sent to “${target.title}” — included in its next turn`
                : "Shared with the workstream",
              "ok",
            ),
          (value) => toast(`Could not send: ${value?.message ?? value}`, "error"),
        );
    };
    menuBelow(anchorEl, sendTargets(ctx, session, post));
  }, []);
  const cwd = header.cwd ?? sessionItem?.cwd;
  const nodeId = sessionItem?.node_id;
  const projectId = sessionItem?.project_id;
  const ctx = useMemo<RowCtx>(
    () => ({ sessionId, answer, cwd, nodeId, projectId, onImage: setLightbox, onSend }),
    [sessionId, answer, cwd, nodeId, projectId, onSend],
  );
  void resolvePerm;

  const status = sessionItem?.status ?? "idle";
  const tui = status === "tui";
  const waiting = !!sessionItem && notStarted(sessionItem);
  const blocked = tui || waiting || (status === "exited" && !sessionItem?.cli_session_id);
  const term = state.terminals.find(
    (terminal) =>
      terminal.status === "open" &&
      terminal.title.startsWith("TUI") &&
      terminal.title.includes(sessionItem?.title ?? "\0"),
  );
  const deliver = async (trimItem: string, sending: Attached[]) => {
    let encoded;
    setUploading(sending.some((i) => i.kind === "file"));
    try {
      encoded = await encodeAttached(sending);
    } catch (error: any) {
      att.setErr(`Could not upload an attachment: ${error?.message ?? error}`);
      return false;
    } finally {
      setUploading(false);
    }
    const imgs = sending.filter((i) => i.kind === "image"),
      files = sending.filter((i) => i.kind === "file");
    // The local copy goes in before the send, so an echo that comes straight back (the mock
    // replies in the same tick) finds it and clears it instead of leaving a duplicate.
    addPending(
      sessionId,
      trimItem,
      imgs.length ? imgs.map((i) => i.url) : undefined,
      files.length
        ? files.map((i) => ({ name: i.file.name || "Pasted file", size: i.file.size }))
        : undefined,
    );
    getHub().send({ type: "session.input", session_id: sessionId, text: trimItem, ...encoded });
    patchSession(sessionId, { status: "running" });
    stick.current = true;
    return true;
  };
  // `about` leads the message with what it is about (the open view).
  const sendWith = async (about = "") => {
    const typed = text.trim();
    if ((!typed && !att.imgs.length) || blocked || uploading) return;
    if (!(await deliver(about + typed, att.imgs))) return;
    setText("");
    att.clear();
  };
  const send = () => sendWith();
  // One tap: the box clears at once and the note drops into the chat as a playable voice row;
  // once transcribed its words appear, then it is sent along with whatever was typed and attached.
  const voiceFiles = useRef(new Map<string, Attached[]>());
  const patchVoice = (id: string, patch: Partial<VoiceDraft>) =>
    setVoices((list) => list.map((v) => (v.id === id ? { ...v, ...patch } : v)));
  const dropVoice = (id: string) => {
    setVoices((list) => {
      list.filter((v) => v.id === id).forEach((v) => URL.revokeObjectURL(v.url));
      return list.filter((v) => v.id !== id);
    });
    voiceFiles.current.delete(id);
  };
  const transcribeVoice = (draft: VoiceDraft) => {
    patchVoice(draft.id, { error: undefined });
    const sending = voiceFiles.current.get(draft.id) ?? [];
    api
      .transcribe(draft.blob)
      .then(async (spoken) => {
        spoken = spoken.trim();
        if (!spoken && !draft.typed && !sending.length) throw new Error("No speech was heard");
        stick.current = true;
        patchVoice(draft.id, { text: spoken || " " });
      })
      .catch((reason) =>
        patchVoice(draft.id, {
          error: reason instanceof Error ? reason.message : String(reason),
        }),
      );
  };
  // The row calls this once its words have landed.
  const landVoice = async (draft: VoiceDraft) => {
    const sending = voiceFiles.current.get(draft.id) ?? [];
    await deliver([draft.typed, draft.text?.trim()].filter(Boolean).join(" "), sending);
    dropVoice(draft.id);
  };
  const sendVoice = (audio: Blob, clip: { peaks: number[]; duration: number; url: string }) => {
    if (blocked) return;
    const draft: VoiceDraft = {
      id: rid("voice"),
      blob: audio,
      url: clip.url,
      peaks: clip.peaks,
      duration: clip.duration,
      typed: text.trim(),
    };
    voiceFiles.current.set(draft.id, att.imgs);
    setText("");
    att.clear();
    stick.current = true;
    setVoices((list) => [...list, draft]);
    transcribeVoice(draft);
  };
  const interrupt = () => getHub().send({ type: "session.interrupt", session_id: sessionId });
  // Esc stops the running turn, like the Stop-turn button, when this chat is on
  // screen and nothing else (a dialog, menu or picker) is using Escape.
  useEffect(() => {
    if (status !== "running") return;
    const callback = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      if (!scroller.current?.getClientRects().length) return;
      event.preventDefault();
      interrupt();
      toast("Stopping the turn…", "ok");
    };
    window.addEventListener("keydown", callback);
    return () => window.removeEventListener("keydown", callback);
  }, [status, sessionId]);
  // After signing the agent back in, send the message that hit the expired login again.
  const lastAsk = [...blocks]
    .reverse()
    .find(
      (block): block is Extract<typeof block, { kind: "user" }> =>
        block.kind === "user" && !!block.text.trim() && !block.pending,
    )?.text;
  const retry = lastAsk
    ? () => {
        getHub().send({ type: "session.input", session_id: sessionId, text: lastAsk });
        addPending(sessionId, lastAsk);
        patchSession(sessionId, { status: "running" });
        stick.current = true;
      }
    : undefined;
  const setModel = (model: string) => {
    if (!sessionItem) return;
    const prev = sessionItem.model;
    patchSession(sessionId, { model });
    api.updateSession(sessionId, { model }).then(
      () => toast(`Model ${model} — applies from the next message`, "ok"),
      (value) => {
        patchSession(sessionId, { model: prev });
        toast(`Could not change model: ${value?.message ?? value}`, "error");
      },
    );
  };

  const [handingOff, setHandingOff] = useState(false);
  const sawRunning = useRef(false);
  const [dismissTick, setDismissTick] = useState(0);
  useEffect(() => {
    if (!handingOff) return;
    if (status === "running") sawRunning.current = true;
    else if (sawRunning.current) {
      sawRunning.current = false;
      setHandingOff(false);
    }
  }, [handingOff, status]);
  const continueFresh = () => {
    setHandingOff(true);
    sawRunning.current = false;
    api.handoff(sessionId).then(
      () => patchSession(sessionId, { status: "running" }),
      (value) => {
        setHandingOff(false);
        toast(value?.message ?? "Could not start the handoff", "error");
      },
    );
  };

  const navigate = useNavigate();
  const { loaded, closeTab } = store;
  const missing = loaded && !sessionItem;
  useEffect(() => {
    if (!missing) return;
    closeTab({ kind: "session", id: sessionId });
    navigate("/", { replace: true });
    toast("That chat no longer exists", "info");
  }, [missing, sessionId]);

  if (!sessionItem) return null;
  const kind = agentKind(state, sessionItem.node_id, sessionItem.agent);
  const model = sessionItem.model || header.model || "";
  const panelOpen = mobile ? sheet : ctxOpen;
  const panelMounted = panelOpen || (mobile && sheetLeaving);
  const togglePanel = () => (mobile ? setSheet(!sheet) : setCtxOpen(!ctxOpen));
  const openView = params.get("view");
  const viewItem = openView ? latestViews(blocks).get(openView) : undefined;
  const viewTitle = (() => {
    for (const block of blocks)
      if (block.kind === "media" && block.items.some((i) => i === viewItem))
        return block.caption ?? viewItem?.name ?? openView ?? "View";
    return openView ?? "View";
  })();
  const placeholder = tui
    ? "Running in terminal — input disabled"
    : status === "exited"
      ? sessionItem.cli_session_id
        ? "Message…"
        : "Session has exited"
      : status === "sleeping"
        ? "Message…"
        : touch
          ? "Message…"
          : "Message… (Enter to send, Shift+Enter for newline)";
  const tokens = sessionItem.context_tokens ?? 0;
  void dismissTick;
  const parent = sessionItem.parent_id
    ? state.sessions.find((other) => other.id === sessionItem.parent_id)
    : undefined;
  const kids = state.sessions
    .filter((other) => other.parent_id === sessionId)
    .sort((first, second) => Date.parse(first.created_at) - Date.parse(second.created_at));
  // Once a chat has been continued, the banner has done its job.
  const showLong =
    (handingOff || (status !== "running" && kids.length === 0)) &&
    !tui &&
    longChatDue(tokens, dismissedAt(sessionId));
  const tasks = kids.filter((kid) => kid.spawn === "task" && kid.task_state !== "continued");
  const continued = kids.filter((kid) => kid.spawn !== "task");
  const openChat = (other: Session) => openTab({ kind: "session", id: other.id });
  const viewItems = views.map((view) => ({
    label: view.title,
    icon: AppWindow,
    hint: `v${view.version}`,
    onSelect: () => navigate({ search: `?view=${encodeURIComponent(view.id)}` }),
  }));
  const withViews = (items: MenuItem[]): MenuItem[] =>
    viewItems.length ? [...viewItems, { type: "separator" }, ...items] : items;
  const drawerActions = (
    <>
      <ContextMeter tokens={tokens} className="mr-1" />
      <button
        aria-label="Toggle context panel"
        aria-pressed={panelOpen}
        title="Details & context"
        className={cn(
          "icon-btn relative h-10 w-10 text-ink-2",
          panelOpen && "bg-white/[0.08] text-ink",
        )}
        onClick={togglePanel}
      >
        <PanelBottom size={19} />
        {(sessionItem.notes_waiting ?? 0) > 0 && (
          <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-accent" />
        )}
      </button>
      <button
        aria-label={sessionItem.starred ? "Unstar" : "Star"}
        aria-pressed={!!sessionItem.starred}
        title={sessionItem.starred ? "Unstar" : "Star to come back to"}
        className="icon-btn h-10 w-10 text-ink-2"
        onClick={() => star(store, [sessionItem.id], !sessionItem.starred)}
      >
        <Star
          size={19}
          className={sessionItem.starred ? "fill-amber-400 text-amber-400" : undefined}
        />
      </button>
      <button
        aria-label="Chat actions"
        title="More actions"
        className="icon-btn h-10 w-10 text-ink-2"
        onClick={(event) => {
          const agentItem = agentMenuItem(store, sessionItem, status === "running");
          menuBelow(
            event.currentTarget,
            withViews([
              {
                label: "Open terminal / split",
                icon: SquareTerminal,
                disabled: !state.nodes.some(
                  (node) => node.id === sessionItem.node_id && node.online,
                ),
                onSelect: () => store.openSideShell(sessionItem),
              },
              ...sessionMenu(store, sessionItem).filter(
                (item) =>
                  !("label" in item) ||
                  !["Open shell beside", "Open", "Open to the side"].includes(item.label),
              ),
              ...(agentItem ? [{ type: "separator" } as const, agentItem] : []),
            ]),
          );
        }}
      >
        <MoreHorizontal size={19} />
      </button>
    </>
  );
  return (
    <InjectionProject.Provider value={sessionItem.project_id}>
      <ToolLive.Provider value={status === "running"}>
        <div className="relative flex h-full min-w-0">
          {openView && (
            <ViewScreen
              sessionId={sessionId}
              item={viewItem}
              title={viewTitle}
              blocks={blocks}
              ctx={ctx}
              status={status}
              statusText={waiting && status !== "failed" ? "Waiting to start" : statusLabel[status]}
              background={sessionItem.background_tasks}
              chatPath={`/s/${sessionId}`}
              composer={
                <Composer
                  text={text}
                  setText={setText}
                  att={att}
                  onSend={() => sendWith(`[About view "${openView}" v${viewItem?.version ?? 1}]\n`)}
                  canSend={!!text.trim() || att.imgs.length > 0}
                  disabled={blocked}
                  busy={uploading}
                  placeholder="Ask about this view…"
                  running={status === "running"}
                  onInterrupt={interrupt}
                  onImage={setLightbox}
                />
              }
            />
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            {drawer && barSlot && createPortal(drawerActions, barSlot)}
            {!drawer && (
              <div
                className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3 md:px-4"
                onContextMenu={(event) => {
                  if ((event.target as HTMLElement).closest("input,textarea")) return;
                  menuAt(event, sessionMenu(store, sessionItem));
                }}
              >
                <StatusDot status={status} background={sessionItem.background_tasks} />
                {renaming ? (
                  <input
                    autoFocus
                    defaultValue={sessionItem.title}
                    aria-label="Rename chat"
                    className="input h-7 w-64 max-w-[50%] py-0"
                    onBlur={(event) => {
                      const title = event.target.value.trim();
                      setRenaming(false);
                      if (!title || title === sessionItem.title) return;
                      const prev = sessionItem.title;
                      patchSession(sessionId, { title });
                      api
                        .updateSession(sessionId, { title })
                        .catch(() => patchSession(sessionId, { title: prev }));
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        !event.nativeEvent.isComposing &&
                        event.nativeEvent.keyCode !== 229
                      )
                        event.currentTarget.blur();
                      if (event.key === "Escape") {
                        event.currentTarget.value = sessionItem.title;
                        event.currentTarget.blur();
                      }
                    }}
                  />
                ) : (
                  <button
                    title={`${sessionItem.title} (click to rename)`}
                    className={
                      "group flex h-6 min-w-0 max-w-[min(40rem,55%)] items-center gap-1.5 max-md:hidden " +
                      "text-sm font-medium leading-6 text-ink"
                    }
                    onClick={() => setRenaming(true)}
                  >
                    <span className="min-w-0 truncate">{sessionItem.title}</span>
                    <Pencil
                      size={11}
                      className="hover-reveal shrink-0 text-ink-4 opacity-0 group-hover:opacity-100"
                    />
                  </button>
                )}
                <span
                  className={cn(
                    "inline-flex h-6 shrink-0 items-center text-xs leading-none",
                    status === "running" ? "text-warn" : tui ? "text-accent-hover" : "text-ink-3",
                  )}
                >
                  {waiting && status !== "failed"
                    ? pendingLabel(sessionItem, state.gpu)
                    : statusLabel[status]}
                </span>
                <ContextMeter tokens={tokens} />
                <AgentSwitch session={sessionItem} busy={status === "running"} />
                <div className="flex-1" />
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    className="icon-btn h-7 gap-0.5 px-1"
                    title="Open shell beside (Ctrl+Shift+`)"
                    aria-label="Open shell beside"
                    disabled={
                      !state.nodes.some((node) => node.id === sessionItem.node_id && node.online)
                    }
                    onClick={() => store.openSideShell(sessionItem)}
                  >
                    <SquareTerminal size={14} />
                    <Columns2 size={10} />
                  </button>
                  {!mobile && (
                    <>
                      <button
                        className="icon-btn h-7 w-7"
                        title={
                          sessionItem.cli_session_id
                            ? "Open this session in a terminal TUI"
                            : "No CLI session yet"
                        }
                        aria-label="Open in TUI"
                        disabled={!sessionItem.cli_session_id || tui}
                        onClick={() => openTui(sessionItem)}
                      >
                        <SquareTerminal size={14} />
                      </button>
                    </>
                  )}
                  <button
                    aria-label={sessionItem.starred ? "Unstar" : "Star"}
                    aria-pressed={!!sessionItem.starred}
                    title={sessionItem.starred ? "Unstar" : "Star to come back to"}
                    className="icon-btn h-7 w-7"
                    onClick={() => star(store, [sessionItem.id], !sessionItem.starred)}
                  >
                    <Star
                      size={15}
                      className={sessionItem.starred ? "fill-amber-400 text-amber-400" : undefined}
                    />
                  </button>
                  <button
                    aria-label="Chat actions"
                    title="More actions"
                    className="icon-btn h-7 w-7"
                    onClick={(event) =>
                      menuBelow(event.currentTarget, withViews(sessionMenu(store, sessionItem)))
                    }
                  >
                    <MoreHorizontal size={15} />
                  </button>
                  <button
                    aria-label="Toggle context panel"
                    aria-pressed={panelOpen}
                    title="Details & context (Ctrl+I)"
                    className={cn(
                      "icon-btn relative h-7 w-7",
                      panelOpen && "bg-white/[0.08] text-ink",
                    )}
                    onClick={togglePanel}
                  >
                    {mobile ? <PanelBottom size={15} /> : <PanelRight size={15} />}
                    {(sessionItem.notes_waiting ?? 0) > 0 && (
                      <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-accent" />
                    )}
                  </button>
                </div>
              </div>
            )}
            {tui && (
              <div
                className={
                  "flex flex-wrap items-center gap-2 border-b border-accent/60 " +
                  "bg-accent/30 px-4 py-1.5 text-xs text-accent-hover"
                }
              >
                <SquareTerminal size={13} />
                Running in terminal — messages will resume when the TUI exits.
                {term && (
                  <Link
                    className="underline"
                    to={`/t/${term.id}`}
                    onClick={() => openTab({ kind: "term", id: term.id })}
                  >
                    Go to terminal
                  </Link>
                )}
                {term && !mobile && (
                  <button
                    className="underline"
                    onClick={() => openTab({ kind: "term", id: term.id }, { side: true })}
                  >
                    Open beside
                  </button>
                )}
              </div>
            )}
            {warning &&
              sessionItem &&
              (() => {
                const projectItem = store.project(sessionItem.project_id);
                const covering =
                  !!projectItem?.fallback_agent && sessionItem.agent === projectItem.fallback_agent;
                return (
                  <LimitBanner
                    limit={warning}
                    agent={covering ? projectItem!.default_agent : sessionItem.agent}
                    fallback={projectItem?.fallback_agent || undefined}
                    covering={covering}
                  />
                );
              })()}
            {signIn && sessionItem && status !== "running" && (
              <SignInBanner
                signIn={signIn}
                onRetry={retry}
                onShell={
                  state.nodes.some((node) => node.id === sessionItem.node_id && node.online)
                    ? () => store.openSideShell(sessionItem)
                    : undefined
                }
              />
            )}
            <div className="relative min-h-0 flex-1">
              <div
                ref={scroller}
                className="h-full overflow-y-auto overscroll-contain"
                onScroll={(event) => {
                  const el = event.currentTarget;
                  const flag = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                  stick.current = flag;
                  if (flag !== atBottom) setAtBottom(flag);
                  // On a slow link the first screen is only the tail: fetch more as the user nears
                  // the top, instead of waiting for a tap on "Load earlier".
                  if (
                    earliest != null &&
                    !loadingEarlier &&
                    el.scrollTop < 400 &&
                    getNetSpeed() === "slow"
                  )
                    earlier();
                }}
              >
                <div className="transcript mx-auto max-w-[57.5rem] px-3 pb-6 pt-4 md:px-6">
                  {earliest != null && (
                    <div className="mb-4 flex justify-center">
                      <button className="btn font-sans" disabled={loadingEarlier} onClick={earlier}>
                        {loadingEarlier ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <ArrowUp size={13} />
                        )}
                        Load earlier
                      </button>
                    </div>
                  )}
                  {parent && (
                    <ContinuedFrom
                      parent={parent}
                      task={sessionItem.spawn === "task"}
                      onOpen={openChat}
                    />
                  )}
                  <Rows blocks={blocks} seqs={seqs} ctx={ctx} />
                  {waiting && <PendingChat session={sessionItem} />}
                  {voices.map((draft) => (
                    <VoiceNoteRow
                      key={draft.id}
                      draft={draft}
                      onRetry={() => transcribeVoice(draft)}
                      onRevealed={() => void landVoice(draft)}
                      onDismiss={() => {
                        if (draft.typed && !text.trim()) setText(draft.typed);
                        dropVoice(draft.id);
                      }}
                    />
                  ))}
                  {streaming && status === "running" && (
                    <div className="pt-4">
                      <AssistantText text={streaming} live />
                    </div>
                  )}
                  {status === "running" &&
                    pendingPermissions.length === 0 &&
                    !streaming &&
                    (stall ? (
                      <div
                        className={
                          "mt-3 flex items-start gap-2 rounded-md border border-warn/30 " +
                          "bg-warn/10 px-2.5 py-2 text-xs text-warn"
                        }
                      >
                        <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warn" />
                        <div className="min-w-0">
                          {stall.waitingOn.length ? (
                            <>
                              Stuck for {fmtMinutes(stall.seconds)}+ on{" "}
                              <span className="break-all font-mono">
                                {stall.waitingOn.join(", ")}
                              </span>
                              . If it is waiting for something on{" "}
                              {stall.host || "the node's machine"} (a password, a macOS permission
                              dialog), deal with it there; otherwise press Stop and send your
                              message again.
                            </>
                          ) : (
                            <>
                              The model's response stopped arriving {fmtMinutes(stall.seconds)}+ ago
                              and no tool is running, so nothing is waiting on you. Switchboard
                              stops the turn{" "}
                              {stall.killAfter
                                ? `after ${fmtMinutes(stall.killAfter)} of silence`
                                : "soon"}
                              ; your next message picks the chat back up. Press Stop to do it now.
                            </>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 pt-3 text-2xs text-ink-3">
                        <Loader2 size={12} className="animate-spin text-accent" />
                        Working…
                      </div>
                    ))}
                  <ContinuedIn kids={continued} parentId={sessionId} onOpen={openChat} />
                  <PlanTree tasks={tasks} onOpen={openChat} />
                  {blocks.length === 0 &&
                    (events.size === 0 && !waited ? (
                      <div className="space-y-4">
                        {[0, 1].map((i) => (
                          <div key={i} className="space-y-2">
                            <div className="skeleton h-9 w-full" />
                            <div className="skeleton h-4 w-3/4" />
                            <div className="skeleton h-4 w-2/3" />
                          </div>
                        ))}
                      </div>
                    ) : waiting ? null : (
                      <div className="text-center text-sm text-ink-3">No messages yet.</div>
                    ))}
                </div>
              </div>
              {!atBottom && (
                <button
                  className={
                    "btn absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full " + "shadow-pop"
                  }
                  onClick={jump}
                >
                  <ArrowDown size={13} />
                  Jump to latest
                </button>
              )}
            </div>
            {status === "idle" && (sessionItem?.background_tasks ?? 0) > 0 && (
              <div
                role="status"
                className="flex h-6 shrink-0 items-center gap-1.5 border-t border-line px-3 text-xs text-info md:px-4"
              >
                <Hourglass size={11} className="shrink-0" />
                {backgroundLabel(sessionItem!.background_tasks!)} running
              </div>
            )}
            {(sessionItem?.compress_state === "queued" ||
              sessionItem?.compress_state === "asked") && (
              <CompressBanner
                state={sessionItem.compress_state}
                busy={
                  descendants(state.sessions, [sessionId])
                    .concat(sessionId)
                    .filter((id) => {
                      const st = state.sessions.find((s) => s.id === id)?.status;
                      return st === "running";
                    }).length
                }
                onCancel={() => cancelCompress(store, sessionId)}
              />
            )}
            {showLong && (
              <LongChatBanner
                tokens={tokens}
                working={handingOff}
                onContinue={continueFresh}
                onDismiss={() => {
                  dismissLongChat(sessionId, tokens);
                  setDismissTick((tick) => tick + 1);
                }}
              />
            )}
            {pendingQuestion && !answered.includes(pendingQuestion.requestId) ? (
              <div
                className="shrink-0 px-3 pt-1 md:px-5"
                style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
                data-testid="question-dock"
              >
                <div className="mx-auto w-full max-w-[57.5rem]">
                  {pendingQuestion.toolName === DELETE_CHATS ? (
                    <DeleteChatsCard
                      key={pendingQuestion.requestId}
                      permissionBlock={pendingQuestion}
                      onAnswer={answer}
                      docked
                    />
                  ) : pendingQuestion.toolName === COMPRESS ? (
                    <CompressCard
                      key={pendingQuestion.requestId}
                      permissionBlock={pendingQuestion}
                      onAnswer={answer}
                      docked
                    />
                  ) : (
                    <QuestionCard
                      key={pendingQuestion.requestId}
                      permissionBlock={pendingQuestion}
                      onAnswer={answer}
                      docked
                    />
                  )}
                </div>
              </div>
            ) : (
              <Composer
                text={text}
                setText={setText}
                att={att}
                onSend={send}
                canSend={!!text.trim() || att.imgs.length > 0}
                disabled={blocked}
                busy={uploading}
                onVoice={sendVoice}
                placeholder={placeholder}
                running={status === "running"}
                onInterrupt={interrupt}
                onImage={setLightbox}
                tools={
                  <>
                    <ModelSelect value={model} onChange={setModel} kind={kind} up />
                  </>
                }
                above={
                  (sessionItem.notes_waiting ?? 0) > 0 ? (
                    <div
                      className={
                        "mb-1.5 flex items-center gap-1.5 " + "px-1 text-2xs text-accent-hover/90"
                      }
                    >
                      <Mail size={11} />
                      {sessionItem.notes_waiting} note{sessionItem.notes_waiting === 1 ? "" : "s"}{" "}
                      from other tabs will be included with your next message
                    </div>
                  ) : null
                }
              />
            )}
            {lightbox && <Lightbox src={lightbox} onClose={() => setLightbox(null)} />}
          </div>
          {panelMounted && (
            <Suspense
              fallback={
                mobile ? null : (
                  <div className="w-[21.25rem] shrink-0 border-l border-line bg-panel" />
                )
              }
            >
              <ContextPanel
                session={sessionItem}
                sheet={mobile}
                leaving={mobile && !sheet}
                model={model}
                cwd={header.cwd ?? sessionItem.cwd}
                permissionMode={header.permissionMode}
                onModel={setModel}
                onClose={(dragged) => {
                  skipExit.current = !!dragged;
                  if (mobile) setSheet(false);
                  else setCtxOpen(false);
                }}
              />
            </Suspense>
          )}
        </div>
      </ToolLive.Provider>
    </InjectionProject.Provider>
  );
}
