import type { AIHealth, GPUModelName } from "@/types";

export const aiName = { jeff: "Jeff", whisper: "Whisper" } as const;
export const aiRole = { jeff: "Router", whisper: "Voice" } as const;
/** The Settings tab where each service is set up. */
export const aiTab = { jeff: "jeff", whisper: "voice" } as const;
export const aiSettingsPath = (service: AIHealth["service"]) => `/settings?tab=${aiTab[service]}`;

/** A service error in plain words for the Overview card; the raw text stays in Settings. */
export function aiErrorText(error: string): string {
  if (/deadline exceeded|timeout|timed out/i.test(error)) return "Answering too slowly";
  if (/connection refused|no such host|connect:/i.test(error)) return "Not running";
  return error ? error[0].toUpperCase() + error.slice(1) : error;
}

/** Every model that takes turns on the GPU, with its role and its colour in the GPU views. */
export const gpuModels: Record<
  GPUModelName,
  { name: string; role: string; bg: string; fill: string }
> = {
  whisper: { name: "Whisper", role: "Voice", bg: "bg-info", fill: "fill-info" },
  jeff: { name: "Jeff", role: "Work router", bg: "bg-accent", fill: "fill-accent" },
  qwen: { name: "Qwen", role: "Personal router", bg: "bg-ok", fill: "fill-ok" },
};

/** Bytes as gigabytes: "1.6 GB". */
export const formatGB = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GB`;

/** A short wait or load time: "310 ms", "2.1 s". */
export const formatMs = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
