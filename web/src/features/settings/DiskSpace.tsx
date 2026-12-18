import { useEffect, useState } from "react";
import { api } from "@/api/client";

interface DiskReport {
  free: number;
  total: number;
  freed: number;
  low: boolean;
  at?: string;
}
const gb = (count: number) => `${(count / 2 ** 30).toFixed(count < 10 * 2 ** 30 ? 1 : 0)} GB`;
export function DiskSpace({ nodeId }: { nodeId: string }) {
  const [diskReport, setD] = useState<DiskReport | null>(null);
  useEffect(() => {
    let live = true;
    api
      .rpc<DiskReport>(nodeId, "system.disk", {}, { fresh: true })
      .then((diskReport) => {
        if (live) setD(diskReport);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [nodeId]);
  if (!diskReport?.total) return null;
  const cleaned =
    diskReport.at && !diskReport.at.startsWith("0001")
      ? `Last cleanup ${new Date(diskReport.at).toLocaleString()}${diskReport.freed ? `, freed ${gb(diskReport.freed)}` : ""}`
      : "Cleanup runs every 6 hours";
  return (
    <span className={diskReport.low ? "text-2xs text-err" : "text-2xs text-ink-3"} title={cleaned}>
      {gb(diskReport.free)} free of {gb(diskReport.total)}
      {diskReport.low ? " · low disk" : ""}
    </span>
  );
}
