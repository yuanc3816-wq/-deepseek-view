// 从 macOS 剪贴板读取图片,导出为临时 PNG 文件,返回其路径。
// 用系统自带的 osascript(AppleScript),无需安装任何依赖。
// 没有图片则返回 null。
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

const execFileAsync = promisify(execFile);

// 剪贴板里可能的图片类型(按优先级)。PNGf 最常见(截图、网页复制)。
const IMAGE_CLASSES = ["«class PNGf»", "JPEG picture", "TIFF picture", "GIF picture"];

// 检查剪贴板是否含图片
export async function clipboardHasImage() {
  try {
    const { stdout } = await execFileAsync("osascript", ["-e", "clipboard info"]);
    return IMAGE_CLASSES.some((c) => stdout.includes(c));
  } catch {
    return false;
  }
}

// 把剪贴板图片写到临时 PNG 文件,返回路径;无图返回 null。
export async function clipboardImageToFile() {
  if (!(await clipboardHasImage())) return null;

  const outPath = path.join(
    os.tmpdir(),
    `dsv-clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`,
  );

  // AppleScript:取剪贴板里的 PNG 数据,写入文件。
  // `the clipboard as «class PNGf»` 拿到 PNG 原始字节,再写到文件。
  const script = `
    set theFile to (POSIX file "${outPath}")
    try
      set pngData to (the clipboard as «class PNGf»)
    on error
      return "NO_IMAGE"
    end try
    set fh to open for access theFile with write permission
    set eof fh to 0
    write pngData to fh
    close access fh
    return "OK"
  `;

  try {
    const { stdout } = await execFileAsync("osascript", ["-e", script]);
    if (stdout.trim() !== "OK") return null;
    // 校验文件确实写出且非空
    const stat = fs.statSync(outPath);
    if (stat.size === 0) {
      fs.unlinkSync(outPath);
      return null;
    }
    return outPath;
  } catch {
    return null;
  }
}
