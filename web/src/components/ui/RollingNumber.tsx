import { useEffect, useState } from "react";

const DIGITS = "0123456789";

/**
 * Text whose digits roll into place one after another (100 ms apart) instead of jumping, so the
 * eye catches the change. Non-digit characters ($, ., h, m, spaces) render as plain text.
 */
export function RollingNumber({ value, className }: { value: string; className?: string }) {
  // Start every digit at 0 for one frame so it also rolls in on first paint.
  const [shown, setShown] = useState(() => value.replace(/\d/g, "0"));
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(value));
    return () => cancelAnimationFrame(frame);
  }, [value]);
  const chars = [...shown];
  let digitIndex = 0;
  return (
    <span className={className} aria-label={value} role="text">
      {chars.map((char, i) => {
        // Key by position from the right so "$9.99" → "$10.00" keeps the cents columns.
        const key = chars.length - i;
        if (!DIGITS.includes(char))
          return (
            <span key={key} aria-hidden>
              {char}
            </span>
          );
        const delay = digitIndex++ * 100;
        return (
          <span key={key} aria-hidden className="roll-digit">
            <span
              className="roll-strip"
              style={{
                transform: `translateY(${-Number(char) * 10}%)`,
                transitionDelay: `${delay}ms`,
              }}
            >
              {[...DIGITS].map((digit) => (
                <span key={digit}>{digit}</span>
              ))}
            </span>
            <span className="invisible">{char}</span>
          </span>
        );
      })}
    </span>
  );
}
