const DAY = 86_400_000;

/** Today in the browser's zone as YYYY-MM-DD, until the hub's own `today` arrives. */
export const browserToday = () => new Date().toLocaleDateString("en-CA");

/** `count` calendar days (YYYY-MM-DD), oldest first, ending `back` days before `today`. */
export const daysEnding = (today: string, back: number, count: number) =>
  Array.from({ length: count }, (_, i) =>
    new Date(Date.parse(`${today}T00:00:00Z`) - (back + count - 1 - i) * DAY)
      .toISOString()
      .slice(0, 10),
  );
