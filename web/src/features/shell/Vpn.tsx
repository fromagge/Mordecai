import { useCallback, useEffect, useState } from "react";
import { Loader2, Shield, ShieldCheck, ShieldOff } from "lucide-react";
import { api } from "@/api/client";
import type { NodeInfo } from "@/types";
import { cn } from "@/lib/util";
import { toast } from "@/components/ui/Dialogs";

export type VpnStatus = { name?: string; status: string; readonly?: boolean };

export function useVpn(node?: NodeInfo) {
  const enabled = !!node?.online && !!node.features?.includes("vpn");
  const [vpn, setVpn] = useState<VpnStatus | null>(null);
  const refresh = useCallback(() => {
    if (!enabled || !node) return;
    api
      .rpc<VpnStatus>(node.id, "vpn.status")
      .then(setVpn)
      .catch(() => setVpn(null));
  }, [enabled, node?.id]);
  useEffect(() => {
    if (!enabled) {
      setVpn(null);
      return;
    }
    refresh();
    const busy = vpn?.status === "connecting" || vpn?.status === "disconnecting";
    const setIntervalItem = window.setInterval(refresh, busy ? 2000 : 20000);
    return () => window.clearInterval(setIntervalItem);
  }, [enabled, refresh, vpn?.status]);
  const set = async (on: boolean) => {
    if (!node) return;
    try {
      setVpn(await api.rpc<VpnStatus>(node.id, on ? "vpn.up" : "vpn.down"));
    } catch (error: any) {
      toast(error?.message ?? String(error), "error");
    }
  };
  return { vpn, set, available: enabled };
}

const label = (text: string) =>
  text === "up"
    ? "VPN On"
    : text === "connecting"
      ? "Connecting…"
      : text === "disconnecting"
        ? "Disconnecting…"
        : text.startsWith("error")
          ? "VPN failed"
          : "VPN Off";

export function VpnSwitch({ node }: { node?: NodeInfo }) {
  const { vpn, set, available } = useVpn(node);
  if (!available || !vpn) return null;
  const statusItem = vpn.status;
  const on = statusItem === "up",
    busy = statusItem === "connecting" || statusItem === "disconnecting",
    failed = statusItem.startsWith("error");
  if (vpn.readonly)
    return (
      <span
        title={
          on
            ? `${vpn.name || "VPN"} is connected`
            : `${vpn.name || "VPN"} is not connected — connect it from the app on that machine`
        }
        className={cn(
          "btn gap-1.5 pointer-events-none",
          on ? "border-ok/40 text-ok" : "text-err border-err/40",
        )}
      >
        {on ? <ShieldCheck size={13} /> : <ShieldOff size={13} />}
        {on ? "VPN On" : "VPN Off"}
      </span>
    );
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`${vpn.name || "VPN"}: ${label(statusItem)}`}
        disabled={busy}
        title={
          failed
            ? statusItem.replace(/^error:\s*/, "")
            : on
              ? "Disconnect the VPN"
              : "Connect the VPN (approve the push on your phone)"
        }
        onClick={() => set(!on)}
        className={cn(
          "btn gap-1.5",
          on && "border-ok/40 text-ok",
          failed && "border-err/40 text-err",
        )}
      >
        {busy ? (
          <Loader2 size={13} className="animate-spin" />
        ) : on ? (
          <ShieldCheck size={13} />
        ) : failed ? (
          <ShieldOff size={13} />
        ) : (
          <Shield size={13} />
        )}
        {label(statusItem)}
      </button>
      {statusItem === "connecting" && (
        <span className="text-2xs text-warn">Approve the push on your phone</span>
      )}
    </div>
  );
}

export function VpnDot({ node }: { node?: NodeInfo }) {
  const { vpn } = useVpn(node);
  if (!vpn) return null;
  const statusItem = vpn.status,
    name = vpn.name || "VPN";
  const busy = statusItem === "connecting" || statusItem === "disconnecting";
  const title =
    statusItem === "up"
      ? `${name} connected`
      : busy
        ? `${name} ${statusItem}…`
        : statusItem.startsWith("error")
          ? `${name} failed: ${statusItem.replace(/^error:\s*/, "")}`
          : `${name} not connected`;
  return (
    <span title={title} aria-label={title} className="flex shrink-0 items-center">
      {busy ? (
        <Loader2 size={11} className="animate-spin text-warn" />
      ) : statusItem === "up" ? (
        <ShieldCheck size={11} className="text-ok" />
      ) : (
        <ShieldOff size={11} className="text-err/80" />
      )}
    </span>
  );
}
