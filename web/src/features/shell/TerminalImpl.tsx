import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api } from "@/api/client";
import { toast } from "@/components/ui/Dialogs";
import { uiScale } from "@/lib/media";
import { getHub } from "@/api/wsHub";

const b64enc = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  bytes.forEach((byte) => (bin += String.fromCharCode(byte)));
  return btoa(bin);
};

const quote = (text: string) =>
  /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;

export default function TerminalImpl({
  termId,
  nodeId,
  onExit,
  autoFocus = true,
}: {
  termId: string;
  nodeId?: string;
  onExit: (code: number) => void;
  autoFocus?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<Terminal>();
  useEffect(() => {
    if (autoFocus) instance.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    const term = new Terminal({
      fontFamily: '"JetBrains Mono", "DM Mono", ui-monospace, Menlo, Monaco, monospace',
      fontSize: Math.round(13 * uiScale()),
      cursorBlink: true,
      allowProposedApi: true,
      theme: {
        background: "#0b0b0e",
        foreground: "#e4e4e7",
        cursor: "#a277ff",
        selectionBackground: "rgba(162,119,255,0.35)",
        black: "#18181b",
        brightBlack: "#52525b",
      },
    });
    instance.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current!);
    const hub = getHub();
    let lastSeq = 0;
    let sent = "";
    const doFit = () => {
      const el = host.current;
      if (!el || !el.offsetWidth || !el.offsetHeight) return;
      try {
        fit.fit();
        const dims = `${term.cols}x${term.rows}`;
        if (dims !== sent) {
          sent = dims;
          hub.send({ type: "term.resize", term_id: termId, cols: term.cols, rows: term.rows });
        }
      } catch {}
    };
    const off = hub.subscribe(`term:${termId}`, (serverMsg) => {
      if (serverMsg.type === "term.output") {
        if (serverMsg.seq <= lastSeq) return;
        lastSeq = serverMsg.seq;
        const bin = atob(serverMsg.data_b64);
        const bytes = Uint8Array.from(bin, (text) => text.charCodeAt(0));
        term.write(bytes);
      } else if (serverMsg.type === "term.exit") {
        term.write(`\r\n\x1b[2m[process exited with code ${serverMsg.code}]\x1b[0m\r\n`);
        onExit(serverMsg.code);
      }
    });
    const data = term.onData((text) =>
      hub.send({ type: "term.input", term_id: termId, data_b64: b64enc(text) }),
    );
    const onPaste = (event: ClipboardEvent) => {
      const file = [...(event.clipboardData?.files ?? [])].find((file) =>
        file.type.startsWith("image/"),
      );
      if (!file || !nodeId) return;
      event.preventDefault();
      event.stopPropagation();
      const reader = new FileReader();
      reader.onload = async () => {
        const data_b64 = String(reader.result).split(",")[1] ?? "";
        try {
          const rpcItem = await api.rpc<{ path: string }>(nodeId, "paste.image", {
            media_type: file.type,
            data_b64,
          });
          hub.send({
            type: "term.input",
            term_id: termId,
            data_b64: b64enc(quote(rpcItem.path) + " "),
          });
        } catch (err: any) {
          toast(`Could not paste image: ${err?.message ?? err}`, "error");
        }
      };
      reader.readAsDataURL(file);
    };
    host.current!.addEventListener("paste", onPaste, true);
    const ro = new ResizeObserver(() => doFit());
    ro.observe(host.current!);
    doFit();
    if (autoFocus) term.focus();
    return () => {
      host.current?.removeEventListener("paste", onPaste, true);
      off();
      data.dispose();
      ro.disconnect();
      term.dispose();
    };
  }, [termId, onExit]);

  return <div ref={host} className="h-full w-full bg-canvas" />;
}
