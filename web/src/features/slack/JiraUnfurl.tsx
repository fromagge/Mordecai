import { useEffect, useState, type ReactNode } from "react";
import { Bookmark, ChevronDown } from "lucide-react";
import { JiraIcon } from "@/components/ui/BrandIcons";
import { type SlackAttachmentData } from "@/features/slack/Rich";
import { isElementNode, type El } from "@/features/slack/RichText";

type JiraUnfurl = {
  key: string;
  url: string;
  summary: string;
  fields: Record<string, { value: string; image?: string; alt?: string }>;
};
/**
 * Reads the Jira Cloud app's issue unfurl (title section + "Status: *X*" context) so it can be
 * drawn like Slack's issue card.
 */
export function jiraUnfurl(slackAttachmentData: SlackAttachmentData): JiraUnfurl | undefined {
  const key = slackAttachmentData.from_url?.match(
    /atlassian\.net\/browse\/([A-Z][A-Z0-9_]+-\d+)/,
  )?.[1];
  const blocks = (
    Array.isArray(slackAttachmentData.blocks) ? slackAttachmentData.blocks : []
  ).filter(isElementNode);
  const section = blocks.find((block) => block.type === "section" && isElementNode(block.text));
  const context = blocks.find((block) => block.type === "context");
  if (!key || !section || !context) return undefined;
  const title = String(section.text.text ?? "").match(/<([^|>]+)\|([^>]+)>/);
  const unescape = (text: string) =>
    text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const label = unescape(title?.[2] ?? key);
  const fields: JiraUnfurl["fields"] = {};
  let image: El | undefined;
  for (const el of (Array.isArray(context.elements) ? context.elements : []).filter(
    isElementNode,
  )) {
    if (el.type === "image") {
      image = el;
      continue;
    }
    const matchItem = String(el.text ?? "").match(/^\s*([^:]+):\s*\*?(.+?)\*?\s*$/);
    if (matchItem)
      fields[matchItem[1].trim()] = {
        value: unescape(matchItem[2]),
        image: image?.image_url,
        alt: image?.alt_text,
      };
    image = undefined;
  }
  if (!fields.Status) return undefined;
  return {
    key,
    url: title?.[1] ?? slackAttachmentData.from_url!,
    summary: label.startsWith(`${key} `) ? label.slice(key.length + 1) : label,
    fields,
  };
}
const statusTone = (text: string) =>
  /done|closed|resolved|merged|released/i.test(text)
    ? "bg-[#2bac76]/15 text-[#5ac08f]"
    : /to ?do|open|backlog|new|selected/i.test(text)
      ? "bg-[var(--sk-tint)] text-[var(--sk-text)]"
      : "bg-[#1d9bd1]/15 text-[#1d9bd1]";
const asOf = (ts?: string) => {
  if (!ts) return "";
  const date = new Date(parseFloat(ts) * 1000);
  const toLocaleTimeStringItem = date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return date.toDateString() === new Date().toDateString()
    ? `As of today at ${toLocaleTimeStringItem}`
    : `As of ${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} at ${toLocaleTimeStringItem}`;
};
/**
 * A Jira issue unfurl the way Slack draws it now: type icon, title, Status / Priority / Assignee,
 * Open in Jira.
 */
