#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML_PATH = path.join(__dirname, "v6-capture-test.html");
const OUT_DIR = path.join(__dirname, "output");
const HOST = "127.0.0.1";
const PORT = Number(process.env.V6_PORT || 8788);

fs.mkdirSync(OUT_DIR, { recursive: true });

function remuxWebm(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", [
      "-y",
      "-i",
      inputPath,
      "-c",
      "copy",
      outputPath,
    ]);
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.on("close", (code) => {
      if (code === 0) resolve({ ok: true });
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-400)}`));
    });
  });
}

function probeFile(filePath) {
  return new Promise((resolve) => {
    const proc = spawn("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration,size:stream=codec_type,codec_name,sample_rate,width,height",
      "-of",
      "json",
      filePath,
    ]);
    let out = "";
    proc.stdout.on("data", (d) => (out += d.toString()));
    proc.on("close", (code) => {
      if (code === 0) {
        try {
          resolve(JSON.parse(out));
          return;
        } catch {}
      }
      resolve(null);
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);

  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    fs.createReadStream(HTML_PATH).pipe(res);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/remux") {
    const mode = (url.searchParams.get("mode") || "test").replace(/[^a-z0-9_-]/gi, "");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const rawPath = path.join(OUT_DIR, `v6-${mode}-${stamp}-raw.webm`);
    const fixedPath = path.join(OUT_DIR, `v6-${mode}-${stamp}-seekable.webm`);

    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const buf = Buffer.concat(chunks);
    fs.writeFileSync(rawPath, buf);

    try {
      const rawProbe = await probeFile(rawPath);
      await remuxWebm(rawPath, fixedPath);
      const fixedProbe = await probeFile(fixedPath);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          ok: true,
          rawFile: path.basename(rawPath),
          fixedFile: path.basename(fixedPath),
          fixedUrl: `/output/${path.basename(fixedPath)}`,
          rawBytes: buf.length,
          rawProbe,
          fixedProbe,
        })
      );
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/output/")) {
    const safeName = path.basename(url.pathname);
    const target = path.join(OUT_DIR, safeName);
    if (fs.existsSync(target)) {
      const stat = fs.statSync(target);
      const range = req.headers.range;
      if (range) {
        const [s, e] = range.replace(/bytes=/, "").split("-");
        const start = parseInt(s, 10);
        const end = e ? parseInt(e, 10) : stat.size - 1;
        res.writeHead(206, {
          "Content-Range": `bytes ${start}-${end}/${stat.size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": end - start + 1,
          "Content-Type": "video/webm",
        });
        fs.createReadStream(target, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          "Content-Length": stat.size,
          "Accept-Ranges": "bytes",
          "Content-Type": "video/webm",
        });
        fs.createReadStream(target).pipe(res);
      }
      return;
    }
  }

  res.writeHead(404);
  res.end("Not found");
});

server.listen(PORT, HOST, () => {
  console.log(`V6 Capture Test running at http://${HOST}:${PORT}`);
  console.log(`Recorded files save to: ${OUT_DIR}`);
  console.log("Open the URL above in Google Chrome to run V6 tests.");
});
