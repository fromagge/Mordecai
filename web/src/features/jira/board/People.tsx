import { useMemo } from "react";
import { cn } from "@/lib/util";
import { type BoardIssue } from "@/types/jiraBoard";
import { person, NOBODY } from "./boardFormat";
import { Person } from "./Person";
import { FilterMenu } from "./FilterMenu";

// Assignee avatars like Jira's filter bar: you first, click to filter, the rest behind +N.
export function People({
  items,
  me,
  value,
  onChange,
}: {
  items: BoardIssue[];
  me?: string;
  value: string[];
  onChange: (items: string[]) => void;
}) {
  const people = useMemo(() => {
    const lookup = new Map<string, { name: string; image?: string; n: number }>();
    for (const i of items) {
      const personItem = person(i);
      const cur = lookup.get(personItem) ?? { name: personItem, image: i.assignee_avatar, n: 0 };
      cur.n++;
      cur.image ||= i.assignee_avatar;
      lookup.set(personItem, cur);
    }
    return [...lookup.values()].sort(
      (first, second) =>
        (first.name === me ? -1 : second.name === me ? 1 : 0) ||
        (first.name === NOBODY ? 1 : second.name === NOBODY ? -1 : 0) ||
        second.n - first.n ||
        first.name.localeCompare(second.name),
    );
  }, [items, me]);
  const shown = people.filter((data) => data.name !== NOBODY).slice(0, 6);
  const rest = people.filter((data) => !shown.includes(data));
  const toggle = (text: string) =>
    onChange(
      value.includes(text) ? value.filter((textItem) => textItem !== text) : [...value, text],
    );
  return (
    <div className="flex items-center" role="group" aria-label="Filter by assignee">
      {shown.map((data, idx) => (
        <button
          key={data.name}
          title={`${data.name}${data.name === me ? " (you)" : ""} · ${data.n}`}
          aria-label={data.name === me ? "Only my issues" : `Only ${data.name}`}
          aria-pressed={value.includes(data.name)}
          onClick={() => toggle(data.name)}
          className={cn(
            "relative rounded-full ring-2 ring-[var(--jr-bg)] transition-transform " +
              "hover:z-10 hover:-translate-y-0.5",
            idx > 0 && "-ml-1",
            value.includes(data.name) && "z-10 ring-[#579dff]",
          )}
        >
          <Person name={data.name} image={data.image} size={32} />
        </button>
      ))}
      {rest.length > 0 && (
        <div className="ml-2">
          <FilterMenu
            label={`+${rest.length}`}
            value={value.filter((text) => rest.some((data) => data.name === text))}
            onChange={(items) =>
              onChange([
                ...value.filter((text) => !rest.some((data) => data.name === text)),
                ...items,
              ])
            }
            options={rest.map((data) => ({
              value: data.name,
              text: data.name,
              count: data.n,
              label: (
                <>
                  <Person
                    name={data.name === NOBODY ? undefined : data.name}
                    image={data.image}
                    size={16}
                  />
                  <span className="truncate">
                    {data.name === NOBODY ? "Unassigned" : data.name}
                  </span>
                </>
              ),
            }))}
          />
        </div>
      )}
    </div>
  );
}
