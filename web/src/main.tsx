import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { mockReady } from "./api/client";
import "./index.css";
import { pruneDrafts } from "./features/chat/draft";
import { guardLinks } from "./lib/safeUrl";
import { installErrorLog } from "./lib/errorLog";
import { installPressSpring } from "./lib/motion/pressSpring";
installErrorLog();
pruneDrafts();
guardLinks();
installPressSpring();

// After a deploy an open tab still references the previous build's chunks, which
// are gone; reload once (not in a loop) to pick up the new build.
window.addEventListener("vite:preloadError", (event) => {
  try {
    const last = Number(sessionStorage.getItem("sw.reloadedForBuild") ?? 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem("sw.reloadedForBuild", String(Date.now()));
  } catch {}
  event.preventDefault();
  location.reload();
});

mockReady.then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
});
