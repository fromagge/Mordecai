import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type MouseEvent as RMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { useIsMobile, useIsTouch } from "@/lib/media";
import { placeMenu, placeSubmenu } from "./menuPos";
import { cn } from "@/lib/util";

export type MenuItem =
  | {
      type?: "item";
      label: string;
      icon?: LucideIcon | ComponentType<{ size?: number; className?: string }>;
      hint?: string;
      danger?: boolean;
      disabled?: boolean;
      checked?: boolean;
      swatch?: string;
      onSelect?: () => void;
      submenu?: MenuItem[];
    }
  | { type: "separator" }
  | { type: "header"; label: string };

type Open = { x: number; y: number; items: MenuItem[]; id: number };
let setOpenGlobal: ((open: Open | null) => void) | null = null;
let seq = 0;

export function openMenu(count: number, countItem: number, items: MenuItem[]) {
  setOpenGlobal?.({ x: count, y: countItem, items: items.filter(Boolean), id: ++seq });
}
export function menuAt(event: RMouseEvent, items: MenuItem[]) {
  event.preventDefault();
  event.stopPropagation();
  openMenu(event.clientX, event.clientY, items);
}
export function menuBelow(el: Element, items: MenuItem[]) {
  const boundingClientRect = el.getBoundingClientRect();
  openMenu(boundingClientRect.left, boundingClientRect.bottom + 4, items);
}
export const closeMenu = () => setOpenGlobal?.(null);

const selectable = (i: MenuItem) => (i.type ?? "item") === "item" && !(i as any).disabled;

