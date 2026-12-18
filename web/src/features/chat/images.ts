import type { FileAttachment, ImageAttachment } from "@/types";

export const MAX_IMAGES = 5;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
// Any other file (PDF, Excel, CSV, video…, or an image too big to send as one)
// is uploaded to the hub and saved on the chat's machine for the agent to
// open. Mirrors the hub's limits.
export const MAX_FILES = 10;
export const MAX_ATTACHED_BYTES = 1024 * 1024 * 1024;

export interface Attached {
  id: string;
  file: File;
  url: string;
  kind: "image" | "file";
}

const isImage = (file: File) =>
  (IMAGE_TYPES as readonly string[]).includes(file.type) && file.size <= MAX_IMAGE_BYTES;

export function pickAttachments(
  files: File[],
  have: Attached[],
): { ok: { file: File; kind: Attached["kind"] }[]; errors: string[] } {
  const ok: { file: File; kind: Attached["kind"] }[] = [];
  const errors: string[] = [];
  let images = have.filter((attached) => attached.kind === "image").length;
  let others = have.length - images;
  let bytes = have.reduce((total, attached) => total + attached.file.size, 0);
  for (const fileItem of files) {
    const kind = isImage(fileItem) && images < MAX_IMAGES ? "image" : "file";
    if (bytes + fileItem.size > MAX_ATTACHED_BYTES)
      errors.push(`${fileItem.name || "file"}: attachments are limited to 1 GB per message`);
    else if (kind === "file" && others >= MAX_FILES)
      errors.push(`At most ${MAX_FILES} files per message`);
    else {
      ok.push({ file: fileItem, kind });
      bytes += fileItem.size;
      if (kind === "image") images++;
      else others++;
    }
  }
  return { ok, errors: [...new Set(errors)] };
}

async function base64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000)
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function toAttachment(file: File): Promise<ImageAttachment> {
  return { media_type: file.type as ImageAttachment["media_type"], data_b64: await base64(file) };
}

export async function toFile(file: File): Promise<FileAttachment> {
  const { api } = await import("@/api/client");
  const up = await api.upload(file);
  return {
    name: file.name || "Pasted file",
    media_type: up.media_type || file.type || undefined,
    id: up.id,
  };
}

/** Encodes what's attached to a message: images go to the model as images, the rest as files. */
export async function encodeAttached(
  list: Attached[],
): Promise<{ images?: ImageAttachment[]; files?: FileAttachment[] }> {
  const imgs = list.filter((attached) => attached.kind === "image"),
    files = list.filter((attached) => attached.kind === "file");
  return {
    ...(imgs.length
      ? { images: await Promise.all(imgs.map((img) => toAttachment(img.file))) }
      : {}),
    ...(files.length
      ? { files: await Promise.all(files.map((fileItem) => toFile(fileItem.file))) }
      : {}),
  };
}

export function fmtBytes(count: number): string {
  return count >= 1 << 30
    ? `${(count / (1 << 30)).toFixed(1)} GB`
    : count >= 1 << 20
      ? `${(count / (1 << 20)).toFixed(1)} MB`
      : count >= 1 << 10
        ? `${Math.round(count / (1 << 10))} KB`
        : `${count} B`;
}
