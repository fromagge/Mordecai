export type ClassValue = string | number | boolean | null | undefined | ClassValue[];
/** Joins class names, skipping falsy ones (nested arrays allowed). */
export function cn(...classValues: ClassValue[]): string {
  let out = "";
  for (const value of classValues) {
    const text = Array.isArray(value)
      ? cn(...value)
      : typeof value === "string" || typeof value === "number"
        ? String(value)
        : "";
    if (text) out = out ? `${out} ${text}` : text;
  }
  return out;
}

export function load<T>(key: string, fallback: T): T {
  try {
    const item = localStorage.getItem(key);
    return item ? (JSON.parse(item) as T) : fallback;
  } catch {
    return fallback;
  }
}
export function save(key: string, data: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {}
}
export const rid = (text: string) =>
  `${text}-${crypto.randomUUID?.().slice(0, 8) ?? Math.random().toString(36).slice(2, 10)}`;
