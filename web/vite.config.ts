import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// SWITCHBOARD_HUB points the dev server at another hub (e.g. the deployed one) to work on the UI
// against real data. The hub rejects writes and WebSockets from a foreign Origin, so the proxy
// presents the hub's own.
declare const process: { env: Record<string, string | undefined> };
const hub = process.env.SWITCHBOARD_HUB || "http://127.0.0.1:7777";
const toHub = { target: hub, ws: true, changeOrigin: true, headers: { origin: hub } };

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": decodeURIComponent(new URL("./src", import.meta.url).pathname),
    },
  },
  server: {
    proxy: {
      "/api": toHub,
    },
  },
  build: {
    outDir: "dist", chunkSizeWarningLimit: 900,
    // Keep the shared React runtime out of incidental UI chunks such as Dialogs.
    rolldownOptions: { output: { codeSplitting: { groups: [
      { name: "react-vendor", test: /node_modules\/(react|react-dom|scheduler)\// },
    ] } } },
  },
});
