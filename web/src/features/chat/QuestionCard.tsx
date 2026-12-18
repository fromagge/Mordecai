import { useState } from "react";
import { ArrowDown, Check, MessageCircleQuestion } from "lucide-react";
import { cn } from "@/lib/util";
import type { PermissionBlock } from "@/types/trace";
import type { Answer } from "./PermissionCard";

interface Option {
  label: string;
  description?: string;
}
interface Question {
  question: string;
  header?: string;
  options: Option[];
  multiSelect: boolean;
}
type Pick = { labels: string[]; other: boolean; text: string };

// Claude's AskUserQuestion tool input, tolerant of missing fields.
export function parseQuestions(input: Record<string, any>): Question[] {
  if (!Array.isArray(input?.questions)) return [];
  return input.questions
    .filter((item: any) => item && typeof item.question === "string")
    .map((item: any) => ({
      question: item.question,
      header: typeof item.header === "string" ? item.header : undefined,
      multiSelect: !!item.multiSelect,
      options: (Array.isArray(item.options) ? item.options : [])
        .filter((opt: any) => opt && typeof opt.label === "string")
        .map((opt: any) => ({
          label: opt.label,
          description: typeof opt.description === "string" ? opt.description : undefined,
        })),
    }));
}

export function skippedText(count: number): string {
  return `Skipped ${count > 1 ? count : 1} question${count > 1 ? "s" : ""}`;
}

function answerOf(question: Question, pick: Pick | undefined): string {
  if (!pick) return "";
  const parts = [...pick.labels];
  if (pick.other && pick.text.trim()) parts.push(pick.text.trim());
  return question.multiSelect ? parts.join(", ") : (parts[0] ?? "");
}

// Option lists (questions, chats to delete) scroll past about five rows; the
// card's buttons stay in view.
export const optionListHeight = "max-h-[min(20rem,40vh)] overflow-y-auto overscroll-contain";

const rowBase =
  "flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors";

function Mark({ multi, on }: { multi: boolean; on: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mt-[3px] flex shrink-0 items-center justify-center border-[1.5px]",
        multi ? "h-[13px] w-[13px] rounded-[3px]" : "h-3 w-3 rounded-full",
        on ? "border-accent bg-accent" : "border-ink-3",
      )}
    >
      {on &&
        (multi ? (
          <Check size={9} strokeWidth={3.5} className="text-white" />
        ) : (
          <span className="h-[5px] w-[5px] rounded-full bg-white" />
        ))}
    </span>
  );
}

