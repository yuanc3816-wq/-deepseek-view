# deepseek-view

把图片丢给「DeepSeek 网页版的识图能力」,再把回答返回给本地 agent(Claude Code / Codex 等)。

> 背景:DeepSeek **API 没有视觉能力**,但**网页版有「识图模式」**。本工具用 Playwright
> 驱动你已登录的 DeepSeek 网页,自动完成「切识图模式 → 上传图片 → 提问 → 取回答」,
> 暴露成本地 CLI 和 HTTP 接口,供任何 agent 调用。

## ⚠️ 免责声明

- 本工具通过浏览器自动化**操作你自己登录的 DeepSeek 网页**,仅供**个人学习与研究**使用。
- 它依赖 DeepSeek 网页的页面结构,**官网改版可能随时导致失效**,需自行维护选择器。
- 使用前请确认你的行为**符合 DeepSeek 的服务条款**;因使用本工具产生的任何后果由使用者自负。
- 本工具不存储、不上传你的任何凭证;登录态仅保存在你本机的浏览器 profile 中。
- 这是一个临时的桥接方案。当 DeepSeek 官方 API 支持视觉输入后,建议改用官方 API。

## 原理

```
Claude Code / Codex
      │  (CLI 或 HTTP)
      ▼
deepseek-view  ──CDP──▶  你的 Chrome(已登录 DeepSeek)
      │                        │ 切识图模式 / 上传图 / 提问 / 抓回答
      ◀──────回答文本──────────┘
```

- **驱动方式**:Playwright 通过 CDP 连接一个你自己启动的 Chrome,复用登录态,互不干扰。
- **登录态**:独立 profile(`.chrome-profile/`),首次手动登录一次即可长期复用。
- **稳定性关键**:带图时**先切「识图模式」**(默认快速模式不读图),**等图片真正上传完成**
  (缩略图就绪 + 发送按钮可用)再发送,避免竞态。

## 安装

```bash
npm install   # 复用系统已有的 Playwright(1.61+)
```

## 使用

### 1. 一键就绪(推荐)

```bash
npm run ready
```

自动按需启动 Chrome 并检测登录态:
- 输出 `READY` → 已就绪,可直接识图。
- 输出 `NEED_LOGIN` → 已自动打开 Chrome 窗口,**在里面扫码登录 DeepSeek 即可**,
  脚本会自动等待,登录后再输出 `READY`(最多等 3 分钟)。

登录态存在 `.chrome-profile/`,登录一次长期复用。skill `deepseek-vision` 会自动调用它,
用户只需扫码。

> 也可手动用 `npm run chrome` 启动一个前台常驻窗口(老方式)。

### 2a. 命令行调用

```bash
# 剪贴板取图(截图/复制后直接识别,无需存文件)
node src/cli.js ask -c "这张图里有什么?"

# 带图提问(图片路径用绝对路径)
node src/cli.js ask /abs/path/image.png "这张图里有什么?"

# 多张图
node src/cli.js ask -i a.png -i b.png "对比这两张图"

# 纯文本(不带图,走普通对话)
node src/cli.js ask "用一句话解释 CDP 协议"
```

> 不带图片路径、也没 `-c` 时,会自动尝试剪贴板:有图就识图,无图走纯文本。
> 剪贴板取图用 macOS 自带的 `osascript`,无需额外安装。

回答打到 **stdout**,日志走 stderr,方便管道取结果。

也可以 `npm link` 后用 `dsv ask ...`。

### 2b. HTTP 服务调用(推荐给 agent 用)

```bash
npm run serve   # 默认 http://127.0.0.1:8799
```

```bash
curl -XPOST localhost:8799/ask \
  -H 'Content-Type: application/json' \
  -d '{"image":"/abs/path/image.png","prompt":"这张图里有什么?"}'
# → {"answer":"..."}
```

请求被串行化(浏览器同一时刻只能处理一个对话),并发请求会排队。

## 在 Claude Code 里接入

最简单的方式:用 **CLI**。在你的项目 `CLAUDE.md` 或全局指令里加一段说明,让 Claude
需要识图时调用这个命令即可:

```markdown
当你需要分析/识别图片内容,而当前模型没有视觉能力时,运行:
`node /path/to/deepseek-view/src/cli.js ask <图片绝对路径> "<你的问题>"`
命令会返回 DeepSeek 对该图片的文字描述。
```

> 把 `/path/to/deepseek-view` 换成你本机克隆本仓库的实际路径。

Claude Code 会用 Bash 工具执行它,拿到 stdout 里的回答。

> 进阶:也可包成 MCP server 暴露一个 `deepseek_vision` 工具。当前 CLI/HTTP 已足够覆盖,
> 需要再说。

## 在 Codex 等其它 agent 里接入

同理 —— 任何能跑 shell / 发 HTTP 的 agent,都可以调 CLI 或 `POST /ask`。

## 可调参数(环境变量)

| 变量 | 默认 | 说明 |
|------|------|------|
| `DSV_UPLOAD_WAIT` | `5000` | 上传图片后固定等待(ms),确保图片真正传完再输入。网快可调小。 |
| `DSV_PRESEND_WAIT` | `5000` | 输入文字后、点发送前的固定等待(ms)。 |
| `DSV_TIMING` | 空 | 设为 `1` 时打印各阶段耗时(排查慢的问题用)。 |
| `CDP_PORT` | `9222` | Chrome 调试端口。 |
| `DSV_PORT` | `8799` | HTTP 服务端口。 |

> 这两段固定等待是「图片上传完成」最简单可靠的处理 —— 用状态判定容易误判
> (要么死等、要么图没传完就发送导致消息卡死)。慢一点但稳。提速示例:
> `DSV_UPLOAD_WAIT=3000 DSV_PRESEND_WAIT=2000 node src/cli.js ask ...`

## 注意事项

- **DeepSeek 改版风险**:选择器(识图模式标签、发送按钮、回答容器)依赖网页结构,
  DeepSeek 改 UI 可能失效。失效时跑 `npm run probe` 重新探测、按注释调整 `src/ask.js`
  顶部的选择器常量。
- **Chrome 必须开着**:CLI/HTTP 调用前,`npm run chrome` 的窗口要在运行且已登录。
- **不要关错窗口**:本工具连的是 `.chrome-profile` 这个独立 Chrome,不影响你日常浏览器。

## 文件说明

| 文件 | 作用 |
|------|------|
| `scripts/ensure-ready.js` | 一键就绪:按需自动启动 Chrome + 检测/等待登录 |
| `scripts/launch-chrome.js` | 手动启动带调试端口、独立 profile 的前台 Chrome |
| `scripts/probe.js` | 探测网页选择器(DeepSeek 改版后用来重新定位) |
| `src/clipboard.js` | 从 macOS 剪贴板读图导出为临时 PNG(osascript) |
| `src/browser.js` | CDP 连接,定位 DeepSeek 标签页 |
| `src/ask.js` | 核心:切识图模式 / 上传 / 提问 / 抓回答 |
| `src/cli.js` | 命令行入口 |
| `src/server.js` | 本地 HTTP 服务 |
