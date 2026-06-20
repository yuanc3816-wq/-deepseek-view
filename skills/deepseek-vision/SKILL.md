---
name: deepseek-vision
description: 用 DeepSeek 网页版的「识图模式」分析/识别图片内容,弥补当前模型缺失的视觉能力。当你需要看懂一张图片(截图、照片、图表、UI、信息图等)但自身没有视觉能力、或想用 DeepSeek 的识图能力交叉验证时使用。触发词:识图、看图、这张图、图里有什么、分析截图、识别图片、读图、describe image、看不到图。
---

# deepseek-vision

通过本地工具把图片传给 **DeepSeek 网页版的识图模式**,取回文字描述。
DeepSeek 的 API 没有视觉能力,但网页版有;本工具用 Playwright 驱动已登录的
DeepSeek 网页自动完成「切识图模式 → 上传图 → 提问 → 抓回答」。

工具目录:`<DEEPSEEK_VIEW_DIR>`

> **安装提示**:把本文件里所有 `<DEEPSEEK_VIEW_DIR>` 替换成你本机 deepseek-view
> 项目的绝对路径(例如 `~/code/deepseek-view`),再把本目录放到 `~/.claude/skills/` 下。

## 何时使用

- 你需要理解一张图片的内容,但当前模型没有视觉能力(或图片未直接进入上下文)。
- 用户给了图片路径,要求识别 / 描述 / 分析 / 提取其中的文字或元素。
- 想用 DeepSeek 的视觉能力对某张图做第二次判断。

## 前置条件(只需一次)

工具依赖一个已登录 DeepSeek 的常驻 Chrome。**每次识图前,先运行一键就绪检查**,
它会自动按需启动 Chrome,用户只需扫码登录:

```bash
node <DEEPSEEK_VIEW_DIR>/scripts/ensure-ready.js
```

它会自动处理三种情况,最后一行输出状态码:

- **`READY`** → Chrome 已启动且已登录,**可直接识图**。
- **`NEED_LOGIN`**(随后等待中)→ 已自动打开 Chrome 窗口,正在等用户登录。
  此时**请告诉用户:已为你打开 DeepSeek,请在弹出的 Chrome 窗口里扫码登录。**
  脚本会自动轮询等待,登录成功后会再输出 `READY` 并退出(最多等 3 分钟)。
- **`TIMEOUT`** → 等了 3 分钟仍未登录。提示用户登录后重试。

> 流程:**先跑 ensure-ready,看到最终 `READY` 再执行识图命令。**
> 首次使用通常是「自动开窗口 → 用户扫码 → READY」,之后都是直接 `READY`。
> 用户唯一要做的就是扫码登录,无需手动敲任何启动命令。

## 用法

**执行顺序:① 先跑 `ensure-ready.js` 等到 `READY` → ② 再跑识图命令。**
ensure-ready 在 `NEED_LOGIN` 时会阻塞等待用户扫码(最多 3 分钟),这是**正常**的,
不要中途打断或判定为卡死;期间提醒用户去扫码即可。

### 方式 A:CLI(推荐,简单)

**图片来源有两种,按用户的说法选:**

**① 剪贴板(截图/复制后直接识别)—— 用 `-c`,无需文件路径:**

```bash
node <DEEPSEEK_VIEW_DIR>/src/cli.js ask -c "<你的问题>"
```

当用户说「看我刚截的图 / 看剪贴板里的图 / 我复制了张图 / 识别这个截图」,
或用户**没给文件路径但显然有张图要看**时,用 `-c` 从系统剪贴板取图。
(macOS:截图默认进剪贴板;或对图片按 ⌘C。)若剪贴板没图会报错提示。

**② 文件路径:**

```bash
node <DEEPSEEK_VIEW_DIR>/src/cli.js ask <图片绝对路径> "<你的问题>"
```

- 图片用**绝对路径**;多张图:`... ask -i /abs/a.png -i /abs/b.png "对比"`
- 不带任何图片路径、也没 `-c` 时,会**自动尝试剪贴板**(有图就用,无图走纯文本)。
- 回答打印到 stdout,直接读取即可。

示例:

```bash
node <DEEPSEEK_VIEW_DIR>/src/cli.js ask -c "这张图里有什么?详细描述"
node <DEEPSEEK_VIEW_DIR>/src/cli.js ask /path/to/your/image.png "概括一下"
```

### 方式 B:HTTP(若服务已在 8799 运行,适合频繁调用)

```bash
# 文件路径
curl -XPOST localhost:8799/ask -H 'Content-Type: application/json' \
  -d '{"image":"/abs/path.png","prompt":"这张图里有什么?"}'
# 剪贴板取图
curl -XPOST localhost:8799/ask -H 'Content-Type: application/json' \
  -d '{"clipboard":true,"prompt":"这张图里有什么?"}'
# → {"answer":"..."}
```

启动 HTTP 服务(可选):`cd <DEEPSEEK_VIEW_DIR> && npm run serve`

## 注意

- 单次识图可能耗时 10～60 秒(走网页生成),属正常,耐心等待命令返回。
- 一次只处理一个请求(浏览器串行),不要并发调用。
- 若返回报选择器相关错误,可能是 DeepSeek 改版了网页结构,需到工具目录跑
  `npm run probe` 重新探测并更新 `src/ask.js`。详见该目录 README。
