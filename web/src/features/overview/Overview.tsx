import { useEffect, useState } from "react";
import { Layers } from "lucide-react";
import { Link } from "react-router-dom";
import { isLive } from "@/lib/tree";
import { LocalAI } from "./LocalAI";
import WeeklySummary from "./WeeklySummary";
import { MetricsDashboard } from "./OverviewMetrics";
import { useStore } from "@/store/storeContext";
import { NeedsYou } from "./NeedsYou";
import { RecentChats } from "./RecentChats";
import { ProjectCard } from "./ProjectCard";
import { Empty } from "@/components/ui/layout";

const greeting = () => {
  const hours = new Date().getHours();
  return hours < 5
    ? "Working late"
    : hours < 12
      ? "Good morning"
      : hours < 18
        ? "Good afternoon"
        : "Good evening";
};
export default function Overview() {
  const { state, loaded, permCount } = useStore();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const setIntervalItem = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(setIntervalItem);
  }, []);
  if (!loaded) return null;
  if (!state.projects.length)
    return (
      <div className="flex h-full items-center justify-center p-6">
        <Empty icon={Layers} title="No projects yet">
          One project per job: a node, a default agent and a working directory.{" "}
          <Link to="/settings" className="text-ink-2 underline-offset-2 hover:underline">
            Create your first project
          </Link>
          .
        </Empty>
      </div>
    );
  const live = state.sessions.filter((session) => !session.archived && isLive(session));
  const running = live.filter((session) => session.status === "running").length;
  const waiting = state.sessions.reduce((total, session) => total + permCount(session), 0);
  return (
    <div className="h-full overflow-y-auto" data-testid="overview">
      <div className="mx-auto max-w-[90rem] space-y-5 px-6 pb-20 pt-7 max-md:px-3 max-md:pt-4">
        <header className="min-w-0">
          <h1 className="page-title text-2xl max-md:text-xl">{greeting()}</h1>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-ink-3">
            <span>
              {new Date(now).toLocaleDateString(undefined, {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
            </span>
            <span className="text-ink-4">·</span>
            <span>{live.length} live</span>
            {running > 0 && (
              <>
                <span className="text-ink-4">·</span>
                <span>{running} running</span>
              </>
            )}
            {waiting > 0 && (
              <>
                <span className="text-ink-4">·</span>
                <span className="text-warn">{waiting} waiting</span>
              </>
            )}
          </p>
        </header>
        <RecentChats />
        <NeedsYou now={now} />
        <LocalAI />
        <WeeklySummary />
        <div
          className={
            "grid gap-4 " +
            "[grid-template-columns:repeat(auto-fit,minmax(min(100%,21.25rem),1fr))]"
          }
        >
          {state.projects.map((projectItem) => (
            <ProjectCard key={projectItem.id} project={projectItem} now={now} />
          ))}
        </div>
        <MetricsDashboard />
      </div>
    </div>
  );
}
