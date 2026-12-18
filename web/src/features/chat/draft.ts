import { useEffect, useRef, useState } from "react";

// Unsent text survives closing the window: each composer keeps its draft in
// localStorage under its own key and drops it once it is sent or cleared.
const PREFIX = "sw.draft.";
const MAX_AGE = 30 * 86400e3;

type Stored = { text: string; at: number };

export function readDraft(key: string): string {
  try {
    const parseItem = JSON.parse(localStorage.getItem(PREFIX + key) ?? "null") as Stored | null;
    return parseItem && Date.now() - parseItem.at < MAX_AGE ? parseItem.text : "";
  } catch {
    return "";
  }
}

export function writeDraft(key: string, text: string) {
  try {
    if (text.trim())
      localStorage.setItem(PREFIX + key, JSON.stringify({ text, at: Date.now() } satisfies Stored));
    else localStorage.removeItem(PREFIX + key);
  } catch {}
}

/** useState for a composer's text, saved per key (debounced, and on page hide). */
export function useDraft(key: string | undefined, initial = ""): [string, (text: string) => void] {
  const [text, setText] = useState(() => (key && readDraft(key)) || initial);
  const latest = useRef({ key, text });
  const loaded = useRef(key);
  if (loaded.current !== key) {
    // A different chat/conversation in the same component: load its draft.
    loaded.current = key;
    const textItem = (key && readDraft(key)) || initial;
    latest.current = { key, text: textItem };
    if (textItem !== text) setText(textItem);
  }
  latest.current = { key, text };
  useEffect(() => {
    if (!key) return;
    const id = setTimeout(() => writeDraft(key, text), 300);
    return () => clearTimeout(id);
  }, [key, text]);
  useEffect(() => {
    const flush = () => {
      const { key: keyItem, text: textItem } = latest.current;
      if (keyItem) writeDraft(keyItem, textItem);
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      flush();
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, []);
  const set = useRef((textItem: string) => {
    latest.current = { ...latest.current, text: textItem };
    setText(textItem);
  }).current;
  return [text, set];
}

/** Drops drafts older than a month so localStorage doesn't fill up. */
export function pruneDrafts() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const keyItem = localStorage.key(i);
      if (keyItem?.startsWith(PREFIX) && !readDraft(keyItem.slice(PREFIX.length)))
        localStorage.removeItem(keyItem);
    }
  } catch {}
}
