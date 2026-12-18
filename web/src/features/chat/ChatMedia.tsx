import { useEffect, useMemo, useState } from "react";
import { Box, Play, AudioLines } from "lucide-react";
import { api } from "@/api/client";
import { FileChip } from "./Composer";
import { MediaPreview } from "./MediaPreview";
import type { Session } from "@/types";
import { buildBlocks } from "./trace";
import { Block } from "./AnalysisView";
import { useSessionCache } from "@/store/storeContext";
import { type Block as TraceBlock } from "@/types/trace";

// Every screenshot and video this chat shared (share_media), linked to where
// it appears in the transcript.
export function ChatMedia({ session: session }: { session: Session }) {
  const cache = useSessionCache(session.id);
  const loaded = useMemo(
    () =>
      [...cache.events.values()].filter(
        (eventItem) => eventItem.event?.type === "switchboard_media",
      ).length,
    [cache.events],
  );
  const [shared, setShared] = useState<
    { seq: number; b: Extract<TraceBlock, { kind: "media" }> }[]
  >([]);
  useEffect(() => {
    let live = true;
    api
      .media(session.id)
      .then((events) => {
        if (!live) return;
        const { blocks, seqs } = buildBlocks(events ?? []);
        setShared(
          blocks.flatMap((block) =>
            block.kind === "media" ? [{ seq: seqs.get(block) ?? 0, b: block }] : [],
          ),
        );
      })
      .catch(() => {
        if (live) setShared([]);
      });
    return () => {
      live = false;
    };
  }, [session.id, loaded]);
  const all = shared.flatMap(({ seq, b: data }) =>
    data.items
      .filter((item) => item.kind !== "view" || item.latest !== false)
      .map((item, i) => ({
        key: `${seq}:${i}`,
        seq,
        m: item,
        label:
          data.caption ??
          item.name ??
          data.name ??
          (item.kind === "video" ? "video" : item.kind === "audio" ? "audio" : "screenshot"),
      })),
  );
  const items = all.filter((data) => data.m.kind !== "file" && data.m.kind !== "view"),
    files = all.filter((data) => data.m.kind === "file" || data.m.kind === "view");
  const [preview, setPreview] = useState<number | null>(null);
  if (all.length === 0) return null;
  return (
    <Block title="Shared by the agent" count={all.length}>
      {files.length > 0 && (
        <div className="flex flex-col gap-1.5 px-3 pb-2">
          {files.map(({ key, m: sharedMedia }) => (
            <FileChip
              key={key}
              name={sharedMedia.name ?? "file"}
              size={sharedMedia.size}
              href={sharedMedia.src}
            />
          ))}
        </div>
      )}
      <div className="grid grid-cols-3 gap-1.5 px-3 pb-3">
        {items.map(({ key, m: sharedMedia, label }, i) => (
          <button
            key={key}
            type="button"
            onClick={() => setPreview(i)}
            title={label}
            aria-label={`Preview ${label}`}
            className={
              "relative block aspect-video overflow-hidden rounded " +
              "border border-white/[0.08] bg-black/40 " +
              "hover:border-white/25"
            }
          >
            {sharedMedia.kind === "video" ? (
              <>
                <video
                  src={sharedMedia.src}
                  preload="metadata"
                  muted
                  className="h-full w-full object-cover"
                />
                <Play size={14} className="absolute inset-0 m-auto text-white/80" />
              </>
            ) : sharedMedia.kind === "audio" ? (
              <AudioLines size={18} className="absolute inset-0 m-auto text-white/70" />
            ) : sharedMedia.kind === "model" ? (
              <>
                <Box size={18} className="absolute inset-0 m-auto text-white/70" />
                <span className="absolute bottom-0.5 right-0.5 rounded bg-black/60 px-1 text-2xs">
                  3D
                </span>
              </>
            ) : (
              <img
                src={sharedMedia.src}
                alt={label}
                loading="lazy"
                className="h-full w-full object-cover"
              />
            )}
          </button>
        ))}
      </div>
      {preview != null && (
        <MediaPreview
          items={items.map((item) => ({
            m: item.m,
            label: item.label,
            href: `/s/${session.id}?seq=${item.seq}`,
          }))}
          index={preview}
          onIndex={setPreview}
          onClose={() => setPreview(null)}
        />
      )}
    </Block>
  );
}
