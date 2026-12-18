import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, Check, ExternalLink, Telescope, Scale } from "lucide-react";
import { api } from "@/api/client";
import type { Findings, Research, ResearchPick, ResearchVideo } from "@/types";
import { Empty } from "@/components/ui/layout";
import Markdown from "@/components/ui/Markdown";
import { formatCount } from "@/lib/format/number";
import { cn } from "@/lib/util";
import LatestFindings from "./LatestFindings";
import { ToolPageFrame } from "@/features/toolbox/toolParts";
import {
  BackLink,
  ConfidenceTag,
  InvestigateButton,
  Timeline,
  dateLabel,
  reportProse,
  sectionHeading,
} from "./researchParts";

type Tab = "investigations" | "findings" | "videos" | "notes";
const TABS: Tab[] = ["investigations", "findings", "videos", "notes"];

function PickCard({ pick, slug }: { pick: ResearchPick | null; slug: string }) {
  if (!pick)
    return (
      <section className="card px-4 py-3 text-sm text-ink-3 max-md:px-3" aria-label="Current pick">
        No pick yet. A saved investigation sets one.
      </section>
    );
  return (
    <section className="card space-y-2 p-4 max-md:p-3" aria-label="Current pick" data-testid="pick">
      <div className="flex items-center justify-between gap-2">
        <h2 className={sectionHeading + " !px-0"}>Current pick</h2>
        <ConfidenceTag level={pick.confidence} label />
      </div>
      <p className="font-hoves text-lg leading-6 text-ink max-md:text-[1.0625rem]">{pick.name}</p>
      <p className="text-[0.8125rem] leading-5 text-ink-2">{pick.why}</p>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1 border-t border-white/[0.05] pt-2 text-xs">
        {pick.price && <span className="text-sm font-medium text-ink">{pick.price}</span>}
        <span className="text-ink-3">{dateLabel(pick.checked)}</span>
        <a
          href={pick.source_url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-w-0 max-w-full items-center gap-1 text-ink-3 hover:text-ink"
        >
          <span className="truncate">{pick.source}</span>
          <ExternalLink size={10} className="shrink-0" />
        </a>
        <Link
          to={`/research/${encodeURIComponent(slug)}/investigations/${encodeURIComponent(pick.investigation_id)}`}
          className="ml-auto shrink-0 text-ink-3 hover:text-ink"
        >
          Set by report
        </Link>
      </div>
    </section>
  );
}

function BulletGroup({
  title,
  icon,
  tone,
  items,
}: {
  title: string;
  icon: "agree" | "disagree" | "flag";
  tone: string;
  items: string[];
}) {
  if (items.length === 0) return null;
  const Icon = icon === "agree" ? Check : icon === "flag" ? AlertTriangle : Scale;
  return (
    <section className="space-y-2" aria-label={title}>
      <h2 className={sectionHeading}>
        {title}
        <span className="ml-2 font-normal normal-case tracking-normal text-ink-4">
          {items.length}
        </span>
      </h2>
      <ul className="card divide-y divide-line overflow-hidden">
        {items.map((text) => (
          <li key={text} className="flex items-start gap-2.5 px-4 py-2.5 max-md:px-3">
            <Icon size={13} className={cn("mt-1 shrink-0", tone)} />
            <span className="min-w-0 break-words text-[0.8125rem] leading-5 text-ink-2">
              {text}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FindingsTab({ findings }: { findings: Findings }) {
  const empty =
    !findings.agreed.length &&
    !findings.disagreed.length &&
    !findings.red_flags.length &&
    !findings.prices.length;
  if (empty)
    return (
      <Empty icon={Telescope} title="No findings yet">
        Verified facts from reports land here, each with a date and a source.
      </Empty>
    );
  return (
    <div className="space-y-4" data-testid="findings">
      <BulletGroup title="Agreed" icon="agree" tone="text-ok" items={findings.agreed} />
      <BulletGroup title="Disagreed" icon="disagree" tone="text-ink-3" items={findings.disagreed} />
      <BulletGroup title="Red flags" icon="flag" tone="text-warn" items={findings.red_flags} />
      {findings.prices.length > 0 && (
        <section className="space-y-2" aria-label="Prices">
          <h2 className={sectionHeading}>
            Prices
            <span className="ml-2 font-normal normal-case tracking-normal text-ink-4">
              Date and source on every line
            </span>
          </h2>
          <ul className="card divide-y divide-line overflow-hidden">
            {findings.prices.map((row) => (
              <li key={row.item} className="px-4 py-2.5 max-md:px-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate text-sm text-ink">{row.item}</span>
                  <span className="shrink-0 text-sm tabular-nums text-ink">{row.price}</span>
                </div>
                <div className="mt-0.5 flex min-w-0 items-center gap-2 text-2xs text-ink-3">
                  <span className="shrink-0">{dateLabel(row.checked)}</span>
                  <a
                    href={row.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 truncate hover:text-ink"
                  >
                    {row.source}
                  </a>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function VideoRow({ video }: { video: ResearchVideo }) {
  return (
    <li className="flex gap-3 px-4 py-3 max-md:px-3" data-testid="video-row">
      <div className="relative h-[3.375rem] w-24 shrink-0 overflow-hidden rounded-md border border-white/[0.06] bg-white/[0.03]">
        <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 text-3xs tabular-nums text-ink-2">
          {video.duration}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm leading-5 text-ink">{video.title}</p>
        <p className="mt-0.5 truncate text-2xs text-ink-3">
          {video.channel} · {formatCount(video.views)} views · {dateLabel(video.uploaded)}
        </p>
        <p className="mt-1 line-clamp-2 text-xs leading-5 text-ink-2">
          {video.has_transcript ? video.take : <span className="text-warn">No transcript yet</span>}
        </p>
      </div>
    </li>
  );
}

export default function TopicPage() {
  const { slug = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const [topic, setTopic] = useState<Research | null>();
  const requested = params.get("tab") as Tab;
  const tab: Tab =
    TABS.includes(requested) && (requested !== "videos" || !!topic?.videos_list.length)
      ? requested
      : "investigations";
  const load = useCallback(() => api.research(slug).then(setTopic, () => setTopic(null)), [slug]);
  useEffect(() => {
    setTopic(undefined);
    void load();
  }, [load]);

  if (topic === undefined)
    return (
      <ToolPageFrame testId="research-topic">
        <BackLink to="/research">Research</BackLink>
        <div className="skeleton h-8 w-56 rounded" />
        <div className="skeleton h-28 rounded-lg" />
      </ToolPageFrame>
    );
  if (topic === null)
    return (
      <ToolPageFrame testId="research-topic">
        <BackLink to="/research">Research</BackLink>
        <Empty icon={Telescope} title="Topic not found">
          There is no research called {slug}.
        </Empty>
      </ToolPageFrame>
    );

  const tabs = TABS.filter((name) => name !== "videos" || topic.videos_list.length > 0);
  const counts: Record<Tab, number | undefined> = {
    investigations: topic.investigations,
    findings: undefined,
    videos: topic.videos_list.length,
    notes: undefined,
  };
  return (
    <ToolPageFrame testId="research-topic">
      <BackLink to="/research">Research</BackLink>
      <header className="min-w-0 space-y-1">
        <h1 className="break-words font-hoves text-2xl font-normal tracking-tight text-ink max-md:text-xl">
          {topic.name}
        </h1>
        {topic.brief && <p className="line-clamp-2 text-xs leading-5 text-ink-3">{topic.brief}</p>}
        <div className="pt-1">
          <InvestigateButton topic={topic.name} />
        </div>
      </header>
      <PickCard pick={topic.pick_card} slug={topic.slug} />
      <LatestFindings slug={topic.slug} list={topic.investigation_list} />
      <nav
        aria-label="Research sections"
        className="flex min-w-0 gap-5 overflow-x-auto border-b border-line scrollbar-none max-md:justify-between max-md:gap-0"
      >
        {tabs.map((name) => (
          <button
            key={name}
            aria-current={tab === name ? "page" : undefined}
            className={cn(
              "-mb-px min-h-11 shrink-0 border-b-2 px-1 text-sm transition-colors max-md:text-xs",
              tab === name
                ? "border-accent text-ink"
                : "border-transparent text-ink-3 hover:text-ink",
            )}
            onClick={() => {
              const next = new URLSearchParams(params);
              if (name === "investigations") next.delete("tab");
              else next.set("tab", name);
              setParams(next, { replace: true });
            }}
          >
            {name[0].toUpperCase() + name.slice(1)}
            {counts[name] !== undefined && (
              <span className="ml-1.5 text-2xs text-ink-4">{counts[name]}</span>
            )}
          </button>
        ))}
      </nav>
      {tab === "investigations" &&
        (topic.investigation_list.length === 0 ? (
          <Empty icon={Telescope} title="No investigations yet">
            Reports appear here when a chat saves an investigation with research_add.
          </Empty>
        ) : (
          <Timeline slug={topic.slug} items={topic.investigation_list} />
        ))}
      {tab === "findings" && <FindingsTab findings={topic.findings} />}
      {tab === "videos" && (
        <section className="space-y-2" aria-label="Videos">
          <div className="flex items-center justify-between px-1">
            <h2 className={sectionHeading + " !px-0"}>
              Reviews
              <span className="ml-2 font-normal normal-case tracking-normal text-ink-4">
                {topic.videos_list.length}
              </span>
            </h2>
          </div>
          <ul className="card divide-y divide-line overflow-hidden">
            {topic.videos_list.map((video) => (
              <VideoRow key={video.id} video={video} />
            ))}
          </ul>
        </section>
      )}
      {tab === "notes" &&
        (topic.notes_md ? (
          <section className="card overflow-hidden px-4 py-3 max-md:px-3" aria-label="Notes">
            <Markdown text={topic.notes_md} className={reportProse} />
          </section>
        ) : (
          <Empty icon={Telescope} title="No notes yet">
            Verified facts from reports are folded in here.
          </Empty>
        ))}
    </ToolPageFrame>
  );
}
