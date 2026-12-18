import { lazy, memo, Suspense } from "react";
import { cn } from "@/lib/util";

const Impl = lazy(() => import("./MarkdownImpl"));

function Markdown({
  text,
  className,
  variant,
}: {
  text: string;
  className?: string;
  variant?: "transcript";
}) {
  const flag = variant === "transcript";
  return (
    <div
      className={cn(
        "prose prose-invert prose-sm max-w-none prose-th:text-left",
        "prose-blockquote:font-normal " +
          "prose-blockquote:not-italic " +
          "[&_blockquote_p]:before:content-none " +
          "[&_blockquote_p]:after:content-none",
        flag
          ? "md-transcript"
          : "prose-p:leading-7 prose-headings:font-hoves prose-headings:font-light",
        className,
      )}
    >
      <Suspense fallback={<div className="whitespace-pre-wrap break-words">{text}</div>}>
        <Impl text={text} />
      </Suspense>
    </div>
  );
}
export default memo(Markdown);
