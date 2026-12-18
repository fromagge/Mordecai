import { api } from "@/api/client";
import type { FsEntry } from "@/types";

export interface MemFile {
  path: string;
  name: string;
}
export interface MemGroup {
  key: string;
  label: string;
  files: MemFile[];
  mine: boolean;
}
const entriesOf = (value: any): FsEntry[] =>
  Array.isArray(value) ? value : Array.isArray(value?.entries) ? value.entries : [];
const join = (...parts: string[]) =>
  parts.map((part, i) => (i ? part.replace(/^\/+/, "") : part).replace(/\/+$/, "")).join("/");
export const contentOf = (value: any): string =>
  typeof value === "string" ? value : (value?.content ?? "");
export async function listGroups(
  nodeId: string,
  root: string,
  decode: (enc: string) => string,
  mine: (path: string) => boolean,
): Promise<MemGroup[]> {
  const ls = (text: string) =>
    api
      .rpc(nodeId, "fs.list", { path: text })
      .then(entriesOf)
      .catch(() => [] as FsEntry[]);
  const [top, dirs] = await Promise.all([ls(root), ls(join(root, "projects"))]);
  const groups: MemGroup[] = [];
  if (top.some((fsEntry) => !fsEntry.is_dir && fsEntry.name === "CLAUDE.md"))
    groups.push({
      key: "",
      label: "Global",
      files: [{ path: join(root, "CLAUDE.md"), name: "CLAUDE.md" }],
      mine: true,
    });
  const per = await Promise.all(
    dirs
      .filter((dir) => dir.is_dir)
      .map(async (dirItem) => {
        const dir = join(root, "projects", dirItem.name, "memory");
        const files = (await ls(dir))
          .filter((fsEntry) => !fsEntry.is_dir && fsEntry.name.endsWith(".md"))
          .sort((first, second) =>
            first.name === "MEMORY.md"
              ? -1
              : second.name === "MEMORY.md"
                ? 1
                : first.name.localeCompare(second.name),
          );
        const label = decode(dirItem.name);
        return {
          key: dirItem.name,
          label,
          files: files.map((file) => ({ path: join(dir, file.name), name: file.name })),
          mine: mine(label),
        };
      }),
  );
  groups.push(
    ...per
      .filter((data) => data.files.length)
      .sort(
        (first, second) =>
          Number(second.mine) - Number(first.mine) || first.label.localeCompare(second.label),
      ),
  );
  return groups;
}