export default function QuestionCard({
  permissionBlock,
  onAnswer,
  docked,
}: {
  permissionBlock: PermissionBlock;
  onAnswer: Answer;
  // Docked = the live card in the composer slot. The transcript copy of an
  // unanswered question is just a pointer to it.
  docked?: boolean;
}) {
  const questions = parseQuestions(permissionBlock.input);
  const [step, setStep] = useState(0);
  const [picks, setPicks] = useState<Record<number, Pick>>({});
  const [sent, setSent] = useState<{ behavior: string; answers?: Record<string, string> } | null>(
    null,
  );
  const response = permissionBlock.response ?? sent;

  if (response) {
    const answers = permissionBlock.response?.answers ?? sent?.answers;
    const skipped = response.behavior === "deny";
    const entries = answers ? Object.entries(answers) : [];
    return (
      <div
        className="rounded-xl border border-line bg-raised px-3 py-2 font-sans text-xs text-ink-2"
        data-testid="question-summary"
      >
        <div className="flex items-start gap-2">
          <MessageCircleQuestion size={14} className="mt-px shrink-0 text-ink-3" />
          {skipped ? (
            <span className="text-ink-3">{skippedText(questions.length)}</span>
          ) : entries.length ? (
            <div className="min-w-0 break-words">
              {entries.map(([item, ans], i) => (
                <span key={item}>
                  {i > 0 && <span className="text-ink-3"> · </span>}
                  <span className="text-ink-3">
                    {questions.find((qn) => qn.question === item)?.header ?? item}:
                  </span>{" "}
                  <strong className="font-semibold text-ink">{ans}</strong>
                </span>
              ))}
            </div>
          ) : (
            <span className="text-ink-3">Answered</span>
          )}
        </div>
      </div>
    );
  }

  if (!docked)
    return (
      <div
        className="flex items-center gap-2 rounded-xl border border-accent/40 bg-accent/[0.07] px-3 py-2 font-sans text-xs text-accent-hover"
        data-testid="question-pending"
      >
        <MessageCircleQuestion size={14} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          {questions.length > 1 ? `${questions.length} questions` : "Question"} waiting for your
          answer below
        </span>
        <ArrowDown size={13} className="shrink-0" />
      </div>
    );

  const answers: Record<string, string> = {};
  questions.forEach((item, i) => (answers[item.question] = answerOf(item, picks[i])));
  const complete = questions.length > 0 && questions.every((item) => answers[item.question] !== "");
  const current = questions[step];
  const multi = questions.length > 1;
  const pick = picks[step];
  const last = step === questions.length - 1;
  const stepDone = !!current && answers[current.question] !== "";
  const skip = () => {
    setSent({ behavior: "deny" });
    onAnswer(permissionBlock.requestId, "deny", { message: "User skipped the question" });
  };
  const send = () => {
    setSent({ behavior: "allow", answers });
    onAnswer(permissionBlock.requestId, "allow", { answers });
  };
  const update = (i: number, fn: (cur: Pick) => Pick) =>
    setPicks((prev) => ({ ...prev, [i]: fn(prev[i] ?? { labels: [], other: false, text: "" }) }));

  return (
    <div
      className="max-h-[60vh] space-y-3 overflow-y-auto rounded-[22px] border border-accent/60 bg-raised p-3 font-sans tracking-normal shadow-card"
      data-testid="question-card"
    >
      {current && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex h-5 items-center rounded-full bg-accent/20 px-2 text-2xs text-accent-hover">
              {current.header ?? "Question"}
            </span>
            {multi && (
              <span className="flex items-center gap-1.5 text-2xs text-ink-3">
                {step + 1} of {questions.length}
                {questions.map((_, dot) => (
                  <span
                    key={dot}
                    aria-hidden
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      dot <= step ? "bg-accent" : "bg-ink-4",
                    )}
                  />
                ))}
              </span>
            )}
          </div>
          <div className="text-md leading-snug text-ink">{current.question}</div>
          <div
            className={cn("space-y-2", optionListHeight)}
            role={current.multiSelect ? "group" : "radiogroup"}
          >
            {current.options.map((opt) => {
              const on = !!pick?.labels.includes(opt.label);
              return (
                <button
                  key={opt.label}
                  type="button"
                  role={current.multiSelect ? "checkbox" : "radio"}
                  aria-checked={on}
                  className={cn(
                    rowBase,
                    on ? "border-accent bg-accent/15" : "border-line-strong bg-black/20",
                  )}
                  onClick={() =>
                    update(step, (cur) => ({
                      ...cur,
                      labels: current.multiSelect
                        ? on
                          ? cur.labels.filter((lab) => lab !== opt.label)
                          : [...cur.labels, opt.label]
                        : [opt.label],
                      other: current.multiSelect ? cur.other : false,
                    }))
                  }
                >
                  <Mark multi={current.multiSelect} on={on} />
                  <span className="min-w-0">
                    <span className="block text-sm text-ink">{opt.label}</span>
                    {opt.description && (
                      <span className="block text-xs text-ink-3">{opt.description}</span>
                    )}
                  </span>
                </button>
              );
            })}
            <div
              role={current.multiSelect ? "checkbox" : "radio"}
              aria-checked={!!pick?.other}
              tabIndex={0}
              className={cn(
                rowBase,
                "cursor-pointer",
                pick?.other ? "border-accent bg-accent/15" : "border-line-strong bg-black/20",
              )}
              onClick={() =>
                update(step, (cur) => ({
                  ...cur,
                  other: current.multiSelect ? !cur.other : true,
                  labels: current.multiSelect ? cur.labels : [],
                }))
              }
              onKeyDown={(event) => {
                if (
                  event.target === event.currentTarget &&
                  (event.key === " " || event.key === "Enter")
                ) {
                  event.preventDefault();
                  event.currentTarget.click();
                }
              }}
            >
              <Mark multi={current.multiSelect} on={!!pick?.other} />
              {pick?.other ? (
                <input
                  autoFocus
                  aria-label="Your answer"
                  placeholder="Type your answer…"
                  value={pick.text}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) =>
                    update(step, (cur) => ({ ...cur, text: event.target.value }))
                  }
                  className="inline-answer -my-0.5 min-w-0 flex-1 border-0 bg-transparent p-0 text-sm text-ink outline-none placeholder:text-ink-3 focus:ring-0"
                />
              ) : (
                <span className="text-sm text-ink-3">Something else…</span>
              )}
            </div>
          </div>
        </div>
      )}
      <div className={cn("flex gap-2", multi ? "justify-between" : "justify-end")}>
        {multi && step > 0 ? (
          <button className="btn" onClick={() => setStep(step - 1)}>
            ← Back
          </button>
        ) : (
          <button className="btn" onClick={skip}>
            Skip
          </button>
        )}
        {multi && !last ? (
          <button className="btn btn-accent" disabled={!stepDone} onClick={() => setStep(step + 1)}>
            Next →
          </button>
        ) : (
          <button className="btn btn-accent" disabled={!complete} onClick={send}>
            {multi ? "Send answers" : "Send answer"}
          </button>
        )}
      </div>
    </div>
  );
}
