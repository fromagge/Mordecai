import { useContext, type ReactNode } from "react";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import { ImageCtx, hideImage } from "./emoji";
import { isElementNode, type El, RichText, EmojiText } from "./RichText";

/** A minimal Block Kit renderer: the blocks workflows, apps and Slack Lists use. */
export function BlockKit({
  blocks,
  text,
  link,
}: {
  blocks: unknown;
  text: (text: string) => ReactNode;
  link: (href: string, label: ReactNode) => ReactNode;
}) {
  const img = useContext(ImageCtx);
  const list = (Array.isArray(blocks) ? blocks : []).filter(isElementNode);
  const txt = (data: unknown) =>
    isElementNode(data) && typeof data.text === "string" ? (
      data.type === "plain_text" ? (
        <span className="whitespace-pre-wrap">{data.text}</span>
      ) : (
        text(data.text)
      )
    ) : null;
  return (
    <div className="space-y-1.5">
      {list.map((elItem, i) => {
        switch (elItem.type) {
          case "header":
            return (
              <div key={i} className="text-[0.95em] font-black text-[var(--sk-strong)]">
                {txt(elItem.text)}
              </div>
            );
          case "section":
            return (
              <div key={i} className="flex gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  {txt(elItem.text)}
                  {Array.isArray(elItem.fields) && (
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                      {elItem.fields.map((field: unknown, j: number) => (
                        <div key={j} className="min-w-0">
                          {txt(field)}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                {isElementNode(elItem.accessory) && elItem.accessory.type === "image" && (
                  <img
                    onError={hideImage}
                    src={img(elItem.accessory.image_url)}
                    alt={elItem.accessory.alt_text ?? ""}
                    className="h-14 w-14 shrink-0 rounded object-cover"
                  />
                )}
              </div>
            );
          case "context":
            return (
              <div
                key={i}
                className="flex flex-wrap items-center gap-1.5 text-[0.85em] text-[var(--sk-muted)]"
              >
                {(Array.isArray(elItem.elements) ? elItem.elements : [])
                  .filter(isElementNode)
                  .map((el: El, j: number) =>
                    el.type === "image" ? (
                      <img
                        key={j}
                        onError={hideImage}
                        src={img(el.image_url)}
                        alt={el.alt_text ?? ""}
                        className="h-4 w-4 rounded-sm"
                      />
                    ) : (
                      <span key={j}>{txt(el)}</span>
                    ),
                  )}
              </div>
            );
          case "divider":
            return <hr key={i} className="border-[var(--sk-line,rgba(255,255,255,.1))]" />;
          case "image":
            return (
              <img
                key={i}
                onError={hideImage}
                src={img(elItem.image_url)}
                alt={elItem.alt_text ?? ""}
                className="max-h-72 max-w-full rounded"
              />
            );
          case "rich_text":
            return <RichText key={i} el={elItem} link={link} />;
          case "actions":
            return (
              <div key={i} className="flex flex-wrap gap-1.5">
                {(Array.isArray(elItem.elements) ? elItem.elements : [])
                  .filter(isElementNode)
                  .map((el: El, j: number) => {
                    // Slack's Block Kit buttons: 28px, 13px bold, 4px corners; primary green,
                    // danger red; selects show their placeholder.
                    const label =
                      el.type === "button" ? (
                        <EmojiText
                          text={isElementNode(el.text) ? String(el.text.text ?? "") : "Open"}
                        />
                      ) : (
                        <>
                          {isElementNode(el.placeholder)
                            ? el.placeholder.text
                            : el.type === "overflow"
                              ? ""
                              : "Select…"}
                          {el.type === "overflow" ? (
                            <MoreHorizontal size={14} />
                          ) : (
                            <ChevronDown size={13} />
                          )}
                        </>
                      );
                    const tone =
                      el.style === "primary"
                        ? "border-transparent bg-[#177e56] text-white hover:bg-[#148567]"
                        : el.style === "danger"
                          ? "border-transparent bg-[#e01e5a] text-white"
                          : "border-[var(--sk-outline)] text-[var(--sk-strong)] " +
                            "hover:bg-[var(--sk-tint)]";
                    const cls =
                      "inline-flex h-7 items-center gap-1 rounded-[4px] border px-3 " +
                      `text-[0.8125rem] font-bold ${tone}`;
                    return el.url ? (
                      <span key={j}>{link(el.url, <span className={cls}>{label}</span>)}</span>
                    ) : (
                      <span
                        key={j}
                        className={`${cls} cursor-default opacity-80`}
                        title="Runs in Slack (app actions aren't available here)"
                      >
                        {label}
                      </span>
                    );
                  })}
              </div>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
