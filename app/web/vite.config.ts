import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(rootDir, "../..");

/** Serves gitignored local test data (recordings, ASR output, session JSON) under /real-test. */
function localRealTestData(): Plugin {
  const dir = path.resolve(rootDir, "../data/real-test");
  const types: Record<string, string> = {
    ".json": "application/json; charset=utf-8",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
  };
  return {
    name: "local-real-test-data",
    configureServer(server) {
      server.middlewares.use("/real-test", (req, res, next) => {
        const rel = decodeURIComponent((req.url || "/").split("?")[0]).replace(/^\/+/, "");
        if (!rel) return next();
        const file = path.resolve(dir, rel);
        if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return next();
        const stat = fs.statSync(file);
        res.setHeader("Content-Type", types[path.extname(file).toLowerCase()] || "application/octet-stream");
        res.setHeader("Content-Length", String(stat.size));
        res.setHeader("Cache-Control", "no-store");
        fs.createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localRealTestData()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    fs: {
      // The lightweight preview entry imports the worked example straight from the repo's
      // skills/ folder so the example JSON stays the single source of truth.
      allow: [rootDir, repoRoot],
    },
    proxy: {
      "/api": "http://127.0.0.1:8787",
      "/ws": { target: "ws://127.0.0.1:8787", ws: true },
    },
  },
});