export function JiraCard({
  j,
  at,
  link,
  onSummarise,
}: {
  j: JiraUnfurl;
  at?: string;
  link: (href: string, label: ReactNode) => ReactNode;
  onSummarise?: (key: string, url: string) => void;
}) {
  const type = j.fields.Type;
  const cols = (["Status", "Priority", "Assignee"] as const).filter((kind) => j.fields[kind]);
  return (
    <div className="mt-[0.4em] max-w-[32em]">
      <div className="mb-[0.3em] flex items-center gap-1 text-[0.87em] text-[var(--sk-muted)]">
        Jira Cloud
        <ChevronDown size={13} />
      </div>
      <div
        className="overflow-hidden rounded-[8px] border border-[var(--sk-line)]"
        data-testid="slack-jira-card"
      >
        <div className="flex gap-[0.8em] px-[1.1em] pb-[0.9em] pt-[1em]">
          <span className="relative mt-0.5 h-[2.3em] w-[2.3em] shrink-0">
            {type?.image ? (
              <img
                src={type.image}
                alt={type.alt ?? type.value}
                className="h-[2em] w-[2em] rounded-[4px] object-contain"
              />
            ) : (
              <span
                className={
                  "flex h-[2em] w-[2em] items-center justify-center " +
                  "rounded-[4px] bg-[#2684ff]/20"
                }
              >
                <JiraIcon size={18} />
              </span>
            )}
            <span
              className={
                "absolute -bottom-0.5 right-0 flex h-[1.1em] " +
                "w-[1.1em] items-center justify-center rounded-[3px] " +
                "bg-[#1868db] ring-2 ring-[var(--sk-main)]"
              }
            >
              <JiraIcon size={11} className="text-white [&_path]:fill-white" />
            </span>
          </span>
          <div className="min-w-0 flex-1">
            {link(
              j.url,
              <span className="font-black text-[var(--sk-strong)] hover:underline">
                {j.summary}
              </span>,
            )}
            <div className="text-[0.87em] font-bold text-[var(--sk-muted)]">
              {type?.value ?? "Issue"} {j.key} in Jira Cloud
            </div>
            {cols.length > 0 && (
              <div className="mt-[0.75em] flex flex-wrap gap-x-[1.6em] gap-y-2">
                {cols.map((col) => {
                  const fieldsItem = j.fields[col]!;
                  return (
                    <div key={col} className="min-w-0">
                      <div className="text-[0.87em] text-[var(--sk-muted)]">{col}</div>
                      <div className="mt-[0.15em] flex h-[1.7em] items-center gap-1.5">
                        {col === "Status" ? (
                          <span className={`rounded-[4px] px-1 ${statusTone(fieldsItem.value)}`}>
                            {fieldsItem.value}
                          </span>
                        ) : (
                          <>
                            {fieldsItem.image && (
                              <img
                                src={fieldsItem.image}
                                alt=""
                                className={
                                  col === "Assignee"
                                    ? "h-[1.3em] w-[1.3em] rounded-full"
                                    : "h-[1em] w-[1em]"
                                }
                              />
                            )}
                            <span className="text-[var(--sk-text)]">{fieldsItem.value}</span>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        <div
          className={
            "flex items-center gap-2 border-t " +
            "border-[var(--sk-line)] bg-black/[0.12] px-[1.1em] " +
            "py-[0.55em]"
          }
        >
          <span className="flex-1 text-[0.87em] text-[var(--sk-muted)]">{asOf(at)}</span>
          {link(
            j.url,
            <span
              className={
                "inline-flex h-[1.9em] items-center rounded-[4px] " +
                "bg-[#007a5a] px-[0.6em] text-[0.87em] font-bold " +
                "text-white hover:bg-[#148567]"
              }
            >
              Open in Jira
            </span>,
          )}
          {onSummarise && (
            <button
              type="button"
              onClick={() => onSummarise(j.key, j.url)}
              className={
                "inline-flex h-[1.9em] items-center gap-1 " +
                "rounded-[4px] border border-white/30 px-[0.6em] " +
                "text-[0.87em] font-bold text-[var(--sk-strong)] " +
                "hover:bg-[var(--sk-tint)]"
              }
            >
              ✨ Summarise
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
/**
 * A Jira link Slack collapsed to its URL (several in one message): drawn as Slack's compact tile;
 * the title comes from our Jira.
 */
export const jiraKeyOf = (slackAttachmentData: SlackAttachmentData) =>
  !slackAttachmentData.blocks && !slackAttachmentData.title && !slackAttachmentData.text
    ? slackAttachmentData.from_url?.match(/atlassian\.net\/browse\/([A-Z][A-Z0-9_]+-\d+)/)?.[1]
    : undefined;
const jiraTitles = new Map<string, Promise<{ summary?: string; type?: string } | null>>();
export function JiraTile({
  slackAttachmentData: slackAttachmentData,
  link,
  lookup,
}: {
  slackAttachmentData: SlackAttachmentData;
  link: (href: string, label: ReactNode) => ReactNode;
  lookup?: (key: string) => Promise<{ summary?: string; type?: string } | null>;
}) {
  const key = jiraKeyOf(slackAttachmentData)!;
  const [info, setInfo] = useState<{ summary?: string; type?: string } | null | undefined>(
    undefined,
  );
  useEffect(() => {
    if (!lookup) {
      setInfo(null);
      return;
    }
    let live = true;
    if (!jiraTitles.has(key))
      jiraTitles.set(
        key,
        lookup(key).catch(() => null),
      );
    jiraTitles.get(key)!.then((data) => {
      if (live) setInfo(data);
    });
    return () => {
      live = false;
    };
  }, [key, lookup]);
  return link(
    slackAttachmentData.from_url!,
    <span
      className={
        "flex h-full w-full min-w-0 items-center gap-[0.8em] " +
        "rounded-[8px] border border-[var(--sk-line)] " +
        "px-[1em] py-[0.7em] hover:bg-[var(--sk-tint)]"
      }
    >
      <span className="relative h-[2.1em] w-[2.1em] shrink-0">
        <span
          className={
            "flex h-[1.9em] w-[1.9em] items-center justify-center " +
            "rounded-[4px] bg-[#63ba3c]/15 text-[#63ba3c]"
          }
        >
          <Bookmark size={18} />
        </span>
        <span
          className={
            "absolute -bottom-0.5 -right-0.5 flex h-[1.05em] " +
            "w-[1.05em] items-center justify-center rounded-[3px] " +
            "bg-[#1868db] ring-2 ring-[var(--sk-main)]"
          }
        >
          <JiraIcon size={10} className="[&_path]:fill-white" />
        </span>
      </span>
      <span className="min-w-0 leading-[1.3]">
        <span className="block truncate font-black text-[var(--sk-strong)]">
          {info?.summary ?? key}
        </span>
        <span className="block truncate text-[0.87em] font-bold text-[var(--sk-muted)]">
          {info?.type ?? "Issue"} {key} in Jira Cloud
        </span>
      </span>
    </span>,
  );
}
