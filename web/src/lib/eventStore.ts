import type { StoredEvent } from "@/types";

// Open chats keep their recent events in IndexedDB, so a reload (or reopening
// the app on a weak connection) asks the hub only for what came after them.
const DB = "sw-events",
  STORE = "chats",
  KEEP_EVENTS = 200,
  KEEP_CHATS = 40;

export type SavedChat = { sid: string; events: StoredEvent[]; earliest?: number; at: number };

let db: Promise<IDBDatabase | null> | undefined;
function open(): Promise<IDBDatabase | null> {
  if (!db)
    db = new Promise((resolve) => {
      try {
        const openItem = indexedDB.open(DB, 1);
        openItem.onupgradeneeded = () =>
          openItem.result.createObjectStore(STORE, { keyPath: "sid" });
        openItem.onsuccess = () => resolve(openItem.result);
        openItem.onerror = openItem.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  return db;
}

const saved = new Map<string, SavedChat>();
/** Resolves once saved chats are loaded (never rejects; empty when IndexedDB is unavailable). */
export const ready: Promise<void> = (
  typeof indexedDB === "undefined" ? Promise.resolve(null) : open()
).then(
  (iDBDatabase) =>
    new Promise<void>((resolve) => {
      if (!iDBDatabase) return resolve();
      const timer = setTimeout(resolve, 1500); // never hold up a chat on a slow disk
      try {
        const iDBRequest = iDBDatabase.transaction(STORE).objectStore(STORE).getAll();
        iDBRequest.onsuccess = () => {
          for (const savedChat of iDBRequest.result as SavedChat[])
            saved.set(savedChat.sid, savedChat);
          clearTimeout(timer);
          resolve();
        };
        iDBRequest.onerror = () => {
          clearTimeout(timer);
          resolve();
        };
      } catch {
        clearTimeout(timer);
        resolve();
      }
    }),
);

/** Whether a chat has saved events waiting to be taken. */
export function has(sid: string): boolean {
  return !!saved.get(sid)?.events.length;
}

/** The saved events of a chat, handed out once (later the live cache is the source). */
export function take(sid: string): SavedChat | undefined {
  const savedChat = saved.get(sid);
  saved.delete(sid);
  return savedChat;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
let lastPrune = 0;
/** Saves a chat's newest events, debounced. earliest is where "load earlier" continues. */
export function persist(sid: string, events: Map<number, StoredEvent>, earliest?: number) {
  clearTimeout(timers.get(sid));
  timers.set(
    sid,
    setTimeout(async () => {
      timers.delete(sid);
      const openItem = await open();
      if (!openItem || !events.size) return;
      let list = [...events.values()].sort((first, second) => first.seq - second.seq);
      if (list.length > KEEP_EVENTS) {
        list = list.slice(-KEEP_EVENTS);
        earliest = list[0].seq;
      }
      try {
        const tx = openItem.transaction(STORE, "readwrite"),
          st = tx.objectStore(STORE);
        st.put({ sid, events: list, earliest, at: Date.now() } satisfies SavedChat);
        // Trimming to the newest KEEP_CHATS reads every saved chat: do it at most once a minute.
        if (Date.now() - lastPrune > 60_000) {
          lastPrune = Date.now();
          const keys = st.getAll();
          keys.onsuccess = () => {
            const all = (keys.result as SavedChat[]).sort((first, second) => second.at - first.at);
            for (const savedChat of all.slice(KEEP_CHATS)) st.delete(savedChat.sid);
          };
        }
      } catch {}
    }, 1000),
  );
}

export async function forget(sid: string) {
  saved.delete(sid);
  const openItem = await open();
  try {
    openItem?.transaction(STORE, "readwrite").objectStore(STORE).delete(sid);
  } catch {}
}

/** Signing out drops every saved chat. */
export async function clearAll() {
  saved.clear();
  const openItem = await open();
  try {
    openItem?.transaction(STORE, "readwrite").objectStore(STORE).clear();
  } catch {}
}
