import { useEffect, useRef, useState } from "react";
import { useDraft } from "@/features/chat/draft";
import { Loader2, SendHorizontal } from "lucide-react";
import { toast } from "@/components/ui/Dialogs";
import { cn } from "@/lib/util";
import { useIsTouch } from "@/lib/media";
import ReactionPicker from "@/features/slack/ReactionPicker";
import { type Format, applyFormat, formatKey } from "@/features/slack/formatting";
import { FormatBar } from "@/features/slack/FormatBar";
import { Photo } from "@/features/slack/Avatars";
import { usePeopleLookup } from "@/features/slack/slackCaches";
import { activeMention, resolveMentions } from "@/features/slack/mentions";

type MentionOption = { key: string; label: string; sub?: string; image?: string; token: string };
const ROOM_OPTIONS: MentionOption[] = [
  { key: "here", label: "here", sub: "Notify active members", token: "<!here>" },
  { key: "channel", label: "channel", sub: "Notify everyone here", token: "<!channel>" },
];

export function Composer({
  placeholder,
  nodeId,
  noRoomMentions,
  draftKey,
  onSend,
  alsoSendTo,
  inline,
}: {
  placeholder: string;
  nodeId: string;
  /** A 1:1 DM has nobody to @here or @channel. */
  noRoomMentions?: boolean;
  draftKey: string;
  onSend: (text: string, broadcast?: boolean) => Promise<void>;
  alsoSendTo?: string;
  inline?: boolean;
}) {
  const [broadcast, setBroadcast] = useState(false);
  const touch = useIsTouch();
  const [text, setText] = useDraft(draftKey);
  const [busy, setBusy] = useState(false);
  const [formatting, setFormatting] = useState(() => {
    try {
      return localStorage.getItem("sw.slack.formatting") !== "0";
    } catch {
      return true;
    }
  });
  const ta = useRef<HTMLTextAreaElement>(null);
  // @mention autocomplete: the "@query" being typed at the caret, and who was picked so far.
  const [caret, setCaret] = useState(0);
  const [picked] = useState(() => new Map<string, string>());
  const [choice, setChoice] = useState(0);
  const [dismissed, setDismissed] = useState("");
  const mention = activeMention(text.slice(0, caret), picked.keys());
  const query = mention ? mention.query : "";
  const start = mention ? mention.start : -1;
  const { people, loading } = usePeopleLookup(nodeId, query, 1, !!mention);
  const lowerQuery = query.toLowerCase();
  const options: MentionOption[] =
    mention && dismissed !== `${start}:${query}`
      ? [
          ...(noRoomMentions ? [] : ROOM_OPTIONS.filter((room) => room.key.startsWith(lowerQuery))),
          ...people.map((person) => ({
            key: person.id,
            label: person.real_name || person.name,
            sub: `@${person.name}`,
            image: person.image_48,
            token: `<@${person.id}>`,
          })),
        ].slice(0, 6)
      : [];
  const open = options.length > 0;
  // A row that says what is going on while no one can be picked yet; never selectable.
  const status =
    mention && query && dismissed !== `${start}:${query}`
      ? loading
        ? "Searching people…"
        : people.length === 0 && query.length >= 2 && !query.trim().includes(" ")
          ? `No one matches "${query}"`
          : ""
      : "";
  const at = Math.min(choice, options.length - 1);
  useEffect(() => setChoice(0), [query]);
  const pick = (option: MentionOption) => {
    const el = ta.current;
    const label = `@${option.label} `;
    picked.set(option.label, option.token);
    setText(text.slice(0, start) + label + text.slice(caret));
    const next = start + label.length;
    setCaret(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next, next);
    });
  };
  useEffect(() => {
    const el = ta.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
    }
  }, [text]);
  const insert = (snippet: string) => {
    const el = ta.current;
    const at = el ? el.selectionStart : text.length;
    setText(text.slice(0, at) + snippet + text.slice(el ? el.selectionEnd : at));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + snippet.length, at + snippet.length);
    });
  };
  const send = async () => {
    const trimItem = text.trim();
    if (!trimItem || busy) return;
    setBusy(true);
    try {
      await onSend(resolveMentions(trimItem, picked), broadcast);
      picked.clear();
      setText("");
      setBroadcast(false);
    } catch (error) {
      if (error instanceof Error && error.message !== "cancelled") toast(error.message, "error");
    } finally {
      setBusy(false);
    }
  };
  const format = (data: Format) => {
    const el = ta.current;
    if (!el) return;
    const { next, from, to } = applyFormat(text, el, data);
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(from, to);
    });
  };
  return (
    <div className={cn("shrink-0 px-5 pt-1 max-md:px-3", !inline && "pb-safe")}>
      <div
        data-idle={!text && !broadcast}
        className={
          "sk-composer relative mb-5 rounded-[8px] border border-[var(--sk-outline)] bg-[var(--sk-raised)] " +
          "focus-within:border-[var(--sk-outline)] max-md:mb-2"
        }
      >
        {(open || status) && (
          <ul
            role="listbox"
            aria-label="Mention"
            data-testid="mention-list"
            className={
              "absolute bottom-full left-0 z-20 mb-1 w-full max-w-[22rem] overflow-hidden " +
              "rounded-[8px] border border-[var(--sk-outline)] bg-[var(--sk-raised)] py-1 " +
              "shadow-lg"
            }
          >
            {options.map((option, index) => (
              <li
                key={option.key}
                role="option"
                aria-selected={index === at}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setChoice(index)}
                onClick={() => pick(option)}
                className={cn(
                  "flex min-h-[2.25rem] cursor-pointer items-center gap-2 px-3 py-1 " +
                    "text-[0.9375rem] text-[var(--sk-text)] max-md:min-h-[3.25rem]",
                  index === at && "bg-[var(--sk-tint)]",
                )}
              >
                {!option.token.startsWith("<!") ? (
                  <Photo
                    name={option.label}
                    image={option.image}
                    className="h-6 w-6 !rounded-[5px] text-[0.6rem]"
                  />
                ) : (
                  <span
                    className={
                      "flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] " +
                      "bg-[var(--sk-tint2)] text-[0.8rem] font-bold"
                    }
                  >
                    @
                  </span>
                )}
                <span className="min-w-0 truncate font-bold">
                  {option.token.startsWith("<!") ? `@${option.label}` : option.label}
                </span>
                {option.sub && (
                  <span className="min-w-0 truncate text-[0.8125rem] text-[var(--sk-muted)]">
                    {option.sub}
                  </span>
                )}
              </li>
            ))}
            {status && (
              <li
                role="presentation"
                data-testid="mention-status"
                className={
                  "flex min-h-[2.25rem] items-center px-3 py-1 text-[0.9375rem] " +
                  "text-[var(--sk-muted)] max-md:min-h-[3.25rem]"
                }
              >
                <span className="min-w-0 truncate">{status}</span>
              </li>
            )}
          </ul>
        )}
        {formatting && <FormatBar onFormat={format} />}
        <textarea
          ref={ta}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setCaret(event.target.selectionStart);
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          placeholder={placeholder}
          rows={1}
          aria-label={placeholder}
          onKeyDown={(event) => {
            if (open) {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : options.length - 1;
                setChoice((at + step) % options.length);
                return;
              }
              if (event.key === "Enter" || event.key === "Tab") {
                event.preventDefault();
                pick(options[at]);
                return;
              }
              if (event.key === "Escape") {
                event.preventDefault();
                setDismissed(`${start}:${query}`);
                return;
              }
            }
            if (event.key === "Enter" && !event.shiftKey && !touch) {
              event.preventDefault();
              send();
              return;
            }
            const formatKeyItem = formatKey(event);
            if (formatKeyItem) {
              event.preventDefault();
              format(formatKeyItem);
            }
          }}
          className={
            "sk-msg block max-h-[15rem] min-h-[2.375rem] w-full resize-none bg-transparent " +
            "px-3 py-2 text-[var(--sk-text)] outline-none placeholder:text-[var(--sk-muted)]"
          }
        />
        {alsoSendTo && (
          <label
            className={
              "sk-also flex w-fit cursor-pointer items-center gap-2 px-3 pb-1.5 text-[0.8125rem] " +
              "text-[var(--sk-muted)]"
            }
          >
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-[#1d9bd1]"
              checked={broadcast}
              onChange={(event) => setBroadcast(event.target.checked)}
            />
            Also send to <span className="font-bold">{alsoSendTo}</span>
          </label>
        )}
        <div className="sk-cbar flex items-center gap-1 px-1.5 pb-1.5">
          <button
            type="button"
            className={cn(
              "sk-aa sk-icon-btn h-7 w-7 rounded-[4px] text-[0.9375rem] font-bold " +
                "text-[var(--sk-text2)] underline decoration-1 underline-offset-2 max-md:hidden",
              formatting && "bg-[var(--sk-tint)]",
            )}
            title={formatting ? "Hide formatting" : "Show formatting"}
            aria-pressed={formatting}
            onClick={() => {
              setFormatting(!formatting);
              try {
                localStorage.setItem("sw.slack.formatting", formatting ? "0" : "1");
              } catch {}
            }}
          >
            Aa
          </button>
          <ReactionPicker
            label="Emoji"
            className={
              "sk-icon-btn h-7 w-7 rounded-[4px] text-[var(--sk-text2)] [&_svg]:h-[18px] " +
              "[&_svg]:w-[18px]"
            }
            onPick={(text) => insert(`:${text}: `)}
          />
          <button
            className={cn(
              "ml-auto inline-flex h-7 w-8 items-center justify-center rounded-[4px] " +
                "transition-colors max-md:h-touch max-md:w-touch",
              text.trim()
                ? "bg-[var(--sk-green)] text-white hover:brightness-110"
                : "text-[var(--sk-muted)]",
            )}
            title="Send now (Return)"
            aria-label="Send"
            disabled={!text.trim() || busy}
            onClick={send}
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : <SendHorizontal size={16} />}
          </button>
        </div>
      </div>
    </div>
  );
}
