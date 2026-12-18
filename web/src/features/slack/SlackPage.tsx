import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  AtSign,
  Bell,
  BellRing,
  ChevronDown,
  ChevronRight,
  Hash,
  ListChecks,
  Loader2,
  MessageSquarePlus,
  MessageSquareText,
  MessagesSquare,
  RefreshCw,
  Search,
  SquarePen,
  Unplug,
  Users,
  X,
} from "lucide-react";
import "@/styles/lato.css";
import { api } from "@/api/client";
import { Modal, toast, toastError } from "@/components/ui/Dialogs";
import { cn, load, save } from "@/lib/util";
import { messageImage } from "./SlackFiles";
import SlackInbox from "./SlackInbox";
import { ResizeHandle, usePaneWidth } from "./Resizable";
import { slackThemeVars, type SlackMode, type SlackThemePrefs } from "./slackTheme";
import { useIsMobile } from "@/lib/media";
import PrList from "./PrList";
import { useUsageView } from "@/lib/usage";
import { menuBelow } from "@/components/ui/ContextMenu";
import {
  type SlackChannel,
  type SlackMessage,
  type SlackSearchHit,
  type SlackPerson,
  type ProfileRef,
} from "@/types/slackConversation";
import { channelCache, openedDMs, threadCache, usePeople, usePresence } from "./slackCaches";
import { type View, PaneHeader, paneTitle, Skeleton, onEntry } from "./PaneParts";
import { personName, where, mpimName, recentFirst } from "./conversationNames";
import { SLACK_LINK, RECENT_DMS, ReactCtx, SlackCtx } from "./slackContext";
import { type LinkAction, MessageRow } from "./MessageRow";
import { ChannelIcon, Photo, PresenceDot } from "./Avatars";
import { fmtWhen } from "./slackFormat";
import { Conversation } from "./Conversation";
import { ThreadsFeed } from "./ThreadsFeed";
import { DmFeed } from "./DmFeed";
import { ActivityFeed } from "./ActivityFeed";
import { MessageList } from "./MessageList";
import { Composer } from "./SlackComposer";
import { outbox } from "./slackOutbox";
import { ProfilePane } from "./ProfilePane";
import { EMOJI_MISS, EmojiCtx, ImageCtx } from "./emoji";
import { useStore } from "@/store/storeContext";
import { Empty } from "@/components/ui/layout";
import { getHub } from "@/api/wsHub";
import { flushSync } from "react-dom";
import { animate, endSurface, TAP_MS } from "@/lib/gesture/drag";
import { backSurface } from "@/lib/gesture/surfaces";
import { registerBackTarget, type BackTarget } from "@/lib/gesture/backTarget";
// Extracted components
import { NavRow } from "./NavRow";
import { ChannelRow } from "./ChannelRow";
import { SectionHeader } from "./SectionHeader";
import { PeopleSectionHeader, PersonRow } from "./PersonRow";
import { MentionFeed } from "./MentionFeed";
import { SearchPane } from "./SearchPane";
import { DmsView } from "./DmsView";
import { ThreadPane } from "./ThreadPane";
import { SwitcherModal } from "./SwitcherModal";
import { SlackHeader } from "./SlackHeader";
import { SlackDisconnected } from "./SlackDisconnected";

