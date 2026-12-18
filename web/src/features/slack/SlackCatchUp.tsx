import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { X } from "lucide-react";
import type { SlackInboxItem } from "@/types";
import { AWAY_MS, awaySummary, lastSeen, markSeen, sinceLabel } from "./catchUp";
import { openSlackAt, slackNoteParts } from "./slackNotes";
import { Mrkdwn } from "./Mrkdwn";
import { oneLine } from "./slackFormat";
import { ProjectAvatar } from "@/components/ui/avatars";
import { SlackIcon } from "@/components/ui/BrandIcons";
import { toastError } from "@/components/ui/Dialogs";
import { ago } from "@/lib/format/time";
import { useIsMobile } from "@/lib/media";
import { beginDrag, lockAxis, reducedMotion, TAP_MS, type Drag } from "@/lib/gesture/drag";
import { sheetSurface } from "@/lib/gesture/surfaces";
import { useStore } from "@/store/storeContext";
import { capitalize } from "@/lib/format/text";

/** Coming back after a while (Mordecai hidden, closed or offline), a card sums up the Slack
 *  DMs, mentions and replies that came in meanwhile, newest first. */
export default function SlackCatchUp() {
  const store = useStore();
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  const [since, setSince] = useState<number>();
  const [leaving, setLeaving] = useState(false);
  const mobile = useIsMobile();
  const sheetRef = useRef<HTMLElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const { fresh } = awaySummary(store.slackInbox, since ?? Infinity);
  const shown = since !== undefined && fresh.length > 0;
  const close = () => {
    if (!mobile || reducedMotion()) return setSince(undefined);
    setLeaving(true);
    window.setTimeout(() => {
      setSince(undefined);
      setLeaving(false);
    }, TAP_MS);
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  // Phone: dragging the header down takes the sheet with the finger and dismisses it past the
  // threshold. Escape closes it anywhere.
  useEffect(() => {
    if (!shown) return;
    const key = (event: KeyboardEvent) => event.key === "Escape" && closeRef.current();
    document.addEventListener("keydown", key);
    const sheetEl = sheetRef.current,
      header = sheetEl?.firstElementChild as HTMLElement | null;
    let from: { x: number; y: number } | null = null;
    let drag: Drag | null = null;
    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      from = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!from || !touch || !sheetEl) return;
      if (!drag) {
        const dx = touch.clientX - from.x,
          dy = touch.clientY - from.y;
        const axis = lockAxis(dx, dy);
        if (!axis) return;
        if (axis === "x" || dy < 0) return void (from = null);
        drag = beginDrag(sheetSurface(sheetEl, backdropRef.current), 1, (complete) => {
          if (complete) flushSync(() => setSince(undefined));
          drag = null;
        });
        from = { x: touch.clientX, y: touch.clientY };
        return;
      }
      if (event.cancelable) event.preventDefault();
      drag.move(touch.clientY - from.y, event.timeStamp);
    };
    const end = () => {
      drag?.end();
      from = null;
    };
    if (mobile && header) {
      header.addEventListener("touchstart", start, { passive: true });
      header.addEventListener("touchmove", move, { passive: false });
      header.addEventListener("touchend", end, { passive: true });
      header.addEventListener("touchcancel", end, { passive: true });
    }
    return () => {
      document.removeEventListener("keydown", key);
      header?.removeEventListener("touchstart", start);
      header?.removeEventListener("touchmove", move);
      header?.removeEventListener("touchend", end);
      header?.removeEventListener("touchcancel", end);
    };
  }, [shown, mobile]);
  useEffect(() => {
    const check = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);
  const here = visible && store.connected;
  useEffect(() => {
    if (!here) return;
    const prev = lastSeen();
    if (prev && Date.now() - prev >= AWAY_MS) setSince(prev);
    markSeen();
    const setIntervalItem = window.setInterval(markSeen, 30_000);
    return () => {
      window.clearInterval(setIntervalItem);
      markSeen();
    };
  }, [here]);
  if (since === undefined || !shown) return null;
  const projectOf = (nodeId: string) =>
    store.state.projects.find((project) => project.node_id === nodeId);
  const open = (i: SlackInboxItem) => {
    const projectOfItem = projectOf(i.node_id);
    if (!projectOfItem) return;
    store.openTab({ kind: "slack", id: projectOfItem.id });
    if (i.channel) openSlackAt(projectOfItem.id, i.channel, i.ts, i.note.thread_ts);
    store.markSlackRead({ ids: [i.id] }).catch(toastError);
  };
  return (
    <>
      {mobile && (
        <div
          ref={backdropRef}
          data-leaving={leaving || undefined}
          className="catchup-backdrop fixed inset-0 z-40 bg-black/50"
          onClick={close}
          aria-hidden="true"
        />
      )}
      <section
        ref={sheetRef}
        role="dialog"
        aria-label="While you were away"
        data-leaving={leaving || undefined}
        className={
          mobile
            ? "catchup-sheet fixed inset-x-0 bottom-0 z-50 flex max-h-[80vh] flex-col " +
              "rounded-t-xl border-t border-white/[0.08] bg-panel " +
              "pb-[env(safe-area-inset-bottom)] shadow-sheet"
            : "fixed bottom-9 right-3 z-40 w-[min(25rem,calc(100vw-1.5rem))] overflow-hidden " +
              "rounded-xl border border-line bg-panel shadow-pop animate-fade-in"
        }
      >
        <header
          className={"flex shrink-0 items-center gap-2 px-4 pb-2 " + (mobile ? "pt-3.5" : "pt-3")}
        >
          <SlackIcon size={14} />
          <h2 className="text-sm font-medium text-ink">While you were away</h2>
          <span className="min-w-0 flex-1 truncate text-2xs text-ink-3">
            {fresh.length} new · since {sinceLabel(since)}
          </span>
          <button className="icon-btn -mr-2 h-7 w-7" aria-label="Dismiss" onClick={close}>
            <X size={13} />
          </button>
        </header>
        <ul className="min-h-0 flex-1 overflow-y-auto border-t border-line">
          {fresh.slice(0, 5).map((i) => {
            const { who, where } = slackNoteParts(i.note);
            return (
              <li key={i.id}>
                <button
                  className={
                    "group block w-full px-4 py-2 text-left hover:bg-white/[0.03] " +
                    "max-md:min-h-[3.5rem] max-md:py-2.5 max-md:active:bg-white/[0.05]"
                  }
                  onClick={() => {
                    open(i);
                    close();
                  }}
                >
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-xs">
                      <span className="font-medium text-ink">{who}</span>
                      {where && <span className="text-ink-3"> {where}</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {projectOf(i.node_id) && (
                        <span
                          title={projectOf(i.node_id)?.name}
                          className="flex opacity-60 group-hover:opacity-100"
                        >
                          <ProjectAvatar pick={projectOf(i.node_id)} className="!h-3.5 !w-3.5" />
                        </span>
                      )}
                      <time className="text-3xs text-ink-3">{capitalize(ago(i.created_at))}</time>
                    </span>
                  </span>
                  {i.note.text && (
                    <span
                      className={
                        "mt-0.5 block h-[1lh] overflow-hidden text-ellipsis whitespace-nowrap text-xs " +
                        "text-ink-2 [&_*]:!whitespace-nowrap"
                      }
                    >
                      <Mrkdwn text={oneLine(i.note.text)} />
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        {fresh.length > 5 && (
          <p className="shrink-0 border-t border-line px-4 py-2 text-3xs text-ink-3">
            {fresh.length - 5} more in the bell
          </p>
        )}
      </section>
    </>
  );
}
