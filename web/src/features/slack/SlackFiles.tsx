import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ExternalLink, FileText, Play, X } from "lucide-react";
import { MOCK } from "@/api/client";
import { rem } from "@/lib/format/css";
import { mediaClock } from "@/lib/format/time";

// Files on a Slack message, the way Slack shows them: images and videos as thumbnails (name
// above, 8px corners, natural size up to 480x360), everything else as a file card.
// files.slack.com needs the Slack session, so images come through the hub, which fetches each
// one once from the node and caches it.

export interface SlackFileData {
  id?: string;
  name: string;
  mimetype?: string;
  filetype?: string;
  pretty_type?: string;
  size?: number;
  permalink?: string;
  url_private?: string;
  thumb_360?: string;
  thumb_360_w?: number;
  thumb_360_h?: number;
  thumb_720?: string;
  thumb_720_w?: number;
  thumb_720_h?: number;
  thumb_1024?: string;
  original_w?: number;
  original_h?: number;
  thumb_video?: string;
  thumb_video_w?: number;
  thumb_video_h?: number;
  duration_ms?: number;
}

/** A files.slack.com image, through the hub's Slack image cache (mock mode draws a placeholder). */
export const slackImage = (nodeId: string, url: string) =>
  MOCK
    ? `data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 300">` +
          `<rect width="480" height="300" fill="#2b5f8a"/>` +
          `<rect x="24" y="24" width="432" height="40" rx="6" fill="#e8f1f8" opacity=".9"/>` +
          `<rect x="24" y="84" width="200" height="190" rx="6" fill="#e8f1f8" opacity=".6"/>` +
          `<rect x="244" y="84" width="212" height="190" rx="6" fill="#e8f1f8" opacity=".35"/>` +
          `</svg>`,
      )}`
    : `/api/nodes/${encodeURIComponent(nodeId)}/slack-file?url=${encodeURIComponent(url)}`;

/**
 * Resolves a message image for this node: Slack-hosted files through the hub's image cache,
 * other hosts over https.
 */
export const messageImage = (nodeId: string) => (url?: string) => {
  if (!url) return undefined;
  const slackFile = url.match(/^https?:\/\/files(?:-origin)?\.slack\.com(\/.*)$/i);
  return slackFile
    ? slackImage(nodeId, `https://files.slack.com${slackFile[1]}`)
    : url.replace(/^http:\/\//i, "https://");
};

const MAX_W = 480,
  MAX_H = 360;
// Shown size: the original's, scaled down to fit 480x360 (and the pane, via max-width: 100%).
function shownSize(slackFileData: SlackFileData) {
  const count =
    slackFileData.original_w ||
    slackFileData.thumb_720_w ||
    slackFileData.thumb_360_w ||
    slackFileData.thumb_video_w ||
    360;
  const countItem =
    slackFileData.original_h ||
    slackFileData.thumb_720_h ||
    slackFileData.thumb_360_h ||
    slackFileData.thumb_video_h ||
    240;
  const minItem = Math.min(1, MAX_W / count, MAX_H / countItem);
  return { w: Math.round(count * minItem), h: Math.round(countItem * minItem) };
}

function FileCard({ slackFileData: slackFileData }: { slackFileData: SlackFileData }) {
  return (
    <a
      href={slackFileData.permalink}
      target="_blank"
      rel="noreferrer"
      className={
        "flex min-w-0 max-w-[26rem] items-center gap-3 rounded-lg border " +
        "border-[var(--sk-line)] bg-[var(--sk-raised)] p-2.5 pr-4 " +
        "hover:border-[var(--sk-outline)]"
      }
    >
      <span
        className={
          `flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-white ` +
          (slackFileData.filetype === "pdf" ? "bg-[#e01e5a]" : "bg-[#1d9bd1]")
        }
      >
        <FileText size={18} />
      </span>
      <span className="min-w-0">
        <span className="block truncate font-bold text-[var(--sk-strong)]">
          {slackFileData.name}
        </span>
        <span className="block text-3xs uppercase text-[var(--sk-muted)]">
          {slackFileData.pretty_type ??
            slackFileData.filetype ??
            slackFileData.mimetype?.split("/").pop() ??
            "File"}
          {slackFileData.size ? ` · ${Math.ceil(slackFileData.size / 1024)} KB` : ""}
        </span>
      </span>
    </a>
  );
}

