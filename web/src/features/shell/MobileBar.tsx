import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { ChevronDown, Menu } from "lucide-react";
import { parseKey } from "@/lib/layout";
import { useTabInfo } from "./tabInfo";
import { TabSheet } from "./TabSheet";
import { useStore } from "@/store/storeContext";
import { Count } from "@/components/ui/status";
import { setMobileBarSlot } from "./mobileBarSlot";

export function MobileBar({ onMenu }: { onMenu: () => void }) {
  const store = useStore();
  const { activeKey, tabs, loaded } = store;
  const info = useTabInfo();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  const cur = activeKey ? parseKey(activeKey) : undefined;
  const ci = cur ? info(cur) : undefined;
  const title =
    ci?.label ??
    (pathname === "/"
      ? "Overview"
      : pathname === "/settings"
        ? "Settings"
        : pathname === "/settings/about-you"
          ? "About you"
          : pathname === "/settings/errors"
            ? "Error log"
            : pathname === "/settings/activity"
              ? "Activity"
              : pathname === "/settings/deleted"
                ? "Recently deleted"
                : pathname.startsWith("/settings/chat-log")
                  ? "Chat log"
                  : pathname.startsWith("/toolbox")
                    ? "Toolbox"
                    : pathname.startsWith("/research")
                      ? "Research"
                      : pathname.startsWith("/recipes")
                        ? "Recipes"
                        : pathname.startsWith("/shopping")
                          ? "Shopping list"
                          : pathname.startsWith("/portals")
                            ? "Portals"
                            : cur
                              ? "…"
                              : "Mordecai");
  const count = tabs.filter((tab) => !loaded || info(tab).label !== undefined).length;
  return (
    <div className="shrink-0 border-b border-line bg-panel pt-safe">
      <div className="flex h-12 items-center gap-1 px-1.5">
        <button
          aria-label="Open sidebar"
          onClick={onMenu}
          className="icon-btn h-10 w-10 text-ink-2"
        >
          <Menu size={19} />
        </button>
        <button
          aria-label="Open tabs"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className={
            "flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left " +
            "active:bg-white/[0.06]"
          }
        >
          {ci?.icon && <span className="flex w-4 shrink-0 justify-center">{ci.icon}</span>}
          <span className="min-w-0 truncate text-sm font-medium text-ink">{title}</span>
          <ChevronDown size={14} className="shrink-0 text-ink-3" />
          {count > 0 && (
            <span className="count bg-white/[0.07] text-ink-2" title={`${count} open tabs`}>
              {count}
            </span>
          )}
          {ci && ci.perms > 0 && <Count count={ci.perms} tone="amber" />}
        </button>
        <div ref={setMobileBarSlot} className="flex shrink-0 items-center" />
      </div>
      {open && <TabSheet onClose={() => setOpen(false)} />}
    </div>
  );
}
