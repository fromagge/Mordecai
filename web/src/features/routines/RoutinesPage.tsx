import { useMemo, useState } from "react";
import { Plus, Repeat } from "lucide-react";
import { api } from "@/api/client";
import { toastError } from "@/components/ui/Dialogs";
import { useStore } from "@/store/storeContext";
import { type Draft, RoutineForm } from "./RoutineForm";
import { RoutineCard } from "./RoutineCard";
import { Empty } from "@/components/ui/layout";
import { ProjectAvatar } from "@/components/ui/avatars";

export default function RoutinesPage({ projectId }: { projectId: string }) {
  const { state } = useStore();
  const project = state.projects.find((project) => project.id === projectId);
  const [adding, setAdding] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const mine = useMemo(
    () => state.routines.filter((routine) => routine.project_id === projectId),
    [state.routines, projectId],
  );
  if (!project) return <Empty icon={Repeat} title="Project not found" />;
  const blank: Draft = { title: "", instructions_md: "", schedule: { kind: "manual" }, agent: "" };
  return (
    <div className="h-full overflow-y-auto" data-testid="routines">
      <div
        className={"mx-auto w-full max-w-[56rem] space-y-5 px-6 pb-10 pt-7 max-md:px-3 max-md:pt-4"}
      >
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <ProjectAvatar pick={project} size="lg" />
            <div className="min-w-0">
              <h1 className="page-title text-2xl max-md:text-xl">Routines · {project.name}</h1>
              <p className="mt-0.5 text-sm text-ink-3">
                Jobs you run again and again. Each run is a new chat, and the agent keeps notes so
                the next run goes better.
              </p>
            </div>
          </div>
          {!adding && (
            <button className="btn btn-primary gap-1.5" onClick={() => setAdding(true)}>
              <Plus size={13} />
              New routine
            </button>
          )}
        </header>
        {adding && (
          <div className="card p-3" aria-label="New routine">
            <RoutineForm
              key={formKey}
              projectId={projectId}
              initial={blank}
              submitLabel="Create"
              onDone={(draft) =>
                api.addRoutine(projectId, draft).then(() => {
                  setAdding(false);
                  setFormKey(formKey + 1);
                }, toastError)
              }
              onCancel={() => setAdding(false)}
            />
          </div>
        )}
        {mine.length === 0 && !adding ? (
          <Empty icon={Repeat} title="No routines">
            Make one for anything you ask for often, like “get me the latest updates” every morning.
          </Empty>
        ) : (
          <ul className="space-y-2">
            {mine.map((routine) => (
              <RoutineCard key={routine.id} routineItem={routine} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
