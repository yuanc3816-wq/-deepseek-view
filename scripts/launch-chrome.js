// 以远程调试端口启动一个独立的 Chrome 实例。
// 用独立的 user-data-dir,避免和你日常 Chrome 抢占目录(Chrome 会锁 profile)。
// 首次运行后,在弹出的这个 Chrome 里手动登录一次 chat.deepseek.com,
// 登录态会保存在 .chrome-profile 里,以后复用。
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROFILE_DIR = path.join(__dirname, "..", ".chrome-profile");
const PORT = process.env.CDP_PORT || 9222;

const CHROME =
  process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "google-chrome";

const args = [
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${PROFILE_DIR}`,
  "--no-first-run",
  "--no-default-browser-check",
  "https://chat.deepseek.com",
];

console.log(`启动 Chrome (调试端口 ${PORT}),profile: ${PROFILE_DIR}`);
console.log("→ 首次使用请在弹出的窗口里登录 DeepSeek,登录态会被保存复用。");
const child = spawn(CHROME, args, { stdio: "inherit" });
child.on("exit", (code) => console.log(`Chrome 退出, code=${code}`));
