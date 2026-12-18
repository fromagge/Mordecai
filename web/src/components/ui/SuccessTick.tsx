/** A small check that draws itself: circle first, then the tick, 470 ms in total. */
export function SuccessTick({ size = 12 }: { size?: number }) {
  return (
    <svg
      aria-hidden
      className="success-tick inline-block shrink-0 align-[-0.125em]"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle className="success-tick-circle" cx="8" cy="8" r="6.6" pathLength={1} />
      <path className="success-tick-check" d="M5.2 8.3 7.1 10.1 10.9 6.2" pathLength={1} />
    </svg>
  );
}
