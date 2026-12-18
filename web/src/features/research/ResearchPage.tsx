import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Search, Telescope } from "lucide-react";
import { api } from "@/api/client";
import type { ResearchSummary } from "@/types";
import { toastError } from "@/components/ui/Dialogs";
import { Empty } from "@/components/ui/layout";
import { ago } from "@/lib/format/time";
import { load, save } from "@/lib/util";
import { ToolPageFrame } from "@/features/toolbox/toolParts";
import { InvestigateButton, PulseDot, researchPath } from "./researchParts";

const GROUPS = ["None", "Category", "Status", "Updated"] as const;
type GroupBy = (typeof GROUPS)[number];
const GROUP_KEY = "research.groupBy";
const DAY = 86_400_000;

function groupOf(topic: ResearchSummary, by: GroupBy): string {
  switch (by) {
    case "Category":
      return topic.category.trim() || "Uncategorized";
    case "Status":
      return topic.running ? "Investigating" : topic.pick ? "Has pick" : "No pick yet";
    case "Updated": {
      const age = Date.now() - new Date(topic.updated_at).getTime();
      return age < 7 * DAY ? "This week" : age < 30 * DAY ? "This month" : "Older";
    }
    default:
      return "";
  }
}

const FIXED_ORDER: Record<string, string[]> = {
  Status: ["Investigating", "Has pick", "No pick yet"],
  Updated: ["This week", "This month", "Older"],
};

/** Topics split into headed groups; "None" is a single unheaded group. */
function grouped(topics: ResearchSummary[], by: GroupBy): [string, ResearchSummary[]][] {
  if (by === "None") return [["", topics]];
  const map = new Map<string, ResearchSummary[]>();
  for (const topic of topics) {
    const key = groupOf(topic, by);
    map.set(key, [...(map.get(key) ?? []), topic]);
  }
  const fixed = FIXED_ORDER[by];
  const keys = fixed
    ? fixed.filter((key) => map.has(key))
    : [...map.keys()].sort((a, b) =>
        a === "Uncategorized" ? 1 : b === "Uncategorized" ? -1 : a.localeCompare(b),
      );
  return keys.map((key) => [key, map.get(key)!]);
}

function TopicRow({ topic }: { topic: ResearchSummary }) {
  return (
    <li data-testid="research-row">
      <Link
        to={researchPath(topic.slug)}
        className="block min-w-0 px-4 py-3 hover:bg-white/[0.03] max-md:px-3"
      >
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 truncate text-sm text-ink">{topic.name}</span>
          <span className="ml-auto shrink-0 text-2xs text-ink-4">{ago(topic.updated_at)}</span>
        </div>
        <p className="mt-0.5 truncate text-[0.8125rem] leading-5 text-ink-2">
          {topic.pick ? (
            <>
              <span className="text-ink-3">Pick: </span>
              {topic.pick.name}
              {topic.pick.price && <span className="text-ink-3"> · {topic.pick.price}</span>}
            </>
          ) : (
            <span className="text-ink-3">No pick yet</span>
          )}
        </p>
        {topic.match && (
          <p className="mt-0.5 line-clamp-2 break-words text-2xs leading-4 text-ink-3">
            {topic.match}
          </p>
        )}
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-ink-3">
          {topic.category && <span className="text-ink-2">{topic.category}</span>}
          <span>{topic.videos === 1 ? "1 video" : `${topic.videos} videos`}</span>
          <span>
            {topic.investigations === 1
              ? "1 investigation"
              : `${topic.investigations} investigations`}
          </span>
          {topic.running && (
            <span className="inline-flex items-center gap-1.5 text-warn">
              <PulseDot />
              Investigating…
            </span>
          )}
        </div>
      </Link>
    </li>
  );
}

/** Global Research: one flat row per topic, with the current pick and any running investigation. */
export default function ResearchPage() {
  const [topics, setTopics] = useState<ResearchSummary[]>();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [by, setBy] = useState<GroupBy>(() => {
    const saved = load<string>(GROUP_KEY, "None");
    return GROUPS.find((g) => g === saved) ?? "None";
  });
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  // Previous results stay on screen while a new search loads.
  useEffect(() => {
    let current = true;
    api.researchList(query || undefined).then((rows) => current && setTopics(rows), toastError);
    return () => {
      current = false;
    };
  }, [query]);
  const groups = useMemo(() => grouped(topics ?? [], by), [topics, by]);
  const changeBy = (value: string) => {
    const next = GROUPS.find((g) => g === value) ?? "None";
    setBy(next);
    save(GROUP_KEY, next);
  };
  return (
    <ToolPageFrame testId="research">
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title truncate text-2xl max-md:hidden">Research</h1>
          <p className="text-sm text-ink-3 md:mt-0.5">
            <span className="text-ink-2">
              {topics ? (topics.length === 1 ? "1 topic" : `${topics.length} topics`) : "Loading…"}
            </span>
            <span className="max-md:hidden"> · topics saved from investigation chats.</span>
          </p>
        </div>
        <InvestigateButton className="btn max-md:!min-h-8 max-md:h-8" />
      </header>
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search size={14} className="absolute left-3 top-2.5 text-zinc-500" />
          <input
            className="input pl-9"
            type="search"
            aria-label="Search research"
            placeholder="Search research…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <label className="flex shrink-0 items-center gap-2 text-xs text-zinc-500">
          <span className="max-md:hidden">Group by</span>
          <select
            aria-label="Group by"
            className="input w-auto py-1"
            value={by}
            onChange={(event) => changeBy(event.target.value)}
          >
            {GROUPS.map((text) => (
              <option key={text}>{text}</option>
            ))}
          </select>
        </label>
      </div>
      {topics && topics.length === 0 ? (
        query ? (
          <Empty icon={Search} title={`No topics match "${query}"`}>
            Try a different word, or clear the search.
          </Empty>
        ) : (
          <Empty icon={Telescope} title="No research yet">
            Investigations appear here when a chat saves one with research_add.
          </Empty>
        )
      ) : (
        groups.map(([name, items]) => (
          <section key={name} data-testid={name ? "research-group" : undefined}>
            {name && (
              <h2 className="mb-2 flex items-baseline gap-2 text-sm text-ink-2">
                {name}
                <span className="text-2xs text-ink-4">{items.length}</span>
              </h2>
            )}
            <ul className="card divide-y divide-line overflow-hidden">
              {items.map((topic) => (
                <TopicRow key={topic.slug} topic={topic} />
              ))}
            </ul>
          </section>
        ))
      )}
    </ToolPageFrame>
  );
}
