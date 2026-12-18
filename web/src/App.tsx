import { lazy, useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { api } from "./api/client";
import Shell from "./features/shell/Shell";
import Login from "./features/auth/Login";
import { StoreProvider } from "./store/StoreProvider";
import { clearAll } from "./lib/eventStore";
import { forgetSnapshot } from "./store/snapshot";

const Overview = lazy(() => import("./features/overview/Overview"));
const Settings = lazy(() => import("./features/settings/Settings"));
const ErrorLog = lazy(() => import("./features/settings/ErrorLogSection"));
const ChatLog = lazy(() => import("./features/settings/ChatLogSection"));
const AboutYou = lazy(() => import("./features/settings/AboutYouSection"));
const Activity = lazy(() => import("./features/settings/ActivitySection"));
const Deleted = lazy(() => import("./features/settings/DeletedSection"));
const SkillDetail = lazy(() => import("./features/settings/SkillDetailSection"));
const Toolbox = lazy(() => import("./features/toolbox/ToolboxPage"));
const ToolNew = lazy(() => import("./features/toolbox/ToolNewPage"));
const ToolDetail = lazy(() => import("./features/toolbox/ToolDetailPage"));
const ResearchList = lazy(() => import("./features/research/ResearchPage"));
const ResearchTopic = lazy(() => import("./features/research/TopicPage"));
const ResearchReport = lazy(() => import("./features/research/ReportPage"));
const RecipeList = lazy(() => import("./features/recipes/RecipesPage"));
const RecipeOne = lazy(() => import("./features/recipes/RecipePage"));
const ShoppingList = lazy(() => import("./features/shopping/ShoppingPage"));
const Portals = lazy(() => import("./features/portals/PortalsPage"));

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const unauth = useCallback(() => setAuthed(false), []);

  useEffect(() => {
    api
      .state()
      .then(() => setAuthed(true))
      .catch((value) => setAuthed(value?.status === 401 ? false : true));
  }, []);

  const logout = useCallback(async () => {
    const catchValue = await api.logout().catch(() => undefined);
    clearAll();
    forgetSnapshot();
    if (catchValue && typeof catchValue === "object" && catchValue.end_session_url) {
      window.location.href = catchValue.end_session_url;
      return;
    }
    setAuthed(false);
  }, []);

  if (authed === null) return null;
  if (!authed) return <Login onDone={() => setAuthed(true)} />;
  return (
    <StoreProvider onUnauth={unauth}>
      <Routes>
        <Route element={<Shell onLogout={logout} />}>
          <Route index element={<Overview />} />
          {["s", "t", "j", "p", "w", "k", "m", "l", "g", "o", "r", "n", "v", "u"].map((text) => (
            <Route key={text} path={`${text}/:id`} element={null} />
          ))}
          <Route path="p/:id/:section" element={null} />
          <Route path="settings" element={<Settings />} />
          <Route path="settings/about-you" element={<AboutYou />} />
          <Route path="settings/chat-log" element={<ChatLog />} />
          <Route path="settings/chat-log/:id" element={<ChatLog />} />
          <Route path="settings/errors" element={<ErrorLog />} />
          <Route path="settings/activity" element={<Activity />} />
          <Route path="settings/deleted" element={<Deleted />} />
          <Route path="settings/skills/:name" element={<SkillDetail />} />
          <Route path="toolbox" element={<Toolbox />} />
          <Route path="toolbox/new" element={<ToolNew />} />
          <Route path="toolbox/:name" element={<ToolDetail />} />
          <Route path="research" element={<ResearchList />} />
          <Route path="research/:slug" element={<ResearchTopic />} />
          <Route path="research/:slug/investigations/:id" element={<ResearchReport />} />
          <Route path="recipes" element={<RecipeList />} />
          <Route path="recipes/:slug" element={<RecipeOne />} />
          <Route path="shopping" element={<ShoppingList />} />
          <Route path="portals" element={<Portals />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </StoreProvider>
  );
}
