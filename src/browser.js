// 连接到通过 `npm run chrome` 启动的、带调试端口的 Chrome,复用其登录态。
import { chromium } from "playwright";

const PORT = process.env.CDP_PORT || 9222;

export async function connect() {
  let browser;
  try {
    browser = await chromium.connectOverCDP(`http://localhost:${PORT}`);
  } catch (e) {
    throw new Error(
      `无法连接到调试端口 ${PORT} 的 Chrome。请先运行 \`npm run chrome\` 并登录 DeepSeek。\n原始错误: ${e.message}`,
    );
  }
  const ctx = browser.contexts()[0];
  if (!ctx) throw new Error("Chrome 没有可用的浏览器上下文。");

  // 找到 deepseek 标签页,没有就新开一个
  let page = ctx.pages().find((p) => p.url().includes("deepseek.com"));
  if (!page) {
    page = await ctx.newPage();
    await page.goto("https://chat.deepseek.com/", { waitUntil: "load" });
  }
  return { browser, page };
}
