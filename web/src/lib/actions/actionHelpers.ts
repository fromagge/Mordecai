import { toast } from "@/components/ui/Dialogs";
import type { useStore } from "@/store/storeContext";

export type Store = ReturnType<typeof useStore>;
export const WS_COLORS = [
  "#a277ff",
  "#61ffca",
  "#82e2ff",
  "#ffca85",
  "#f694ff",
  "#ff7a90",
  "#9ece6a",
  "#7aa2f7",
  "#e0af68",
  "#a1a1aa",
];
export const TICKET_RE = /^[A-Z][A-Z0-9]+-\d+$/;
export const plural = (count: number, text: string) => `${count} ${text}${count === 1 ? "" : "s"}`;
export const errMsg = (value: any) => value?.message ?? String(value);
export async function run<T>(
  label: string,
  callback: () => Promise<T>,
  ok?: string,
): Promise<T | undefined> {
  try {
    const callbackItem = await callback();
    if (ok) toast(ok, "ok");
    return callbackItem;
  } catch (error) {
    toast(`${label}: ${errMsg(error)}`, "error");
    return undefined;
  }
}
