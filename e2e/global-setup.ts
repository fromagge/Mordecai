import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { hashPassword, stackFile, startProc, type Stack } from "./lib/stack";

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const p = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(p));
    });
    srv.on("error", reject);
  });

export default async function globalSetup() {
  const root = path.resolve(__dirname, "..");
  execFileSync("make", ["build"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, VITE_ENABLE_MOCK: "1" },
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "switchboard-e2e-"));
  const work = path.join(dir, "work");
  fs.mkdirSync(work);
  fs.mkdirSync(path.join(dir, "data"));
  fs.mkdirSync(path.join(dir, "data", "downloads"));
  fs.copyFileSync(
    path.join(__dirname, "fake-claude"),
    path.join(dir, "data", "downloads", "switchboard-node-linux-amd64"),
  );
  const history = path.join(dir, "claude-fixture");
  for (const repo of ["sample-tracker-svc", "shipment-tracker-ui"]) {
    const cwd = path.join(work, repo);
    fs.mkdirSync(path.join(cwd, ".git"), { recursive: true });
    const transcripts = path.join(history, "projects", repo);
    fs.mkdirSync(transcripts, { recursive: true });
    const events = [
      {
        type: "user",
        sessionId: repo,
        cwd,
        timestamp: "2025-01-02T10:00:00Z",
        message: { role: "user", content: `Imported question for ${repo}` },
      },
      {
        type: "assistant",
        sessionId: repo,
        cwd,
        timestamp: "2025-01-03T12:30:00Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: `Transcript answer for ${repo}` }],
        },
      },
    ];
    fs.writeFileSync(
      path.join(transcripts, `${repo}.jsonl`),
      events.map((e) => JSON.stringify(e)).join("\n") + "\n",
    );
  }
  const port = await freePort();
  const password = "e2e-password";
  const nodes = ["alpha", "beta"];
  const tokens = Object.fromEntries(
    nodes.map((n) => [n, `tok-${n}-${Math.random().toString(36).slice(2)}`]),
  );

  fs.writeFileSync(
    path.join(dir, "hub.toml"),
    [
      `listen = "127.0.0.1:${port}"`,
      `password_bcrypt = '${hashPassword(root, password)}'`,
      `data_dir = "${path.join(dir, "data")}"`,
      ...nodes.map((n) => `\n[[nodes]]\nid = "${n}"\ntoken = "${tokens[n]}"`),
    ].join("\n") + "\n",
  );
  for (const n of nodes) {
    fs.writeFileSync(
      path.join(dir, `${n}.toml`),
      [
        `hub_url = "ws://127.0.0.1:${port}/node"`,
        `node_id = "${n}"`,
        `token = "${tokens[n]}"`,
        `allowed_roots = ["${work}"]`,
        `idle_timeout = "30m"`,
        `auto_update = false`,
        `\n[[agents]]\nname = "claude"\nkind = "claude"\n` +
          `bin = "${path.join(__dirname, "fake-claude")}"\n` +
          `env = { CLAUDE_CONFIG_DIR = "${history}" }`,
      ].join("\n") + "\n",
    );
  }

  const stack: Stack = { root, dir, url: `http://127.0.0.1:${port}`, password, work, nodes };
  fs.mkdirSync(path.dirname(stackFile), { recursive: true });
  fs.writeFileSync(stackFile, JSON.stringify(stack));
  startProc(stack, "hub");
  for (const n of nodes) startProc(stack, n);

  for (let i = 0; ; i++) {
    try {
      if ((await fetch(stack.url + "/api/login", { method: "POST", body: "{}" })).status < 500)
        break;
    } catch {}
    if (i > 100) throw new Error(`hub did not start; see ${dir}/hub.log`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
