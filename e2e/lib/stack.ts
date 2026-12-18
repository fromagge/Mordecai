import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface Stack {
  root: string;
  dir: string;
  url: string;
  password: string;
  work: string;
  nodes: string[];
}

export const stackFile =
  process.env.E2E_STACK_FILE ?? path.join(__dirname, "..", ".run", "stack.json");
export const loadStack = (): Stack => JSON.parse(fs.readFileSync(stackFile, "utf8"));

const pidFile = (s: Stack, name: string) => path.join(s.dir, `${name}.pid`);

export function startProc(s: Stack, name: "hub" | string) {
  const bin = name === "hub" ? "hub" : "node";
  const cfg = path.join(s.dir, `${name === "hub" ? "hub" : name}.toml`);
  const log = fs.openSync(path.join(s.dir, `${name}.log`), "a");
  const child = spawn(path.join(s.root, "bin", bin), ["--config", cfg], {
    detached: true,
    stdio: ["ignore", log, log],
    cwd: s.dir,
    env: { ...process.env, SHELL: "/bin/bash", PS1: "$ " },
  });
  child.unref();
  fs.writeFileSync(pidFile(s, name), String(child.pid));
}

export async function stopProc(s: Stack, name: string) {
  let pid: number;
  try {
    pid = Number(fs.readFileSync(pidFile(s, name), "utf8"));
  } catch {
    return;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return;
  }
  for (let i = 0; i < 100; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
}

export const restartProc = async (s: Stack, name: string) => {
  await stopProc(s, name);
  startProc(s, name);
};

export function hashPassword(root: string, password: string) {
  return execFileSync(path.join(root, "bin", "hub"), ["hash-password", password])
    .toString()
    .trim();
}
