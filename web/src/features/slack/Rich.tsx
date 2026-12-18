import { useContext, type ReactNode } from "react";
import { CalendarDays, Link2, ListChecks } from "lucide-react";
import { ImageCtx, hideImage } from "./emoji";
import { jiraUnfurl, JiraCard } from "./JiraUnfurl";
import { richPlain } from "./RichText";
import { RecordValue } from "./RecordValue";
import { BlockKit } from "./BlockKit";

export interface SlackAttachmentData {
  title?: string;
  title_link?: string;
  text?: string;
  service_name?: string;
  service_icon?: string;
  pretext?: string;
  footer?: string;
  footer_icon?: string;
  color?: string;
  author_name?: string;
  author_icon?: string;
  image_url?: string;
  thumb_url?: string;
  from_url?: string;
  fields?: { title: string; value: string; short?: boolean }[];
  blocks?: unknown;
  /** The Slack Lists row an "Item in <list>" card points at (looked up by the node). */
  record?: {
    list?: string;
    columns: { key: string; name: string; type: string }[];
    values: Record<string, unknown>;
  };
}
/** An attachment/unfurl card the way Slack draws it: icon, title, subtitle, field rows. */
export function Attachment({
  slackAttachmentData: slackAttachmentData,
  text,
  link,
  me,
  at,
  onSummarise,
}: {
  slackAttachmentData: SlackAttachmentData;
  text: (text: string) => ReactNode;
  link: (href: string, label: ReactNode) => ReactNode;
  me?: string;
  at?: string;
  onSummarise?: (key: string, url: string) => void;
}) {
  const img = useContext(ImageCtx);
  const jira = jiraUnfurl(slackAttachmentData);
  if (jira) return <JiraCard j={jira} at={at} link={link} onSummarise={onSummarise} />;
  // A link preview (title, description, site, picture): Slack's bordered card with the picture as a
  // thumbnail on the right.
  if (
    slackAttachmentData.from_url &&
    slackAttachmentData.service_name &&
    !slackAttachmentData.fields?.length &&
    !slackAttachmentData.blocks &&
    (slackAttachmentData.title || slackAttachmentData.text)
  ) {
    const pic = img(slackAttachmentData.thumb_url || slackAttachmentData.image_url);
    return (
      <div
        className={
          "mt-[0.4em] flex max-w-[37.5em] gap-3 rounded-[8px] " +
          "border border-[var(--sk-line)] p-[0.75em]"
        }
        data-testid="slack-link-card"
      >
        <div className="min-w-0 flex-1">
          {slackAttachmentData.title &&
            (slackAttachmentData.title_link ? (
              link(
                slackAttachmentData.title_link,
                <span className="font-bold text-[var(--sk-strong)] hover:underline">
                  {richPlain(slackAttachmentData.title)}
                </span>,
              )
            ) : (
              <span className="font-bold text-[var(--sk-strong)]">
                {richPlain(slackAttachmentData.title)}
              </span>
            ))}
          {slackAttachmentData.text && (
            <div className="mt-0.5 line-clamp-3 text-[0.87em] text-[var(--sk-text)]">
              {text(richPlain(slackAttachmentData.text))}
            </div>
          )}
          <div className="mt-1.5 flex items-center gap-1.5 text-[0.8em] text-[var(--sk-muted)]">
            {slackAttachmentData.service_icon && (
              <img
                onError={hideImage}
                src={img(slackAttachmentData.service_icon)}
                alt=""
                className="h-4 w-4 rounded-[3px]"
              />
            )}
            {slackAttachmentData.service_name}
          </div>
        </div>
        {pic && (
          <img
            onError={hideImage}
            src={pic}
            alt=""
            loading="lazy"
            className="h-[5.5em] w-[5.5em] shrink-0 rounded-[6px] object-cover"
          />
        )}
      </div>
    );
  }
  const title = richPlain(slackAttachmentData.title);
  if (slackAttachmentData.record) {
    const rec = slackAttachmentData.record;
    const titleCol =
      rec.columns.find((column) => /^(name|title)$/i.test(column.name)) ?? rec.columns[0];
    // Like Slack's card: empty cells, unchecked boxes, message links and zero votes are left out.
    const rows = rec.columns.filter(
      (column, i, all) =>
        column !== titleCol &&
        all.findIndex((data) => data.name === column.name) === i &&
        column.type !== "message" &&
        rec.values[column.name] != null &&
        rec.values[column.name] !== "" &&
        rec.values[column.name] !== false &&
        !(column.type === "vote" && !Number(rec.values[column.name])) &&
        !(Array.isArray(rec.values[column.name]) && !(rec.values[column.name] as unknown[]).length),
    );
    const href = slackAttachmentData.from_url || slackAttachmentData.title_link;
    return (
      <div
        className={
          "mb-[0.25em] mt-[0.4em] w-full max-w-[32em] " +
          "overflow-hidden rounded-[8px] border " +
          "border-[var(--sk-line)]"
        }
        data-testid="slack-list-card"
      >
        <div className="flex items-center gap-3 px-3 py-3">
          <span
            className={
              "flex h-9 w-9 shrink-0 items-center justify-center " +
              "rounded-[8px] bg-[#361e00] text-[#cd9625]"
            }
          >
            <ListChecks size={20} strokeWidth={2} />
          </span>
          <div className="min-w-0 leading-[1.5]">
            {href ? (
              link(
                href,
                <span className="font-bold text-[var(--sk-strong)] hover:underline">{title}</span>,
              )
            ) : (
              <span className="font-bold text-[var(--sk-strong)]">{title}</span>
            )}
            <div className="text-[0.8125rem] leading-4 text-[var(--sk-faint)]">
              Item in {rec.list || slackAttachmentData.author_name || "list"}
            </div>
          </div>
        </div>
        {rows.length > 0 && (
          // One grid for every row, so values line up and the label column fits the longest label.
          <div
            className={
              "grid " +
              "grid-cols-[minmax(6.4em,max-content)_minmax(0,1fr)] " +
              "items-center gap-x-4 border-t " +
              "border-[var(--sk-line)] px-3 py-1 " +
              "text-[var(--sk-strong)]"
            }
          >
            {rows.map((row) => (
              <div key={row.key} className="contents">
                <span
                  className={
                    "flex min-h-[2.6em] items-center whitespace-nowrap " + "text-[var(--sk-label)]"
                  }
                >
                  {row.name}
                </span>
                <span className="flex min-h-[2.6em] min-w-0 items-center">
                  <RecordValue type={row.type} data={rec.values[row.name]} me={me} link={link} />
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
  const color = slackAttachmentData.color
    ? slackAttachmentData.color.startsWith("#")
      ? slackAttachmentData.color
      : /^[0-9a-f]{6}$/i.test(slackAttachmentData.color)
        ? `#${slackAttachmentData.color}`
        : undefined
    : undefined;
  const icon = img(
    slackAttachmentData.service_icon ||
      slackAttachmentData.author_icon ||
      slackAttachmentData.footer_icon,
  );
  const subtitle =
    slackAttachmentData.footer ||
    slackAttachmentData.service_name ||
    slackAttachmentData.author_name;
  const card = !!(slackAttachmentData.fields?.length || slackAttachmentData.blocks);
  const url = /^https?:\/\//.test(slackAttachmentData.title_link ?? "")
    ? slackAttachmentData.title_link
    : undefined;
  return (
    <div
      className={
        card
          ? "my-1.5 max-w-xl overflow-hidden rounded-xl border border-[var(--sk-line)] " +
            "bg-[var(--sk-main,transparent)]"
          : "my-1.5 max-w-xl border-l-4 border-[var(--sk-outline)] pl-3"
      }
      style={color ? { borderLeftColor: color, borderLeftWidth: 4 } : undefined}
    >
      {slackAttachmentData.pretext && (
        <div className={card ? "px-4 pt-3" : ""}>{text(slackAttachmentData.pretext)}</div>
      )}
      {(title || subtitle) && (
        <div className={card ? "flex items-center gap-3 px-4 py-3" : ""}>
          {card &&
            (icon ? (
              <img
                onError={hideImage}
                src={icon}
                alt=""
                className="h-10 w-10 shrink-0 rounded-lg object-cover"
              />
            ) : (
              <span
                className={
                  "flex h-10 w-10 shrink-0 items-center justify-center " +
                  "rounded-lg bg-[#4a3a12] text-[#e8b33a]"
                }
              >
                <ListChecks size={20} />
              </span>
            ))}
          <div className="min-w-0">
            {title &&
              (url ? (
                link(
                  url,
                  <span className="font-black text-[var(--sk-strong)] hover:underline">
                    {title}
                  </span>,
                )
              ) : (
                <span className="font-black text-[var(--sk-strong)]">{title}</span>
              ))}
            {subtitle && <div className="text-[0.8em] text-[var(--sk-muted)]">{subtitle}</div>}
          </div>
        </div>
      )}
      {slackAttachmentData.text && (
        <div className={card ? "border-t border-[var(--sk-line)] px-4 py-2" : "text-[0.9em]"}>
          {text(richPlain(slackAttachmentData.text))}
        </div>
      )}
      {!!slackAttachmentData.fields?.length && (
        <div className="divide-y divide-transparent border-t border-[var(--sk-line)] px-4 py-2">
          {slackAttachmentData.fields.map((field, i) => {
            const richPlainItem = richPlain(field.value);
            const isUrl = /^<?https?:\/\//.test(richPlainItem.trim());
            const isStatus =
              /status|state|stage/i.test(field.title) && richPlainItem.length < 40 && !isUrl;
            const isDate = /^\d{1,4}[/-]\d{1,2}[/-]\d{1,4}$/.test(richPlainItem.trim());
            return (
              <div
                key={i}
                className={
                  "grid grid-cols-1 items-baseline gap-y-0.5 py-1.5 text-[0.9em] " +
                  "md:grid-cols-[8rem_minmax(0,1fr)] md:gap-x-3"
                }
              >
                <span className="text-[var(--sk-muted)]">{field.title}</span>
                <span className="flex min-w-0 items-center gap-2">
                  {isUrl && <Link2 size={14} className="shrink-0 text-[var(--sk-muted)]" />}
                  {isStatus ? (
                    <span className="rounded-md bg-[#1f3d2c] px-2 py-0.5 text-[#5fd39a]">
                      {richPlainItem}
                    </span>
                  ) : isDate ? (
                    <span
                      className={
                        "inline-flex items-center gap-1.5 rounded-md " +
                        "bg-[var(--sk-tint)] px-2 py-0.5"
                      }
                    >
                      <CalendarDays size={13} />
                      {richPlainItem}
                    </span>
                  ) : (
                    <span className="min-w-0 truncate">{text(richPlainItem)}</span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {!!slackAttachmentData.blocks && (
        <div className={card ? "border-t border-[var(--sk-line)] px-4 py-2" : ""}>
          <BlockKit blocks={slackAttachmentData.blocks} text={text} link={link} />
        </div>
      )}
      {(slackAttachmentData.image_url || slackAttachmentData.thumb_url) && (
        <img
          onError={hideImage}
          src={img(slackAttachmentData.image_url || slackAttachmentData.thumb_url)}
          alt=""
          loading="lazy"
          className={
            card
              ? "mx-4 mb-3 max-h-72 max-w-[calc(100%-2rem)] rounded"
              : "mt-1 max-h-72 max-w-full rounded"
          }
        />
      )}
    </div>
  );
}
