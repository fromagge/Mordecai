import { Folder, FolderOpen } from "lucide-react";
import { cn } from "@/lib/util";
import { type PrFile } from "./diffParse";
import { StatusIcon } from "./DiffStat";

type Node = { name: string; path: string; dir: boolean; children: Node[]; file?: PrFile };
export function buildTree(files: PrFile[]): Node[] {
  const root: Node = { name: "", path: "", dir: true, children: [] };
  for (const prFile of files) {
    let cur = root;
    const parts = prFile.path.split("/");
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join("/");
      const leaf = i === parts.length - 1;
      let next = cur.children.find((domNode) => domNode.name === part && domNode.dir === !leaf);
      if (!next) {
        next = { name: part, path, dir: !leaf, children: [], file: leaf ? prFile : undefined };
        cur.children.push(next);
      }
      cur = next;
    });
  }
  // Collapse single-child folder chains ("src/app/lib") like GitHub's tree.
  const squash = (domNode: Node): Node => {
    domNode.children = domNode.children
      .map(squash)
      .sort(
        (first, second) =>
          Number(second.dir) - Number(first.dir) || first.name.localeCompare(second.name),
      );
    if (domNode.dir && domNode.children.length === 1 && domNode.children[0].dir && domNode.name)
      return { ...domNode.children[0], name: `${domNode.name}/${domNode.children[0].name}` };
    return domNode;
  };
  return squash(root).children;
}
export function Tree({
  nodes,
  depth,
  closed,
  toggle,
  onPick,
  viewed,
}: {
  nodes: Node[];
  depth: number;
  closed: Set<string>;
  toggle: (text: string) => void;
  onPick: (text: string) => void;
  viewed: Set<string>;
}) {
  return (
    <ul>
      {nodes.map((node) => (
        <li key={node.path}>
          <button
            className={
              "flex h-8 w-full min-w-0 items-center gap-2 rounded-md pr-2 text-left text-base " +
              "text-[var(--gh-fg)] hover:bg-white/[0.06]"
            }
            style={{ paddingLeft: 8 + depth * 16 }}
            onClick={() => (node.dir ? toggle(node.path) : onPick(node.path))}
            title={node.path}
          >
            {node.dir ? (
              closed.has(node.path) ? (
                <Folder
                  size={16}
                  className="shrink-0 fill-[var(--gh-muted)] text-[var(--gh-muted)]"
                />
              ) : (
                <FolderOpen
                  size={16}
                  className="shrink-0 fill-[var(--gh-muted)]/40 text-[var(--gh-muted)]"
                />
              )
            ) : (
              <StatusIcon status={node.file!.status} />
            )}
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                !node.dir &&
                  viewed.has(node.path) &&
                  "text-[var(--gh-muted)] line-through decoration-[var(--gh-muted)]/50",
              )}
            >
              {node.name}
            </span>
          </button>
          {node.dir && !closed.has(node.path) && (
            <Tree
              nodes={node.children}
              depth={depth + 1}
              closed={closed}
              toggle={toggle}
              onPick={onPick}
              viewed={viewed}
            />
          )}
        </li>
      ))}
    </ul>
  );
}
