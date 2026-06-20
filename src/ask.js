// 核心逻辑:向 DeepSeek 网页发起一次「带图提问」并取回完整回答。
//
// 已通过 probe 实测确认的稳定锚点:
//   - 上传:页面存在 input[type=file](multiple),可直接 setInputFiles,
//           无需点按钮 / 处理系统文件对话框。
//   - 输入框:唯一的 textarea,placeholder 含「发送消息」。
//   - 发送:图标按钮没走标准 <button>,所以用回车键发送(最稳)。
//   - 取回答:DeepSeek 回答是流式的,这里轮询「最后一条回答」的文本,
//             直到连续多次不再变化,判定为生成结束。
import path from "node:path";
import { connect } from "./browser.js";

const TEXTAREA = 'textarea[placeholder*="发送"], textarea';
const FILE_INPUT = 'input[type="file"]';

// 回答容器候选选择器:不同版本 DOM 不一样,按优先级尝试。
// 跑通后若发现实际 class,把最准的那个放最前面。
const ANSWER_CANDIDATES = [
  '[class*="ds-markdown"]', // DeepSeek markdown 渲染容器(常见)
  '[class*="message"][class*="assistant"]',
  ".ds-markdown",
];

export async function ask({
  image, // 图片绝对路径,可为单个字符串或数组;可省略(纯文本)
  prompt, // 提问文本
  newChat = true, // 是否每次开新对话,避免上下文串味
  timeoutMs = 120000, // 整体超时
  quietMs = 2500, // 回答内容连续 quietMs 不变即视为结束
}) {
  if (!prompt) throw new Error("prompt 不能为空");
  const images = (Array.isArray(image) ? image : image ? [image] : []).map(
    (p) => path.resolve(p),
  );

  const T0 = Date.now();
  const lap = (label) =>
    process.env.DSV_TIMING &&
    console.error(`[timing] ${label}: +${Date.now() - T0}ms`);

  const { browser, page } = await connect();
  lap("connect");
  try {
    await page.bringToFront();

    if (newChat) {
      // 开新对话避免上下文串味,但不重新加载整页(慢):
      // 优先点页面上的「开启新对话」按钮;若当前已是空白新对话则跳过;
      // 按钮找不到时才退回 goto 兜底。
      await startNewChat(page);
    }
    lap("new chat ready");

    await page.waitForSelector(TEXTAREA, { timeout: 30000 });
    lap("textarea ready");

    // 0) 若要传图,先切到「识图模式」(默认是快速模式,不会真正读图)
    if (images.length) {
      const ok = await selectVisionMode(page);
      if (!ok) {
        console.error(
          "[dsv] 警告: 没找到「识图模式」标签,可能 DeepSeek 改了 UI;继续尝试。",
        );
      }
      await page.waitForTimeout(500);
    }

    // 简单可靠的固定节奏:上传图片 → 等 5s(让图片真正传完)→
    // 输入文字 → 等 5s → 点发送。不做花哨的状态判定。
    const UPLOAD_WAIT = Number(process.env.DSV_UPLOAD_WAIT || 5000);
    const PRESEND_WAIT = Number(process.env.DSV_PRESEND_WAIT || 5000);

    // 1) 上传图片(若有),然后固定等待图片上传完成
    if (images.length) {
      const fileInput = await page.waitForSelector(FILE_INPUT, {
        state: "attached",
        timeout: 15000,
      });
      await fileInput.setInputFiles(images);
      await page.waitForTimeout(UPLOAD_WAIT); // 等图片传完
    }
    lap("after upload wait");

    // 2) 记录发送前「最后一条回答」的文本长度,作为基线。
    const beforeLen = await lastAnswerLen(page);

    // 3) 输入问题,再固定等待,然后点发送
    const ta = page.locator(TEXTAREA).first();
    await ta.click();
    await ta.fill(""); // 清空残留
    await ta.pressSequentially(prompt, { delay: 10 });
    await page.waitForTimeout(PRESEND_WAIT); // 等一会儿再发
    await sendMessage(page, ta);
    lap("sent");

    // 4+5) 轮询回答:等出现「比发送前更长的新文本」并持续到稳定。
    // 不再单独用「元素数量增加」判断 —— 识图模式下回答容器可能复用,
    // 数量不变会导致误判超时。直接以「文本内容」为准更鲁棒。
    const answer = await waitForStableAnswer(page, {
      timeoutMs,
      quietMs,
      baselineLen: beforeLen,
    });
    lap("answer stable (done)");
    return answer;
  } finally {
    // CDP 连接的是用户自己的 Chrome,只断开连接,不关浏览器。
    await browser.close();
  }
}

// 切换到「识图模式」。模式切换是顶部三个标签:快速/专家/识图模式。
// 按可见文本「识图」定位并点击。返回是否点击成功。
async function selectVisionMode(page) {
  return page.evaluate(() => {
    const nodes = [...document.querySelectorAll("div,span,button,[role=button]")];
    // 找文本恰好包含「识图」、且自身是较小的可点击标签(避免点到整个容器)
    const target = nodes
      .filter((e) => {
        const t = (e.innerText || "").trim();
        return t.includes("识图") && t.length <= 8 && e.children.length <= 3;
      })
      // 取 DOM 中最靠里层(文本最短)的那个,通常是标签本身
      .sort((a, b) => (a.innerText || "").length - (b.innerText || "").length)[0];
    if (!target) return false;
    target.click();
    return true;
  });
}

