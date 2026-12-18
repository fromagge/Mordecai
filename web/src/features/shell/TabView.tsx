import { lazy, Suspense } from "react";
import { tabKey, type TabRef } from "@/lib/layout";
import ChatView from "@/features/chat/ChatView";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import TerminalView from "./TerminalView";

const ProjectPage = lazy(() => import("@/features/project/ProjectPage"));
const JiraPage = lazy(() => import("@/features/jira/JiraPage"));
const SlackPage = lazy(() => import("@/features/slack/SlackPage"));
const TodosPage = lazy(() => import("@/features/todos/TodosPage"));
const TicketsPage = lazy(() => import("@/features/tickets/TicketsPage"));
const RoutinesPage = lazy(() => import("@/features/routines/RoutinesPage"));
const PrPage = lazy(() => import("@/features/github/PrPage"));
const GitHubPage = lazy(() => import("@/features/github/GitHubPage"));
const PrBoardPage = lazy(() => import("@/features/prboard/PrBoardPage"));
const WorkstreamPage = lazy(() => import("@/features/workstream/WorkstreamPage"));
const TicketPage = lazy(() => import("@/features/jira/TicketPage"));
const DraftChat = lazy(() => import("@/features/chat/DraftChat"));
const QuickChat = lazy(() => import("@/features/chat/QuickChat"));
function PageFallback() {
  return (
    <div className="space-y-3 p-8">
      <div className="skeleton h-6 w-48" />
      <div className="skeleton h-4 w-80" />
      <div className="skeleton h-32 w-full" />
    </div>
  );
}
export function TabView({ tabRef: tabRef }: { tabRef: TabRef }) {
  const body = (() => {
    switch (tabRef.kind) {
      case "session":
        return <ChatView sessionId={tabRef.id} />;
      case "term":
        return <TerminalView termId={tabRef.id} />;
      case "memory":
        return <ProjectPage projectId={tabRef.id} section="memory" />;
      case "jira":
        return <JiraPage projectId={tabRef.id} />;
      case "slack":
        return <SlackPage projectId={tabRef.id} />;
      case "todos":
        return <TodosPage projectId={tabRef.id} />;
      case "tickets":
        return <TicketsPage projectId={tabRef.id} />;
      case "routines":
        return <RoutinesPage projectId={tabRef.id} />;
      case "github":
        return <GitHubPage projectId={tabRef.id} />;
      case "prboard":
        return <PrBoardPage projectId={tabRef.id} />;
      case "project":
        return <ProjectPage projectId={tabRef.id} section={tabRef.section} />;
      case "workstream":
        return <WorkstreamPage workstreamId={tabRef.id} />;
      case "pr": {
        const i = tabRef.id.indexOf(":");
        return (
          <PrPage
            projectId={tabRef.id.slice(0, i)}
            url={decodeURIComponent(tabRef.id.slice(i + 1))}
          />
        );
      }
      case "ticket": {
        const i = tabRef.id.indexOf(":");
        return <TicketPage projectId={tabRef.id.slice(0, i)} ticketKey={tabRef.id.slice(i + 1)} />;
      }
      case "new":
        return tabRef.id === "quick" ? <QuickChat /> : <DraftChat projectId={tabRef.id} />;
    }
  })();
  return (
    <ErrorBoundary key={tabKey(tabRef)} label={`${tabRef.kind} tab`}>
      <Suspense fallback={<PageFallback />}>{body}</Suspense>
    </ErrorBoundary>
  );
}
