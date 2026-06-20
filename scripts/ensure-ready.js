// 一键就绪:确保「带调试端口的 Chrome 已启动 + 已登录 DeepSeek」。
// 供 skill 调用,用户只需在弹出的窗口里扫码登录。
//
// 行为:
//   1. 调试端口不通 → 后台 detach 启动 Chrome(不随本脚本退出而关闭)
//   2. 连进去检查是否已登录 DeepSeek
//   3. 未登录 → 打印提示,轮询等待用户扫码登录(默认最多 180s)
//   4. 就绪后退出 0;超时/失败退出非 0
//
// 输出约定(供调用方解析):
//   READY        → 已就绪可直接识图
//   NEED_LOGIN   → 已打开窗口,正在等用户登录
//   TIMEOUT      → 等待登录超时
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import net from "node:net";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROFILE_DIR = path.join(__dirname, "..", ".chrome-profile");
const PORT = Number(process.env.CDP_PORT || 9222);
const LOGIN_TIMEOUT = Number(process.env.DSV_LOGIN_TIMEOUT || 180000);

const CHROME =
  process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "google-chrome";

// 端口是否已在监听
function portOpen(port) {
  return new Promise((resolve) => {
    const sock = net
      .createConnection({ port, host: "127.0.0.1" })
      .on("connect", () => {
        sock.end();
        resolve(true);
      })
      .on("error", () => resolve(false));
    sock.setTimeout(1000, () => {
      sock.destroy();
      resolve(false);
    });
  });
}

// 后台 detach 启动 Chrome
function launchChrome() {
  const args = [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE_DIR}`,
    "--no-first-run",
    "--no-default-browser-check",
    "https://chat.deepseek.com",
  ];
  const child = spawn(CHROME, args, {
    detached: true,
    stdio: "ignore",
  });
  child.unref(); // 脱离父进程,脚本退出后 Chrome 仍在
}

// 连进去判断是否已登录:登录后首页有 textarea 输入框;
// 未登录会停在登录页(没有 textarea,常有「登录」按钮或二维码)。
async function isLoggedIn() {
  let browser;
  try {
    browser = await chromium.connectOverCDP(`http://localhost:${PORT}`);
    const ctx = browser.contexts()[0];
    if (!ctx) return false;
    let page = ctx.pages().find((p) => p.url().includes("deepseek.com"));
    if (!page) {
      page = await ctx.newPage();
      await page.goto("https://chat.deepseek.com/", { waitUntil: "load" });
    }
    // 给页面一点加载时间,然后看有没有聊天输入框
    const ta = await page
      .waitForSelector("textarea", { timeout: 4000 })
      .catch(() => null);
    return !!ta;
  } catch {
    return false;
  } finally {
    if (browser) await browser.close();
  }
}

async function main() {
  // 1) 确保 Chrome 在
  if (!(await portOpen(PORT))) {
    console.error("[dsv] 调试端口未开,正在启动 Chrome…");
    launchChrome();
    // 等端口起来(最多 20s)
    const start = Date.now();
    while (Date.now() - start < 20000) {
      if (await portOpen(PORT)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!(await portOpen(PORT))) {
      console.log("ERROR");
      console.error("[dsv] Chrome 启动失败,端口未就绪。");
      process.exit(1);
    }
  }

  // 2) 已登录?
  if (await isLoggedIn()) {
    console.log("READY");
    console.error("[dsv] Chrome 已就绪且已登录 DeepSeek。");
    process.exit(0);
  }

  // 3) 未登录 → 等用户扫码
  console.log("NEED_LOGIN");
  console.error(
    "[dsv] 已打开 DeepSeek 窗口,请在弹出的 Chrome 里扫码/登录。等待登录中…",
  );
  const start = Date.now();
  while (Date.now() - start < LOGIN_TIMEOUT) {
    await new Promise((r) => setTimeout(r, 3000));
    if (await isLoggedIn()) {
      console.log("READY");
      console.error("[dsv] 检测到已登录,就绪!");
      process.exit(0);
    }
  }
  console.log("TIMEOUT");
  console.error("[dsv] 等待登录超时,请登录后重试。");
  process.exit(2);
}

main();
