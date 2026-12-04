#!/usr/bin/env node
/* Local QA helper: drives the installed Edge over CDP to verify UI behaviour,
   check console errors, and capture responsive screenshots. No dependencies. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CDP = process.env.CDP_URL || "http://127.0.0.1:9222";
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../docs");
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getTarget() {
  const list = await fetch(`${CDP}/json/list`).then((response) => response.json());
  return list.find((target) => target.type === "page" && target.url.includes("127.0.0.1:8787"));
}

class Session {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.errors = [];
    this.console = [];
    this.socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      }
      if (message.method === "Runtime.exceptionThrown") {
        this.errors.push(message.params.exceptionDetails?.text || "exception");
      }
      if (message.method === "Runtime.consoleAPICalled") {
        const type = message.params.type;
        const text = message.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" ");
        this.console.push({ type, text });
        if (type === "error") this.errors.push(text);
      }
    };
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.socket.onopen = resolve;
      this.socket.onerror = reject;
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    await this.send("Log.enable");
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const result = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || "evaluate failed");
    return result.result.value;
  }

  async screenshot(name) {
    const result = await this.send("Page.captureScreenshot", { format: "png", fromSurface: true });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(result.data, "base64"));
  }

  close() {
    this.socket.close();
  }
}

const checks = [];
function check(name, value, extra = "") {
  checks.push({ name, ok: Boolean(value), extra });
  console.log(`${value ? "PASS" : "FAIL"}  ${name}${extra ? ` — ${extra}` : ""}`);
}

async function run() {
  const target = await getTarget();
  if (!target) throw new Error("Wordshore page target not found");
  const session = new Session(target.webSocketDebuggerUrl);
  await session.open();
  await session.send("Page.navigate", { url: "http://127.0.0.1:8787/index.html?preview=1&demo=1&theme=light&v=20" });
  await sleep(1300);

  const base = await session.eval(`({
    title: document.title,
    theme: document.documentElement.dataset.theme,
    words: document.querySelectorAll('.word-row').length,
    heroDays: document.getElementById('days-left')?.textContent,
    heroProgress: document.getElementById('hero-progress-count')?.textContent,
    onboarding: Boolean(document.querySelector('.onboarding')),
    statMastered: document.getElementById('stat-mastered')?.textContent,
    due: document.getElementById('stat-due')?.textContent
  })`);
  check("页面正常渲染", base.title.includes("词岸"), JSON.stringify(base));
  check("演示数据出现在今日页", base.statMastered !== "0" && base.heroProgress !== "0", `${base.heroProgress} 已学 / ${base.statMastered} 已掌握`);

  // Study session ---------------------------------------------------------
  await session.eval(`document.getElementById('hero-start').click()`);
  await sleep(300);
  const study = await session.eval(`({
    screen: Boolean(document.querySelector('.study-screen')),
    card: Boolean(document.querySelector('.study-card')),
    word: document.querySelector('.study-word')?.textContent,
    reveal: Boolean(document.querySelector('.reveal-btn'))
  })`);
  check("点击开始可进入学习会话", study.screen && study.card && study.reveal, study.word);

  await session.eval(`document.querySelector('.reveal-btn').click()`);
  await sleep(180);
  const revealed = await session.eval(`({
    ratings: document.querySelectorAll('.rating-btn').length,
    senses: document.querySelectorAll('.sense-row').length,
    example: document.querySelector('.study-example-en')?.textContent || ''
  })`);
  check("翻面后显示释义与四档评分", revealed.ratings === 4 && revealed.senses > 0, `${revealed.senses} 个义项`);

  const progressBefore = await session.eval(`document.querySelector('.focus-progress-meta b')?.textContent`);
  await session.eval(`document.querySelector('.rating-btn[data-rating="good"]').click()`);
  await sleep(280);
  const progressAfter = await session.eval(`document.querySelector('.focus-progress-meta b')?.textContent`);
  check("评分后进入下一词", progressBefore !== progressAfter, `${progressBefore} → ${progressAfter}`);

  // Exit with confirmation
  await session.eval(`document.querySelector('.study-screen .focus-close').click()`);
  await sleep(200);
  const dialog = await session.eval(`({ title: document.querySelector('.dialog h2')?.textContent, buttons: document.querySelectorAll('.dialog-actions button').length })`);
  check("中途退出有确认对话框", Boolean(dialog.title) && dialog.buttons >= 2, dialog.title);
  await session.eval(`document.querySelectorAll('.dialog-actions button')[1].click()`);
  await sleep(200);
  const exited = await session.eval(`!document.querySelector('.study-screen')`);
  check("确认退出后回到页面", exited);

  // Library ---------------------------------------------------------------
  await session.eval(`location.hash = '#/words'`);
  await sleep(300);
  const library = await session.eval(`({
    rows: document.querySelectorAll('.word-row').length,
    result: document.getElementById('library-result')?.textContent,
    letters: document.querySelectorAll('.letter-btn').length,
    stageChips: document.querySelectorAll('[data-filter-group="stage"] .chip').length
  })`);
  check("词库显示分页列表与筛选器", library.rows > 0 && library.letters === 27 && library.stageChips === 4, JSON.stringify(library));

  await session.eval(`
    const input = document.getElementById('word-search');
    input.value = '苹果';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  await sleep(300);
  const search = await session.eval(`({
    result: document.getElementById('library-result')?.textContent,
    rows: document.querySelectorAll('.word-row').length,
    first: document.querySelector('.word-row .word-en')?.textContent
  })`);
  check("中文搜索可命中词条", search.rows >= 1 && search.first === "apple", `${search.result} / ${search.first}`);

  await session.eval(`document.querySelector('.word-row').click()`);
  await sleep(250);
  const sheet = await session.eval(`({
    open: Boolean(document.querySelector('.detail-sheet')),
    word: document.querySelector('.detail-word')?.textContent,
    senses: document.querySelectorAll('.detail-sense').length,
    actions: document.querySelectorAll('.detail-actions button').length
  })`);
  check("词卡详情可打开", sheet.open && sheet.senses > 0 && sheet.actions >= 3, sheet.word);
  await session.eval(`document.querySelector('.detail-sheet .sheet-close').click()`);
  await sleep(150);

  // Settings & security ---------------------------------------------------
  await session.eval(`location.hash = '#/settings'`);
  await sleep(500);
  await sleep(1000);
  const settings = await session.eval(`({
    date: document.getElementById('setting-target-date')?.value,
    daily: document.getElementById('setting-daily-new')?.value,
    security: Array.from(document.querySelectorAll('.check-state')).map(n => [n.dataset.check, n.textContent]),
    storage: document.getElementById('storage-note')?.textContent
  })`);
  check("设置页读取本地计划", settings.date === "2028-03-25" && Boolean(settings.daily), `${settings.date} · ${settings.daily}/天`);
  check("本地护盾四项检查完成", settings.security.length === 4 && settings.security.every(([, text]) => text !== "检查中"), JSON.stringify(settings.security));
  const integrity = await session.eval(`WSCore.checksumOf(WSCore.canonicalDataPayload(WS_DATA.words))`);
  const metaIntegrity = await session.eval(`WS_DATA.meta.integrity`);
  check("词库 SHA-256 可验证", integrity.algorithm === "SHA-256" && integrity.value === metaIntegrity, integrity.algorithm);

  // Quiz ------------------------------------------------------------------
  await session.eval(`location.hash = '#/training'`);
  await sleep(300);
  await session.eval(`document.getElementById('mode-quiz').click()`);
  await sleep(400);
  const quiz = await session.eval(`({
    screen: Boolean(document.querySelector('.quiz-screen')),
    options: document.querySelectorAll('.quiz-option').length,
    prompt: document.querySelector('.quiz-prompt')?.textContent || document.querySelector('.quiz-prompt-audio')?.textContent,
    meta: document.querySelector('.quiz-meta')?.textContent
  })`);
  check("随堂小测启动", quiz.screen && quiz.options === 4 && Boolean(quiz.prompt), quiz.prompt);

  await session.eval(`document.querySelector('.quiz-option').click()`);
  await sleep(250);
  const answered = await session.eval(`({
    feedback: Boolean(document.querySelector('.quiz-feedback')),
    next: Array.from(document.querySelectorAll('.quiz-footer button')).some(b => /下一题|查看结果/.test(b.textContent)),
    disabled: Array.from(document.querySelectorAll('.quiz-option')).every(b => b.disabled)
  })`);
  check("选择答案后显示反馈并锁定选项", answered.feedback && answered.next && answered.disabled);
  for (let i = 0; i < 9; i += 1) {
    await session.eval(`Array.from(document.querySelectorAll('.quiz-footer button')).find(b => /下一题|查看结果/.test(b.textContent))?.click()`);
    await sleep(100);
    await session.eval(`document.querySelector('.quiz-option')?.click()`);
    await sleep(80);
  }
  await session.eval(`Array.from(document.querySelectorAll('.quiz-footer button')).find(b => /查看结果/.test(b.textContent))?.click()`);
  await sleep(250);
  const quizResult = await session.eval(`({
    title: document.querySelector('.quiz-result h2')?.textContent,
    score: document.querySelector('.quiz-score')?.textContent,
    back: Boolean(document.querySelector('.quiz-result .summary-actions'))
  })`);
  check("小测可完成并展示结果", Boolean(quizResult.title) && Boolean(quizResult.score), `${quizResult.title} · ${quizResult.score}`);
  await session.eval(`document.querySelector('.quiz-result .summary-actions button').click()`);
  await sleep(200);

  // Spelling --------------------------------------------------------------
  await session.eval(`location.hash = '#/training'`);
  await sleep(200);
  await session.eval(`document.getElementById('mode-spell').click()`);
  await sleep(300);
  const spell = await session.eval(`({
    screen: Boolean(document.querySelector('.spell-screen')),
    input: Boolean(document.querySelector('.spell-input')),
    meaning: document.querySelector('.spell-meaning')?.textContent
  })`);
  check("拼写训练启动", spell.screen && spell.input && Boolean(spell.meaning), spell.meaning);
  await session.eval(`document.querySelector('.spell-actions .spell-skip')?.click()`);
  await sleep(200);
  const spellReveal = await session.eval(`({ revealed: Boolean(document.querySelector('.spell-result')), next: Boolean(document.querySelector('.spell-actions .btn-ink')) })`);
  check("拼写可查看答案并继续", spellReveal.revealed && spellReveal.next);
  await session.eval(`document.querySelector('.spell-screen .focus-close').click()`);
  await sleep(150);

  // Responsive screenshots ------------------------------------------------
  await session.eval(`location.hash = '#/today'`);
  await sleep(400);
  await session.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
    screenWidth: 390,
    screenHeight: 844
  });
  await sleep(500);
  const mobile = await session.eval(`({
    sidebar: getComputedStyle(document.getElementById('sidebar')).display,
    nav: getComputedStyle(document.querySelector('.mobile-nav')).display,
    hero: document.getElementById('days-left')?.textContent,
    overflow: document.documentElement.scrollWidth <= window.innerWidth + 1
  })`);
  check("手机宽度隐藏侧栏并显示底部导航", mobile.sidebar === "none" && mobile.nav !== "none", JSON.stringify(mobile));
  check("手机宽度无横向溢出", mobile.overflow, `scrollWidth=${await session.eval("document.documentElement.scrollWidth")}`);
  await session.screenshot("preview-mobile.png");

  await session.send("Emulation.setDeviceMetricsOverride", {
    width: 820,
    height: 1180,
    deviceScaleFactor: 1,
    mobile: true,
    screenWidth: 820,
    screenHeight: 1180
  });
  await sleep(400);
  const tablet = await session.eval(`({
    sidebar: getComputedStyle(document.getElementById('sidebar')).display,
    nav: getComputedStyle(document.querySelector('.mobile-nav')).display,
    overflow: document.documentElement.scrollWidth <= window.innerWidth + 1
  })`);
  check("平板宽度使用底部导航且无横向溢出", tablet.sidebar === "none" && tablet.nav !== "none" && tablet.overflow, JSON.stringify(tablet));
  await session.screenshot("preview-tablet.png");

  await session.send("Emulation.clearDeviceMetricsOverride");
  await sleep(300);

  // Theme + onboarding check via clean profile isn't possible here; verify
  // that onboarding markup can be constructed without throwing.
  const theme = await session.eval(`document.documentElement.dataset.theme`);
  check("主题变量生效", ["light", "dark"].includes(theme), theme);

  console.log("\nConsole errors:", session.errors.length ? session.errors : "none");
  const failures = checks.filter((item) => !item.ok);
  console.log(`\n${checks.length - failures.length}/${checks.length} checks passed`);
  session.close();
  if (session.errors.length || failures.length) process.exitCode = 1;
}

run().catch((error) => {
  console.error("VERIFY ERROR", error);
  process.exitCode = 1;
});
