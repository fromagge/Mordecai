import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, ExternalLink, Loader2, RefreshCw, Search, Target, X } from "lucide-react";
import { api } from "@/api/client";
import type { JiraTransition } from "@/types";
import { cn, load as loadPref, save as savePref } from "@/lib/util";
import { toast } from "@/components/ui/Dialogs";
import { IssueTypeIcon, statusCategory } from "./index";
import {
  type JiraBoardData,
  type Filters,
  type Group,
  type BoardIssue,
  type Column,
} from "@/types/jiraBoard";
import {
  EMPTY,
  cat,
  matches,
  NO_EPIC,
  daysLeft,
  pts,
  filtering,
  person,
  NOBODY,
  shortDate,
} from "./board/boardFormat";
import { EpicTag, Person } from "./board/Person";
import { People } from "./board/People";
import { Choice, FilterMenu } from "./board/FilterMenu";
import { Card } from "./board/Card";
import { Section } from "./board/Section";
import { Row } from "./board/Row";
import { useStore } from "@/store/storeContext";

export default function SprintBoard({
  projectId,
  nodeId,
  boardId,
  mode,
}: {
  projectId: string;
  nodeId: string;
  boardId: number;
  mode: "sprint" | "backlog";
}) {
  const store = useStore();
  const [data, setData] = useState<JiraBoardData | null>(null);
  // The tab reads "Board" for kanban and "Active sprints" for scrum, like Jira.
  useEffect(() => {
    if (data?.type) savePref(`sw.jiratype.${boardId}`, data.type);
  }, [data?.type, boardId]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [sprintId, setSprintId] = useState<number | null>(null);
  const [filters, setFiltersState] = useState<Filters>(() => ({
    ...EMPTY,
    ...loadPref(`sw.jirafilters.${boardId}`, EMPTY),
  }));
  const [group, setGroupState] = useState<Group>(() => loadPref(`sw.jiragroup.${boardId}`, "none"));
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const setFilters = (filters: Filters) => {
    setFiltersState(filters);
    savePref(`sw.jirafilters.${boardId}`, { ...filters, q: "" });
  };
  const setGroup = (kind: Group) => {
    setGroupState(kind);
    savePref(`sw.jiragroup.${boardId}`, kind);
  };
  const set = <K extends keyof Filters>(value: K, valueItem: Filters[K]) =>
    setFilters({ ...filters, [value]: valueItem });

  const load = useCallback(
    (fresh = false) => {
      setErr("");
      setBusy(true);
      api
        .rpc<JiraBoardData>(nodeId, "jira.board", { board: boardId }, { fresh, onUpdate: setData })
        .then((jiraBoardData) => {
          setData(jiraBoardData);
          setSprintId(
            (cur) =>
              cur ??
              jiraBoardData.sprints.find((sprint) => sprint.state === "active")?.id ??
              jiraBoardData.sprints[0]?.id ??
              null,
          );
        })
        .catch((value) => setErr(String(value?.message ?? value)))
        .finally(() => setBusy(false));
    },
    [nodeId, boardId],
  );
  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const kanban = data?.type === "kanban";
  const sprint = data?.sprints.find((sprint) => sprint.id === sprintId);
  const doneCount = sprint?.issues.filter((i) => cat(i) === "done").length;
  const everything = useMemo(
    () =>
      data
        ? [
            ...(data.issues ?? []),
            ...data.sprints.flatMap((sprint) => sprint.issues),
            ...data.backlog,
          ]
        : [],
    [data],
  );
  const scope = useMemo(
    () =>
      !data
        ? []
        : mode === "backlog"
          ? everything
          : kanban
            ? (data.issues ?? [])
            : (sprint?.issues ?? []),
    [data, mode, everything, kanban, sprint],
  );
  const open = (key: string) => store.openTab({ kind: "ticket", id: `${projectId}:${key}` });
  const site = everything[0]?.issue.url.replace(/\/browse\/.*$/, "");
  const projectKey = data?.project_key || everything[0]?.issue.key.split("-")[0];
  const boardUrl =
    site && projectKey
      ? `${site}/jira/software/c/projects/${projectKey}/boards/${boardId}${
          mode === "backlog" ? "/backlog" : ""
        }`
      : undefined;

  // Apply a status change everywhere the issue appears, using the category Jira gave other issues
  // in that status.
  const moved = (key: string, jiraTransition: JiraTransition, fallbackId?: string) => {
    setData((jiraBoardData) => {
      if (!jiraBoardData) return jiraBoardData;
      const all = [
        ...(jiraBoardData.issues ?? []),
        ...jiraBoardData.sprints.flatMap((sprint) => sprint.issues),
        ...jiraBoardData.backlog,
      ];
      const id = jiraTransition.to?.id || fallbackId || "";
      const name = jiraTransition.to?.name ?? jiraTransition.name;
      const category =
        all.find((boardIssue) => boardIssue.status_id === id && boardIssue.issue.status_category)
          ?.issue.status_category ?? statusCategory(undefined, name);
      const fix = (list: BoardIssue[]) =>
        list.map((boardIssue) =>
          boardIssue.issue.key === key
            ? {
                ...boardIssue,
                status_id: id || boardIssue.status_id,
                issue: { ...boardIssue.issue, status: name, status_category: category },
              }
            : boardIssue,
        );
      return {
        ...jiraBoardData,
        issues: jiraBoardData.issues && fix(jiraBoardData.issues),
        sprints: jiraBoardData.sprints.map((sprint) => ({ ...sprint, issues: fix(sprint.issues) })),
        backlog: fix(jiraBoardData.backlog),
      };
    });
  };
  const drop = async (key: string, column: Column) => {
    const item = scope.find((i) => i.issue.key === key);
    if (!item || column.status_ids.includes(item.status_id)) return;
    try {
      const { transitions } = await api.rpc<{ transitions: JiraTransition[] }>(
        nodeId,
        "jira.transitions",
        { key },
      );
      const jiraTransition =
        transitions.find(
          (transition) => transition.to?.id && column.status_ids.includes(transition.to.id),
        ) ??
        transitions.find(
          (transition) => transition.to?.name.toLowerCase() === column.name.toLowerCase(),
        );
      if (!jiraTransition) {
        toast(
          `Jira doesn't allow moving ${key} from ${item.issue.status} to ${column.name}`,
          "error",
        );
        return;
      }
      moved(key, jiraTransition, column.status_ids[0]);
      await api.rpc(nodeId, "jira.transition", { key, id: jiraTransition.id });
      toast(`${key} → ${jiraTransition.to?.name ?? column.name}`, "ok");
    } catch (error: any) {
      toast(String(error?.message ?? error), "error");
      load(true);
    }
  };

  if (err)
    return (
      <div className="jira h-full p-5">
        <div
          className={
            "rounded-lg border border-red-500/25 bg-red-500/[0.06] p-3 text-xs " + "text-red-300"
          }
        >
          {err}
          <button className="btn btn-sm ml-3" onClick={() => load(true)}>
            Retry
          </button>
        </div>
      </div>
    );
  if (!data)
    return (
      <div
        role="status"
        className={
          "jira flex h-full items-center justify-center gap-2 p-5 text-[0.875rem] " +
          "text-[var(--jr-muted)]"
        }
      >
        <Loader2 size={16} className="animate-spin" />
        Loading board…
      </div>
    );

  const visible = scope.filter((i) => matches(i, filters));
  const opts = (values: [string, ReactNode, string][]) => {
    const counts = new Map<string, number>();
    values.forEach(([text]) => counts.set(text, (counts.get(text) ?? 0) + 1));
    const seen = new Map(
      values.map(([textItem, valueItem, currentText]) => [
        textItem,
        { value: textItem, label: valueItem, text: currentText, count: counts.get(textItem) },
      ]),
    );
    return [...seen.values()].sort((first, second) => first.text.localeCompare(second.text));
  };
  const epicOpts = opts(
    scope.map((i) =>
      i.epic
        ? [i.epic.key, <EpicTag epic={i.epic} />, i.epic.name]
        : [NO_EPIC, <span className="text-[var(--jr-muted)]">No epic</span>, "~"],
    ),
  );
  const typeOpts = opts(
    scope
      .filter((i) => i.issue.type)
      .map((i) => [
        i.issue.type!,
        <>
          <IssueTypeIcon type={i.issue.type} />
          {i.issue.type}
        </>,
        i.issue.type!,
      ]),
  );
  const labelOpts = opts(
    scope.flatMap((i) =>
      (i.issue.labels ?? []).map((text) => [text, text, text] as [string, ReactNode, string]),
    ),
  );
  const versionOpts = opts(
    scope.flatMap((i) =>
      (i.versions ?? []).map((text) => [text, text, text] as [string, ReactNode, string]),
    ),
  );

  const header = (
    <div className="shrink-0 px-5 pt-4 max-md:px-3">
      <div className="text-[0.875rem] text-[var(--jr-text)]">
        Spaces{data?.project_name || projectKey ? ` / ${data?.project_name || projectKey}` : ""}
      </div>
      <div className="mt-1 flex items-center gap-2">
        <h1 className="min-w-0 truncate text-xl font-semibold text-[var(--jr-strong)]">
          {data.name}
        </h1>
        <span className="flex-1" />
        {boardUrl && (
          <a
            className="jr-btn max-md:px-2"
            href={boardUrl}
            target="_blank"
            rel="noreferrer"
            title="Open in Jira"
          >
            <ExternalLink size={13} />
            <span className="max-md:hidden">Open in Jira</span>
          </a>
        )}
        <button
          className="jr-btn w-8 justify-center px-0"
          title="Refresh"
          aria-label="Refresh board"
          disabled={busy}
          onClick={() => load(true)}
        >
          <RefreshCw size={13} className={busy ? "animate-spin" : ""} />
        </button>
      </div>
      {mode === "sprint" && !kanban && sprint && (
        <div
          className={
            "mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs " + "text-[var(--jr-muted)]"
          }
        >
          {sprint.goal && (
            <span className="flex min-w-0 items-center gap-1">
              <Target size={12} />
              <span className="truncate">{sprint.goal}</span>
            </span>
          )}
          {daysLeft(sprint.end) != null && (
            <span>
              {daysLeft(sprint.end)! >= 0 ? `${daysLeft(sprint.end)} days left` : "Ended"}
            </span>
          )}
          <span>
            {doneCount}/{sprint.issues.length} done ·{" "}
            {pts(sprint.issues.filter((i) => cat(i) === "done"))}/{pts(sprint.issues)} pts
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 py-3">
        <label
          className={
            "flex h-8 w-56 items-center gap-2 rounded-lg border " +
            "border-[rgba(206,206,217,0.14)] bg-white/[0.03] px-2.5 " +
            "focus-within:border-[var(--jr-link)] focus-within:bg-transparent " +
            "max-md:w-full"
          }
        >
          <Search size={14} className="shrink-0 text-[var(--jr-muted)]" />
          <input
            aria-label={mode === "backlog" ? "Search backlog" : "Search board"}
            placeholder={mode === "backlog" ? "Search backlog" : "Search board"}
            title="Matches key, title, epic, assignee, status, type, label and version"
            value={filters.q}
            onChange={(event) => set("q", event.target.value)}
            className={
              "min-w-0 flex-1 bg-transparent text-xs text-[var(--jr-strong)] " +
              "outline-none placeholder:text-[var(--jr-muted)]"
            }
          />
          {filters.q && (
            <button
              aria-label="Clear search"
              className="text-[var(--jr-muted)]"
              onClick={() => set("q", "")}
            >
              <X size={13} />
            </button>
          )}
        </label>
        <People
          items={scope}
          me={data.me?.name}
          value={filters.people}
          onChange={(items) => set("people", items)}
        />
        {mode === "sprint" && !kanban && (
          <Choice
            label="Sprint"
            value={sprintId ?? 0}
            onChange={setSprintId}
            options={data.sprints.map((sprint) => ({
              value: sprint.id,
              label: (
                <>
                  {sprint.name}
                  {sprint.state === "active" && (
                    <span className="ml-1.5 text-[#8fb8f6]">Active</span>
                  )}
                </>
              ),
            }))}
          />
        )}
        {mode === "backlog" && versionOpts.length > 0 && (
          <FilterMenu
            label="Version"
            options={versionOpts}
            value={filters.versions}
            onChange={(items) => set("versions", items)}
          />
        )}
        <FilterMenu
          label="Epic"
          options={epicOpts}
          value={filters.epics}
          onChange={(items) => set("epics", items)}
        />
        <FilterMenu
          label="Type"
          options={typeOpts}
          value={filters.types}
          onChange={(items) => set("types", items)}
        />
        {labelOpts.length > 0 && (
          <FilterMenu
            label="Label"
            options={labelOpts}
            value={filters.labels}
            onChange={(items) => set("labels", items)}
          />
        )}
        {filtering(filters) && (
          <button className="jr-link h-8 px-1 text-xs" onClick={() => setFilters(EMPTY)}>
            Clear filters
          </button>
        )}
        <span className="flex-1" />
        {mode === "sprint" && (
          <Choice
            label="Group"
            value={group}
            onChange={setGroup}
            options={[
              { value: "none", label: "None" },
              { value: "assignee", label: "Assignee" },
              { value: "epic", label: "Epic" },
              { value: "story", label: "Story" },
            ]}
          />
        )}
      </div>
    </div>
  );

  if (mode === "sprint") {
    const lanes: { key: string; title?: ReactNode; list: BoardIssue[] }[] =
      group === "none"
        ? [{ key: "all", list: visible }]
        : group === "assignee"
          ? [...new Set(visible.map(person))]
              .sort(
                (first, second) =>
                  (first === data.me?.name ? -1 : second === data.me?.name ? 1 : 0) ||
                  (first === NOBODY ? 1 : second === NOBODY ? -1 : first.localeCompare(second)),
              )
              .map((text) => {
                const list = visible.filter((i) => person(i) === text);
                return {
                  key: text,
                  list,
                  title: (
                    <>
                      <Person
                        name={text === NOBODY ? undefined : text}
                        image={list[0]?.assignee_avatar}
                        size={24}
                      />
                      {text === NOBODY ? "Unassigned" : text}
                    </>
                  ),
                };
              })
          : group === "story"
            ? (() => {
                const byKey = new Map(scope.map((i) => [i.issue.key, i]));
                const parents = [
                  ...new Set(
                    visible
                      .map((i) => i.issue.parent_key)
                      .filter((text): text is string => !!text && byKey.has(text)),
                  ),
                ];
                const inLane = new Set(
                  visible
                    .filter((i) => i.issue.parent_key && parents.includes(i.issue.parent_key))
                    .map((i) => i.issue.key),
                );
                const lanes = parents.map((parent) => {
                  const story = byKey.get(parent)!,
                    list = visible.filter((i) => i.issue.parent_key === parent);
                  return {
                    key: parent,
                    list,
                    title: (
                      <>
                        <IssueTypeIcon type={story.issue.type} />
                        <span
                          className={cn(
                            "text-xs font-medium leading-4 text-[var(--jr-muted)]",
                            cat(story) === "done" && "line-through",
                          )}
                        >
                          {parent}
                        </span>
                        <span className="min-w-0 truncate">{story.issue.summary}</span>
                        <span className="shrink-0 text-xs leading-4">
                          ({list.length} subtask{list.length === 1 ? "" : "s"})
                        </span>
                        {story.epic && story.epic.key !== parent && <EpicTag epic={story.epic} />}
                        <span className="jr-lozenge" data-cat={cat(story)}>
                          {story.issue.status}
                        </span>
                        <Person
                          name={story.issue.assignee}
                          image={story.assignee_avatar}
                          size={24}
                        />
                      </>
                    ),
                  };
                });
                const rest = visible.filter(
                  (i) => !inLane.has(i.issue.key) && !parents.includes(i.issue.key),
                );
                return [
                  ...lanes,
                  ...(rest.length
                    ? [
                        {
                          key: "rest",
                          list: rest,
                          title: <span className="text-[var(--jr-strong)]">Other work items</span>,
                        },
                      ]
                    : []),
                ];
              })()
            : [...new Set(visible.map((i) => i.epic?.key ?? NO_EPIC))]
                .map((text) => {
                  const list = visible.filter((i) => (i.epic?.key ?? NO_EPIC) === text);
                  return {
                    key: text,
                    list,
                    title: list[0].epic ? (
                      <EpicTag epic={list[0].epic} className="text-xs" />
                    ) : (
                      "No epic"
                    ),
                  };
                })
                .sort((first, second) =>
                  first.key === NO_EPIC ? 1 : second.key === NO_EPIC ? -1 : 0,
                );
    const filtered = filtering(filters);
    // Grouped by story, Jira draws each lane as its own band with the column headers repeated
    // inside it.
    const banded = group === "story";
    const colHead = (
      column: (typeof data.columns)[number],
      inLane: boolean,
      laneList?: BoardIssue[],
    ) => {
      const lengthItem = (laneList ?? visible).filter((i) =>
          column.status_ids.includes(i.status_id),
        ).length,
        total = scope.filter((i) => column.status_ids.includes(i.status_id)).length;
      return (
        <h3
          key={column.name}
          className={cn(
            "flex w-[16.5rem] items-center gap-2 bg-[var(--jr-col)] px-3 text-xs font-medium " +
              "uppercase leading-4 text-[var(--jr-muted)] max-md:w-[78vw]",
            inLane ? "h-12 shrink-0 !w-auto !px-0.5" : "h-10 rounded-t-xl",
          )}
        >
          <span className="min-w-0 truncate" title={column.name}>
            {column.name}
          </span>
          {(inLane ? lengthItem > 0 : lengthItem > 0 || total > 0) && (
            <span className="rounded bg-white/[0.08] px-1 font-semibold text-[var(--jr-strong)]">
              {inLane ? lengthItem : filtered ? `${lengthItem}/${total}` : total}
            </span>
          )}
          {!!column.max && (
            <span
              className={cn(
                "ml-auto font-normal normal-case",
                total > column.max ? "text-[#f87168]" : "",
              )}
            >
              Max {column.max}
            </span>
          )}
        </h3>
      );
    };
    return (
      <div className="jira flex h-full min-h-0 flex-col">
        {header}
        <div className="min-h-0 flex-1 overflow-auto px-5 pb-4 max-md:px-2">
          <div className="min-w-max">
            {!banded && (
              <div className="sticky top-0 z-20 flex gap-2 bg-[var(--jr-bg)] pb-2 max-md:gap-1.5">
                {data.columns.map((column) => colHead(column, false))}
              </div>
            )}
            {lanes.map((lane) => (
              <div
                key={lane.key}
                className={cn("mb-2", banded && "mb-4 rounded-xl bg-[var(--jr-section)] pt-0.5")}
              >
                {lane.title && (
                  <button
                    className={cn(
                      "sticky left-0 flex items-center gap-2",
                      banded
                        ? "h-10 px-2 text-[0.875rem] leading-5 text-[var(--jr-text)]"
                        : "mb-1.5 py-1 text-sm font-semibold text-[var(--jr-strong)]",
                    )}
                    aria-expanded={!collapsed[lane.key]}
                    onClick={() =>
                      setCollapsed((record) => ({ ...record, [lane.key]: !record[lane.key] }))
                    }
                  >
                    <ChevronRight
                      size={15}
                      className={cn(
                        "text-[var(--jr-muted)] transition-transform",
                        !collapsed[lane.key] && "rotate-90",
                      )}
                    />
                    {lane.title}
                    {!banded && (
                      <span className="text-xs font-normal text-[var(--jr-muted)]">
                        ({lane.list.length} work items)
                      </span>
                    )}
                  </button>
                )}
                {!collapsed[lane.key] && (
                  <div className="flex gap-2 max-md:gap-1.5">
                    {data.columns.map((column) => {
                      const cell = `${lane.key}:${column.name}`;
                      return (
                        <div
                          key={column.name}
                          data-column={column.name}
                          aria-label={`${column.name} column`}
                          onDragOver={(event) => {
                            if (dragging) {
                              event.preventDefault();
                              setOver(cell);
                            }
                          }}
                          onDragLeave={() => setOver((text) => (text === cell ? null : text))}
                          onDrop={(event) => {
                            event.preventDefault();
                            setOver(null);
                            const key = event.dataTransfer.getData("text/plain");
                            if (key) drop(key, column);
                          }}
                          className={cn(
                            "flex w-[16.5rem] flex-col gap-1.5 bg-[var(--jr-col)] " +
                              "transition-colors max-md:w-[78vw]",
                            banded
                              ? "min-h-[11.5rem] rounded-xl px-1.5 pb-1.5"
                              : "rounded-xl p-1.5",
                            !banded &&
                              (lanes.length === 1
                                ? "min-h-[calc(100dvh-17rem)] rounded-t-none"
                                : "min-h-[4.5rem]"),
                            over === cell && "bg-[#1c2b42] outline outline-2 outline-[#579dff]/60",
                          )}
                        >
                          {banded && colHead(column, true, lane.list)}
                          {lane.list
                            .filter((i) => column.status_ids.includes(i.status_id))
                            .map((i) => (
                              <Card
                                key={i.issue.key}
                                i={i}
                                inStory={banded && lane.key !== "rest"}
                                onOpen={() => open(i.issue.key)}
                                dragging={dragging === i.issue.key}
                                onDrag={setDragging}
                              />
                            ))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
            {!visible.length && (
              <p className="py-6 text-center text-xs text-[var(--jr-muted)]">
                {scope.length
                  ? "No work items match these filters"
                  : "This board has no work items yet"}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Backlog: every sprint as a section, then the backlog. A kanban board's backlog is its first
  // column.
  const backlogColumn =
    kanban && /backlog/i.test(data.columns[0]?.name ?? "") ? data.columns[0] : undefined;
  const sections: {
    key: string;
    title: string;
    sub?: ReactNode;
    active?: boolean;
    list: BoardIssue[];
  }[] = kanban
    ? [
        {
          key: "board",
          title: "Board",
          list: (data.issues ?? []).filter((i) => !backlogColumn?.status_ids.includes(i.status_id)),
        },
        ...(backlogColumn
          ? [
              {
                key: "backlog",
                title: "Backlog",
                list: (data.issues ?? []).filter((i) =>
                  backlogColumn.status_ids.includes(i.status_id),
                ),
              },
            ]
          : []),
      ]
    : [
        ...data.sprints.map((sprint) => ({
          key: `s${sprint.id}`,
          title: sprint.name,
          active: sprint.state === "active",
          list: sprint.issues,
          sub: (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--jr-muted)]">
              {sprint.origin_board && sprint.origin_board !== data.name && (
                <span className="truncate">
                  From <span className="jr-link">{sprint.origin_board}</span>
                </span>
              )}
              {(sprint.start || sprint.end) && (
                <span className="whitespace-nowrap">
                  {shortDate(sprint.start)} – {shortDate(sprint.end)}
                </span>
              )}
            </span>
          ),
        })),
        { key: "backlog", title: "Backlog", list: data.backlog },
      ];
  return (
    <div className="jira flex h-full min-h-0 flex-col">
      {header}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 max-md:px-2">
        {sections.map((section) => {
          const shown = section.list.filter((i) => matches(i, filters));
          return (
            <Section
              key={section.key}
              title={section.title}
              sub={section.sub}
              active={section.active}
              list={section.list}
              visible={shown}
            >
              {(() => {
                // Like Jira's backlog: subtasks sit under their parent, behind its ▸.
                const keys = new Set(shown.map((i) => i.issue.key));
                const kids = (text: string) =>
                  shown.filter((boardIssue) => boardIssue.issue.parent_key === text);
                const row = (i: BoardIssue, depth = 0) => {
                  const subs = kids(i.issue.key),
                    isOpen = !!collapsed[`open:${i.issue.key}`];
                  return (
                    <div key={i.issue.key}>
                      <Row
                        i={i}
                        nodeId={nodeId}
                        depth={depth}
                        expander={
                          subs.length
                            ? {
                                open: isOpen,
                                toggle: () =>
                                  setCollapsed((record) => ({
                                    ...record,
                                    [`open:${i.issue.key}`]: !isOpen,
                                  })),
                              }
                            : undefined
                        }
                        onOpen={() => open(i.issue.key)}
                        onMoved={(jiraTransition) => {
                          moved(i.issue.key, jiraTransition);
                          toast(
                            `${i.issue.key} → ${jiraTransition.to?.name ?? jiraTransition.name}`,
                            "ok",
                          );
                        }}
                      />
                      {isOpen && subs.map((sub) => row(sub, depth + 1))}
                    </div>
                  );
                };
                return shown
                  .filter((i) => !i.issue.parent_key || !keys.has(i.issue.parent_key))
                  .map((i) => row(i));
              })()}
            </Section>
          );
        })}
      </div>
    </div>
  );
}