const COLLAPSED_KEY = "sw.slack.collapsed";
const readCollapsed = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "{}");
  } catch {
    return {};
  }
};
const reducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export default function SlackPage({ projectId }: { projectId: string }) {
  const store = useStore();
  const mobile = useIsMobile();
  const project = store.state.projects.find((project) => project.id === projectId);
  const nodeId = project?.node_id ?? "";
  const lists = project?.slack_lists ?? [];
  const [channels, setChannelsState] = useState<SlackChannel[] | null>(
    () => channelCache.get(nodeId) ?? null,
  );
  const setChannels = (list: SlackChannel[]) => {
    const all = [
      ...list,
      ...(openedDMs.get(nodeId) ?? []).filter(
        (slackChannel) => !list.some((slackChannelItem) => slackChannelItem.id === slackChannel.id),
      ),
    ];
    channelCache.set(nodeId, all);
    setChannelsState(all);
  };
  const [customEmoji, setCustomEmoji] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(`sw.slack.emoji.${nodeId}`) ?? "{}");
    } catch {
      return {};
    }
  });
  const [err, setErr] = useState("");
  const [find, setFind] = useState("");
  const [view, setView] = useState<View | null>(null);
  const [refresh, setRefresh] = useState(0);
  // Resizable panes (desktop): the sidebar, the list column in sidebar mode, and the thread.
  const [sideW, setSideW] = usePaneWidth("sidebar", 12, 26);
  const [listW, setListW] = usePaneWidth("list", 14, 44);
  const [threadW, setThreadW] = usePaneWidth("thread", 20, 56);
  // Threads with "Notify me" on: every reply from someone else notifies (hub slack_threads.go).
  const [watched, setWatched] = useState<Set<string>>(new Set());
  useEffect(() => {
    api.slackWatches(nodeId).then(
      (items) => setWatched(new Set(items.map((item) => `${item.channel}|${item.thread_ts}`))),
      () => {},
    );
  }, [nodeId]);
  const toggleWatch = (channel: string, ts: string) => {
    const text = `${channel}|${ts}`,
      on = !watched.has(text);
    setWatched((uniqueItems) => {
      const uniqueItemsItem = new Set(uniqueItems);
      if (on) uniqueItemsItem.add(text);
      else uniqueItemsItem.delete(text);
      return uniqueItemsItem;
    });
    api.watchThread(nodeId, channel, ts, on).catch((value) => {
      toastError(value);
      setWatched((uniqueItems) => {
        const uniqueItemsItem = new Set(uniqueItems);
        if (on) uniqueItemsItem.delete(text);
        else uniqueItemsItem.add(text);
        return uniqueItemsItem;
      });
    });
  };
  const [dmW, setDmW] = usePaneWidth("dms", 14, 44);
  const [thread, setThread] = useState<{
    channel: string;
    ts: string;
    messages: SlackMessage[] | null;
  } | null>(null);
  useUsageView("slack", thread ? "thread" : (view?.kind ?? "activity"));
  const [hits, setHits] = useState<SlackSearchHit[] | null>(null);
  const [mentions, setMentions] = useState<SlackSearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const threadRequest = useRef(0);
  const [switcher, setSwitcher] = useState(false);
  // Activity in Slack's list layout (full width rows) or its card layout (a column with the item
  // beside it).
  const [activityLayout, setActivityLayoutState] = useState<"list" | "cards">(() =>
    load<string>("sw.slack.activityLayout", "list") === "cards" ? "cards" : "list",
  );
  const setActivityLayout = (kind: "list" | "cards") => {
    setActivityLayoutState(kind);
    save("sw.slack.activityLayout", kind);
  };
  const [switchQuery, setSwitchQuery] = useState("");
  const [switchIndex, setSwitchIndex] = useState(0);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mentionBelow, setMentionBelow] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  // Too narrow for panes side by side (a tablet, or half of a split): one pane at a time, as on
  // phones, with the sidebar kept.
  const [rootW, setRootW] = useState(0);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(([resizeObserverEntry]) =>
      setRootW(resizeObserverEntry.contentRect.width),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!project]);
  const narrow = !mobile && rootW > 0 && rootW < 960;
  const nav = useRef<HTMLElement>(null);

  const active =
    view?.kind === "channel" || (view?.kind === "dms" && view.id)
      ? channels?.find((channel) => channel.id === view.id)
      : undefined;
  const chanById = useCallback(
    (id: string) => channels?.find((channel) => channel.id === id),
    [channels],
  );
  // The open conversation follows its newest message as the sidebar learns of it.
  const shownLatest = useRef<{ id?: string; latest?: string }>({});
  useEffect(() => {
    const prev = shownLatest.current;
    shownLatest.current = { id: active?.id, latest: active?.latest };
    if (active?.latest && prev.id === active.id && prev.latest && active.latest > prev.latest)
      setRefresh((count) => count + 1);
  }, [active?.id, active?.latest]);

  const loadChannels = useCallback(
    (fresh = false) => {
      setErr("");
      const show = (data: { channels: SlackChannel[] }) => setChannels(data.channels ?? []);
      api
        .rpc<{ channels: SlackChannel[] }>(nodeId, "slack.channels", {}, { fresh, onUpdate: show })
        .then(show)
        .catch((value) => setErr(String(value?.message ?? value)));
    },
    [nodeId],
  );
  // Live while Mordecai is connected: the sidebar reloads when Slack is reachable again (the hub or
  // the machine back online) and whenever the hub's poll sees the unread state change.
  const reachable =
    store.connected && !!store.state.nodes.find((node) => node.id === nodeId)?.online;
  const badge = store.slackBadges[nodeId];
  const badgeKey = badge
    ? `${badge.unread}:${badge.dms}:${badge.mentions}:${badge.expired ?? 0}`
    : "";
  // Expired when the node says so, or the hub's poll does (until a retry after it said so).
  const [retriedBadge, setRetriedBadge] = useState<typeof badge | undefined>(undefined);
  const sessionExpired =
    err.includes("Slack session expired") || (!!badge?.expired && badge !== retriedBadge);
  const wasReachable = useRef(reachable);
  useEffect(() => {
    const back = reachable && !wasReachable.current;
    wasReachable.current = reachable;
    if (!nodeId) return;
    loadChannels();
    if (back) setRefresh((count) => count + 1);
  }, [nodeId, reachable, badgeKey, loadChannels]);
  // Keep the sidebar (unreads, order) current: every 2 minutes while visible, and on coming back
  // to the tab.
  useEffect(() => {
    if (!nodeId) return;
    const tick = () => {
      if (document.visibilityState === "visible") loadChannels();
    };
    const timer = window.setInterval(tick, 120000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [nodeId, loadChannels]);
  // The workspace's custom emoji: kept a week (here, on the hub and on the node). It is asked for
  // again only when the copy here is older, or a message uses a :name: nobody knows (then at most
  // once an hour, and past every cache).
  useEffect(() => {
    if (!nodeId) return;
    const key = `sw.slack.emoji.${nodeId}`;
    const stamp = (name: string) => Number(localStorage.getItem(`${key}.${name}`) || 0);
    const load = (refresh: boolean) => {
      api
        .rpc<{ emoji: Record<string, string> }>(
          nodeId,
          "slack.emoji",
          refresh ? { refresh: true } : {},
          refresh ? { fresh: true } : undefined,
        )
        .then((data) => {
          setCustomEmoji(data.emoji ?? {});
          try {
            localStorage.setItem(key, JSON.stringify(data.emoji ?? {}));
            localStorage.setItem(`${key}.at`, String(Date.now()));
          } catch {}
        })
        .catch(() => {});
    };
    const week = 7 * 24 * 3600 * 1000;
    try {
      if (!localStorage.getItem(key) || Date.now() - stamp("at") > week) load(false);
    } catch {
      load(false);
    }
    const onMiss = () => {
      try {
        if (!localStorage.getItem(key) || Date.now() - stamp("tried") < 3600 * 1000) return;
        localStorage.setItem(`${key}.tried`, String(Date.now()));
      } catch {
        return;
      }
      load(true);
    };
    window.addEventListener(EMOJI_MISS, onMiss);
    return () => window.removeEventListener(EMOJI_MISS, onMiss);
  }, [nodeId]);

  const openChannel = useCallback((slackChannel: SlackChannel) => {
    threadRequest.current++;
    setView({ kind: "channel", id: slackChannel.id });
    setThread(null);
  }, []);
  // Picking a person opens your DM with them, starting it if there isn't one yet.
  const openPerson = useCallback(
    async (slackPerson: SlackPerson) => {
      const known = channels?.find(
        (channel) => channel.kind === "im" && channel.user === slackPerson.id,
      );
      if (known) {
        openChannel(known);
        return;
      }
      try {
        const { channel } = await api.rpc<{ channel: SlackChannel }>(nodeId, "slack.open", {
          user: slackPerson.id,
        });
        const slackChannel: SlackChannel = {
          ...channel,
          name: channel.name || personName(slackPerson),
          image: channel.image || slackPerson.image_48,
        };
        openedDMs.set(nodeId, [
          ...(openedDMs.get(nodeId) ?? []).filter(
            (slackChannelItem) => slackChannelItem.id !== slackChannel.id,
          ),
          slackChannel,
        ]);
        setChannelsState((list) => {
          const next = list?.some((slackChannelItem) => slackChannelItem.id === slackChannel.id)
            ? list
            : [...(list ?? []), slackChannel];
          channelCache.set(nodeId, next);
          return next;
        });
        openChannel(slackChannel);
      } catch (error: any) {
        toast(String(error?.message ?? error), "error");
      }
    },
    [nodeId, channels, openChannel],
  );
  // A conversation read here (or opened from the notification bell) updates the list.
  useEffect(() => {
    const onRead = (event: Event) => {
      const detailItem = (event as CustomEvent<{ nodeId: string; channel: string }>).detail;
      if (detailItem.nodeId !== nodeId) return;
      setChannelsState((list) => {
        const next =
          list?.map((slackChannel) =>
            slackChannel.id === detailItem.channel
              ? { ...slackChannel, unread: false, mentions: 0 }
              : slackChannel,
          ) ?? null;
        if (next) channelCache.set(nodeId, next);
        return next;
      });
    };
    const openFromBell = () => {
      let want: { channel: string; ts?: string; thread?: string } | null = null;
      try {
        want = JSON.parse(sessionStorage.getItem(`sw.slack.open.${projectId}`) ?? "null");
        sessionStorage.removeItem(`sw.slack.open.${projectId}`);
      } catch {}
      if (!want) return;
      threadRequest.current++;
      setView({ kind: "channel", id: want.channel });
      setThread(null);
      if (want.thread) openThreadRef.current?.(want.channel, want.thread);
    };
    openFromBell();
    window.addEventListener("sw:slack-read", onRead);
    window.addEventListener("sw:slack-open", openFromBell);
    return () => {
      window.removeEventListener("sw:slack-read", onRead);
      window.removeEventListener("sw:slack-open", openFromBell);
    };
  }, [nodeId, projectId]);

  const loadMentions = useCallback(
    (fresh = false) => {
      setMentions(null);
      const show = (data: { messages: SlackSearchHit[] }) => setMentions(data.messages ?? []);
      api
        .rpc<{ messages: SlackSearchHit[] }>(
          nodeId,
          "slack.mentions",
          { count: 40 },
          { fresh, onUpdate: show },
        )
        .then(show)
        .catch((value) => {
          setMentions([]);
          toast(String(value?.message ?? value), "error");
        });
    },
    [nodeId],
  );
  const openMentions = () => {
    setView({ kind: "mentions" });
    threadRequest.current++;
    setThread(null);
    loadMentions();
  };

  const openThreadRef = useRef<(channel: string, ts: string) => void>();
  const openThread = useCallback(
    (channel: string, ts: string) => {
      const request = ++threadRequest.current;
      const key = `${nodeId}:${channel}:${ts}`;
      setThread({ channel, ts, messages: threadCache.get(key) ?? null });
      api
        .rpc<{ messages: SlackMessage[] }>(nodeId, "slack.thread", { channel, ts })
        .then((data) => {
          threadCache.set(key, data.messages ?? []);
          if (request === threadRequest.current)
            setThread({ channel, ts, messages: data.messages ?? [] });
          // Opening a thread reads it, like in Slack: its replies and mentions stop counting as
          // unread.
          const last = data.messages?.[data.messages.length - 1];
          if (last && data.messages.length > 1)
            api.rpc(nodeId, "slack.mark", { channel, ts: last.ts, thread_ts: ts }).catch(() => {});
        })
        .catch((value) => {
          if (request === threadRequest.current) {
            setThread(null);
            toast(String(value?.message ?? value), "error");
          }
        });
    },
    [nodeId],
  );
  openThreadRef.current = openThread;

  // With the machine's live connection up, Slack says the moment a conversation changes: the open
  // one and its open thread refresh then (a thread only while visible, since showing it reads it).
  const shownRef = useRef<{ channel?: string; thread?: { channel: string; ts: string } }>({});
  shownRef.current = {
    channel: active?.id,
    thread: thread ? { channel: thread.channel, ts: thread.ts } : undefined,
  };
  useEffect(() => {
    if (!nodeId) return;
    let timer = 0;
    const off = getHub().subscribe("nodes", (serverMsg) => {
      if (serverMsg.type !== "slack.change" || serverMsg.node_id !== nodeId) return;
      const { channel, thread } = shownRef.current;
      const ev = serverMsg.event;
      const inThread = !!thread && thread.channel === ev.channel && thread.ts === ev.thread_ts;
      if (ev.channel !== channel && !inThread) return;
      window.clearTimeout(timer); // a burst refreshes once
      timer = window.setTimeout(() => {
        if (ev.channel === channel) setRefresh((count) => count + 1);
        if (inThread && !document.hidden) openThreadRef.current?.(thread.channel, thread.ts);
      }, 300);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [nodeId]);

  const readLink = useCallback(
    async (permalink: string) => {
      try {
        const rpcItem = await api.rpc<{ channel: string; ts: string; messages: SlackMessage[] }>(
          nodeId,
          "slack.read",
          { permalink },
        );
        const slackChannel = channels?.find((channelItem) => channelItem.id === rpcItem.channel);
        if (slackChannel) openChannel(slackChannel);
        setThread({ channel: rpcItem.channel, ts: rpcItem.ts, messages: rpcItem.messages });
        setFind("");
      } catch (error: any) {
        toast(String(error?.message ?? error), "error");
      }
    },
    [nodeId, channels, openChannel],
  );

  const search = async (text: string) => {
    setView({ kind: "search", q: text });
    setHits(null);
    threadRequest.current++;
    setThread(null);
    setSearching(true);
    try {
      setHits(
        (
          await api.rpc<{ messages: SlackSearchHit[] }>(nodeId, "slack.search", {
            query: text,
            count: 40,
          })
        ).messages ?? [],
      );
    } catch (error: any) {
      setHits([]);
      toast(String(error?.message ?? error), "error");
    } finally {
      setSearching(false);
    }
  };
  const submitFind = () => {
    const trimItem = find.trim();
    if (!trimItem) return;
    if (SLACK_LINK.test(trimItem)) readLink(trimItem);
    else search(trimItem);
  };

  // Enter posts, like Slack (agents still ask before they post).
  // Sends like Slack: the message shows in the conversation at once with a spinner (see
  // slackOutbox) and the composer is free for the next one while slack.post runs.
  const deliver = async (id: string) => {
    const item = outbox.get(id);
    if (!item) return;
    outbox.update(id, { status: "sending", error: undefined });
    try {
      const sent = await api.rpc<{ ts?: string }>(nodeId, "slack.post", {
        channel: item.channel,
        text: item.text,
        thread_ts: item.threadTs,
        ...(item.threadTs && item.broadcast && { broadcast: true }),
      });
      // No ts back: nothing to match the real message on, so just drop the pending copy.
      if (sent?.ts) outbox.update(id, { ts: sent.ts });
      else outbox.remove([id]);
      if (item.threadTs) openThread(item.channel, item.threadTs);
      else setRefresh((count) => count + 1);
    } catch (error) {
      outbox.update(id, {
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
  const post = async (
    channel: string,
    _label: string,
    text: string,
    threadTs?: string,
    broadcast?: boolean,
  ) => {
    void deliver(outbox.add({ channel, text, threadTs, broadcast }));
  };

  // Slack's "Add to-do" on a message saves it as a Mordecai todo with a link back.
  const saveTodo = async (channel: string, slackMessage: SlackMessage) => {
    let link = "";
    try {
      link = (
        await api.rpc<{ permalink: string }>(nodeId, "slack.permalink", {
          channel,
          ts: slackMessage.ts,
        })
      ).permalink;
    } catch {}
    const first = slackMessage.text
      .replace(/<[^|>]+\|([^>]+)>/g, "$1")
      .replace(/<([^>]+)>/g, "$1")
      .split("\n")[0]
      .trim();
    try {
      await api.addTodo(projectId, {
        title: (first || `Slack message from ${slackMessage.user_name ?? "someone"}`).slice(0, 200),
        body_md:
          `From ${slackMessage.user_name ?? "Slack"} in ${where(chanById(channel), "Slack")}` +
          `${link ? ` (${link})` : ""}:\n\n> ${slackMessage.text.replace(/\n/g, "\n> ")}`,
      });
      toast("Added to Todos", "ok");
    } catch (error: any) {
      toast(String(error?.message ?? error), "error");
    }
  };

  const chatAbout = async (
    label: string,
    channel: string,
    ms: SlackMessage[],
    permalink?: string,
  ) => {
    const quote = ms
      .map(
        (slackMessage) =>
          `> ${slackMessage.user_name ?? slackMessage.user ?? "someone"}: ${slackMessage.text.replace(/\n/g, "\n> ")}`,
      )
      .join("\n");
    let link = permalink;
    if (!link && ms[0]) {
      try {
        link = (
          await api.rpc<{ permalink: string }>(nodeId, "slack.permalink", { channel, ts: ms[0].ts })
        ).permalink;
      } catch {}
    }
    store.openNewChat({
      projectId,
      context: {
        label: `Slack · ${label}`,
        text: `From Slack (${label})${link ? `: ${link}` : ":"}\n\n${quote}`,
        icon: "slack",
      },
    });
  };

  const messageLink = async (channel: string, slackMessage: SlackMessage, action: LinkAction) => {
    try {
      const { permalink } = await api.rpc<{ permalink: string }>(nodeId, "slack.permalink", {
        channel,
        ts: slackMessage.ts,
      });
      if (action === "open") {
        window.open(permalink, "_blank", "noopener");
        return;
      }
      await navigator.clipboard.writeText(permalink);
      toast("Link copied", "ok");
    } catch (error: any) {
      toast(String(error?.message ?? error), "error");
    }
  };

  const toLowerCaseItem = find.trim().toLowerCase();
  const visible = useMemo(
    () =>
      toLowerCaseItem && !SLACK_LINK.test(find.trim())
        ? (channels ?? []).filter((slackChannel) =>
            mpimName(slackChannel).toLowerCase().includes(toLowerCaseItem),
          )
        : (channels ?? []),
    [channels, toLowerCaseItem, find],
  );
  const recent = useMemo(() => recentFirst(visible), [visible]);
  const me = (channels ?? []).find((slackChannel) => slackChannel.self);
  const allDMs = visible.filter(
    (slackChannel) =>
      !slackChannel.starred &&
      !slackChannel.self &&
      (slackChannel.kind === "im" || slackChannel.kind === "mpim"),
  );
  const recentDMs = new Set(
    recentFirst(allDMs)
      .slice(0, RECENT_DMS)
      .map((slackChannel) => slackChannel.id),
  );
  const openedIDs = new Set((openedDMs.get(nodeId) ?? []).map((slackChannel) => slackChannel.id));
  const directMessages = toLowerCaseItem
    ? allDMs
    : allDMs.filter(
        (allDM) =>
          recentDMs.has(allDM.id) ||
          allDM.unread ||
          allDM.mentions ||
          allDM.id === active?.id ||
          openedIDs.has(allDM.id),
      );
  // Searching also finds people you have no recent DM with.
  const hasDM = (slackPerson: SlackPerson) =>
    (channels ?? []).some(
      (slackChannel) =>
        slackChannel.kind === "im" &&
        (slackChannel.user === slackPerson.id ||
          (!slackChannel.user && slackChannel.name === personName(slackPerson))) &&
        visible.includes(slackChannel),
    );
  const findPeople = usePeople(nodeId, find)
    .filter((slackPerson) => !hasDM(slackPerson) && slackPerson.id !== me?.user)
    .slice(0, 8);
  const switchPeople = usePeople(nodeId, switcher ? switchQuery : "")
    .filter(
      (slackPerson) =>
        !(channels ?? []).some(
          (slackChannel) =>
            slackChannel.kind === "im" &&
            slackChannel.user === slackPerson.id &&
            mpimName(slackChannel).toLowerCase().includes(switchQuery.toLowerCase()),
        ),
    )
    .slice(0, 8);
  const sections: [string, SlackChannel[]][] = [
    ["Starred", visible.filter((slackChannel) => slackChannel.starred)],
    [
      "Channels",
      visible.filter(
        (slackChannel) =>
          !slackChannel.starred &&
          (slackChannel.kind === "channel" || slackChannel.kind === "private"),
      ),
    ],
    ["Direct messages", directMessages],
  ];
  // A collapsed section still lists what needs you (unreads) and where you are, like Slack.
  const sectionRows = (title: string, list: SlackChannel[]) =>
    collapsed[title] && !toLowerCaseItem
      ? list.filter(
          (slackChannel) =>
            slackChannel.unread || slackChannel.mentions || slackChannel.id === active?.id,
        )
      : list;
  const ordered = [
    ...(me ? [me] : []),
    ...sections.flatMap(([key, slackChannels]) => sectionRows(key, slackChannels)),
  ];
  const presence = usePresence(
    nodeId,
    sectionRows("Direct messages", directMessages).flatMap((slackChannel) =>
      slackChannel.kind === "im" && slackChannel.user ? [slackChannel.user] : [],
    ),
  );
  const toggleSection = (title: string) =>
    setCollapsed((record) => {
      const next = { ...record, [title]: !record[title] };
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  const switchResults = (channels ?? [])
    .filter((slackChannel) =>
      mpimName(slackChannel).toLowerCase().includes(switchQuery.toLowerCase()),
    )
    .slice(0, 12);

  const keys = useRef({ ordered, active, openChannel });
  keys.current = { ordered, active, openChannel };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (store.activeKey !== `slack:${projectId}` || !root.current?.getClientRects().length)
        return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        event.stopImmediatePropagation();
        store.setPaletteOpen(false);
        setSwitcher(true);
        setSwitchQuery("");
        setSwitchIndex(0);
        return;
      }
      // Alt+↑/↓ walks the sidebar; Alt+Shift+↑/↓ only stops at unread conversations.
      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        const { ordered: list, active: cur, openChannel: open } = keys.current;
        const pool = event.shiftKey
          ? list.filter((slackChannel) => slackChannel.unread || slackChannel.id === cur?.id)
          : list;
        if (!pool.length) return;
        event.preventDefault();
        const i = pool.findIndex((slackChannel) => slackChannel.id === cur?.id);
        const next =
          event.key === "ArrowDown"
            ? pool[(i + 1) % pool.length]
            : pool[(i - 1 + pool.length) % pool.length];
        if (next && next.id !== cur?.id) open(next);
      }
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [store.activeKey, store.setPaletteOpen, projectId]);

  const checkMentionsBelow = useCallback(() => {
    const el = nav.current;
    if (!el) return;
    const hit = [...el.querySelectorAll<HTMLElement>("[data-mentions]")].find(
      (element) => element.offsetTop > el.scrollTop + el.clientHeight - 12,
    );
    setMentionBelow(hit?.dataset.id ?? null);
  }, []);
  useEffect(() => {
    checkMentionsBelow();
  }, [channels, collapsed, find, checkMentionsBelow]);

  const closeThread = () => {
    threadRequest.current++;
    setThread(null);
  };
  const [profile, setProfile] = useState<ProfileRef | null>(null);
  // Colors come from this workspace's Slack theme; light/dark is a per-device Slack
  // setting, so it follows the OS here unless chosen in the workspace menu.
  const [theme, setTheme] = useState<SlackThemePrefs | undefined>(() =>
    load<SlackThemePrefs | undefined>(`sw.slack.theme.${nodeId}`, undefined),
  );
  useEffect(() => {
    if (!nodeId) return;
    api.rpc<SlackThemePrefs>(nodeId, "slack.theme", {}).then(
      (slackThemePrefs) => {
        setTheme(slackThemePrefs);
        save(`sw.slack.theme.${nodeId}`, slackThemePrefs);
      },
      () => {},
    );
  }, [nodeId]);
  const [modePref, setModePrefState] = useState<"system" | SlackMode>(() =>
    load("sw.slack.mode", "system"),
  );
  const setModePref = (kind: "system" | SlackMode) => {
    setModePrefState(kind);
    save("sw.slack.mode", kind);
  };
  const [systemDark, setSystemDark] = useState(
    () => !window.matchMedia || window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    const matchMediaItem = window.matchMedia?.("(prefers-color-scheme: dark)");
    const on = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    matchMediaItem?.addEventListener("change", on);
    return () => matchMediaItem?.removeEventListener("change", on);
  }, []);
  const slackMode: SlackMode = modePref === "system" ? (systemDark ? "dark" : "light") : modePref;
  const themeVars = useMemo(() => slackThemeVars(theme, slackMode), [theme, slackMode]);
  // Phone panes slide in from the right and out again; fn runs once the slide-out is done.
  const panes = () => {
    const all = root.current?.querySelectorAll<HTMLElement>(".sk-pane");
    const top = all?.[all.length - 1] ?? null;
    return { top, under: all && all.length > 1 ? all[all.length - 2] : null };
  };
  const leave = (fn: () => void) => {
    const { top, under } = panes();
    if (!top || top.dataset.leaving || reducedMotion()) return fn();
    top.dataset.leaving = "1";
    const surface = backSurface(top, under);
    void animate(surface, 1, TAP_MS).then(() => {
      flushSync(fn);
      endSurface(surface);
    });
  };
  const back = mobile
    ? () =>
        leave(() => {
          setView(null);
          closeThread();
        })
    : undefined;
  // A right swipe on a phone does what the visible back button does, dragging the top pane away
  // under the finger; the Slack home list leaves it to the nav drawer.
  const swipeBack = useRef<BackTarget | undefined>(undefined);
  useEffect(() => {
    if (!mobile) return;
    return registerBackTarget(() => swipeBack.current);
  }, [mobile]);

  if (!project) return null;

  // The node's Slack login expired: say so instead of an empty, broken Slack.
  if (sessionExpired) {
    const nodeName =
      store.state.nodes.find((node) => node.id === nodeId)?.hostname ?? "the machine";
    return (
      <SlackDisconnected
        nodeName={nodeName}
        onRetry={() => {
          setErr("");
          setRetriedBadge(badge);
          loadChannels(true);
        }}
      />
    );
  }

  const covered = mobile && !!(view || profile);
  const sidebar = (
    <aside
      aria-label="Slack conversations"
      style={!mobile && sideW ? { width: `${sideW}rem` } : undefined}
      // On a phone the list stays mounted (scroll position kept) beneath an open pane, hidden and
      // inert so it can't take focus, and shown only while that pane slides away.
      aria-hidden={covered || undefined}
      {...(covered ? { inert: "" } : {})}
      className={cn(
        "flex min-h-0 shrink-0 flex-col bg-[var(--sk-side)]",
        covered ? "sk-pane sk-under invisible absolute inset-0" : "relative",
        mobile ? "w-full flex-1" : "w-[16.25rem] border-r border-[var(--sk-line)]",
      )}
    >
      {!mobile && (
        <ResizeHandle
          side="right"
          width={sideW}
          min={12}
          max={26}
          fallback={() => 16.25}
          onWidth={setSideW}
          label="Resize sidebar"
        />
      )}
      <SlackHeader
        project={project}
        reachable={reachable}
        nodeId={nodeId}
        mobile={mobile}
        sideW={sideW}
        setSideW={setSideW}
        modePref={modePref}
        setModePref={setModePref}
        onRefresh={() => loadChannels(true)}
        onNewMessage={() => {
          setSwitcher(true);
          setSwitchQuery("");
          setSwitchIndex(0);
        }}
      />
      <div className="px-2 pb-2">
        <label
          title="Find a conversation · Enter searches messages · ⌘/Ctrl K jumps"
          className={
            "sk-search flex h-7 items-center gap-1.5 rounded-[8px] border px-1.5 " +
            "text-[var(--sk-side-text)] max-md:h-10"
          }
        >
          {searching ? (
            <Loader2 size={14} className="shrink-0 animate-spin" />
          ) : (
            <Search size={14} className="shrink-0" />
          )}
          <input
            aria-label="Find a conversation, search Slack or paste a link"
            placeholder="Find a conversation…"
            value={find}
            onChange={(event) => setFind(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                event.nativeEvent.keyCode !== 229
              )
                submitFind();
              if (event.key === "Escape") setFind("");
            }}
            className={
              "min-w-0 flex-1 bg-transparent text-[0.8125rem] " +
              "text-[var(--sk-side-strong,#f8f8f8)] outline-none " +
              "placeholder:text-[var(--sk-side-text)]"
            }
          />
          {find && (
            <button className="sk-icon-btn h-5 w-5" aria-label="Clear" onClick={() => setFind("")}>
              <X size={12} />
            </button>
          )}
        </label>
      </div>
      <nav
        ref={nav}
        aria-label="Conversations"
        onScroll={checkMentionsBelow}
        className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-12 pt-1"
      >
        {find.trim() && (
          <button className="sk-row mb-1 w-full pl-3" onClick={submitFind}>
            <Search size={14} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              {SLACK_LINK.test(find.trim()) ? (
                "Open this Slack link"
              ) : (
                <>Search messages for “{find.trim()}”</>
              )}
            </span>
            <span className="kbd border-[var(--sk-outline)] max-md:hidden">↵</span>
          </button>
        )}
        <NavRow
          label="Activity"
          Icon={Bell}
          isActive={!view || view.kind === "activity"}
          onClick={() => {
            setView({ kind: "activity" });
            closeThread();
          }}
        />
        <NavRow
          label="Threads"
          Icon={MessageSquareText}
          isActive={view?.kind === "threads"}
          onClick={() => {
            setView({ kind: "threads" });
            closeThread();
          }}
        />
        <NavRow
          label="Direct messages"
          Icon={MessagesSquare}
          isActive={view?.kind === "dms"}
          onClick={() => {
            setView({ kind: "dms" });
            closeThread();
          }}
          badge={
            visible.filter(
              (slackChannel) =>
                (slackChannel.kind === "im" || slackChannel.kind === "mpim") && slackChannel.unread,
            ).length
          }
        />
        <NavRow
          label="Mentions & reactions"
          Icon={AtSign}
          isActive={view?.kind === "mentions"}
          onClick={openMentions}
          badge={visible.reduce((total, slackChannel) => total + (slackChannel.mentions ?? 0), 0)}
        />
        {lists.map((list) => (
          <span key={list.id} className="contents">
            <NavRow
              label={list.label}
              Icon={ListChecks}
              isActive={view?.kind === "list" && view.id === list.id}
              onClick={() => {
                setView({ kind: "list", id: list.id });
                closeThread();
              }}
              badge={0}
              extra={mobile ? <ChevronRight size={14} className="opacity-60" /> : undefined}
            />
          </span>
        ))}
        {!channels && !err && (
          <div className="mt-4 space-y-2 px-2">
            {[...Array(7)].map((_, i) => (
              <div key={i} className="skeleton h-4" />
            ))}
          </div>
        )}
        {err && (
          <div
            className={
              "m-2 rounded-lg border border-red-500/25 bg-red-500/[0.06] p-2.5 text-xs " +
              "text-red-300"
            }
          >
            {err}
          </div>
        )}
        {me && (
          <div className="mt-3">
            <ChannelRow
              slackChannel={{ ...me, name: `${me.name} (you)` }}
              activeId={active?.id}
              presence={presence}
              onClick={openChannel}
            />
          </div>
        )}
        {sections.map(
          ([title, list]) =>
            list.length > 0 && (
              <div key={title} className="mt-3">
                <SectionHeader
                  title={title}
                  collapsed={collapsed[title]}
                  isSearching={!!toLowerCaseItem}
                  onToggle={() => toggleSection(title)}
                />
                {sectionRows(title, list).map((slackChannel) => (
                  <ChannelRow
                    key={slackChannel.id}
                    slackChannel={slackChannel}
                    activeId={active?.id}
                    presence={presence}
                    onClick={openChannel}
                  />
                ))}
              </div>
            ),
        )}
        {toLowerCaseItem && findPeople.length > 0 && (
          <div className="mt-3" data-testid="slack-people">
            <PeopleSectionHeader />
            {findPeople.map((slackPerson) => (
              <PersonRow
                key={slackPerson.id}
                person={slackPerson}
                onClick={openPerson}
                onClearFind={() => setFind("")}
              />
            ))}
          </div>
        )}
      </nav>
      {mentionBelow && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <button
            className={
              "pointer-events-auto inline-flex h-7 items-center gap-1 rounded-full " +
              "bg-[var(--sk-badge)] px-3 text-3xs font-bold text-white shadow-pop " +
              "hover:brightness-110"
            }
            onClick={() =>
              nav.current
                ?.querySelector(`[data-id="${mentionBelow}"]`)
                ?.scrollIntoView({ block: "center", behavior: "smooth" })
            }
          >
            <ArrowDown size={12} />
            Unread mentions
          </button>
        </div>
      )}
    </aside>
  );

  // Use extracted MentionFeed and SearchPane components
  const mentionFeed = (
    <MentionFeed
      nodeId={nodeId}
      mentions={mentions}
      thread={thread}
      chanById={chanById}
      openThread={openThread}
      loadMentions={loadMentions}
      chatAbout={(label, channel, ms, permalink) => chatAbout(label, channel, ms, permalink)}
    />
  );

  const searchPane = view?.kind === "search" && (
    <SearchPane
      view={view as { kind: "search"; q: string } | null}
      hits={hits}
      nodeId={nodeId}
      chanById={chanById}
      openChannel={openChannel}
      openThread={openThread}
      onClose={() => setView(null)}
      chatAbout={(label, channel, ms, permalink) => chatAbout(label, channel, ms, permalink)}
    />
  );

  const dmsBack =
    (mobile || narrow) && view?.kind === "dms"
      ? () => (mobile ? leave(() => setView({ kind: "dms" })) : setView({ kind: "dms" }))
      : undefined;
  const channelPane = active && (
    <ReactCtx.Provider value={{ nodeId, channel: active.id }}>
      <Conversation
        key={`${nodeId}:${active.id}`}
        nodeId={nodeId}
        channel={active}
        refresh={refresh}
        openThread={thread?.channel === active.id ? thread.ts : undefined}
        onBack={dmsBack ?? back}
        onThread={(slackMessage) =>
          openThread(active.id, slackMessage.thread_ts ?? slackMessage.ts)
        }
        onChat={(slackMessage) => chatAbout(where(active), active.id, [slackMessage])}
        onLink={(slackMessage, kind) => messageLink(active.id, slackMessage, kind)}
        onSend={(text) => post(active.id, where(active), text)}
      />
    </ReactCtx.Provider>
  );

  const listDef = view?.kind === "list" ? lists.find((list) => list.id === view.id) : undefined;
  const main = listDef ? (
    <PrList
      key={listDef.id}
      nodeId={nodeId}
      projectId={projectId}
      list={listDef}
      mobile={mobile}
      onBack={back}
    />
  ) : view?.kind === "threads" ? (
    <ThreadsFeed
      nodeId={nodeId}
      channels={recent.slice(0, 15)}
      onOpen={(channel, slackMessage) => {
        openChannel(channel);
        openThread(channel.id, slackMessage.ts);
      }}
      onBack={back}
    />
  ) : view?.kind === "dms" ? (
    (() => {
      // Slack keeps the DM list on the left and opens the conversation beside it.
      const list = (
        <DmFeed
          nodeId={nodeId}
          channels={channels ?? []}
          me={me?.name}
          selected={view.id}
          onOpen={(slackChannel) => {
            threadRequest.current++;
            setView({ kind: "dms", id: slackChannel.id });
            setThread(null);
          }}
          onBack={back}
        />
      );
      if (mobile || narrow) return view.id && channelPane ? channelPane : list;
      return (
        <div className="flex min-h-0 flex-1">
          <div
            style={dmW ? { width: `${dmW}rem`, maxWidth: "70%" } : undefined}
            className={
              "relative flex w-[22rem] max-w-[42%] shrink-0 flex-col border-r " +
              "border-[var(--sk-line)]"
            }
          >
            {list}
            <ResizeHandle
              side="right"
              width={dmW}
              min={14}
              max={44}
              fallback={() => 22}
              onWidth={setDmW}
              label="Resize direct messages"
            />
          </div>
          <div className="relative flex min-w-0 flex-1 flex-col">
            {channelPane || (
              <div
                className={
                  "flex flex-1 items-center justify-center p-6 text-center text-xs " +
                  "text-[var(--sk-muted)]"
                }
              >
                Pick a conversation on the left to open it here.
              </div>
            )}
          </div>
        </div>
      );
    })()
  ) : view?.kind === "mentions" ? (
    mentionFeed
  ) : view?.kind === "search" ? (
    searchPane
  ) : (
    channelPane ||
    (mobile && !view ? null : (
      <ActivityFeed
        key={nodeId}
        nodeId={nodeId}
        me={me?.name}
        layout={activityLayout}
        setLayout={setActivityLayout}
        chanById={chanById}
        selected={thread}
        onOpen={openThread}
        onBack={back}
        onChat={(label, channel, slackMessage) => chatAbout(label, channel, [slackMessage])}
      />
    ))
  );

  // Activity and Mentions read like Slack: a list column, with what you pick open beside it.
  const listMode =
    !mobile &&
    !narrow &&
    !channelPane &&
    (!view || view.kind === "activity" || view.kind === "mentions") &&
    !(activityLayout === "list" && !thread && (!view || view.kind === "activity"));
  const threadLabel = thread ? where(chanById(thread.channel), "thread") : "";
  const threadChan = thread ? chanById(thread.channel) : undefined;
  const threadWatched = !!thread && watched.has(`${thread.channel}|${thread.ts}`);
  // Slack offers "Also send to #channel" on channel threads only.
  const threadChannelLabel =
    threadChan && threadChan.kind !== "im" && threadChan.kind !== "mpim"
      ? `#${threadChan.name}`
      : undefined;
  const dragBack = (commit: () => void): BackTarget => ({
    commit,
    pane: () => panes().top,
    under: () => panes().under,
  });
  swipeBack.current = !mobile
    ? undefined
    : thread
      ? dragBack(closeThread)
      : profile
        ? dragBack(() => setProfile(null))
        : view
          ? dragBack(
              view.kind === "dms" && view.id && channelPane
                ? () => setView({ kind: "dms" })
                : () => {
                    setView(null);
                    closeThread();
                  },
            )
          : undefined;
  // Use extracted ThreadPane component
  const threadPane = (
    <ThreadPane
      thread={thread}
      nodeId={nodeId}
      threadWatched={threadWatched}
      threadLabel={threadLabel}
      threadChannelLabel={threadChannelLabel}
      threadChan={threadChan}
      mobile={mobile}
      narrow={narrow}
      listMode={listMode}
      threadW={threadW}
      setThreadW={setThreadW}
      onClose={closeThread}
      onToggleWatch={() => toggleWatch(thread!.channel, thread!.ts)}
      chatAbout={(label, channel, ms) => chatAbout(label, channel, ms)}
      onLink={messageLink}
      onSend={(text, broadcast) => post(thread!.channel, threadLabel, text, thread!.ts, broadcast)}
    />
  );

  const images = messageImage(nodeId);
  const openLink = (url: string) => {
    if (!SLACK_LINK.test(url)) return false;
    readLink(url);
    return true;
  };

  return (
    <EmojiCtx.Provider value={customEmoji}>
      <ImageCtx.Provider value={images}>
        <SlackCtx.Provider
          value={{
            me: me?.name,
            self: me && { user: me.user, name: me.name, image: me.image },
            resend: (id) => void deliver(id),
            openLink,
            addTodo: saveTodo,
            openProfile: (who) => {
              threadRequest.current++;
              setThread(null);
              setProfile(who);
            },
            summarise: (key, url) =>
              store.openNewChat({
                projectId,
                ticket_keys: [key],
                context: {
                  label: `Jira · ${key}`,
                  icon: "jira",
                  text:
                    `Summarise Jira ticket ${key} (${url}): what it is, its status, ` +
                    `what is done, what is left and anything blocking it.`,
                },
              }),
          }}
        >
          <div
            ref={root}
            data-mode={slackMode}
            style={themeVars as CSSProperties}
            className="slack relative flex h-full min-h-0 overflow-hidden bg-[var(--sk-main)]"
          >
            {sidebar}
            {(!mobile || view) && (
              <section
                aria-label="Slack conversation"
                style={
                  listMode && !mobile && listW
                    ? { width: `${listW}rem`, maxWidth: "70%" }
                    : undefined
                }
                className={cn(
                  "relative flex min-w-0 flex-col",
                  listMode ? "w-[20rem] max-w-[42%] shrink-0" : "flex-1",
                  mobile && "sk-pane bg-[var(--sk-main)]",
                  mobile ? thread && "invisible sk-under" : narrow && thread && "hidden",
                )}
              >
                {main}
                {listMode && !mobile && (
                  <ResizeHandle
                    side="right"
                    width={listW}
                    min={14}
                    max={44}
                    fallback={() => 20}
                    onWidth={setListW}
                    label="Resize list"
                  />
                )}
              </section>
            )}
            {profile && !thread ? (
              <ProfilePane
                nodeId={nodeId}
                who={profile}
                channels={channels ?? []}
                onClose={() => (mobile ? leave(() => setProfile(null)) : setProfile(null))}
                onOpen={(slackChannel) => {
                  setProfile(null);
                  openChannel(slackChannel);
                }}
                onPerson={(slackPerson) => {
                  setProfile(null);
                  openPerson(slackPerson);
                }}
              />
            ) : (
              threadPane
            )}
            {listMode && !thread && !profile && (
              <div
                className={
                  "flex min-w-0 flex-1 items-center justify-center border-l " +
                  "border-[var(--sk-line)] p-6 text-center text-xs text-[var(--sk-muted)]"
                }
              >
                Pick something on the left to open it here.
              </div>
            )}
            {switcher && (
              <SwitcherModal
                switcher={switcher}
                switchQuery={switchQuery}
                switchIndex={switchIndex}
                switchResults={switchResults}
                switchPeople={switchPeople}
                onClose={() => setSwitcher(false)}
                onQueryChange={setSwitchQuery}
                onIndexChange={setSwitchIndex}
                onKeyDown={(event) => {
                  const total = switchResults.length + switchPeople.length;
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setSwitchIndex((i) => Math.min(i + 1, total - 1));
                  }
                  if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setSwitchIndex((i) => Math.max(0, i - 1));
                  }
                  if (event.key === "Enter" && switchIndex < total) {
                    if (switchIndex < switchResults.length) openChannel(switchResults[switchIndex]);
                    else openPerson(switchPeople[switchIndex - switchResults.length]);
                    setSwitcher(false);
                  }
                }}
                onOpenChannel={openChannel}
                onOpenPerson={openPerson}
              />
            )}
          </div>
        </SlackCtx.Provider>
      </ImageCtx.Provider>
    </EmojiCtx.Provider>
  );
}
