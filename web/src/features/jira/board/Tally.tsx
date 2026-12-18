import { type BoardIssue } from "@/types/jiraBoard";
import { pts, cat } from "./boardFormat";

export function Tally({ list }: { list: BoardIssue[] }) {
  const by = (text: string) => pts(list.filter((i) => cat(i) === text));
  return (
    <span className="flex items-center gap-1" title="Story points: to do · in progress · done">
      <span className="jr-tally" data-cat="new">
        {by("new")}
      </span>
      <span className="jr-tally" data-cat="indeterminate">
        {by("indeterminate")}
      </span>
      <span className="jr-tally" data-cat="done">
        {by("done")}
      </span>
    </span>
  );
}
