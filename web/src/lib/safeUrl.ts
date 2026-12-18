// Links in Mordecai often come from machines, Slack, Jira or GitHub. Only web,
// mail and in-app links may be followed; anything else (javascript:, data:,
// vbscript:, file:…) is dropped.

const ALLOWED = new Set(["http:", "https:", "mailto:"]);

/** The URL when it is safe to put in an href or open, otherwise undefined. */
export function safeHref(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  const trimItem = url.trim();
  if (trimItem.startsWith("/") && !trimItem.startsWith("//")) return trimItem; // in-app path
  if (trimItem.startsWith("#")) return trimItem;
  try {
    return ALLOWED.has(new URL(trimItem).protocol) ? trimItem : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Blocks clicks (including middle clicks) on links whose target is not safe, wherever they
 * render.
 */
export function guardLinks() {
  const stop = (event: MouseEvent) => {
    const closestItem = (event.target as Element | null)?.closest?.("a[href]");
    if (closestItem && !safeHref(closestItem.getAttribute("href"))) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  document.addEventListener("click", stop, true);
  document.addEventListener("auxclick", stop, true);
}
