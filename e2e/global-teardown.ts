import fs from "node:fs";
import { loadStack, stackFile, stopProc } from "./lib/stack";

export default async function globalTeardown() {
  if (!fs.existsSync(stackFile)) return;
  const s = loadStack();
  for (const n of [...s.nodes, "hub"]) await stopProc(s, n);
  if (!process.env.E2E_KEEP) fs.rmSync(s.dir, { recursive: true, force: true });
  fs.rmSync(stackFile, { force: true });
}
