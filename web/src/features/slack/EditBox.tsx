import { useEffect, useRef, useState } from "react";
import { fromEditable, type Editable } from "./slackEdit";
import ReactionPicker from "./ReactionPicker";
import { type Format, applyFormat, formatKey } from "./formatting";
import { FormatBar } from "./FormatBar";

// Slack's inline editor: the message's own text (mentions, links, formatting, emoji codes intact),
// the formatting bar and emoji, Cancel / Save. Enter saves, Escape cancels.
export function EditBox({
  initial,
  onCancel,
  onSave,
}: {
  initial: Editable;
  onCancel: () => void;
  onSave: (slackText: string, shown: string) => Promise<void>;
}) {
  const [text, setText] = useState(initial.text);
  const [busy, setBusy] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ta.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
    }
  }, [text]);
  useEffect(() => {
    const el = ta.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const edit = (next: string, from: number, to = from) => {
    setText(next);
    requestAnimationFrame(() => {
      ta.current?.focus();
      ta.current?.setSelectionRange(from, to);
    });
  };
  const format = (data: Format) => {
    const el = ta.current;
    if (el) {
      const applyFormatItem = applyFormat(text, el, data);
      edit(applyFormatItem.next, applyFormatItem.from, applyFormatItem.to);
    }
  };
  const insert = (snippet: string) => {
    const el = ta.current,
      at = el ? el.selectionStart : text.length;
    edit(text.slice(0, at) + snippet + text.slice(el ? el.selectionEnd : at), at + snippet.length);
  };
  const submit = async () => {
    if (!text.trim() || busy) return;
    if (text === initial.text) return onCancel();
    setBusy(true);
    try {
      await onSave(fromEditable(text, initial.tokens), text);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className={
        "mt-1 rounded-[8px] border border-[var(--sk-outline)] bg-[var(--sk-raised)] " +
        "focus-within:border-[var(--sk-strong)]"
      }
    >
      <FormatBar onFormat={format} />
      <textarea
        ref={ta}
        aria-label="Edit message"
        rows={1}
        value={text}
        onChange={(event) => setText(event.target.value)}
        maxLength={40000}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
            return;
          }
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing &&
            event.nativeEvent.keyCode !== 229
          ) {
            event.preventDefault();
            void submit();
            return;
          }
          const formatKeyItem = formatKey(event);
          if (formatKeyItem) {
            event.preventDefault();
            format(formatKeyItem);
          }
        }}
        className={
          "sk-msg block max-h-80 w-full resize-none bg-transparent px-3 py-2 " +
          "text-[var(--sk-text)] outline-none"
        }
      />
      <div className="flex items-center gap-1 px-1.5 pb-1.5">
        <ReactionPicker
          label="Emoji"
          className={
            "sk-icon-btn h-7 w-7 rounded-[4px] text-[var(--sk-text2)] [&_svg]:h-[18px] " +
            "[&_svg]:w-[18px]"
          }
          onPick={(text) => insert(`:${text}: `)}
        />
        <span className="flex-1" />
        <button
          type="button"
          className={
            "h-7 rounded-[4px] border border-[var(--sk-outline)] px-3 text-[0.8125rem] " +
            "font-bold text-[var(--sk-text)] hover:bg-[var(--sk-tint)]"
          }
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || !text.trim()}
          className={
            "h-7 rounded-[4px] bg-[#007a5a] px-3 text-[0.8125rem] font-bold text-white " +
            "hover:bg-[#148567] disabled:opacity-50"
          }
          onClick={() => void submit()}
        >
          Save
        </button>
      </div>
    </div>
  );
}
