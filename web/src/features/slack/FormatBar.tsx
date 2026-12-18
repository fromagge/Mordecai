import { type Format, FORMATS } from "./formatting";

export function FormatBar({ onFormat }: { onFormat: (data: Format) => void }) {
  return (
    <div
      className="flex items-center gap-1 overflow-hidden px-1.5 pt-1.5 max-md:hidden"
      role="toolbar"
      aria-label="Formatting"
    >
      {FORMATS.map((data, i) => (
        <span key={data.label} className="contents">
          {(i === 3 || i === 6) && <span className="mx-1.5 h-5 w-px bg-white/15" />}
          <button
            type="button"
            className="sk-icon-btn h-7 w-7 rounded-[4px] text-[var(--sk-text2)]"
            title={data.keys ? `${data.label} (${data.keys})` : data.label}
            aria-label={data.label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onFormat(data)}
          >
            <data.icon size={18} strokeWidth={1.75} />
          </button>
        </span>
      ))}
    </div>
  );
}
