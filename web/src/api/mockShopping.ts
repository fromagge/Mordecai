import type { ShoppingItem } from "@/types";

// ?mock=1 stand-in for /api/shopping, kept in memory.
let nextId = 3;
let items: ShoppingItem[] = [
  {
    id: 2,
    text: "Camping tent, 2 person",
    note: "https://example.com/tent",
    done: false,
    created_at: new Date().toISOString(),
  },
  { id: 1, text: "Sleeping bag", note: "", done: true, created_at: new Date().toISOString() },
];
const sorted = () => [...items].sort((a, b) => Number(a.done) - Number(b.done) || b.id - a.id);

export const mockShoppingApi = {
  shopping: async (): Promise<ShoppingItem[]> => sorted(),
  addShopping: async (text: string, note = ""): Promise<ShoppingItem> => {
    if (!text.trim()) throw new Error("item needs text");
    const item = {
      id: nextId++,
      text: text.trim(),
      note: note.trim(),
      done: false,
      created_at: new Date().toISOString(),
    };
    items.push(item);
    return item;
  },
  updateShopping: async (
    id: number,
    patch: Partial<Pick<ShoppingItem, "text" | "note" | "done">>,
  ) => {
    const item = items.find((it) => it.id === id);
    if (!item) throw new Error("not found");
    Object.assign(item, patch);
    return item;
  },
  deleteShopping: async (id: number) => {
    items = items.filter((it) => it.id !== id);
    return { ok: true };
  },
  clearDoneShopping: async () => {
    items = items.filter((it) => !it.done);
    return { ok: true };
  },
};
