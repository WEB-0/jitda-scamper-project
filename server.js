// 한 파일로 도는 서버: 화면 파일 네 개를 내주고 /api/chat 으로 코치에게 묻는다.
// 학교 컴퓨터나 Render 같은 곳에서 `npm start`로 띄운다. Vercel에서는 api/ 폴더가 대신한다.

import "./lib/env.js";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getConfig, postChat } from "./lib/handler.js";

const ROOT_DIR = fileURLToPath(new URL(".", import.meta.url));
// 화면 파일만 내준다. 서버 코드와 .env는 주소로 열리지 않는다.
const SCREEN_FILES = new Set(["index.html", "styles.css", "app.js", "scamper.js"]);
const PORT = Number(process.env.PORT) || 3000;
const MAX_BODY = 200_000;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

function sendJson(res, status, json) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(json));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

async function serveStatic(pathname, res) {
  const relative = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  if (!SCREEN_FILES.has(relative)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("찾을 수 없는 주소입니다.");
    return;
  }
  const file = join(ROOT_DIR, relative);
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("찾을 수 없는 주소입니다.");
  }
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");

  if (pathname === "/api/config" && req.method === "GET") {
    const { status, json } = getConfig();
    return sendJson(res, status, json);
  }

  if (pathname === "/api/chat") {
    if (req.method !== "POST") return sendJson(res, 405, { error: "bad_request" });
    let body;
    try {
      body = await readJson(req);
    } catch {
      return sendJson(res, 400, { error: "bad_request" });
    }
    const forwarded = req.headers["x-forwarded-for"];
    const ip = (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : "") || req.socket.remoteAddress;
    const { status, json } = await postChat(body, { ip });
    return sendJson(res, status, json);
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end();
    return;
  }
  return serveStatic(pathname, res);
});

server.listen(PORT, () => {
  console.log(`스캠퍼 랩: http://localhost:${PORT}`);
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    console.log("ANTHROPIC_API_KEY가 없어 코치가 답하지 못합니다. .env.example을 참고하세요.");
  }
  if (!process.env.CLASS_CODE) {
    console.log("CLASS_CODE가 없어 주소를 아는 누구나 쓸 수 있습니다.");
  }
});