// 开一个新对话,但尽量不重新加载整页(整页 goto 慢)。
// ① 当前已是「空白新对话」(无任何回答内容)→ 直接用,不动。
// ② 否则点页面上的「开启新对话」按钮(用文本定位,比 hash class 稳)。
// ③ 按钮没找到或点后仍有旧内容 → 退回 goto 兜底。
async function startNewChat(page) {
  // 已是空白对话?(没有 assistant 回答内容就视为新对话)
  const hasContent = (await lastAnswerLen(page)) > 0;
  if (!hasContent) return;

  // 点「开启新对话」
  const clicked = await page
    .locator("text=开启新对话")
    .first()
    .click({ timeout: 2000 })
    .then(() => true)
    .catch(() => false);

  if (clicked) {
    // 等旧内容清空(回答区变空),最多 3s
    const ok = await page
      .waitForFunction(
        () => {
          const sels = ['[class*="ds-markdown"]', ".ds-markdown"];
          for (const s of sels) if (document.querySelectorAll(s).length) return false;
          return true;
        },
        undefined,
        { timeout: 3000 },
      )
      .then(() => true)
      .catch(() => false);
    if (ok) return;
  }

  // 兜底:整页重载到根路径
  await page.goto("https://chat.deepseek.com/", { waitUntil: "load" });
}

// 发送消息。关键:用 Playwright 的真实点击(派发完整指针事件),
// 而非 DOM 的 element.click() —— 后者对 DeepSeek 的 React 发送按钮无效,
// 会出现「按钮可用、文字图片都在,却点不动、消息发不出去」的卡死。
// 流程:定位发送键 → 真实点击 → 确认 textarea 清空(=发送成功),
// 否则用 Enter 兜底,最多重试 3 轮。
async function sendMessage(page, ta) {
  for (let attempt = 0; attempt < 3; attempt++) {
    // 给「右下角可用的发送键」打临时标记,供 Playwright locator 真实点击。
    const marked = await page.evaluate(() => {
      const btns = [
        ...document.querySelectorAll('div[role="button"].ds-button'),
      ].filter(
        (b) =>
          b.getAttribute("aria-disabled") !== "true" && b.querySelector("svg"),
      );
      if (!btns.length) return false;
      btns.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return rb.bottom - ra.bottom || rb.right - ra.right;
      });
      document
        .querySelectorAll("[data-dsv-send]")
        .forEach((e) => e.removeAttribute("data-dsv-send"));
      btns[0].setAttribute("data-dsv-send", "1");
      return true;
    });

    if (marked) {
      try {
        await page.locator("[data-dsv-send]").first().click({ timeout: 3000 });
      } catch {
        // 点击失败(被遮挡等),退回 Enter
        await ta.click();
        await page.keyboard.press("Enter");
      }
    } else {
      // 没找到发送键,用 Enter
      await ta.click();
      await page.keyboard.press("Enter");
    }

    // 确认是否发出去:textarea 被清空即成功
    await page.waitForTimeout(600);
    if (!(await ta.inputValue()).trim()) return;
  }
  throw new Error("尝试多次后消息仍未发送成功(发送按钮可能无响应)。");
}

// 取「最后一条回答容器」的文本长度(发送前作基线用)。
async function lastAnswerLen(page) {
  return page.evaluate((sels) => {
    let best = 0;
    for (const s of sels) {
      const els = document.querySelectorAll(s);
      if (els.length) {
        const t = (els[els.length - 1].innerText || "").trim();
        if (t.length > best) best = t.length;
      }
    }
    return best;
  }, ANSWER_CANDIDATES);
}

// 轮询最后一条回答文本,直到稳定。
// baselineLen:发送前的回答文本长度。先等抓到「不同于基线」的内容(新回答),
// 再等其连续 quietMs 不变(生成结束)。
async function waitForStableAnswer(page, { timeoutMs, quietMs, baselineLen = 0 }) {
  const start = Date.now();
  let lastText = "";
  let lastChange = Date.now();
  let appeared = false;

  while (Date.now() - start < timeoutMs) {
    const text = await page.evaluate((sels) => {
      let best = "";
      for (const s of sels) {
        const els = document.querySelectorAll(s);
        if (els.length) {
          const t = els[els.length - 1].innerText || "";
          if (t.length > best.length) best = t;
        }
      }
      return best.trim();
    }, ANSWER_CANDIDATES);

    // 还没出现新回答:文本要么为空、要么和基线一样长(旧内容)。
    if (!appeared) {
      if (text && text.length !== baselineLen) {
        appeared = true;
        lastText = text;
        lastChange = Date.now();
      }
      await page.waitForTimeout(300);
      continue;
    }

    if (text && text !== lastText) {
      lastText = text;
      lastChange = Date.now();
    } else if (text && Date.now() - lastChange > quietMs) {
      return text; // 连续 quietMs 没变化 → 生成结束
    }
    await page.waitForTimeout(400);
  }
  if (lastText) return lastText; // 超时但有内容,返回已有的
  throw new Error("等待回答超时,且未抓到任何回答文本。");
}
