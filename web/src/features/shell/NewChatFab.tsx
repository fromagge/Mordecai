import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Plus } from "lucide-react";
import { cn } from "@/lib/util";
import { useStore } from "@/store/storeContext";

// Floating new-chat button for project pages (project, todos, tickets, routines) on phones and
// tablets. It slides away while the page scrolls down and returns on scroll up.
export function NewChatFab({ aboveStatusBar }: { aboveStatusBar?: boolean }) {
  const { openNewChat } = useStore();
  const { pathname } = useLocation();
  const projectId = pathname.match(/^\/(?:p|o|x|u)\/([^/]+)/)?.[1];
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    setHidden(false);
    const last = new WeakMap<EventTarget, number>();
    const onScroll = (event: Event) => {
      const el = event.target instanceof Element ? event.target : document.scrollingElement;
      if (!el) return;
      const top = el.scrollTop,
        prev = last.get(el) ?? top;
      last.set(el, top);
      if (Math.abs(top - prev) < 4) return;
      setHidden(top > prev && top > 40);
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", onScroll, { capture: true });
  }, [pathname]);
  // Overview has no project, so its button opens a project-less Quick chat.
  const quick = pathname === "/";
  if (!projectId && !quick) return null;
  return (
    <button
      aria-label={projectId ? "New chat" : "Quick chat"}
      onClick={() =>
        openNewChat({ projectId: projectId ? decodeURIComponent(projectId) : "quick" })
      }
      style={{ marginBottom: "env(safe-area-inset-bottom)" }}
      className={cn(
        "fixed right-4 z-20 flex h-14 w-14 items-center justify-center rounded-2xl " +
          "bg-accent text-white shadow-lg transition-all duration-200 active:scale-95",
        aboveStatusBar ? "bottom-11" : "bottom-5",
        hidden && "pointer-events-none translate-y-6 opacity-0",
      )}
    >
      <Plus size={26} />
    </button>
  );
}
