// 探测脚本:连进已运行的 Chrome(CDP),打开 DeepSeek 页面,
// 自动 dump 出可能是「输入框 / 上传按钮 / 发送按钮 / 文件 input」的候选元素。
// 目的是拿到真实选择器,而不是凭空猜。
// 用法:先 `npm run chrome` 并登录,再 `npm run probe`
import { chromium } from "playwright";

const PORT = process.env.CDP_PORT || 9222;

const browser = await chromium.connectOverCDP(`http://localhost:${PORT}`);
const ctx = browser.contexts()[0];
const page =
  ctx.pages().find((p) => p.url().includes("deepseek")) || ctx.pages()[0];

await page.bringToFront();
console.log("当前页面 URL:", page.url());
console.log("标题:", await page.title());

// 1) 文件 input(上传图片的真正落点)
// 用 page.evaluate 提取纯数据,函数体在浏览器上下文执行,无任意代码风险。
const fileInputs = await page.evaluate(() =>
  [...document.querySelectorAll('input[type="file"]')].map((e) => ({
    accept: e.accept,
    multiple: e.multiple,
    id: e.id,
    name: e.name,
    class: e.className,
  })),
);
console.log("\n=== input[type=file] ===");
console.log(JSON.stringify(fileInputs, null, 2));

// 2) 文本输入区(textarea / contenteditable)
const editors = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll("textarea, [contenteditable=true]").forEach((e) => {
    out.push({
      tag: e.tagName,
      id: e.id,
      class: e.className,
      placeholder: e.getAttribute("placeholder"),
      role: e.getAttribute("role"),
    });
  });
  return out;
});
console.log("\n=== 文本输入区 ===");
console.log(JSON.stringify(editors, null, 2));

// 3) 带可识别文案/aria 的按钮(发送、上传、附件等)
const buttons = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll("button,[role=button]").forEach((e) => {
    const text = (e.innerText || "").trim().slice(0, 20);
    const aria = e.getAttribute("aria-label") || "";
    if (text || aria) {
      out.push({
        text,
        aria,
        class: (e.className || "").toString().slice(0, 60),
        disabled: e.disabled,
      });
    }
  });
  return out.slice(0, 40);
});
console.log("\n=== 按钮(前40个) ===");
console.log(JSON.stringify(buttons, null, 2));

await browser.close();
console.log("\n探测完成。把上面的输出贴回来,我据此写死选择器。");