function Menu({
  items,
  at,
  sub,
  onClose,
  onBack,
  depth,
  title,
}: {
  items: MenuItem[];
  at: { x: number; y: number } | { item: DOMRect };
  sub?: boolean;
  onClose: () => void;
  onBack?: () => void;
  depth: number;
  title?: string;
}) {
  const touch = useIsTouch();
  // On a phone a menu rises from the bottom as a sheet instead of floating by what opened it.
  const sheet = useIsMobile();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [active, setActive] = useState(-1);
  const [subOpen, setSubOpen] = useState<{ index: number; rect: DOMRect; viaKey: boolean } | null>(
    null,
  );
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const atKey =
    "item" in at ? `i${at.item.left},${at.item.top},${at.item.right}` : `p${at.x},${at.y}`;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const size = { w: el.offsetWidth, h: el.offsetHeight };
    const vp = { w: window.innerWidth, h: window.innerHeight };
    if (sheet) setPos({ left: 0, top: 0 });
    else setPos("item" in at ? placeSubmenu(at.item, size, vp) : placeMenu(at.x, at.y, size, vp));
    el.focus({ preventScroll: true });
  }, [atKey, sheet]);
  useEffect(() => {
    if (sub) setActive(items.findIndex(selectable));
  }, [sub, items]);

  const move = (dir: 1 | -1) => {
    if (!items.some(selectable)) return;
    let i = active;
    for (let count = 0; count < items.length; count++) {
      i = (i + dir + items.length) % items.length;
      if (selectable(items[i])) {
        setActive(i);
        itemRefs.current[i]?.scrollIntoView({ block: "nearest" });
        return;
      }
    }
  };
  const openSub = (i: number, viaKey: boolean) => {
    const el = itemRefs.current[i];
    const it = items[i] as any;
    const rect =
      touch && ref.current ? ref.current.getBoundingClientRect() : el?.getBoundingClientRect();
    if (el && rect && it?.submenu?.length) setSubOpen({ index: i, rect, viaKey });
  };
  const choose = (i: number) => {
    const it = items[i] as any;
    if (!it || !selectable(it)) return;
    if (it.submenu) {
      openSub(i, true);
      return;
    }
    onClose();
    it.onSelect?.();
  };

  return (
    <>
      <div
        ref={ref}
        role="menu"
        tabIndex={-1}
        data-menu-depth={depth}
        className={cn(
          "fixed z-[70] overflow-y-auto overscroll-contain outline-none",
          sheet
            ? "inset-x-0 bottom-0 max-h-[75vh] rounded-t-2xl border-t border-white/10 " +
                "bg-overlay p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-pop"
            : "max-h-[min(70vh,32.5rem)] min-w-[12.5rem] " +
                "max-w-[min(20rem,calc(100vw-0.75rem))] rounded-lg border border-white/10 " +
                "bg-overlay/95 p-1 shadow-pop backdrop-blur-md",
          pos ? (sheet ? "animate-sheet-up" : "animate-pop-in") : "invisible",
          touch && subOpen && "invisible",
        )}
        style={sheet ? undefined : pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0 }}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (subOpen) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            move(1);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            move(-1);
          } else if (event.key === "Home") {
            event.preventDefault();
            setActive(items.findIndex(selectable));
          } else if (event.key === "End") {
            event.preventDefault();
            const index = [...items].reverse().findIndex(selectable);
            if (index >= 0) setActive(items.length - 1 - index);
          } else if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (active >= 0) choose(active);
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            if (active >= 0) openSub(active, true);
          } else if (event.key === "ArrowLeft" && onBack) {
            event.preventDefault();
            onBack();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            (onBack ?? onClose)();
          } else if (event.key === "Tab") {
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
          }
        }}
      >
        {title && touch && onBack && (
          <button
            type="button"
            onClick={onBack}
            className={
              "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs " +
              "font-medium text-ink-2 hover:bg-white/[0.06]"
            }
          >
            <ChevronLeft size={14} />
            {title}
          </button>
        )}
        {items.map((it, i) => {
          if (it.type === "separator")
            return <div key={i} role="separator" className="mx-1 my-1 h-px bg-white/[0.07]" />;
          if (it.type === "header")
            return (
              <div
                key={i}
                className={
                  "px-2 pb-1 pt-1.5 text-2xs font-medium uppercase tracking-[0.08em] " +
                  "text-ink-3"
                }
              >
                {it.label}
              </div>
            );
          const Icon = it.icon;
          return (
            <button
              key={i}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              role="menuitem"
              type="button"
              disabled={it.disabled}
              aria-haspopup={it.submenu ? "menu" : undefined}
              aria-expanded={it.submenu ? subOpen?.index === i : undefined}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-[0.3125rem] text-left " +
                  "text-sm outline-none transition-colors " +
                  "[@media(pointer:coarse)]:min-h-[2.75rem]",
                it.disabled ? "cursor-default text-ink-4" : it.danger ? "text-err" : "text-ink",
                active === i &&
                  !it.disabled &&
                  (it.danger ? "bg-err/15 text-err" : "bg-white/[0.08] text-white"),
              )}
              onMouseEnter={() => {
                setActive(i);
                if (touch) return;
                if (it.submenu) openSub(i, false);
                else setSubOpen(null);
              }}
              onClick={() => choose(i)}
            >
              <span className="flex w-4 shrink-0 justify-center">
                {it.swatch ? (
                  <span
                    className="h-2.5 w-2.5 rounded-full ring-1 ring-white/20"
                    style={{ background: it.swatch }}
                  />
                ) : it.checked ? (
                  <Check size={13} className="text-accent" />
                ) : Icon ? (
                  <Icon size={13} className={it.danger ? "text-err" : "text-ink-2"} />
                ) : null}
              </span>
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              {it.hint && (
                <span className="ml-3 shrink-0 font-mono text-2xs text-ink-3">{it.hint}</span>
              )}
              {it.submenu && <ChevronRight size={13} className="shrink-0 text-ink-3" />}
            </button>
          );
        })}
      </div>
      {subOpen && (items[subOpen.index] as any)?.submenu && (
        <Menu
          key={subOpen.index}
          items={(items[subOpen.index] as any).submenu}
          title={(items[subOpen.index] as any).label}
          at={touch ? { x: subOpen.rect.left, y: subOpen.rect.top } : { item: subOpen.rect }}
          sub={subOpen.viaKey}
          depth={depth + 1}
          onClose={onClose}
          onBack={() => {
            setSubOpen(null);
            ref.current?.focus();
          }}
        />
      )}
    </>
  );
}

export function ContextMenuHost() {
  const [open, setOpen] = useState<Open | null>(null);
  const restore = useRef<HTMLElement | null>(null);
  useEffect(() => {
    setOpenGlobal = (open) => {
      if (open) restore.current = document.activeElement as HTMLElement | null;
      setOpen(open);
    };
    return () => {
      setOpenGlobal = null;
    };
  }, []);
  const close = useCallback(() => {
    setOpen(null);
    const el = restore.current;
    if (el?.isConnected) el.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!open) return;
    const inside = (eventTarget: EventTarget | null) =>
      eventTarget instanceof Element && !!eventTarget.closest("[data-menu-depth]");
    const down = (event: PointerEvent) => {
      if (!inside(event.target)) close();
    };
    const wheel = (event: Event) => {
      if (!inside(event.target)) close();
    };
    const blur = () => close();
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("wheel", wheel, { capture: true, passive: true });
    window.addEventListener("resize", blur);
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("wheel", wheel, { capture: true });
      window.removeEventListener("resize", blur);
      window.removeEventListener("blur", blur);
    };
  }, [open, close]);
  const sheet = useIsMobile();
  if (!open) return null;
  return createPortal(
    <>
      {sheet && <div className="fixed inset-0 z-[69] bg-black/50 animate-fade-in" aria-hidden />}
      <Menu
        key={open.id}
        items={open.items}
        at={{ x: open.x, y: open.y }}
        onClose={close}
        depth={0}
      />
    </>,
    document.body,
  );
}
