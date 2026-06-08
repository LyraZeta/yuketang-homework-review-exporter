// ==UserScript==
// @name         Rain Classroom/Yuketang Review Exporter
// @name:zh-CN   雨课堂作业考试复习汇总导出 PDF
// @namespace    https://github.com/LyraZeta/yuketang-homework-review-exporter
// @version      0.2.17
// @description  Export visible Rain Classroom/Yuketang homework, quizzes, and exam result pages to HTML/PDF for personal review.
// @description:zh-CN 在雨课堂网页端读取当前账号可见的作业/测试/考试内容，支持 AI 学习空间 iframe 题目页，汇总为复习文档，并通过浏览器打印保存为 PDF。
// @author       LyraZeta
// @license      MIT
// @supportURL   https://github.com/LyraZeta/yuketang-homework-review-exporter/issues
// @homepageURL  https://github.com/LyraZeta/yuketang-homework-review-exporter
// @match        http://*.yuketang.cn/*
// @match        https://*.yuketang.cn/*
// @match        http://*.yuketang.com.cn/*
// @match        https://*.yuketang.com.cn/*
// @match        http://*.rainclassroom.com/*
// @match        https://*.rainclassroom.com/*
// @match        http://*.xuetangx.com/*
// @match        https://*.xuetangx.com/*
// @run-at       document-start
// @noframes
// @grant        GM_addStyle
// ==/UserScript==