function Viewer({
  slackFileData: slackFileData,
  src,
  onClose,
}: {
  slackFileData: SlackFileData;
  src: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const esc = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  return createPortal(
    <div
      role="dialog"
      aria-label={slackFileData.name}
      className="fixed inset-0 z-[100] flex flex-col bg-black/85"
      onClick={onClose}
    >
      <div
        className="flex shrink-0 items-center gap-3 px-4 py-3 text-sm text-white"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="min-w-0 flex-1 truncate font-bold">{slackFileData.name}</span>
        {slackFileData.permalink && (
          <a
            href={slackFileData.permalink}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-white/10"
          >
            <ExternalLink size={15} />
            Open in Slack
          </a>
        )}
        <button
          type="button"
          aria-label="Close"
          className="rounded-md p-1.5 hover:bg-white/10"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-4">
        <img
          src={src}
          alt={slackFileData.name}
          className="max-h-full max-w-full object-contain"
          onClick={(event) => event.stopPropagation()}
        />
      </div>
    </div>,
    document.body,
  );
}

function Thumb({
  slackFileData: slackFileDataItem,
  nodeId,
}: {
  slackFileData: SlackFileData;
  nodeId: string;
}) {
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const video = slackFileDataItem.mimetype?.startsWith("video/");
  const thumb = video
    ? slackFileDataItem.thumb_video
    : slackFileDataItem.thumb_720 ||
      slackFileDataItem.thumb_360 ||
      (slackFileDataItem.size && slackFileDataItem.size < 2 << 20
        ? slackFileDataItem.url_private
        : undefined);
  if (!thumb || failed) return <FileCard slackFileData={slackFileDataItem} />;
  const { w: count, h: countItem } = shownSize(slackFileDataItem);
  const full = slackFileDataItem.thumb_1024 || slackFileDataItem.url_private || thumb;
  const img = (
    <img
      src={slackImage(nodeId, thumb)}
      alt={slackFileDataItem.name}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="block h-full w-full object-cover"
    />
  );
  return (
    <div className="min-w-0 max-w-full">
      <div
        className={
          "mb-1 flex items-center gap-1 text-[0.8125rem] leading-[1.125rem] " +
          "text-[var(--sk-muted)]"
        }
      >
        <span className="truncate">{slackFileDataItem.name}</span>
        <ChevronDown size={12} className="shrink-0" />
      </div>
      {video ? (
        <a
          href={slackFileDataItem.permalink}
          target="_blank"
          rel="noreferrer"
          title="Play in Slack"
          className="relative block overflow-hidden rounded-[8px] bg-[#212428]"
          style={{ width: rem(count), maxWidth: "100%", aspectRatio: `${count} / ${countItem}` }}
        >
          {img}
          <span
            className={
              "absolute bottom-2 left-2 inline-flex items-center gap-1.5 rounded-md " +
              "bg-black/70 px-2 py-1 text-xs font-bold text-white"
            }
          >
            <Play size={13} className="fill-white" />
            {slackFileDataItem.duration_ms ? mediaClock(slackFileDataItem.duration_ms) : "Video"}
          </span>
        </a>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Open ${slackFileDataItem.name}`}
          className={
            "block overflow-hidden rounded-[8px] bg-[#212428] " +
            "ring-[var(--sk-outline)] hover:ring-1"
          }
          style={{ width: rem(count), maxWidth: "100%", aspectRatio: `${count} / ${countItem}` }}
        >
          {img}
        </button>
      )}
      {open && (
        <Viewer
          slackFileData={slackFileDataItem}
          src={slackImage(nodeId, full)}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

export default function SlackFiles({ files, nodeId }: { files: SlackFileData[]; nodeId?: string }) {
  const visual = (slackFileData: SlackFileData) =>
    !!nodeId &&
    (slackFileData.mimetype?.startsWith("image/") ||
      slackFileData.mimetype?.startsWith("video/")) &&
    !!(
      slackFileData.thumb_360 ||
      slackFileData.thumb_720 ||
      slackFileData.thumb_video ||
      slackFileData.url_private
    );
  return (
    <div className="mt-1.5 flex flex-col gap-2">
      {files.some((file) => !visual(file)) && (
        <div className="flex flex-wrap gap-2">
          {files
            .filter((file) => !visual(file))
            .map((file, i) => (
              <FileCard key={i} slackFileData={file} />
            ))}
        </div>
      )}
      {files.filter(visual).map((file, i) => (
        <Thumb key={file.id ?? i} slackFileData={file} nodeId={nodeId!} />
      ))}
    </div>
  );
}
