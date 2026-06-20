// 本地 HTTP 服务,供任意 agent 用 curl 调用。
//   POST /ask  { "image": "/abs/path.png" | ["...","..."], "prompt": "...",
//               "clipboard": true }  // clipboard=true 时从本机剪贴板读图
//   → { "answer": "..." }  或  { "error": "..." }
//
// 串行化:浏览器同一时刻只能处理一个对话,这里用一个简单队列避免并发互踩。
import http from "node:http";
import fs from "node:fs";
import { ask } from "./ask.js";
import { clipboardImageToFile } from "./clipboard.js";

const PORT = process.env.DSV_PORT || 8799;

let chain = Promise.resolve(); // 串行队列
function enqueue(task) {
  const run = chain.then(task, task);
  chain = run.catch(() => {}); // 防止一次失败卡死后续
  return run;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true }));
  }
  if (req.method !== "POST" || req.url !== "/ask") {
    res.writeHead(404, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "POST /ask only" }));
  }
  try {
    const body = JSON.parse((await readBody(req)) || "{}");
    if (!body.prompt) throw new Error("缺少 prompt 字段");
    console.error(
      `[dsv] /ask 受理: 图片=${
        body.image ? JSON.stringify(body.image) : "无"
      }`,
    );
    // clipboard=true:从本机剪贴板取图(适合「截图后直接识别」)
    let clipFile = null;
    let image = body.image;
    if (body.clipboard) {
      clipFile = await clipboardImageToFile();
      if (!clipFile) throw new Error("剪贴板里没有图片。");
      image = clipFile;
    }
    try {
      const answer = await enqueue(() => ask({ image, prompt: body.prompt }));
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ answer }));
    } finally {
      if (clipFile) {
        try {
          fs.unlinkSync(clipFile);
        } catch {
          /* 忽略 */
        }
      }
    }
  } catch (e) {
    res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: e.message }));
  }
});

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    console.error(
      `[dsv] 端口 ${PORT} 已被占用。换端口: DSV_PORT=8800 npm run serve`,
    );
  } else {
    console.error("[dsv] 服务启动失败:", e.message);
  }
  process.exit(1);
});

server.listen(PORT, "127.0.0.1", () => {
  console.error(`[dsv] HTTP 服务已启动: http://127.0.0.1:${PORT}`);
  console.error(`[dsv] 测试: curl -XPOST localhost:${PORT}/ask -d '{"image":"/abs/x.png","prompt":"图里是什么?"}'`);
});