(function () {
  "use strict";

  if (window.top !== window.self) return;

  const STORAGE_KEY = "codex:yuketang-review-exporter:v1";
  const PANEL_ID = "ykt-review-exporter-panel";
  const DEFAULT_DELAY = 900;
  const SCRIPT_VERSION = "0.2.17";

  const activityKeywords = [
    "作业",
    "测试",
    "测验",
    "考试",
    "试卷",
    "试题",
    "习题",
    "Assignment",
    "Homework",
    "Quiz",
    "Test",
    "Exercise",
    "Exam",
    "Paper",
  ];

  const forbiddenActionKeywords = [
    "提交",
    "交卷",
    "提交试卷",
    "提交考试",
    "提交答案",
    "确认提交",
    "重做",
    "重新作答",
    "删除",
    "退课",
    "开始作答",
    "开始考试",
    "进入考试",
    "参加考试",
    "继续考试",
    "继续作答",
  ];

  const positiveOpenKeywords = [
    "查看",
    "详情",
    "进入",
    "结果",
    "成绩",
    "报告",
    "解析",
    "答案",
    "试卷",
    "考试详情",
    "考试结果",
    "考试报告",
  ];

  let state = loadState();
  let busy = false;
  let previewUrl = "";
  let previewUrlTimer = 0;

  const addStyle =
    typeof GM_addStyle === "function"
      ? GM_addStyle
      : (css) => {
          const style = document.createElement("style");
          style.textContent = css;
          (document.head || document.documentElement || document.body).appendChild(style);
          return style;
        };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const questionTypePattern =
    /单选题|多选题|不定项选择题|判断题|填空题|简答题|问答题|阅读题|听力题|计算题|论述题|材料题|案例题|综合题|名词解释|排序题|配伍题|完形填空|翻译题|作文题|主观题|客观题/;
  const questionIframePattern =
    /iframe-exercise|exercise-iframe|exam-iframe|paper-iframe|quiz-iframe|question-iframe|exercise|paper|quiz|question|problem|homework|assignment/i;

  function normalizeText(value) {
    return String(value || "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function compactText(value) {
    return normalizeText(value).replace(/\s+/g, " ").trim();
  }

  function elementText(el) {
    return normalizeText(el?.innerText || el?.textContent || "");
  }

  function isQuestionIframe(frame) {
    if (!frame) return false;
    const descriptor = [frame.id, frame.className, frame.name, frame.src].join(" ");
    if (/chatbot|captcha|tcaptcha|turing|login|comment|feedback|assist/i.test(descriptor)) return false;
    if (!questionIframePattern.test(descriptor)) return false;
    try {
      const body = frame.contentDocument?.body;
      if (body && !elementText(body).match(questionTypePattern)) return false;
    } catch {}
    return true;
  }

  function getQuestionDocument() {
    const iframe =
      document.querySelector("#iframeExerciseId") ||
      document.querySelector("iframe.exercise-iframe") ||
      document.querySelector("iframe.exam-iframe") ||
      document.querySelector("iframe.paper-iframe") ||
      document.querySelector("iframe.question-iframe") ||
      Array.from(document.querySelectorAll("iframe")).find(isQuestionIframe);

    try {
      if (iframe?.contentDocument?.body) return iframe.contentDocument;
    } catch {}
    return document;
  }

  function questionBody() {
    return getQuestionDocument().body || document.body;
  }

  function questionLocationHref() {
    const iframe =
      document.querySelector("#iframeExerciseId") ||
      document.querySelector("iframe.exercise-iframe") ||
      document.querySelector("iframe.exam-iframe") ||
      document.querySelector("iframe.paper-iframe") ||
      document.querySelector("iframe.question-iframe") ||
      Array.from(document.querySelectorAll("iframe")).find(isQuestionIframe);

    try {
      return iframe?.contentWindow?.location?.href || location.href;
    } catch {
      return iframe?.src || location.href;
    }
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest(`#${PANEL_ID}`)) return false;
    const style = (el.ownerDocument?.defaultView || window).getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      Number(style.opacity) === 0
    ) {
      return false;
    }
    const rects = el.getClientRects();
    if (!rects.length) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 2 && rect.height > 2;
  }

  function hasAnyKeyword(text, keywords) {
    const lower = text.toLowerCase();
    return keywords.some((keyword) => lower.includes(keyword.toLowerCase()));
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function hashText(value) {
    let hash = 5381;
    const text = String(value || "");
    for (let i = 0; i < text.length; i += 1) {
      hash = (hash * 33) ^ text.charCodeAt(i);
    }
    return (hash >>> 0).toString(36);
  }

  function formatLocalTimestampForFilename(date = new Date()) {
    const pad = (value) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(
      date.getMinutes()
    )}-${pad(date.getSeconds())}`;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { activities: [], updatedAt: "" };
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed.activities)) return { activities: [], updatedAt: "" };
      return parsed;
    } catch {
      return { activities: [], updatedAt: "" };
    }
  }

  function reloadState() {
    state = loadState();
    updateStatus();
    return state;
  }

  function saveState() {
    state.updatedAt = new Date().toISOString();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    updateStatus();
  }

  function countQuestions() {
    return state.activities.reduce((sum, item) => sum + (item.questions?.length || 0), 0);
  }

  function countAnswers() {
    return state.activities.reduce(
      (sum, activity) => sum + (activity.questions || []).filter((question) => Boolean(question.answer)).length,
      0
    );
  }

  function refreshBeforeExport() {
    const refreshed = refreshCurrentExpandedActivity();
    reloadState();
    const answerCount = countAnswers();
    const questionCount = countQuestions();
    if (refreshed) {
      log(`已刷新当前考试页：${refreshed} 题，当前有答案 ${answerCount}/${questionCount}。`);
    }
    return { refreshed, answerCount, questionCount };
  }

  function log(message) {
    const panel = document.getElementById(PANEL_ID);
    const logBox = panel?.querySelector("[data-role='log']");
    if (!logBox) return;
    const time = new Date().toLocaleTimeString();
    logBox.textContent = `[${time}] ${message}`;
  }

  function showOutput(html) {
    const panel = document.getElementById(PANEL_ID);
    const output = panel?.querySelector("[data-role='output']");
    if (!output) return;
    output.innerHTML = html;
    output.classList.toggle("is-visible", Boolean(html));
  }

  function setBusy(nextBusy) {
    busy = nextBusy;
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    panel.querySelectorAll("button").forEach((button) => {
      if (button.dataset.action === "toggle") return;
      button.disabled = nextBusy;
    });
    panel.classList.toggle("is-busy", nextBusy);
  }

  function updateStatus() {
    const panel = document.getElementById(PANEL_ID);
    const status = panel?.querySelector("[data-role='status']");
    if (!status) return;
    status.textContent = `v${SCRIPT_VERSION} | 已收集 ${state.activities.length} 个项目 / ${countQuestions()} 题 / ${countAnswers()} 个答案`;
  }

  function injectPanel({ force = false } = {}) {
    if (document.getElementById(PANEL_ID) && !force) {
      updateStatus();
      return;
    }

    document.getElementById(PANEL_ID)?.remove();

    addStyle(`
      #${PANEL_ID} {
        position: fixed;
        right: 16px;
        bottom: 16px;
        z-index: 2147483647;
        width: 300px;
        box-sizing: border-box;
        border: 1px solid rgba(120, 170, 255, 0.35);
        border-radius: 8px;
        background: rgba(14, 18, 24, 0.94);
        color: #f3f6fb;
        box-shadow: 0 12px 36px rgba(0, 0, 0, 0.32);
        font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
        backdrop-filter: blur(10px);
      }
      #${PANEL_ID} * {
        box-sizing: border-box;
      }
      #${PANEL_ID}.is-collapsed .ykt-body {
        display: none;
      }
      #${PANEL_ID} .ykt-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 10px 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        font-weight: 700;
      }
      #${PANEL_ID} .ykt-head button {
        width: 28px;
        height: 28px;
        padding: 0;
      }
      #${PANEL_ID} .ykt-body {
        padding: 12px;
      }
      #${PANEL_ID} .ykt-status {
        color: #b8c7df;
        margin-bottom: 10px;
      }
      #${PANEL_ID} .ykt-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }
      #${PANEL_ID} button {
        min-height: 32px;
        border: 1px solid rgba(120, 170, 255, 0.45);
        border-radius: 6px;
        color: #eaf2ff;
        background: #17325d;
        cursor: pointer;
        font: inherit;
      }
      #${PANEL_ID} button:hover {
        background: #22477e;
      }
      #${PANEL_ID} button:disabled {
        cursor: wait;
        opacity: 0.55;
      }
      #${PANEL_ID} .ykt-secondary {
        background: #1c242f;
      }
      #${PANEL_ID} .ykt-danger {
        background: #4a1d24;
        border-color: rgba(255, 122, 122, 0.5);
      }
      #${PANEL_ID} .ykt-row {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 10px;
      }
      #${PANEL_ID} input {
        width: 76px;
        height: 28px;
        border: 1px solid rgba(255, 255, 255, 0.18);
        border-radius: 6px;
        color: #f3f6fb;
        background: #0d1218;
        padding: 0 8px;
        font: inherit;
      }
      #${PANEL_ID} .ykt-help {
        margin-top: 9px;
        color: #8fa3bd;
        font-size: 12px;
      }
      #${PANEL_ID} .ykt-output {
        display: none;
        margin-top: 10px;
        padding: 8px;
        border: 1px solid rgba(120, 170, 255, 0.25);
        border-radius: 6px;
        background: rgba(120, 170, 255, 0.08);
        color: #d8e7fb;
        font-size: 12px;
        word-break: break-word;
      }
      #${PANEL_ID} .ykt-output.is-visible {
        display: block;
      }
      #${PANEL_ID} .ykt-output a {
        color: #9dcbff;
        text-decoration: underline;
      }
      #${PANEL_ID} .ykt-log {
        min-height: 36px;
        margin-top: 10px;
        padding: 8px;
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.06);
        color: #cfe0f6;
        white-space: pre-wrap;
        word-break: break-word;
      }
      @media print {
        #${PANEL_ID} {
          display: none !important;
        }
      }
    `);

    const panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.innerHTML = `
      <div class="ykt-head">
        <span>雨课堂复习导出 v${SCRIPT_VERSION}</span>
        <button type="button" data-action="toggle" title="收起/展开">-</button>
      </div>
      <div class="ykt-body">
        <div class="ykt-status" data-role="status">v${SCRIPT_VERSION} | 已收集 0 个项目 / 0 题 / 0 个答案</div>
        <div class="ykt-grid">
          <button type="button" data-action="collect-current">抓当前页</button>
          <button type="button" data-action="crawl-all">抓全部项目</button>
          <button type="button" data-action="print-pdf">生成 PDF</button>
          <button type="button" data-action="download-html" class="ykt-secondary">下载 HTML</button>
          <button type="button" data-action="open-html" class="ykt-secondary">打开 HTML</button>
          <button type="button" data-action="copy-md" class="ykt-secondary">复制 Markdown</button>
          <button type="button" data-action="debug-targets" class="ykt-secondary">调试入口</button>
          <button type="button" data-action="clear" class="ykt-danger">清空</button>
        </div>
        <div class="ykt-row">
          <label for="ykt-delay">等待</label>
          <input id="ykt-delay" type="number" min="300" max="5000" step="100" value="${DEFAULT_DELAY}">
          <span>ms/页</span>
        </div>
        <div class="ykt-help">PDF 会打开打印窗口，选择“保存为 PDF”。脚本只读取当前账号页面上可见内容。</div>
        <div class="ykt-output" data-role="output"></div>
        <div class="ykt-log" data-role="log">准备就绪。</div>
      </div>
    `;

    panel.addEventListener("click", async (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button || busy) return;
      const action = button.dataset.action;

      if (action === "toggle") {
        panel.classList.toggle("is-collapsed");
        button.textContent = panel.classList.contains("is-collapsed") ? "+" : "-";
        return;
      }

      if (action === "collect-current") {
        runSafely(() => collectCurrentActivity());
      } else if (action === "crawl-all") {
        runSafely(() => crawlAllActivities());
      } else if (action === "print-pdf") {
        printPdf();
      } else if (action === "download-html") {
        runSafely(() => downloadHtml());
      } else if (action === "open-html") {
        openHtmlPreview();
      } else if (action === "copy-md") {
        copyMarkdown();
      } else if (action === "debug-targets") {
        debugTargets();
      } else if (action === "clear") {
        clearState();
      }
    });

    document.documentElement.appendChild(panel);
    updateStatus();
  }

  function removeNestedPanels() {
    for (const iframe of document.querySelectorAll("iframe")) {
      try {
        iframe.contentDocument?.getElementById(PANEL_ID)?.remove();
      } catch {}
    }
  }

  async function runSafely(task) {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      console.error(error);
      log(`出错：${error?.message || error}`);
    } finally {
      setBusy(false);
    }
  }

  function getDelay() {
    const input = document.getElementById("ykt-delay");
    const value = Number(input?.value || DEFAULT_DELAY);
    return Number.isFinite(value) ? Math.max(300, Math.min(5000, value)) : DEFAULT_DELAY;
  }

  async function waitForPageSettled(delay = getDelay()) {
    await sleep(delay);
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }

  function clickElement(el) {
    if (!el) return false;
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const eventWindow = el.ownerDocument?.defaultView || window;
    const rect = el.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      view: eventWindow,
      clientX: rect.left + Math.min(20, Math.max(1, rect.width / 2)),
      clientY: rect.top + Math.min(20, Math.max(1, rect.height / 2)),
    };

    for (const type of ["mouseover", "mousedown", "mouseup"]) {
      try {
        el.dispatchEvent(new eventWindow.MouseEvent(type, init));
      } catch {
        el.dispatchEvent(new eventWindow.Event(type, { bubbles: true, cancelable: true }));
      }
    }
    el.click();
    return true;
  }

  function looksLikeLeafTextElement(el) {
    if (!el) return false;
    const text = compactText(elementText(el));
    if (!isLikelyActivityText(text)) return false;
    const childText = Array.from(el.children || [])
      .filter(isVisible)
      .map((child) => compactText(elementText(child)))
      .filter(Boolean);
    return childText.length <= 1 || childText.every((child) => child === text || !isLikelyActivityText(child));
  }

  function findClickableRoot(el) {
    const activityWrap = el.closest(".activity__wrap") || el.querySelector?.(".activity__wrap");
    if (activityWrap && isVisible(activityWrap)) return activityWrap;

    const contentBox = el.closest(".content-box") || el.querySelector?.(".content-box");
    if (contentBox && isVisible(contentBox)) return contentBox;

    const activityCard = el.closest(".activity-box,.studentCard");
    if (activityCard && isVisible(activityCard)) return activityCard;

    let current = el;
    let best = el;
    for (let depth = 0; current && depth < 7; depth += 1) {
      const currentWindow = current.ownerDocument?.defaultView || window;
      const style = currentWindow.getComputedStyle(current);
      const className = String(current.className || "");
      const text = compactText(elementText(current));
      const rect = current.getBoundingClientRect();
      const isReasonableTarget =
        text.length >= 3 &&
        text.length <= 500 &&
        rect.width > 20 &&
        rect.height > 10 &&
        rect.height < Math.max(260, currentWindow.innerHeight * 0.35);

      if (isReasonableTarget) best = current;

      if (
        isReasonableTarget &&
        (current.matches("a,button,[role='button'],li") ||
          style.cursor === "pointer" ||
          typeof current.onclick === "function" ||
          /item|node|leaf|card|homework|assignment|exam|paper|quiz|chapter|tree|activity|task|timeline|event|module/i.test(
            className
          ))
      ) {
        return current;
      }
      current = current.parentElement;
    }
    return best;
  }

  function cleanActivityLabel(text) {
    const lines = normalizeText(text)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.replace(/^\d{1,2}:\d{2}\s+/, ""))
      .filter((line) => !/^\d{1,2}:\d{2}$/.test(line))
      .filter((line) => !/^(考核|考试)?截止时间/.test(line))
      .filter((line) => !/^考试时间/.test(line))
      .filter((line) => !/^完成度/.test(line))
      .filter((line) => !/^搜索/.test(line))
      .filter((line) => line !== "已完成");

    const joined = compactText(lines.slice(0, 3).join(" "));
    return joined
      .replace(/^\d{1,2}:\d{2}\s+/, "")
      .replace(/^(作业|测试|测验|考试|试卷)\s+/, "$1 ")
      .replace(/\s*考核截止时间[:：].*$/, "")
      .replace(/\s*考试截止时间[:：].*$/, "")
      .replace(/\s*考试时间[:：].*$/, "")
      .slice(0, 160)
      .trim();
  }

  function isLikelyActivityText(text) {
    const compact = compactText(text);
    if (compact.length < 3 || compact.length > 220) return false;
    if (!hasAnyKeyword(compact, activityKeywords)) return false;
    if (
      /正确答案|本题得分|我的答案|题得分|搜索知识点|雨课堂复习导出|抓当前页|抓全部作业|抓全部项目|生成 PDF/.test(
        compact
      )
    ) {
      return false;
    }
    return true;
  }

  function getActivityTargets() {
    const cardTargets = Array.from(
      document.querySelectorAll(
        ".activity-box,.studentCard,.activity__wrap,.exam-card,.exam-item,.paper-card,.paper-item,.quiz-card,.quiz-item,[class*='exam'][class*='card'],[class*='exam'][class*='item'],[class*='paper'][class*='card'],[class*='paper'][class*='item']"
      )
    )
      .filter(isVisible)
      .map((card) => {
        const titleEl = card.querySelector("h1,h2,h3,h4") || card;
        const label = cleanActivityLabel(elementText(titleEl));
        const clickRoot =
          card.querySelector(".activity__wrap") ||
          card.querySelector(".content-box") ||
          findClickableRoot(titleEl);
        const rect = clickRoot.getBoundingClientRect();
        const sourceRect = titleEl.getBoundingClientRect();
        return {
          el: clickRoot,
          rawText: elementText(card),
          text: elementText(clickRoot),
          label,
          rect,
          sourceRect,
        };
      })
      .filter((item) => isLikelyActivityText(item.label))
      .filter((item) => isVisible(item.el));

    const selector = [
      ".activity-box",
      ".activity__wrap",
      ".studentCard",
      ".exam-card",
      ".exam-item",
      ".paper-card",
      ".paper-item",
      ".quiz-card",
      ".quiz-item",
      ".activity-info",
      ".activity-info h2",
      "a",
      "button",
      "[role='button']",
      "li",
      "p",
      "h1",
      "h2",
      "h3",
      "h4",
      "span",
      "label",
      "strong",
      "em",
      "div",
    ].join(",");

    const candidates = cardTargets.concat(Array.from(document.querySelectorAll(selector))
      .filter(isVisible)
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 8) return false;
        if (rect.height > Math.max(320, window.innerHeight * 0.45)) return false;
        return looksLikeLeafTextElement(el) || isLikelyActivityText(cleanActivityLabel(elementText(el)));
      })
      .map((el) => {
        const text = elementText(el);
        const leafLabel = cleanActivityLabel(text);
        const clickRoot = findClickableRoot(el);
        return {
          el: clickRoot,
          rawText: text,
          label: leafLabel,
          sourceRect: el.getBoundingClientRect(),
        };
      })
      .filter((item) => isLikelyActivityText(item.label || item.rawText))
      .filter((item) => isVisible(item.el))
      .map((item) => {
        const text = elementText(item.el);
        const rootLabel = cleanActivityLabel(text);
        const label = isLikelyActivityText(rootLabel) && rootLabel.length <= 180 ? rootLabel : item.label;
        const rect = item.el.getBoundingClientRect();
        return { ...item, text, label, rect };
      })
      .filter((item) => isLikelyActivityText(item.label)));

    const deduped = [];
    const seen = new Set();
    const rootRank = (item) => {
      const className = String(item.el.className || "");
      if (/activity__wrap/.test(className)) return 0;
      if (/content-box/.test(className)) return 1;
      if (/activity-box/.test(className)) return 2;
      if (/studentCard/.test(className)) return 3;
      return 4;
    };

    const sortedCandidates = candidates.sort((a, b) => {
      const aCard = rootRank(a);
      const bCard = rootRank(b);
      if (aCard !== bCard) return aCard - bCard;
      if (Math.abs(a.sourceRect.top - b.sourceRect.top) > 8) return a.sourceRect.top - b.sourceRect.top;
      return a.sourceRect.left - b.sourceRect.left;
    });

    for (const item of sortedCandidates) {
      const key = item.label;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(item);
    }

    return deduped.sort((a, b) => {
      if (Math.abs(a.rect.top - b.rect.top) > 8) return a.rect.top - b.rect.top;
      return a.rect.left - b.rect.left;
    });
  }

  function getStableActivitySnapshot() {
    const seen = new Set();
    return getActivityTargets()
      .map((item) => ({
        label: item.label,
        key: hashText(item.label),
      }))
      .filter((item) => {
        if (seen.has(item.key)) return false;
        seen.add(item.key);
        return true;
      });
  }

  function findActivityTargetBySnapshot(snapshot) {
    const targets = getActivityTargets();
    return (
      targets.find((item) => hashText(item.label) === snapshot.key) ||
      targets.find((item) => item.label === snapshot.label) ||
      targets.find((item) => item.label.includes(snapshot.label) || snapshot.label.includes(item.label))
    );
  }

  async function maybeOpenDetailPage() {
    const buttons = Array.from(document.querySelectorAll("a,button,[role='button'],div[class],span[class]"))
      .filter(isVisible)
      .map((el) => ({ el: findClickableRoot(el), text: compactText(elementText(el)) }))
      .filter((item) => item.text.length > 1 && item.text.length < 80)
      .filter((item) => hasAnyKeyword(item.text, positiveOpenKeywords))
      .filter((item) => !hasAnyKeyword(item.text, forbiddenActionKeywords));

    const button = buttons.find((item) => /查看|详情|结果|成绩|报告|解析|答案/.test(item.text)) || buttons[0];
    if (!button) return false;

    log(`进入详情：${button.text}`);
    clickElement(button.el);
    await waitForPageSettled();
    return true;
  }

  function findQuestionCountFromPage() {
    const allText = elementText(questionBody());
    const patterns = [
      /(\d{1,3})\s*\/\s*(\d{1,3})\s*题/g,
      /第\s*(\d{1,3})\s*题\s*[\/／]\s*共\s*(\d{1,3})\s*题/g,
      /第\s*(\d{1,3})\s*题\s*共\s*(\d{1,3})\s*题/g,
      /共\s*(\d{1,3})\s*题/g,
      /总题数[:：]?\s*(\d{1,3})/g,
    ];
    const counts = [];
    for (const pattern of patterns) {
      for (const match of allText.matchAll(pattern)) {
        const value = Number(match[2] || match[1] || 0);
        if (value > 0 && value <= 300) counts.push(value);
      }
    }
    return counts.length ? Math.max(...counts) : 0;
  }

  function questionNavRoots() {
    const roots = [];
    const doc = getQuestionDocument();
    const candidates = Array.from(doc.querySelectorAll("div,section,aside,main"))
      .filter(isVisible)
      .filter((el) => /\d{1,3}\s*\/\s*\d{1,3}\s*题/.test(elementText(el)));

    for (const el of candidates) {
      let current = el;
      for (let depth = 0; current && depth < 3; depth += 1) {
        if (current && isVisible(current)) roots.push(current);
        current = current.parentElement;
      }
    }

    if (!roots.length) roots.push(questionBody());
    return Array.from(new Set(roots));
  }

  function getQuestionButtons() {
    const maxCount = findQuestionCountFromPage();
    const roots = questionNavRoots();
    const candidates = [];

    for (const root of roots) {
      const controls = Array.from(
        root.querySelectorAll(
          ".subject-item.J_order,.question-index,.question-no,.question-number,.exam-question-no,[class*='question'][class*='item'],[class*='subject'][class*='item'],button,a,[role='button'],li,div[class],span[class]"
        )
      )
        .filter(isVisible)
        .map((el) => ({
          el,
          text: compactText(elementText(el)),
        }))
        .map((item) => {
          const match =
            item.text.match(/^(\d{1,3})$/) ||
            item.text.match(/^第\s*(\d{1,3})\s*题$/) ||
            item.text.match(/^题\s*(\d{1,3})$/);
          return match ? { ...item, matchedNo: Number(match[1]) } : null;
        })
        .filter(Boolean)
        .map((item) => ({
          ...item,
          no: item.matchedNo,
          rect: item.el.getBoundingClientRect(),
        }))
        .filter((item) => item.no > 0 && item.no <= 300)
        .filter((item) => !maxCount || item.no <= maxCount);
      candidates.push(...controls);
    }

    const deduped = [];
    const seen = new Set();
    for (const item of candidates) {
      const key = `${item.no}|${Math.round(item.rect.left / 8)}|${Math.round(item.rect.top / 8)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(item);
    }

    const byNumber = new Map();
    for (const item of deduped.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left)) {
      if (!byNumber.has(item.no)) byNumber.set(item.no, item);
    }

    return Array.from(byNumber.values()).sort((a, b) => a.no - b.no);
  }

  function findQuestionButton(no) {
    const doc = getQuestionDocument();
    const direct = Array.from(
      doc.querySelectorAll(
        ".subject-item.J_order,.question-index,.question-no,.question-number,.exam-question-no,[class*='question'][class*='item'],[class*='subject'][class*='item']"
      )
    ).find(
      (el) => {
        const text = compactText(elementText(el));
        return text === String(no) || text === `第${no}题` || text === `第 ${no} 题` || text === `题${no}`;
      }
    );
    return direct || getQuestionButtons().find((item) => item.no === no)?.el || null;
  }

  function findNextQuestionButton() {
    const doc = getQuestionDocument();
    const candidates = Array.from(doc.querySelectorAll("a,button,[role='button'],div[class],span[class]"))
      .filter(isVisible)
      .map((el) => ({ el: findClickableRoot(el), text: compactText(elementText(el)) }))
      .filter((item) => item.text.length > 0 && item.text.length < 80)
      .filter((item) => /^(下一题|下一道|下一页|下一个|Next|Next Question)$/i.test(item.text))
      .filter((item) => !hasAnyKeyword(item.text, forbiddenActionKeywords))
      .filter((item) => {
        const disabled = item.el.getAttribute?.("disabled") !== null ||
          item.el.getAttribute?.("aria-disabled") === "true" ||
          /\bdisabled\b|is-disabled/.test(String(item.el.className || ""));
        return !disabled;
      });
    return candidates[0]?.el || null;
  }

  async function revealVisibleAnswers() {
    const doc = getQuestionDocument();
    const candidates = Array.from(doc.querySelectorAll("a,button,[role='button'],div[class],span[class]"))
      .filter(isVisible)
      .map((el) => ({ el: findClickableRoot(el), text: compactText(elementText(el)) }))
      .filter((item) => item.text.length > 1 && item.text.length < 60)
      .filter((item) => /查看答案|查看解析|显示答案|展开解析|展开答案|展开>>|展开 »|展开/.test(item.text))
      .filter((item) => !hasAnyKeyword(item.text, forbiddenActionKeywords));

    for (const item of candidates.slice(0, 3)) {
      clickElement(item.el);
      await sleep(180);
    }
  }

  function scoreQuestionRoot(el, no) {
    const text = elementText(el);
    if (text.length < 40) return -Infinity;
    if (text.length > 20000) return -Infinity;

    let score = 0;
    if (/正确答案|参考答案|答案[:：]/.test(text)) score += 90;
    if (/本题得分|得分[:：]/.test(text)) score += 50;
    if (/单选题|多选题|判断题|填空题|简答题|问答题|阅读题|听力题/.test(text)) score += 40;
    if (no && new RegExp(`(^|\\n|\\s)${no}[.、．]\\s*`).test(text)) score += 35;
    if (/\bA\b[\s\S]{0,120}\bB\b/.test(text)) score += 20;
    if (/上一题|下一题|搜索知识点|完成度/.test(text)) score -= 45;

    const rect = el.getBoundingClientRect();
    const view = el.ownerDocument?.defaultView || window;
    const area = rect.width * rect.height;
    if (area > view.innerWidth * view.innerHeight * 0.88) score -= 40;
    score -= Math.min(50, text.length / 1000);
    return score;
  }

  function chooseQuestionRoot(no) {
    const selector = [
      "main",
      "article",
      "section",
      "[class*='question']",
      "[class*='problem']",
      "[class*='exam']",
      "[class*='paper']",
      "[class*='answer']",
      "[class*='content']",
      "div",
    ].join(",");

    const doc = getQuestionDocument();
    const candidates = Array.from(doc.querySelectorAll(selector)).filter(isVisible);
    const scored = candidates
      .map((el) => ({ el, score: scoreQuestionRoot(el, no), length: elementText(el).length }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.length - b.length);

    return scored[0]?.el || doc.querySelector("main") || questionBody();
  }

  function cleanupQuestionText(text) {
    const ignored = [
      /^展开[»>]*$/,
      /^\d+\s*\/\s*\d+\s*题$/,
      /^\d{1,3}$/,
      /^上一题$/,
      /^下一题$/,
      /^返回$/,
      /^已提交$/,
      /^不懂$/,
    ];

    const lines = normalizeText(text)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((line) => !ignored.some((pattern) => pattern.test(line)));

    const compacted = [];
    for (const line of lines) {
      if (compacted[compacted.length - 1] === line) continue;
      compacted.push(line);
    }
    return compacted.join("\n").trim();
  }

  function extractField(text, patterns) {
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match?.[1]) return compactText(match[1]);
    }
    return "";
  }

  function inferQuestionNo(text, fallbackNo = 0) {
    return (
      fallbackNo ||
      Number(
        text.match(new RegExp(`(?:^|\\n|\\s)(\\d{1,3})[.、．]\\s*(?:${questionTypePattern.source})`))?.[1] ||
          text.match(/第\s*(\d{1,3})\s*题/)?.[1] ||
          text.match(/题目\s*(\d{1,3})/)?.[1] ||
          0
      )
    );
  }

  function extractQuestionType(text) {
    return extractField(text, [
      new RegExp(`(?:^|\\n|\\s)\\d{1,3}[.、．]\\s*([^\\n]*(?:${questionTypePattern.source})[^\\n]*)`),
      new RegExp(`(${questionTypePattern.source})`),
    ]);
  }

  function looksHighlighted(el) {
    if (!el) return false;
    const className = String(el.className || "");
    if (/\bis-checked\b|\bchecked\b|\bselected\b|\bactive\b|\bcorrect\b|\bright\b/.test(className)) return true;
    if (el.getAttribute?.("aria-checked") === "true") return true;
    if (el.checked) return true;

    const style = (el.ownerDocument?.defaultView || window).getComputedStyle(el);
    const bg = style.backgroundColor;
    if (/rgb\(\s*3\s*,\s*67\s*,\s*154\s*\)|rgb\(\s*24\s*,\s*144\s*,\s*255\s*\)|rgb\(\s*64\s*,\s*158\s*,\s*255\s*\)/.test(bg)) {
      return true;
    }
    return false;
  }

  function optionLetterFromRoot(root) {
    const marker =
      root.querySelector?.(".radioInput,.checkboxInput,[class*='option'][class*='input'],[class*='choice'][class*='input']") ||
      root.querySelector?.("input[value]");
    const markerText = compactText(elementText(marker));
    const markerValue = compactText(marker?.value || marker?.getAttribute?.("value") || "");
    return (markerText.match(/^[A-Z]$/i)?.[0] || markerValue.match(/^[A-Z]$/i)?.[0] || "").toUpperCase();
  }

  function optionTextFromRoot(root) {
    const textEl =
      root.querySelector?.(".radioText,.checkboxText,[class*='option'][class*='text'],[class*='choice'][class*='text']") ||
      root;
    const letter = optionLetterFromRoot(root);
    const lines = normalizeText(elementText(textEl))
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((line) => line !== letter);
    return lines.join(" ");
  }

  function getOptionRoots(root) {
    const labels = Array.from(
      root.querySelectorAll("label.el-radio,label.el-checkbox,label[role='radio'],label[role='checkbox']")
    ).filter(isVisible);
    if (labels.length) return labels;

    return Array.from(root.querySelectorAll("li,[class*='option'],[class*='choice']"))
      .filter(isVisible)
      .filter((el) => optionLetterFromRoot(el) || /radio|checkbox|option|choice/i.test(String(el.className || "")));
  }

  function mapJudgementAnswer(item) {
    const value = compactText([item.letter, item.value, item.text].filter(Boolean).join(" ")).toLowerCase();
    if (/^(a|true|t|yes|正确|对)$/.test(value)) return "正确";
    if (/^(b|false|f|no|错误|错)$/.test(value)) return "错误";
    if (/\btrue\b|正确|对/.test(value)) return "正确";
    if (/\bfalse\b|错误|错/.test(value)) return "错误";
    return "";
  }

  function extractHighlightedAnswers(root, type = "") {
    const optionRoots = getOptionRoots(root);

    const rawHighlighted = optionRoots
      .filter((el) => looksHighlighted(el) || looksHighlighted(el.querySelector?.(".radioInput,.checkboxInput")) || looksHighlighted(el.querySelector?.("input")))
      .map((el) => {
        const letter = optionLetterFromRoot(el);
        const text = optionTextFromRoot(el);
        return {
          letter,
          text,
          value: compactText(el.querySelector?.("input")?.value || ""),
        };
      })
      .filter((item) => item.letter || item.text || item.value);

    const highlighted = [];
    const seen = new Set();
    for (const item of rawHighlighted) {
      const key = `${item.letter || item.value}|${item.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      highlighted.push(item);
    }

    if (highlighted.length) {
      const letters = highlighted.map((item) => item.letter || item.value).filter(Boolean);
      const details = highlighted
        .map((item) => [item.letter || item.value, item.text].filter(Boolean).join(". "))
        .filter(Boolean);
      if (/判断题/.test(type) && highlighted.length === 1) {
        const judgement = mapJudgementAnswer(highlighted[0]);
        if (judgement) return judgement;
      }
      return details.length ? details.join("；") : letters.join(", ");
    }

    const checkedIcons = Array.from(root.querySelectorAll(".radioInput,.checkboxInput"))
      .filter(isVisible)
      .filter(looksHighlighted)
      .map((el) => compactText(elementText(el)))
      .filter(Boolean);
    return checkedIcons.join(", ");
  }

  function questionFromRoot(root, fallbackNo = 0) {
    const text = cleanupQuestionText(elementText(root));
    if (!text || text.length < 20) return null;

    const inferredNo = inferQuestionNo(text, fallbackNo);
    const type = extractQuestionType(text);
    const textAnswer = extractField(text, [/正确答案[:：]\s*([^\n]+)/, /参考答案[:：]\s*([^\n]+)/, /答案[:：]\s*([^\n]+)/]);
    const highlightedAnswer = extractHighlightedAnswers(root, type);
    return {
      no: inferredNo || fallbackNo || 0,
      type,
      score: extractField(text, [/本题得分[:：]\s*([^\n]+)/, /得分[:：]\s*([^\n]+)/, /\((\d+(?:\.\d+)?)\s*分\)/]),
      answer: textAnswer || highlightedAnswer,
      userAnswer: extractField(text, [/我的答案[:：]\s*([^\n]+)/, /你的答案[:：]\s*([^\n]+)/]),
      text,
      images: extractImages(root),
      url: questionLocationHref(),
      capturedAt: new Date().toLocaleString(),
      fingerprint: hashText(`${inferredNo || fallbackNo}|${text}`),
    };
  }

  function extractImages(root) {
    return Array.from(root.querySelectorAll("img"))
      .filter(isVisible)
      .map((img) => ({
        src: img.currentSrc || img.src,
        alt: img.alt || "",
      }))
      .filter((img) => img.src)
      .slice(0, 12);
  }

  function extractCurrentQuestion(no = 0) {
    const root = chooseQuestionRoot(no);
    return questionFromRoot(root, no);
  }

  function extractCurrentQuestionFromIframe(no = 0) {
    const doc = getQuestionDocument();
    if (doc === document) return null;

    return questionFromRoot(doc.body, no);
  }

  function getExpandedQuestionRoots() {
    const doc = getQuestionDocument();
    const selectorGroups = [
      ".exam-main--content > .subject-item",
      ".question-list > .subject-item,.paper-main .subject-item,.exam-content .subject-item",
      ".question-item,.question-card,.problem-item,[class*='question'][class*='item'],[class*='problem'][class*='item']",
      ".subject-item,[class*='subject'][class*='item']",
    ];

    let roots = [];
    for (const selectors of selectorGroups) {
      roots = Array.from(doc.querySelectorAll(selectors))
        .filter(isVisible)
        .filter((el) => {
          const text = elementText(el);
          if (text.length < 20 || text.length > 8000) return false;
          return Boolean(inferQuestionNo(text) || text.match(questionTypePattern));
        })
        .map((el, index) => ({ el, index, text: elementText(el), rect: el.getBoundingClientRect() }))
        .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
      if (roots.length > 1) break;
    }

    const deduped = [];
    const seen = new Set();
    for (const item of roots) {
      const key = hashText(item.text);
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(item.el);
    }
    return deduped;
  }

  function extractExpandedQuestions() {
    return getExpandedQuestionRoots()
      .map((root, index) => questionFromRoot(root, index + 1))
      .filter(Boolean);
  }

  function detectActivityTitle() {
    const qText = elementText(questionBody());
    const exerciseTitle = qText.match(
      /(?:^|\n)([^\n]*(?:Unit|Assignment|Homework|Quiz|Test|Exam|Paper|作业|测试|测验|考试|试卷|习题)[^\n]*)\n(?:考核|考试)?截止时间/
    )?.[1];
    if (exerciseTitle && isLikelyActivityText(exerciseTitle)) return cleanActivityLabel(exerciseTitle);

    const activeCandidates = Array.from(
      document.querySelectorAll(
        "[class*='active'],[class*='selected'],[aria-selected='true'],h1,h2,h3,[class*='title'],[class*='name']"
      )
    )
      .filter(isVisible)
      .map((el) => cleanActivityLabel(elementText(el)))
      .filter(isLikelyActivityText)
      .sort((a, b) => a.length - b.length);

    if (activeCandidates[0]) return activeCandidates[0];

    const visibleTexts = Array.from(document.querySelectorAll("h1,h2,h3,header,main div,section div"))
      .filter(isVisible)
      .map((el) => cleanActivityLabel(elementText(el)))
      .filter(isLikelyActivityText)
      .sort((a, b) => a.length - b.length);

    return visibleTexts[0] || document.title || "雨课堂作业/考试";
  }

  function mergeActivity(activity) {
    if (!activity.questions.length) return false;

    const key = hashText(`${activity.title}|${activity.url.split("?")[0]}`);
    activity.key = key;

    let existing =
      state.activities.find((item) => item.key === key) ||
      state.activities.find((item) => item.title === activity.title);

    if (!existing) {
      existing = {
        key,
        title: activity.title,
        url: activity.url,
        collectedAt: activity.collectedAt,
        questions: [],
      };
      state.activities.push(existing);
    }

    const mergeQuestionFields = (target, source) => {
      for (const field of ["type", "score", "answer", "userAnswer", "url", "capturedAt"]) {
        if (source[field] && (!target[field] || String(source[field]).length > String(target[field]).length)) {
          target[field] = source[field];
        }
      }
      if (source.text && (!target.text || source.text.length > target.text.length)) target.text = source.text;
      if (Array.isArray(source.images) && source.images.length) {
        const seenImages = new Set((target.images || []).map((img) => img.src));
        target.images = target.images || [];
        for (const image of source.images) {
          if (!seenImages.has(image.src)) {
            target.images.push(image);
            seenImages.add(image.src);
          }
        }
      }
      target.fingerprint = target.fingerprint || source.fingerprint;
    };

    const sameQuestion = (left, right) => {
      if (left.fingerprint && right.fingerprint && left.fingerprint === right.fingerprint) return true;
      if (left.no && right.no && left.no === right.no) {
        const leftText = compactText(left.text).slice(0, 180);
        const rightText = compactText(right.text).slice(0, 180);
        return Boolean(leftText && rightText && (leftText === rightText || leftText.includes(rightText) || rightText.includes(leftText)));
      }
      return false;
    };

    for (const question of activity.questions) {
      const matched = existing.questions.find((item) => sameQuestion(item, question));
      if (matched) {
        mergeQuestionFields(matched, question);
      } else {
        existing.questions.push(question);
      }
    }

    existing.questions.sort((a, b) => {
      if (a.no && b.no && a.no !== b.no) return a.no - b.no;
      return a.capturedAt.localeCompare(b.capturedAt);
    });
    existing.collectedAt = new Date().toLocaleString();
    saveState();
    return true;
  }

  function refreshCurrentExpandedActivity() {
    const questions = extractExpandedQuestions();
    if (questions.length <= 1) return 0;

    const activity = {
      title: detectActivityTitle(),
      url: location.href,
      collectedAt: new Date().toLocaleString(),
      questions,
    };
    mergeActivity(activity);
    return questions.length;
  }

  async function collectByNextNavigation(activity) {
    const maxCount = findQuestionCountFromPage();
    const maxSteps = Math.min(maxCount || 30, 300);
    const seen = new Set(activity.questions.map((question) => question.fingerprint));
    const seenText = new Set(activity.questions.map((question) => hashText(question.text)));

    for (let step = 0; step < maxSteps; step += 1) {
      await revealVisibleAnswers();
      const question = extractCurrentQuestionFromIframe(step + 1) || extractCurrentQuestion(step + 1);
      const textKey = question ? hashText(question.text) : "";
      if (question && !seen.has(question.fingerprint) && !seenText.has(textKey)) {
        activity.questions.push(question);
        seen.add(question.fingerprint);
        seenText.add(textKey);
        log(`当前项目：${activity.title}，顺序抓取 ${activity.questions.length}${maxCount ? `/${maxCount}` : ""} 题`);
      }

      if (maxCount && activity.questions.length >= maxCount) break;

      const nextButton = findNextQuestionButton();
      if (!nextButton) break;
      const before = question?.fingerprint || hashText(elementText(questionBody()));
      clickElement(nextButton);
      await waitForPageSettled(Math.max(getDelay(), 900));
      const nextQuestion = extractCurrentQuestionFromIframe(step + 2) || extractCurrentQuestion(step + 2);
      const after = nextQuestion?.fingerprint || hashText(cleanupQuestionText(elementText(chooseQuestionRoot(step + 2))));
      if (after === before) break;
    }
  }

  async function collectCurrentActivity() {
    log("正在抓取当前作业/测试/考试...");
    await revealVisibleAnswers();

    const title = detectActivityTitle();
    const activity = {
      title,
      url: location.href,
      collectedAt: new Date().toLocaleString(),
      questions: [],
    };

    const expandedQuestions = extractExpandedQuestions();
    if (expandedQuestions.length > 1) {
      activity.questions.push(...expandedQuestions);
      log(`发现已展开的试卷/结果页，直接抓取 ${expandedQuestions.length} 题。`);
    }

    const buttons = getQuestionButtons();
    if (!activity.questions.length && buttons.length > 1) {
      log(`发现 ${buttons.length} 个题号，开始逐题抓取...`);
      for (const item of buttons) {
        const button = findQuestionButton(item.no);
        if (button) {
          clickElement(button);
          await waitForPageSettled(Math.max(getDelay(), 900));
          await revealVisibleAnswers();
        }
        const question = extractCurrentQuestionFromIframe(item.no) || extractCurrentQuestion(item.no);
        if (question) activity.questions.push(question);
        log(`当前项目：${title}，已抓第 ${item.no} 题`);
      }
    } else if (!activity.questions.length) {
      const question = extractCurrentQuestionFromIframe() || extractCurrentQuestion();
      if (question) activity.questions.push(question);
      const nextButton = findNextQuestionButton();
      if (nextButton) {
        log("未发现题号列表，尝试按“下一题”顺序抓取...");
        await collectByNextNavigation(activity);
      }
    }

    const unique = [];
    const seen = new Set();
    for (const question of activity.questions) {
      if (seen.has(question.fingerprint)) continue;
      seen.add(question.fingerprint);
      unique.push(question);
    }
    activity.questions = unique;

    if (!activity.questions.length) {
      log("没有识别到题目。请先打开某个作业/测试/考试详情页，再点“抓当前页”。");
      return;
    }

    mergeActivity(activity);
    log(`完成：${activity.title}，抓到 ${activity.questions.length} 题。`);
  }

  async function crawlAllActivities() {
    const ok = window.confirm(
      "将自动点击页面中识别到的作业/测试/考试项目，并读取当前账号可见题目与答案。\n\n请确认：\n1. 只用于个人复习；\n2. 当前页面已经登录；\n3. 不会点击提交、交卷、重做、开始考试等按钮。\n\n继续吗？"
    );
    if (!ok) return;

    const snapshots = getStableActivitySnapshot();
    if (!snapshots.length) {
      log("没有在当前页面找到作业/测试/考试入口。请进入课程目录或作业/考试列表页后再试。");
      return;
    }

    log(`发现 ${snapshots.length} 个疑似作业/测试/考试入口。`);
    for (let index = 0; index < snapshots.length; index += 1) {
      const snapshot = snapshots[index];
      const target = findActivityTargetBySnapshot(snapshot);
      if (!target?.el) {
        log(`跳过：未找到 ${snapshot.label}`);
        continue;
      }

      log(`打开 ${index + 1}/${snapshots.length}：${snapshot.label}`);
      clickElement(target.el);
      await waitForPageSettled();
      await maybeOpenDetailPage();
      await revealVisibleAnswers();
      await collectCurrentActivity();
    }

    log(`全部完成：${state.activities.length} 个项目 / ${countQuestions()} 题。`);
  }

  function buildPrintableHtml({ autoPrint = false } = {}) {
    reloadState();
    const generatedAt = new Date().toLocaleString();
    const title = `雨课堂作业考试复习汇总 - ${generatedAt}`;
    const questionCount = countQuestions();
    const answerCount = countAnswers();

    const toc = state.activities
      .map(
        (activity, index) =>
          `<li><a href="#activity-${index + 1}">${escapeHtml(activity.title)}</a> <span>${activity.questions.length} 题</span></li>`
      )
      .join("");

    const activities = state.activities
      .map((activity, activityIndex) => {
        const questions = activity.questions
          .map((question, questionIndex) => {
            const meta = [
              question.type ? `题型：${question.type}` : "",
              question.score ? `得分：${question.score}` : "",
              question.answer ? `答案：${question.answer}` : "",
              question.userAnswer ? `我的答案：${question.userAnswer}` : "",
            ]
              .filter(Boolean)
              .map((item) => `<span>${escapeHtml(item)}</span>`)
              .join("");

            const images = (question.images || [])
              .map(
                (img) =>
                  `<figure><img src="${escapeHtml(img.src)}" alt="${escapeHtml(img.alt)}"><figcaption>${escapeHtml(
                    img.alt || "题目图片"
                  )}</figcaption></figure>`
              )
              .join("");

            return `
              <section class="question">
                <h3>${question.no || questionIndex + 1}. ${escapeHtml(question.type || "题目")}</h3>
                ${meta ? `<div class="q-meta">${meta}</div>` : ""}
                <pre>${escapeHtml(question.text)}</pre>
                ${images}
              </section>
            `;
          })
          .join("");

        return `
          <section class="activity" id="activity-${activityIndex + 1}">
            <h2>${activityIndex + 1}. ${escapeHtml(activity.title)}</h2>
            <div class="activity-meta">
              <span>来源：${escapeHtml(activity.url)}</span>
              <span>抓取时间：${escapeHtml(activity.collectedAt || generatedAt)}</span>
              <span>题目数：${activity.questions.length}</span>
            </div>
            ${questions}
          </section>
        `;
      })
      .join("");

    return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title)}</title>
  <style>
    @page {
      size: A4;
      margin: 14mm 12mm;
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      color: #17202a;
      background: #ffffff;
      font: 14px/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
    }
    .page {
      max-width: 980px;
      margin: 0 auto;
      padding: 28px;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 26px;
      line-height: 1.3;
    }
    h2 {
      margin: 30px 0 8px;
      padding-bottom: 8px;
      border-bottom: 2px solid #234b7c;
      font-size: 21px;
      page-break-after: avoid;
    }
    h3 {
      margin: 18px 0 8px;
      color: #1f3f66;
      font-size: 16px;
      page-break-after: avoid;
    }
    .summary {
      margin: 0 0 18px;
      color: #4e5d6c;
    }
    .toc {
      padding: 14px 18px;
      border: 1px solid #d8e2ef;
      border-radius: 8px;
      background: #f7f9fc;
    }
    .toc ol {
      margin: 8px 0 0;
      padding-left: 22px;
    }
    .toc li {
      margin: 3px 0;
    }
    .toc span {
      color: #6a7788;
      margin-left: 8px;
    }
    .activity {
      page-break-before: auto;
    }
    .activity + .activity {
      page-break-before: always;
    }
    .activity-meta,
    .q-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin: 6px 0 10px;
      color: #536274;
      font-size: 12px;
    }
    .activity-meta span,
    .q-meta span {
      padding: 2px 7px;
      border: 1px solid #dce4ee;
      border-radius: 999px;
      background: #f8fafc;
    }
    .question {
      margin: 14px 0 18px;
      padding: 12px 14px;
      border: 1px solid #dde6f0;
      border-radius: 8px;
      page-break-inside: avoid;
    }
    pre {
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
      font: inherit;
    }
    figure {
      margin: 10px 0 0;
    }
    img {
      max-width: 100%;
      height: auto;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
    }
    figcaption {
      color: #6a7788;
      font-size: 12px;
      text-align: center;
    }
    .screen-actions {
      position: sticky;
      top: 0;
      display: flex;
      gap: 8px;
      padding: 12px 0;
      background: rgba(255, 255, 255, 0.96);
      border-bottom: 1px solid #e7edf5;
    }
    .screen-actions button {
      min-height: 34px;
      border: 1px solid #1f5fa8;
      border-radius: 6px;
      color: #ffffff;
      background: #1f5fa8;
      padding: 0 12px;
      cursor: pointer;
      font: inherit;
    }
    @media print {
      .page {
        max-width: none;
        padding: 0;
      }
      .screen-actions {
        display: none;
      }
      a {
        color: inherit;
        text-decoration: none;
      }
    }
  </style>
</head>
<body>
  <main class="page">
    <div class="screen-actions">
      <button type="button" onclick="window.print()">保存为 PDF</button>
      <button type="button" onclick="window.close()">关闭</button>
    </div>
    <h1>雨课堂作业考试复习汇总</h1>
    <p class="summary">生成时间：${escapeHtml(generatedAt)}；脚本版本：${escapeHtml(SCRIPT_VERSION)}；共 ${state.activities.length} 个项目，${questionCount} 题，${answerCount} 个答案。</p>
    <section class="toc">
      <strong>目录</strong>
      <ol>${toc}</ol>
    </section>
    ${activities || "<p>尚未收集到题目。</p>"}
  </main>
  ${autoPrint ? "<script>window.addEventListener('load', () => setTimeout(() => window.print(), 400));</script>" : ""}
</body>
</html>`;
  }

  function printPdf() {
    refreshBeforeExport();
    if (!state.activities.length) {
      log("还没有内容。先点“抓当前页”或“抓全部项目”。");
      return;
    }
    const win = window.open("", "_blank", "noopener,noreferrer");
    if (!win) {
      log("弹窗被浏览器拦截了，请允许弹窗后重试。");
      return;
    }
    win.document.open();
    win.document.write(buildPrintableHtml({ autoPrint: true }));
    win.document.close();
    log("已打开打印页，请在打印窗口选择“保存为 PDF”。");
  }

  function getExportFilename() {
    return `雨课堂作业考试复习汇总-${formatLocalTimestampForFilename()}.html`;
  }

  function buildHtmlBlob() {
    const html = buildPrintableHtml();
    return new Blob([html], { type: "text/html;charset=utf-8" });
  }

  function rememberPreviewUrl(blob, filename) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (previewUrlTimer) clearTimeout(previewUrlTimer);
    previewUrl = URL.createObjectURL(blob);
    previewUrlTimer = window.setTimeout(() => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = "";
      previewUrlTimer = 0;
      showOutput("");
    }, 10 * 60 * 1000);
    showOutput(`已生成：${escapeHtml(filename)}<br><a href="${previewUrl}" target="_blank" rel="noopener noreferrer">打开 HTML 预览</a>`);
    return previewUrl;
  }

  function triggerNativeDownload(url, filename) {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    link.style.position = "fixed";
    link.style.left = "-9999px";
    link.style.top = "0";
    document.body.appendChild(link);
    try {
      link.click();
    } finally {
      link.remove();
    }
  }

  function downloadHtml() {
    refreshBeforeExport();
    if (!state.activities.length) {
      log("还没有内容。先点“抓当前页”或“抓全部项目”。");
      return;
    }
    const filename = getExportFilename();
    const blob = buildHtmlBlob();
    const url = rememberPreviewUrl(blob, filename);

    try {
      triggerNativeDownload(url, filename);
      log(`已触发 HTML 下载：${filename}。本次导出包含 ${countAnswers()}/${countQuestions()} 个答案。若没有提示，请查看 Edge 下载记录或点击上方预览链接。`);
    } catch (error) {
      const win = window.open(url, "_blank", "noopener,noreferrer");
      if (win) {
        log("下载被拦截，已改为打开 HTML 新标签。可在新标签另存或打印为 PDF。");
      } else {
        log(`下载失败：${error?.message || error}`);
      }
    }
  }

  function openHtmlPreview() {
    refreshBeforeExport();
    if (!state.activities.length) {
      log("还没有内容。先点“抓当前页”或“抓全部项目”。");
      return;
    }
    const filename = getExportFilename();
    const blob = buildHtmlBlob();
    const url = rememberPreviewUrl(blob, filename);
    const win = window.open(url, "_blank", "noopener,noreferrer");
    if (win) {
      log("已打开 HTML 预览页。");
    } else {
      log("预览页被浏览器拦截了，请点击上方“打开 HTML 预览”链接。");
    }
  }

  function buildMarkdown() {
    reloadState();
    const lines = [
      "# 雨课堂作业考试复习汇总",
      "",
      `生成时间：${new Date().toLocaleString()}`,
      `项目数：${state.activities.length}`,
      `题目数：${countQuestions()}`,
      "",
    ];

    state.activities.forEach((activity, activityIndex) => {
      lines.push(`## ${activityIndex + 1}. ${activity.title}`, "");
      lines.push(`来源：${activity.url}`, "");

      activity.questions.forEach((question, questionIndex) => {
        lines.push(`### ${question.no || questionIndex + 1}. ${question.type || "题目"}`, "");
        if (question.score) lines.push(`- 得分：${question.score}`);
        if (question.answer) lines.push(`- 答案：${question.answer}`);
        if (question.userAnswer) lines.push(`- 我的答案：${question.userAnswer}`);
        if (question.score || question.answer || question.userAnswer) lines.push("");
        lines.push("```text", question.text, "```", "");
      });
    });

    return lines.join("\n");
  }

  async function copyMarkdown() {
    refreshBeforeExport();
    if (!state.activities.length) {
      log("还没有内容。先点“抓当前页”或“抓全部项目”。");
      return;
    }

    const markdown = buildMarkdown();
    try {
      await navigator.clipboard.writeText(markdown);
      log("已复制 Markdown 到剪贴板。");
    } catch {
      const area = document.createElement("textarea");
      area.value = markdown;
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
      log("已复制 Markdown 到剪贴板。");
    }
  }

  function clearState() {
    const ok = window.confirm("确定清空已经收集的内容吗？");
    if (!ok) return;
    state.activities = [];
    saveState();
    log("已清空。");
  }

  function debugTargets() {
    const targets = getActivityTargets();
    const lines = targets.slice(0, 30).map((item, index) => {
      const rect = item.rect || item.sourceRect;
      return `${index + 1}. ${item.label} @ ${Math.round(rect.left)},${Math.round(rect.top)}`;
    });
    console.table(targets.map((item) => ({
      label: item.label,
      rootText: compactText(item.text).slice(0, 120),
      x: Math.round(item.rect.left),
      y: Math.round(item.rect.top),
      w: Math.round(item.rect.width),
      h: Math.round(item.rect.height),
    })));
    log(lines.length ? `识别到 ${targets.length} 个入口：\n${lines.join("\n")}` : "没有识别到作业/测试/考试入口。");
  }

  function ensurePanelSoon() {
    if (document.body) {
      removeNestedPanels();
      injectPanel();
    }
  }

  function hookHistoryNavigation() {
    for (const method of ["pushState", "replaceState"]) {
      const original = history[method];
      if (original.__yktReviewHooked) continue;

      const wrapped = function (...args) {
        const result = original.apply(this, args);
        setTimeout(ensurePanelSoon, 50);
        setTimeout(ensurePanelSoon, 800);
        return result;
      };
      wrapped.__yktReviewHooked = true;
      history[method] = wrapped;
    }

    window.addEventListener("popstate", () => {
      setTimeout(ensurePanelSoon, 50);
      setTimeout(ensurePanelSoon, 800);
    });
    window.addEventListener("hashchange", () => {
      setTimeout(ensurePanelSoon, 50);
      setTimeout(ensurePanelSoon, 800);
    });
  }

  function startPanelGuard() {
    hookHistoryNavigation();

    const ready = () => {
      ensurePanelSoon();
      setTimeout(ensurePanelSoon, 500);
      setTimeout(ensurePanelSoon, 1500);
      setTimeout(ensurePanelSoon, 3500);
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", ready, { once: true });
    } else {
      ready();
    }
    window.addEventListener("load", ready, { once: true });
    document.addEventListener("visibilitychange", ensurePanelSoon);

    const observer = new MutationObserver(() => {
      if (!document.getElementById(PANEL_ID)) ensurePanelSoon();
    });

    const observeRoot = () => {
      if (document.documentElement) {
        observer.observe(document.documentElement, { childList: true, subtree: true });
      } else {
        setTimeout(observeRoot, 100);
      }
    };
    observeRoot();

    const startedAt = Date.now();
    const timer = setInterval(() => {
      ensurePanelSoon();
      if (Date.now() - startedAt > 30000) {
        clearInterval(timer);
        setInterval(ensurePanelSoon, 5000);
      }
    }, 1000);
  }

  startPanelGuard();
})();
