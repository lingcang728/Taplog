// Starts the local server and the web page together. Ctrl+C stops both.
import { spawn } from "node:child_process";

const parts = [["server", "start"], ["web", "dev"]].map(([dir, script]) =>
  spawn("npm", ["--prefix", dir, "run", script], { stdio: "inherit", shell: process.platform === "win32" })
);
const stop = () => parts.forEach((p) => p.kill());
for (const p of parts) p.on("exit", (code) => (stop(), (process.exitCode ||= code ?? 0)));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
