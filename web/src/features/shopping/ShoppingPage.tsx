import { useEffect, useState } from "react";
import { Check, Plus, ShoppingCart, Trash2 } from "lucide-react";
import { api } from "@/api/client";
import type { ShoppingItem } from "@/types";
import { toastError } from "@/components/ui/Dialogs";
import { Empty } from "@/components/ui/layout";
import { https } from "@/components/ui/ProductCards";
import { ToolPageFrame } from "@/features/toolbox/toolParts";

/** The note as a link when it is one, plain text otherwise. */
function Note({ note }: { note: string }) {
  const url = https(note.trim());
  if (url && !/\s/.test(note.trim())) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="block truncate text-xs text-accent hover:underline"
      >
        {note.trim()}
      </a>
    );
  }
  return <span className="block whitespace-pre-wrap break-words text-xs text-ink-3">{note}</span>;
}

/** Personal's Shopping list: things to buy, kept out of the chats. */
export default function ShoppingPage() {
  const [items, setItems] = useState<ShoppingItem[]>();
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const load = () => api.shopping().then(setItems, toastError);
  useEffect(() => {
    load();
  }, []);

  const add = async () => {
    if (!text.trim()) return;
    try {
      await api.addShopping(text, note);
      setText("");
      setNote("");
      await load();
    } catch (error) {
      toastError(error);
    }
  };
  const run = (action: Promise<unknown>) => action.then(load, toastError);
  const open = (items ?? []).filter((item) => !item.done);
  const done = (items ?? []).filter((item) => item.done);

  const row = (item: ShoppingItem) => (
    <li
      key={item.id}
      data-testid="shopping-item"
      className="card flex items-start gap-3 px-3 py-2.5"
    >
      <button
        aria-label={item.done ? "Mark as not bought" : "Mark as bought"}
        onClick={() => run(api.updateShopping(item.id, { done: !item.done }))}
        className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded border ${
          item.done ? "border-accent bg-accent text-black" : "border-line text-transparent"
        }`}
      >
        <Check size={13} />
      </button>
      <span className="min-w-0 flex-1">
        <span
          className={`block break-words text-sm ${item.done ? "text-ink-3 line-through" : "text-ink"}`}
        >
          {item.text}
        </span>
        {item.note && <Note note={item.note} />}
      </span>
      <button
        aria-label="Delete item"
        onClick={() => run(api.deleteShopping(item.id))}
        className="shrink-0 text-ink-3 hover:text-ink"
      >
        <Trash2 size={14} />
      </button>
    </li>
  );

  return (
    <ToolPageFrame testId="shopping">
      <header className="min-w-0">
        <h1 className="page-title truncate text-2xl max-md:hidden">Shopping list</h1>
        <p className="text-sm text-ink-3 md:mt-0.5">
          <span className="text-ink-2">
            {items
              ? `${open.length} to buy${done.length ? `, ${done.length} bought` : ""}`
              : "Loading…"}
          </span>
        </p>
      </header>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <div className="flex gap-2">
          <input
            className="input min-w-0 flex-1"
            aria-label="Item"
            placeholder="Add something to buy…"
            value={text}
            maxLength={300}
            onChange={(event) => setText(event.target.value)}
          />
          <button type="submit" className="btn" aria-label="Add item" disabled={!text.trim()}>
            <Plus size={14} />
          </button>
        </div>
        <input
          className="input"
          aria-label="Note or link"
          placeholder="Note or link (optional)"
          value={note}
          maxLength={2000}
          onChange={(event) => setNote(event.target.value)}
        />
      </form>
      {items && items.length === 0 ? (
        <Empty icon={ShoppingCart} title="Nothing on the list">
          Add things you want to buy and they stay here, out of the chats.
        </Empty>
      ) : (
        <>
          <ul className="space-y-2">{open.map(row)}</ul>
          {done.length > 0 && (
            <>
              <div className="flex items-center justify-between pt-2 text-xs text-ink-3">
                <span>Bought</span>
                <button className="hover:text-ink" onClick={() => run(api.clearDoneShopping())}>
                  Clear bought
                </button>
              </div>
              <ul className="space-y-2">{done.map(row)}</ul>
            </>
          )}
        </>
      )}
    </ToolPageFrame>
  );
}
