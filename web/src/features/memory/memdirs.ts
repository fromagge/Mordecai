export const encodeClaudeDir = (path: string) => path.replace(/[^a-zA-Z0-9]/g, "-");

export function deriveHome(paths: (string | undefined | null)[]): string | undefined {
  for (const text of paths) {
    const matchItem = text?.match(/^(\/home\/[^/]+|\/Users\/[^/]+|\/root)(?=\/|$)/);
    if (matchItem) return matchItem[1];
  }
  return undefined;
}

const expand = (text: string, home?: string) =>
  home && (text === "~" || text.startsWith("~/")) ? home + text.slice(1) : text;

export function tildify(path: string, home?: string): string {
  if (!home) return path;
  if (path === home) return "~";
  return path.startsWith(home + "/") ? "~" + path.slice(home.length) : path;
}

export function decodeClaudeDir(
  name: string,
  opts: { home?: string; known?: (string | undefined | null)[] } = {},
): string {
  if (!name.startsWith("-")) return name;
  const home = opts.home ?? deriveHome([decodeNaive(name)]);
  const known = [
    ...new Set(
      (opts.known ?? [])
        .filter((text): text is string => !!text)
        .map((text) => expand(text.trim(), home).replace(/\/+$/, ""))
        .filter((text) => text.startsWith("/")),
    ),
  ].sort((first, second) => second.length - first.length);
  for (const text of known) {
    const enc = encodeClaudeDir(text);
    if (name === enc) return tildify(text, home);
    if (name.startsWith(enc + "-")) {
      const rest = name.slice(enc.length + 1);
      return tildify(`${text}/${rest.replace(/^-/, ".").replace(/--/g, "/.")}`, home);
    }
  }
  if (home) {
    const enc = encodeClaudeDir(home);
    if (name === enc) return "~";
    if (name.startsWith(enc + "-")) return "~/" + splitRest(name.slice(enc.length + 1));
  }
  return decodeNaive(name);
}

const splitRest = (rest: string) =>
  rest.replace(/--/g, "\0.").replace(/-/g, "/").replace(/\0/g, "/").replace(/^\//, "");
const decodeNaive = (name: string) => "/" + splitRest(name.slice(1));

export function isUnder(path: string, roots: string[]): boolean {
  return roots.some(
    (root) => root && (path === root || path.startsWith(root.replace(/\/+$/, "") + "/")),
  );
}
