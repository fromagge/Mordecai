import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { SplitText } from "gsap/SplitText";
import { useGSAP } from "@gsap/react";
import { Pause, Play, RotateCcw, X } from "lucide-react";
import { clock } from "@/features/tickets/useRecorder";
import { cn } from "@/lib/util";

export interface VoiceDraft {
  id: string;
  blob: Blob;
  url: string;
  peaks: number[];
  duration: number;
  /** What was typed in the box when the note was sent; it leads the message. */
  typed: string;
  /** The words, once transcribed. */
  text?: string;
  error?: string;
}

gsap.registerPlugin(useGSAP, SplitText);

/**
 * A sent voice note on its way into the chat: playable at once, a wave runs across it while it
 * is transcribed, then its bars melt away as the words appear one by one.
 */
export function VoiceNoteRow({
  draft,
  onRetry,
  onDismiss,
  onRevealed,
  status,
  hubError,
}: {
  draft: VoiceDraft;
  onRetry: () => void;
  onDismiss: () => void;
  /** The words have landed: time to send the real message. */
  onRevealed: () => void;
  /** Replaces "Turning your voice into text…", e.g. "Transcribing… (2nd in queue)". */
  status?: string;
  /** The error comes from the hub (already worded and capitalized): show it as it is. */
  hubError?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const revealed = useRef(onRevealed);
  revealed.current = onRevealed;
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const listening = !draft.text && !draft.error;
  const done = !!draft.text;

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const el = audio.current;
      if (el && el.duration && Number.isFinite(el.duration))
        setProgress(el.currentTime / el.duration);
      else if (el) setProgress(el.currentTime / Math.max(0.1, draft.duration));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [playing, draft.duration]);

  // One timeline hands the note over to its words: the bars melt from the centre out, the strip
  // folds away, and the words rise in through a mask. It sends when the timeline ends.
  useGSAP(
    () => {
      if (!draft.text) return;
      audio.current?.pause();
      const words = root.current?.querySelector<HTMLElement>("[data-words]");
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !words) {
        gsap.set("[data-strip]", { height: 0, opacity: 0 });
        gsap.delayedCall(0.3, () => revealed.current());
        return;
      }
      const split = SplitText.create(words, { type: "words", mask: "words" });
      // Measure the words before folding them shut, so the row swaps height without a jump.
      const text = root.current!.querySelector<HTMLElement>("[data-text]")!;
      const tall = text.offsetHeight;
      gsap.set(text, { height: 0, overflow: "hidden" });
      gsap
        .timeline({ onComplete: () => revealed.current() })
        .to("[data-bar]", {
          scaleY: 0.1,
          y: 8,
          opacity: 0,
          duration: 0.3,
          ease: "power2.in",
          stagger: { each: 0.008, from: "center" },
        })
        .to("[data-play]", { scale: 0.6, opacity: 0, duration: 0.25, ease: "back.in(2)" }, "<")
        .to("[data-time]", { opacity: 0, duration: 0.2 }, "<")
        .to(
          "[data-strip]",
          { height: 0, opacity: 0, duration: 0.35, ease: "power3.inOut" },
          "-=0.1",
        )
        .to(text, { height: tall, duration: 0.35, ease: "power3.inOut" }, "<")
        .fromTo(words, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.01 }, "<0.1")
        .from(
          split.words,
          {
            yPercent: 110,
            opacity: 0,
            duration: 0.5,
            ease: "back.out(1.7)",
            stagger: Math.min(0.045, 0.9 / split.words.length),
          },
          "<",
        )
        .set(text, { clearProps: "height,overflow" })
        .to({}, { duration: 0.35 });
    },
    { scope: root, dependencies: [draft.text] },
  );

  // The row springs up out of the composer.
  useGSAP(
    () => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      gsap.from(root.current, {
        y: 36,
        scale: 0.97,
        opacity: 0,
        duration: 0.55,
        ease: "back.out(1.4)",
      });
      gsap.from("[data-bar]", {
        scaleY: 0,
        duration: 0.45,
        ease: "back.out(2.5)",
        stagger: { each: 0.012, from: "start" },
        delay: 0.1,
      });
    },
    { scope: root },
  );

  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => setPlaying(false));
    else el.pause();
  };

  return (
    <div
      ref={root}
      data-testid="voice-note"
      className={cn(
        "relative mt-3 flex gap-2.5 rounded-md border bg-white/[0.035] px-3 py-2 " +
          "text-ink transition-colors duration-300",
        draft.error ? "border-warn/30" : listening ? "border-accent/25" : "border-line",
      )}
    >
      <span aria-hidden className="shrink-0 select-none text-ink-4">
        ›
      </span>
      <div className="min-w-0 flex-1">
        <audio
          ref={audio}
          src={draft.url}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setProgress(0);
          }}
        />
        <div data-strip className="overflow-hidden">
          <div>
            <div className="flex items-center gap-2.5 pb-0.5">
              <button
                data-play
                type="button"
                aria-label={playing ? "Pause voice note" : "Play voice note"}
                onClick={toggle}
                className={
                  "flex h-7 w-7 !min-h-0 !min-w-0 shrink-0 items-center justify-center " +
                  "rounded-full bg-accent/15 text-accent-hover transition-colors " +
                  "hover:bg-accent/25"
                }
              >
                {playing ? (
                  <Pause size={13} fill="currentColor" />
                ) : (
                  <Play size={13} fill="currentColor" className="translate-x-px" />
                )}
              </button>
              <div
                aria-hidden
                className="relative flex h-7 min-w-0 flex-1 items-center overflow-x-clip"
              >
                {draft.peaks.map((peak, i) => {
                  const played =
                    playing || progress > 0 ? i / draft.peaks.length < progress : false;
                  return (
                    // Each bar gets a slot of at least 6px (a 3px bar and its gap) that squeezes on
                    // a narrow row and grows on a wide one, so the strip always fills the row.
                    <span
                      key={i}
                      data-bar
                      className="flex min-w-0 flex-1 basis-[6px] items-center justify-center"
                    >
                      <span
                        className={cn(
                          "voice-bar w-1/2 min-w-px max-w-[3px] rounded-full",
                          played ? "bg-accent-hover" : "bg-ink-3",
                          listening && "voice-bar-wave",
                        )}
                        style={{
                          height: `${Math.max(3, Math.round(peak * 26))}px`,
                          animationDelay: `${Math.round((i / draft.peaks.length) * 1600)}ms`,
                        }}
                      />
                    </span>
                  );
                })}
              </div>
              <span data-time className="shrink-0 text-2xs tabular-nums text-ink-3">
                {clock(playing || progress > 0 ? progress * draft.duration : draft.duration)}
              </span>
            </div>
          </div>
        </div>
        {listening && (
          <div className="voice-hint mt-1 text-2xs text-ink-3">
            {status ?? "Turning your voice into text…"}
          </div>
        )}
        {draft.error && (
          <div className="mt-1.5 flex items-center gap-2 text-2xs text-warn">
            <span className="min-w-0 flex-1 truncate">
              {hubError ? draft.error : `Couldn't transcribe: ${draft.error}`}
            </span>
            <button
              type="button"
              onClick={onRetry}
              className="flex items-center gap-1 text-ink-2 hover:text-ink"
            >
              <RotateCcw size={11} />
              Retry
            </button>
            <button
              type="button"
              aria-label="Discard voice note"
              onClick={onDismiss}
              className="text-ink-3 hover:text-ink"
            >
              <X size={12} />
            </button>
          </div>
        )}
        {done && (
          <div data-text className="whitespace-pre-wrap break-words text-sm leading-relaxed">
            {draft.typed && <span>{draft.typed} </span>}
            <span data-words className="invisible">
              {draft.text}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
