import { useCallback, useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/util";
import { useOutside } from "./useOutside";

interface Option {
  value: string;
  label: ReactNode;
  text: string;
  count?: number;
}
export function FilterMenu({
  label,
  options,
  value,
  onChange,
  align = "left",
}: {
  label: ReactNode;
  options: Option[];
  value: string[];
  onChange: (items: string[]) => void;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const [textItem, setQ] = useState("");
  const close = useCallback(() => setOpen(false), []);
  const ref = useOutside(open, close);
  const shown = options.filter((option) =>
    option.text.toLowerCase().includes(textItem.toLowerCase()),
  );
  return (
    <div ref={ref} className="relative">
      <button
        className="jr-btn"
        data-on={value.length > 0}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {label}
        {value.length > 0 && <span className="jr-count">{value.length}</span>}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div
          className={cn(
            "absolute top-full z-40 mt-1 w-72 jr-pop",
            align === "right" ? "right-0" : "left-0",
          )}
        >
          {options.length > 7 && (
            <input
              autoFocus
              aria-label="Filter options"
              placeholder="Search"
              value={textItem}
              onChange={(event) => setQ(event.target.value)}
              className={
                "mb-1 h-8 w-full rounded-lg border border-[var(--jr-input)] " +
                "bg-transparent px-2 text-xs text-[var(--jr-strong)] outline-none " +
                "focus:border-[var(--jr-link)]"
              }
            />
          )}
          <div className="max-h-72 overflow-y-auto">
            {shown.map((option) => (
              <label key={option.value} className="jr-option">
                <input
                  type="checkbox"
                  className="accent-[#579dff]"
                  checked={value.includes(option.value)}
                  onChange={() =>
                    onChange(
                      value.includes(option.value)
                        ? value.filter((text) => text !== option.value)
                        : [...value, option.value],
                    )
                  }
                />
                <span className="flex min-w-0 flex-1 items-center gap-2">{option.label}</span>
                {option.count != null && (
                  <span className="text-3xs text-[var(--jr-muted)]">{option.count}</span>
                )}
              </label>
            ))}
            {!shown.length && (
              <p className="px-2 py-3 text-xs text-[var(--jr-muted)]">No matches</p>
            )}
          </div>
          {value.length > 0 && (
            <button
              className="jr-link mt-1 w-full rounded-lg px-2.5 py-1.5 text-left text-xs"
              onClick={() => onChange([])}
            >
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}
// A single-choice dropdown in the same style as the filter menus (native selects look out of
// place here).
export function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useOutside(open, close);
  const current = options.find((option) => option.value === value);
  const [right, setRight] = useState(false);
  return (
    <div ref={ref} className="relative">
      <button
        className="jr-btn"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(event) => {
          setRight(event.currentTarget.getBoundingClientRect().left > window.innerWidth / 2);
          setOpen(!open);
        }}
      >
        <span className="text-[var(--jr-muted)]">{label}</span>
        <span className="max-w-[12rem] truncate">{current?.label}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <ul
          role="listbox"
          aria-label={label}
          className={cn(
            "jr-pop absolute top-full z-40 mt-1 min-w-[12rem]",
            right ? "right-0" : "left-0",
          )}
        >
          {options.map((option) => (
            <li
              key={String(option.value)}
              role="option"
              aria-selected={option.value === value}
              className="jr-option"
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              <span className="w-4 shrink-0">
                {option.value === value && <Check size={13} className="text-[#579dff]" />}
              </span>
              <span className="truncate">{option.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
