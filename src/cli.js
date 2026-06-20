#!/usr/bin/env node
// 命令行入口:
//   dsv ask <图片路径> "<问题>"
//   dsv ask --image a.png --image b.png "<问题>"
//   dsv ask -c "<问题>"               (从系统剪贴板读图,如截图后直接识别)
//   dsv ask "<问题>"                  (不带图片路径时,自动尝试剪贴板;无图则纯文本)
// 输出:回答文本打到 stdout,日志走 stderr,方便 agent 用管道取结果。
import { ask } from "./ask.js";
import { clipboardImageToFile, clipboardHasImage } from "./clipboard.js";
import fs from "node:fs";

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args[0] !== "ask") {
    console.error('用法: dsv ask [图片路径|-c] "问题"');
    process.exit(1);
  }
  const rest = args.slice(1);
  const images = [];
  const positionals = [];
  let useClipboard = false;
  let noClipboard = false;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--image" || rest[i] === "-i") {
      images.push(rest[++i]);
    } else if (rest[i] === "--clipboard" || rest[i] === "-c") {
      useClipboard = true; // 显式从剪贴板读图
    } else if (rest[i] === "--no-clipboard") {
      noClipboard = true; // 禁止自动读剪贴板(强制纯文本)
    } else {
      positionals.push(rest[i]);
    }
  }
  // 启发式:positionals 里看着像图片文件的当成图片,其余拼成问题
  const imgExt = /\.(png|jpe?g|webp|gif|bmp|svg|tiff?|avif)$/i;
  const prompt = [];
  for (const p of positionals) {
    if (imgExt.test(p)) images.push(p);
    else prompt.push(p);
  }
  return { images, prompt: prompt.join(" "), useClipboard, noClipboard };
}

const { images, prompt, useClipboard, noClipboard } = parseArgs(process.argv);
if (!prompt) {
  console.error("错误: 缺少问题文本");
  process.exit(1);
}

// 剪贴板取图:
//   - 显式 -c → 必须有图,否则报错
//   - 未给任何图片路径且未禁用 → 自动尝试剪贴板(有就用,没有就纯文本)
let clipFile = null;
if (useClipboard) {
  clipFile = await clipboardImageToFile();
  if (!clipFile) {
    console.error("[dsv] 失败: 剪贴板里没有图片(请先截图或复制图片)。");
    process.exit(1);
  }
  images.push(clipFile);
} else if (images.length === 0 && !noClipboard) {
  if (await clipboardHasImage()) {
    clipFile = await clipboardImageToFile();
    if (clipFile) {
      images.push(clipFile);
      console.error("[dsv] 检测到剪贴板有图片,已自动取用。");
    }
  }
}

console.error(`[dsv] 提问中… 图片=${images.length ? images.join(", ") : "无"}`);
try {
  const answer = await ask({ image: images, prompt });
  process.stdout.write(answer + "\n");
} catch (e) {
  console.error("[dsv] 失败:", e.message);
  process.exit(1);
} finally {
  // 清理临时剪贴板文件
  if (clipFile) {
    try {
      fs.unlinkSync(clipFile);
    } catch {
      /* 忽略 */
    }
  }
}
