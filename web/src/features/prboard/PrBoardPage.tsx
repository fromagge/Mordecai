import { GitPullRequest } from "lucide-react";
import { useStore } from "@/store/storeContext";
import { Empty } from "@/components/ui/layout";
import PrBoard from "./PrBoard";

export default function PrBoardPage({ projectId }: { projectId: string }) {
  const store = useStore();
  const projectItem = store.project(projectId);
  const node = store.state.nodes.find((item) => item.id === projectItem?.node_id);
  if (!projectItem) return <div className="p-6 text-ink-3">Project not found.</div>;
  return (
    <div className="h-full min-w-0 overflow-x-hidden overflow-y-auto" data-testid="prboard-page">
      <div className="w-full space-y-3 px-5 pb-12 pt-5 max-md:px-2 max-md:pt-3">
        <div className="leading-tight">
          <h1 className="text-md font-semibold text-ink">My PRs</h1>
          <div className="truncate text-2xs text-ink-3">{projectItem.name}</div>
        </div>
        {node?.features?.includes("prboard") ? (
          <PrBoard key={node.id} nodeId={node.id} />
        ) : (
          <Empty icon={GitPullRequest} title="The PR board isn't set up on this project's node" />
        )}
      </div>
    </div>
  );
}
