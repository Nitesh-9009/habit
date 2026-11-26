import { spawn } from "node:child_process";
import { resolve } from "node:path";

const node = process.execPath;
const children = [];
let shuttingDown = false;

function run(args, label) {
  const child = spawn(node, args, {
    stdio: "inherit",
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: "development" },
  });
  child.on("exit", (code) => {
    if (shuttingDown) return;
    console.log(`\n[dev] ${label} exited (${code}). Stopping the other process.`);
    shutdown(code ?? 0);
  });
  children.push(child);
  return child;
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 200);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

run(["--disable-warning=ExperimentalWarning", "--watch", "server/index.js"], "server");
run([resolve("node_modules", "vite", "bin", "vite.js")], "web");
