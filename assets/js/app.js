/* =========================================================
   词岸 · app.js
   UI layer. All learner content is rendered with textContent;
   there is no HTML injection, remote request, or eval.
   ========================================================= */
(function () {
  "use strict";

  const Core = window.WSCore;
  const bundle = window.WS_DATA;
  if (!Core || !bundle || !Array.isArray(bundle.words)) {
    document.body.textContent = "词库加载失败。请确认 assets/js/data.js 与 core.js 完整。";
    return;
  }

  const WORDS = bundle.words;
  const META = bundle.meta;
  const WORD_BY_ID = new Map(WORDS.map((word) => [word.id, word]));
  const WORD_IDS = new Set(WORD_BY_ID.keys());
  const STORAGE_KEY = "wordshore.state.v1";
  const ROUTES = ["today", "words", "training", "report", "settings", "security"];
  const SVG_NS = "http://www.w3.org/2000/svg";
  const ROUTE_TITLES = {
    today: "今日学习", words: "官方词库", training: "训练场",
    report: "学习报告", settings: "设置", security: "本地护盾"
  };
  const params = new URLSearchParams(window.location.search);
  const demoMode = params.get("demo") === "1";
  const previewMode = params.get("preview") === "1";

  const ui = {
    route: "today",
    stats: null,
    filters: { query: "", stage: "all", status: "all", letter: "all" },
    libraryResults: [],
    libraryLimit: 80,
    libraryMode: "list",
    wordOfDay: null,
    modal: null,
    session: null,
    quiz: null,
    spelling: null,
    security: null,
    securityToken: 0,
    lastFocus: null,
    searchTimer: null,
    demo: demoMode
  };

  let state = Core.createDefaultState();
  let speechVoice = null;

  /* ---------------------------------------------------------
     DOM helpers
     --------------------------------------------------------- */
  const $ = (id) => document.getElementById(id);
  const $$ = (selector, rootNode) => Array.from((rootNode || document).querySelectorAll(selector));

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function icon(name, className) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", className || "icon");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", `#i-${name}`);
    svg.appendChild(use);
    return svg;
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function setText(id, text) {
    const node = $(id);
    if (node) node.textContent = String(text);
  }

  function setWidth(node, percent) {
    if (!node) return;
    const value = Math.max(0, Math.min(100, Number(percent) || 0));
    node.style.width = `${value.toFixed(2)}%`;
  }

  function show(node, visible) {
    if (!node) return;
    node.hidden = !visible;
  }

  function makeButton(className, text, iconName) {
    const button = el("button", className, text);
    button.type = "button";
    if (iconName) button.appendChild(icon(iconName));
    return button;
  }

  function appendAll(parent, children) {
    children.filter(Boolean).forEach((child) => parent.appendChild(child));
    return parent;
  }

  function phoneticText(value) {
    if (!value) return "";
    const trimmed = String(value).trim();
    if (trimmed.startsWith("/") && trimmed.endsWith("/")) return trimmed;
    return `/${trimmed}/`;
  }

  function displayWord(word) {
    return word.label || word.word;
  }

  function shortMeaning(word, limit) {
    return Core.meaningText(word.senses, limit || 38);
  }

  function formatPercent(value) {
    if (value === null || value === undefined || Number.isNaN(value)) return "—";
    return `${Math.round(value * 100)}%`;
  }

  function safeNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function vibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (error) { /* optional API */ }
  }

  function isInteractiveTarget(target) {
    return target && target.closest && Boolean(target.closest("input, textarea, select, button, a"));
  }

  /* ---------------------------------------------------------
     Toasts, dialogs, focus handling
     --------------------------------------------------------- */
  function toast(message, type) {
    const stack = $("toast-stack");
    if (!stack) return;
    const node = el("div", `toast${type === "error" ? " is-error" : ""}`);
    node.appendChild(icon(type === "error" ? "alert" : type === "info" ? "info" : "check"));
    node.appendChild(el("span", "", message));
    stack.appendChild(node);
    window.setTimeout(() => {
      node.classList.add("is-leaving");
      window.setTimeout(() => node.remove(), 240);
    }, 2800);
  }

  function syncBodyScroll() {
    const hasLayer = Boolean(document.querySelector(".overlay-screen, .modal-backdrop, .onboarding"));
    document.body.classList.toggle("no-scroll", hasLayer);
  }

  function focusables(container) {
    return $$('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', container)
      .filter((node) => node.offsetParent !== null || node === document.activeElement);
  }

  function openLayer(node, options) {
    const opts = options || {};
    ui.lastFocus = document.activeElement;
    const backdrop = el("div", "modal-backdrop");
    backdrop.setAttribute("role", "presentation");
    backdrop.appendChild(node);
    $("overlay-root").appendChild(backdrop);
    const close = () => {
      backdrop.remove();
      ui.modal = null;
      syncBodyScroll();
      if (ui.lastFocus && typeof ui.lastFocus.focus === "function" && document.contains(ui.lastFocus)) {
        try { ui.lastFocus.focus({ preventScroll: true }); } catch (error) { /* ignore */ }
      }
    };
    ui.modal = { node, backdrop, close };
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop && opts.dismissible !== false) close();
    });
    const keyHandler = (event) => {
      if (event.key === "Escape" && opts.dismissible !== false) {
        event.preventDefault();
        close();
      }
      if (event.key === "Tab") {
        const items = focusables(node);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", keyHandler);
    const oldClose = close;
    ui.modal.close = () => {
      document.removeEventListener("keydown", keyHandler);
      oldClose();
    };
    window.setTimeout(() => {
      const items = focusables(node);
      const target = node.querySelector("[data-autofocus]") || items[0];
      if (target) target.focus({ preventScroll: true });
    }, 30);
    syncBodyScroll();
    return ui.modal.close;
  }

  function closeModal() {
    if (ui.modal && typeof ui.modal.close === "function") ui.modal.close();
    ui.modal = null;
  }

  function openDialog(options) {
    const opts = options || {};
    const dialog = el("div", "dialog");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "dialog-title");
    const head = el("div", "dialog-head");
    const copy = el("div");
    if (opts.kicker) copy.appendChild(el("p", "dialog-kicker", opts.kicker));
    const title = el("h2", "", opts.title || "");
    title.id = "dialog-title";
    copy.appendChild(title);
    head.appendChild(copy);
    const closeBtn = makeButton("round-icon-btn", "", "x");
    closeBtn.setAttribute("aria-label", "关闭");
    closeBtn.addEventListener("click", () => closeModal());
    head.appendChild(closeBtn);
    dialog.appendChild(head);
    const body = el("div", "dialog-body");
    if (opts.body) {
      if (typeof opts.body === "string") body.appendChild(el("p", "", opts.body));
      else if (Array.isArray(opts.body)) opts.body.forEach((part) => body.appendChild(part));
      else body.appendChild(opts.body);
    }
    dialog.appendChild(body);
    const actions = el("div", "dialog-actions");
    (opts.actions || []).forEach((action) => {
      const button = makeButton(action.className || "btn btn-outline", action.label || "确定");
      if (action.icon) button.prepend(icon(action.icon));
      button.addEventListener("click", () => {
        if (action.onClick) action.onClick();
        if (action.close !== false) closeModal();
      });
      actions.appendChild(button);
    });
    if (actions.childNodes.length) dialog.appendChild(actions);
    return openLayer(dialog, { dismissible: opts.dismissible !== false });
  }

  function confirmDialog(options) {
    const opts = options || {};
    return new Promise((resolve) => {
      openDialog({
        kicker: opts.kicker || "请确认",
        title: opts.title || "确认操作",
        body: opts.body || "",
        actions: [
          { label: opts.cancelLabel || "取消", className: "btn btn-outline", onClick: () => resolve(false) },
          {
            label: opts.confirmLabel || "确认",
            className: opts.danger ? "btn btn-ink danger-button" : "btn btn-ink",
            onClick: () => resolve(true)
          }
        ]
      });
    });
  }

  /* ---------------------------------------------------------
     State, theme, routing
     --------------------------------------------------------- */
  function loadState() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return Core.createDefaultState();
      const parsed = JSON.parse(raw);
      return Core.sanitizeState(parsed, WORD_IDS);
    } catch (error) {
      return Core.createDefaultState();
    }
  }

  function persist() {
    if (ui.demo || previewMode && !state.settings.onboarded) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
      toast("本地存储空间不足。请先导出备份，再清理一些浏览器数据。", "error");
    }
  }

  function resolveTheme(theme) {
    if (theme === "dark" || theme === "light") return theme;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function applyTheme(theme) {
    const actual = resolveTheme(theme);
    document.documentElement.dataset.theme = actual;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", actual === "dark" ? "#101a17" : "#0d332d");
    const themeSelect = $("setting-theme");
    if (themeSelect) themeSelect.value = theme;
  }

  function toggleTheme() {
    const actual = resolveTheme(state.settings.theme);
    state.settings.theme = actual === "dark" ? "light" : "dark";
    applyTheme(state.settings.theme);
    persist();
  }

  function currentRouteFromHash() {
    const raw = String(window.location.hash || "").replace(/^#\/?/, "");
    return ROUTES.includes(raw) ? raw : "today";
  }

  function navigate(route, options) {
    const opts = options || {};
    if (!ROUTES.includes(route)) route = "today";
    if (ui.modal) closeModal();
    if (opts.replace) {
      window.history.replaceState(null, "", `#/${route}`);
      handleRoute();
    } else if (window.location.hash !== `#/${route}`) {
      window.location.hash = `#/${route}`;
    } else {
      handleRoute();
    }
  }

  function handleRoute() {
    ui.route = currentRouteFromHash();
    $$(".view").forEach((view) => {
      const active = view.dataset.view === ui.route;
      view.hidden = !active;
      view.classList.toggle("is-active", active);
    });
    $$("[data-route]").forEach((node) => {
      const active = node.dataset.route === ui.route;
      if (node.classList.contains("nav-item") || node.classList.contains("mobile-nav-item")) {
        node.classList.toggle("is-active", active);
        if (active) node.setAttribute("aria-current", "page");
        else node.removeAttribute("aria-current");
      }
    });
    document.title = `${ROUTE_TITLES[ui.route] || "学习"} · 词岸`;
    renderRoute(ui.route);
    if (!ui.session) window.scrollTo({ top: 0, behavior: "auto" });
  }

  function renderRoute(route) {
    switch (route) {
      case "words": renderLibrary(); break;
      case "training": renderTraining(); break;
      case "report": renderReport(); break;
      case "settings": renderSettings(); break;
      case "security": renderSecurityPage(); break;
      case "today":
      default:
        renderToday();
        break;
    }
    refreshShell();
  }

  function refreshShell() {
    const dateKey = Core.todayKey();
    setText("today-label", `${Core.formatDateCN(dateKey, true).replace(/\s/g, "")} · ${Core.weekdayCN(dateKey)}`);
    setText("top-streak", state ? Core.computeStreak(state.daily) : 0);
    const stats = Core.computeStats(WORDS, state);
    setText("nav-due-badge", stats.due);
    show($("nav-due-badge"), stats.due > 0);
    setText("mobile-due-dot", "");
    show($("mobile-due-dot"), stats.due > 0);
    setText("nav-word-count", WORDS.length.toLocaleString("zh-CN"));
    const hour = new Date().getHours();
    const greeting = hour < 5 ? "夜深了，明天也向岸一步。" : hour < 11 ? "早上好，今天也向岸一步。" : hour < 14 ? "中午好，今天也向岸一步。" : hour < 18 ? "下午好，今天也向岸一步。" : "晚上好，今天也向岸一步。";
    setText("greeting", greeting);
  }

  /* ---------------------------------------------------------
     Onboarding
     --------------------------------------------------------- */
  function buildOnboarding() {
    const existing = document.querySelector(".onboarding");
    if (existing) existing.remove();
    const overlay = el("div", "onboarding");
    overlay.id = "onboarding";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "设置你的学习计划");
    overlay.tabIndex = -1;
    const card = el("div", "onboarding-card");

    const art = el("section", "onboarding-art");
    const brand = el("div", "ob-brand");
    const mark = el("span", "brand-mark");
    mark.appendChild(logoMark());
    brand.appendChild(mark);
    brand.appendChild(el("strong", "", "词岸"));
    art.appendChild(brand);
    const line = el("div", "ob-art-line");
    line.setAttribute("aria-hidden", "true");
    line.appendChild(decorativeRoute());
    art.appendChild(line);
    const artCopy = el("div", "ob-art-copy");
    artCopy.appendChild(el("p", "eyebrow", "A QUIET PLACE TO BEGIN"));
    const h1 = el("h1");
    h1.appendChild(document.createTextNode("把 3,000 个词，"));
    h1.appendChild(el("br"));
    h1.appendChild(el("em", "", "走成一条岸线。"));
    artCopy.appendChild(h1);
    artCopy.appendChild(el("p", "", "为零基础的你而做。不赶进度，不堆焦虑，只把每天该学的那一点，安排好。"));
    const facts = el("div", "ob-art-facts");
    [["3,000", "官方词表"], [String(Core.daysUntil(state.settings.targetDate || META.defaultTargetDate)), "天到考试"], ["0", "外部请求"]].forEach(([number, label]) => {
      const item = el("div");
      const numberNode = el("b", "", number);
      if (label === "天到考试") numberNode.id = "ob-days-to-exam";
      item.appendChild(numberNode);
      item.appendChild(el("span", "", label));
      facts.appendChild(item);
    });
    artCopy.appendChild(facts);
    art.appendChild(artCopy);

    const content = el("section", "ob-content");
    const head = el("div", "ob-content-head");
    head.appendChild(el("span", "", "START HERE / 01"));
    const skip = makeButton("ob-skip", "先跳过，直接看看");
    head.appendChild(skip);
    content.appendChild(head);
    content.appendChild(el("h2", "", "先定一个舒服的节奏。"));
    content.appendChild(el("p", "", "这不是一场短跑。选一个你明天也愿意继续的节奏，剩下的交给词岸。"));

    const form = el("div", "ob-form");
    const goalField = el("div", "ob-field");
    goalField.appendChild(el("span", "", "每天想学多少个新词？"));
    const goalRow = el("div", "ob-choice-row");
    const goals = [
      { value: 8, label: "8 个 · 轻一点" },
      { value: 12, label: "12 个 · 推荐" },
      { value: 20, label: "20 个 · 想快一点" }
    ];
    let selectedGoal = state.settings.dailyNew || 12;
    if (![8, 12, 20].includes(selectedGoal)) selectedGoal = 12;
    goals.forEach((goal) => {
      const button = makeButton(`ob-choice${goal.value === selectedGoal ? " is-active" : ""}`, goal.label);
      button.dataset.goal = String(goal.value);
      button.addEventListener("click", () => {
        selectedGoal = goal.value;
        $$(".ob-choice", goalRow).forEach((node) => node.classList.toggle("is-active", Number(node.dataset.goal) === selectedGoal));
      });
      goalRow.appendChild(button);
    });
    goalField.appendChild(goalRow);
    form.appendChild(goalField);

    const levelField = el("div", "ob-field");
    levelField.appendChild(el("span", "", "你的英语基础？"));
    const levelRow = el("div", "ob-level-row");
    const levels = [
      { value: "zero", title: "几乎从零开始", note: "先认高频词，再回到考纲" },
      { value: "basic", title: "有一点基础", note: "想快速过一遍完整词表" },
      { value: "review", title: "复习冲刺", note: "优先薄弱词和到期复习" }
    ];
    let selectedLevel = state.settings.level || "zero";
    levels.forEach((level) => {
      const button = el("button", `ob-level${level.value === selectedLevel ? " is-active" : ""}`);
      button.type = "button";
      button.appendChild(el("b", "", level.title));
      button.appendChild(el("small", "", level.note));
      button.dataset.level = level.value;
      button.addEventListener("click", () => {
        selectedLevel = level.value;
        $$(".ob-level", levelRow).forEach((node) => node.classList.toggle("is-active", node.dataset.level === selectedLevel));
      });
      levelRow.appendChild(button);
    });
    levelField.appendChild(levelRow);
    form.appendChild(levelField);

    const dateField = el("div", "ob-field");
    dateField.appendChild(el("span", "", "目标考试日期"));
    const dateInput = document.createElement("input");
    dateInput.type = "date";
    dateInput.className = "ob-date-input";
    dateInput.value = state.settings.targetDate || "2028-03-25";
    dateInput.min = "2026-01-01";
    dateInput.max = "2035-12-31";
    dateInput.setAttribute("aria-label", "目标考试日期");
    dateInput.addEventListener("change", () => {
      if (Core.isValidDayKey(dateInput.value)) setText("ob-days-to-exam", Core.daysUntil(dateInput.value));
    });
    dateField.appendChild(dateInput);
    const note = el("div", "ob-note");
    note.appendChild(icon("info"));
    note.appendChild(el("span", "", "2028 年考试时间尚未公布，默认按 3 月 25 日预计，之后可随时修改。"));
    dateField.appendChild(note);
    form.appendChild(dateField);

    const cta = makeButton("btn btn-ink ob-cta", "生成我的学习计划", "arrow-right");
    cta.addEventListener("click", () => {
      const targetDate = Core.isValidDayKey(dateInput.value) ? dateInput.value : "2028-03-25";
      state.settings.dailyNew = selectedGoal;
      state.settings.level = selectedLevel;
      state.settings.targetDate = targetDate;
      state.settings.onboarded = true;
      persist();
      overlay.remove();
      syncBodyScroll();
      navigate("today");
      toast(`已生成计划：每天 ${selectedGoal} 个新词。`, "success");
    });
    form.appendChild(cta);
    content.appendChild(form);
    content.appendChild(el("p", "ob-foot", "词表依据教育部 2021 年版课程标准 · 3,000 词全部离线存放"));
    skip.addEventListener("click", () => {
      state.settings.onboarded = true;
      state.settings.dailyNew = 12;
      state.settings.level = "zero";
      persist();
      overlay.remove();
      syncBodyScroll();
      renderRoute(ui.route);
    });

    card.appendChild(art);
    card.appendChild(content);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    syncBodyScroll();
    window.setTimeout(() => {
      try { overlay.focus({ preventScroll: true }); } catch (error) { /* ignore */ }
    }, 60);
  }

  function logoMark() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 40 40");
    svg.setAttribute("fill", "none");
    const path1 = document.createElementNS(SVG_NS, "path");
    path1.setAttribute("d", "M7 24.5c4.8-5.7 8.6-5.7 13.4 0s8.6 5.7 13.4 0");
    path1.setAttribute("stroke", "currentColor");
    path1.setAttribute("stroke-width", "2.4");
    path1.setAttribute("stroke-linecap", "round");
    const path2 = path1.cloneNode();
    path2.setAttribute("d", "M7 30c4.8-5.7 8.6-5.7 13.4 0s8.6 5.7 13.4 0");
    path2.setAttribute("opacity", ".5");
    const dot = document.createElementNS(SVG_NS, "circle");
    dot.setAttribute("cx", "28");
    dot.setAttribute("cy", "11");
    dot.setAttribute("r", "3.5");
    dot.setAttribute("fill", "currentColor");
    svg.appendChild(path1);
    svg.appendChild(path2);
    svg.appendChild(dot);
    return svg;
  }

  function decorativeRoute() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 400 80");
    svg.setAttribute("fill", "none");
    svg.setAttribute("preserveAspectRatio", "none");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M0 58c55-34 78 15 128-7s63-2 98-17 48-25 74-8 57 15 100-6");
    path.setAttribute("stroke", "rgba(221,235,154,.26)");
    path.setAttribute("stroke-width", "1.2");
    path.setAttribute("stroke-dasharray", "3 5");
    svg.appendChild(path);
    return svg;
  }

  /* ---------------------------------------------------------
     Today view
     --------------------------------------------------------- */
  function renderToday() {
    const stats = Core.computeStats(WORDS, state);
    ui.stats = stats;
    const days = Core.daysUntil(state.settings.targetDate);
    const targetDate = state.settings.targetDate;
    setText("days-left", days.toLocaleString("zh-CN"));
    setText("target-date-label", `${Core.formatDateCN(targetDate, true)} · 预计，以官方通知为准`);
    setText("hero-progress-count", stats.started.toLocaleString("zh-CN"));
    setWidth($("hero-progress-bar"), stats.started / Math.max(1, stats.total) * 100);
    setWidth($("hero-route-dot"), Math.max(1, Math.min(98, stats.started / Math.max(1, stats.total) * 100)));
    setText("today-streak", stats.streak);
    const levelLabel = state.settings.level === "review" ? "冲刺复习计划" : state.settings.level === "basic" ? "基础加速计划" : "零基础起航计划";
    setText("hero-level-label", levelLabel);

    const newDone = stats.today.learned;
    const goal = stats.dailyGoal;
    const reviewDone = stats.today.reviewed;
    const reviewGoal = reviewDone + stats.due;
    const quizDone = Math.min(1, stats.today.quizzes);
    setText("task-new-done", Math.min(newDone, goal));
    setText("task-new-goal", goal);
    setText("task-review-done", reviewDone);
    setText("task-review-goal", reviewGoal);
    setText("task-quiz-done", quizDone);

    const newRatio = goal > 0 ? Math.min(1, newDone / goal) : 1;
    const reviewRatio = reviewGoal > 0 ? Math.min(1, reviewDone / reviewGoal) : 0;
    const quizRatio = quizDone;
    const components = [newRatio];
    if (reviewGoal > 0 || reviewDone > 0) components.push(reviewRatio);
    components.push(quizRatio);
    const overall = Math.round((components.reduce((sum, value) => sum + value, 0) / components.length) * 100);
    setText("today-ring-value", `${overall}%`);
    const ring = $("today-ring");
    if (ring) ring.style.setProperty("--ring-progress", String(overall));

    setText("today-minutes", `约 ${Core.estimateMinutes(stats)} 分钟`);
    let planNote = "从第一个词开始";
    if (stats.due > 0) planNote = `先复习 ${stats.due} 个到期词`;
    else if (newDone < goal) planNote = `从高频词开始，今天学 ${goal - newDone} 个`;
    else if (!quizDone) planNote = "做一次 5 分钟小测";
    else planNote = "今天的节奏已完成，可以加练";
    setText("today-plan-note", planNote);
    setText("stat-mastered", stats.mastered);
    setText("stat-due", stats.due);
    setText("stat-learning", stats.learning);
    setText("stat-streak", stats.streak);
    setText("stat-accuracy", stats.retention === null ? "正确率 —" : `正确率 ${formatPercent(stats.retention)}`);
    setText("stat-today-count", `今日 ${stats.today.learned + stats.today.reviewed} 词`);
    setText("route-remaining", `还剩 ${(stats.total - stats.started).toLocaleString("zh-CN")} 词`);
    setText("week-total", `${stats.week.reduce((sum, day) => sum + day.total, 0)} 词`);
    setText("week-note", stats.week.some((day) => day.total > 0) ? "一点一点，连成潮汐。" : "今天，先留下一格。");

    Object.keys(Core.STAGES).forEach((stage) => {
      const stageStat = stats.stages[stage];
      const seen = stageStat ? stageStat.seen : 0;
      const total = stageStat ? stageStat.total : Core.STAGES[stage].total;
      const bar = document.querySelector(`[data-stage-bar="${stage}"]`);
      const count = document.querySelector(`[data-stage-count="${stage}"]`);
      setWidth(bar, seen / Math.max(1, total) * 100);
      if (count) count.textContent = String(seen);
    });

    const next = Core.nextReviewSummary(state);
    setText("next-review-hint", next ? `下一次复习：${Core.formatDateShort(next.date)} · ${next.count} 个词` : "完成后，明天回来复习");
    renderWeekChart(stats);
    renderWordOfDay();
    refreshShell();
  }

  function renderWeekChart(stats) {
    const chart = $("week-chart");
    if (!chart) return;
    clear(chart);
    const max = Math.max(1, ...stats.week.map((day) => day.total));
    stats.week.forEach((day) => {
      const wrap = el("div", `day-bar${day.isToday ? " is-today" : ""}`);
      wrap.title = `${day.key} · 新学 ${day.learned} · 复习 ${day.reviewed}`;
      const bars = el("div", "day-bar-bars");
      const total = day.learned + day.reviewed;
      if (total > 0) {
        const newBar = el("span", "day-bar-fill");
        newBar.style.height = `${Math.max(4, (day.learned / max) * 100)}%`;
        const reviewBar = el("span", "day-bar-fill is-review");
        reviewBar.style.height = `${Math.max(3, (day.reviewed / max) * 100)}%`;
        bars.appendChild(reviewBar);
        bars.appendChild(newBar);
      } else {
        const emptyBar = el("span", "day-bar-fill is-empty");
        emptyBar.style.height = "2px";
        bars.appendChild(emptyBar);
      }
      wrap.appendChild(bars);
      wrap.appendChild(el("span", "day-bar-label", day.isToday ? "今" : day.weekday));
      chart.appendChild(wrap);
    });
  }

  function renderWordOfDay() {
    if (!ui.wordOfDay) {
      const pool = WORDS.filter((word) => word.example && word.senses.length && /^[A-Za-z][A-Za-z' -]{2,12}$/.test(word.word) && !word.label.includes("/") && word.freq < 30000);
      const dateSeed = parseInt(Core.hash32(Core.todayKey()), 16);
      ui.wordOfDay = pool.length ? pool[dateSeed % pool.length] : WORDS[0];
    }
    const word = ui.wordOfDay;
    setText("wod-stage", Core.stageLabel(word.stage));
    setText("wod-word", displayWord(word));
    setText("wod-phonetic", phoneticText(word.phonetic) || "发音见音频");
    setText("wod-meaning", word.senses.slice(0, 2).map((sense) => `${sense.pos ? `${sense.pos} ` : ""}${sense.cn}`).join("；"));
    if (word.example) {
      setText("wod-example-en", word.example.en);
      setText("wod-example-zh", word.example.zh);
    } else {
      setText("wod-example-en", "这个词还没有例句，先去认识它。");
      setText("wod-example-zh", "打开词卡，看看释义和搭配。");
    }
    setText("wod-pos", Core.posLabel(word.senses[0] && word.senses[0].pos).toUpperCase());
    const wordNode = $("wod-word");
    if (wordNode) wordNode.classList.toggle("is-long", displayWord(word).length > 12);
  }

  /* ---------------------------------------------------------
     Library
     --------------------------------------------------------- */
  function buildLetterFilter() {
    const row = $("letter-filter");
    if (!row || row.childNodes.length) return;
    const all = makeButton("letter-btn is-active", "全部");
    all.dataset.letter = "all";
    all.addEventListener("click", () => setLetterFilter("all"));
    row.appendChild(all);
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").forEach((letter) => {
      const button = makeButton("letter-btn", letter);
      button.dataset.letter = letter;
      button.setAttribute("aria-label", `首字母 ${letter}`);
      button.addEventListener("click", () => setLetterFilter(letter));
      row.appendChild(button);
    });
  }

  function setLetterFilter(letter) {
    ui.filters.letter = letter;
    ui.libraryLimit = 80;
    $$(".letter-btn").forEach((node) => node.classList.toggle("is-active", node.dataset.letter === letter));
    renderLibrary();
  }

  function updateFilterChips() {
    $$('[data-filter-group="stage"] .chip').forEach((node) => node.classList.toggle("is-active", node.dataset.filterValue === ui.filters.stage));
    $$('[data-filter-group="status"] .chip').forEach((node) => node.classList.toggle("is-active", node.dataset.filterValue === ui.filters.status));
    let count = 0;
    if (ui.filters.stage !== "all") count += 1;
    if (ui.filters.status !== "all") count += 1;
    if (ui.filters.letter !== "all") count += 1;
    setText("filter-count", count);
    show($("filter-count"), count > 0);
  }

  function renderLibrary() {
    buildLetterFilter();
    updateFilterChips();
    const input = $("word-search");
    if (input && input.value !== ui.filters.query) input.value = ui.filters.query;
    const results = Core.searchWords(WORDS, state, ui.filters);
    ui.libraryResults = results;
    const visible = results.slice(0, ui.libraryLimit);
    const table = $("word-table");
    const empty = $("word-empty");
    const moreWrap = document.querySelector(".load-more-wrap");
    const loadMore = $("load-more");
    clear(table);
    table.classList.toggle("card-view", ui.libraryMode === "cards");
    if (!results.length) {
      show(table, false);
      show(empty, true);
      show(moreWrap, false);
    } else {
      show(table, true);
      show(empty, false);
      show(moreWrap, true);
      if (ui.libraryMode === "cards") {
        visible.forEach((word) => table.appendChild(buildWordCard(word)));
      } else {
        visible.forEach((word) => table.appendChild(buildWordRow(word)));
      }
      show(loadMore, results.length > ui.libraryLimit);
      setText("load-more-label", `已显示 ${Math.min(visible.length, results.length).toLocaleString("zh-CN")} / ${results.length.toLocaleString("zh-CN")} 个词`);
    }
    const suffix = ui.filters.query ? `“${ui.filters.query}”` : "";
    setText("library-result", results.length === WORDS.length && !suffix ? "全部 3,000 个词" : `找到 ${results.length.toLocaleString("zh-CN")} 个词${suffix ? ` · ${suffix}` : ""}`);
    $$(".view-switch button").forEach((button) => button.classList.remove("is-active"));
    const activeSwitch = ui.libraryMode === "cards" ? $("view-cards-btn") : $("view-list-btn");
    if (activeSwitch) activeSwitch.classList.add("is-active");
    $$('[data-filter-group="stage"] .chip').forEach((node) => node.classList.toggle("is-active", node.dataset.filterValue === ui.filters.stage));
    $$('[data-filter-group="status"] .chip').forEach((node) => node.classList.toggle("is-active", node.dataset.filterValue === ui.filters.status));
  }

  function wordStatusClass(word) {
    const card = state.cards[word.id];
    const status = Core.cardStatus(card);
    return `status-dot${status === "mastered" ? " is-mastered" : status === "learning" ? " is-learning" : ""}`;
  }

  function buildWordRow(word) {
    const row = el("div", "word-row");
    row.setAttribute("role", "button");
    row.setAttribute("tabindex", "0");
    row.setAttribute("aria-label", `查看 ${displayWord(word)} 的词卡`);
    row.dataset.wordId = word.id;

    const main = el("div", "word-row-main");
    main.appendChild(el("span", wordStatusClass(word)));
    const wordNode = el("span", `word-en${displayWord(word).length > 18 ? " is-long" : ""}`, displayWord(word));
    wordNode.title = displayWord(word);
    main.appendChild(wordNode);
    const audio = makeButton("word-audio", "", "volume");
    audio.setAttribute("aria-label", `播放 ${word.word} 的发音`);
    audio.addEventListener("click", (event) => {
      event.stopPropagation();
      speak(word.word);
    });
    main.appendChild(audio);
    row.appendChild(main);
    row.appendChild(el("span", "word-phonetic", phoneticText(word.phonetic)));

    const mean = el("span", "word-mean");
    const sense = word.senses[0] || { pos: "", cn: "" };
    if (sense.pos) mean.appendChild(el("i", "pos-tag", sense.pos));
    mean.appendChild(el("span", "", shortMeaning(word, 52)));
    mean.title = Core.meaningText(word.senses, 140);
    row.appendChild(mean);

    row.appendChild(el("span", `word-stage stage-${word.stage}`, Core.stageLabel(word.stage)));
    const bookmark = makeButton("word-bookmark", "", "bookmark");
    bookmark.setAttribute("aria-label", state.favorites.includes(word.id) ? "取消收藏" : "收藏");
    bookmark.classList.toggle("is-marked", state.favorites.includes(word.id));
    bookmark.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleFavorite(word.id);
    });
    row.appendChild(bookmark);

    row.addEventListener("click", () => openWordDetail(word.id));
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openWordDetail(word.id);
      }
    });
    return row;
  }

  function buildWordCard(word) {
    const card = el("div", "word-card-mini");
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.dataset.wordId = word.id;
    const top = el("div", "word-card-top");
    const text = el("div");
    text.appendChild(el("div", "word-en", displayWord(word)));
    text.appendChild(el("div", "word-phonetic", phoneticText(word.phonetic)));
    top.appendChild(text);
    const bookmark = makeButton("word-bookmark", "", "bookmark");
    bookmark.classList.toggle("is-marked", state.favorites.includes(word.id));
    bookmark.setAttribute("aria-label", state.favorites.includes(word.id) ? "取消收藏" : "收藏");
    bookmark.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleFavorite(word.id);
    });
    top.appendChild(bookmark);
    card.appendChild(top);
    card.appendChild(el("p", "word-card-mean", shortMeaning(word, 62)));
    const foot = el("div", "word-card-foot");
    foot.appendChild(el("span", `word-stage stage-${word.stage}`, Core.stageLabel(word.stage)));
    foot.appendChild(el("span", wordStatusClass(word)));
    card.appendChild(foot);
    card.addEventListener("click", () => openWordDetail(word.id));
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openWordDetail(word.id);
      }
    });
    return card;
  }

  function toggleFavorite(id) {
    const index = state.favorites.indexOf(id);
    if (index >= 0) state.favorites.splice(index, 1);
    else state.favorites.push(id);
    persist();
    renderRoute(ui.route);
    if (ui.modal) {
      const marked = state.favorites.includes(id);
      const button = ui.modal.node.querySelector("[data-detail-bookmark]");
      if (button) {
        button.classList.toggle("is-marked", marked);
        const label = button.querySelector("span");
        if (label) label.textContent = marked ? "已收藏" : "收藏";
      }
    }
    toast(index >= 0 ? "已取消收藏。" : "已加入收藏。");
  }

  /* ---------------------------------------------------------
     Word detail
     --------------------------------------------------------- */
  function openWordDetail(id) {
    const word = WORD_BY_ID.get(id);
    if (!word) return;
    const card = state.cards[id];
    const status = Core.cardStatus(card);
    const sheet = el("div", "detail-sheet");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-label", `${displayWord(word)} 词卡`);

    const head = el("div", "sheet-head");
    const headCopy = el("div");
    headCopy.appendChild(el("p", "eyebrow", `${Core.stageLabel(word.stage)} · ${status === "mastered" ? "已掌握" : status === "learning" ? "学习中" : "未开始"}`));
    headCopy.appendChild(el("h2", "", displayWord(word)));
    head.appendChild(headCopy);
    const close = makeButton("sheet-close", "", "x");
    close.setAttribute("aria-label", "关闭词卡");
    close.addEventListener("click", closeModal);
    head.appendChild(close);
    sheet.appendChild(head);

    const body = el("div", "sheet-body");
    const wordLine = el("div", `detail-word${displayWord(word).length > 15 ? " is-long" : ""}`, displayWord(word));
    body.appendChild(wordLine);
    const meta = el("div", "detail-meta");
    meta.appendChild(el("span", "detail-phonetic", phoneticText(word.phonetic) || "暂无音标"));
    const audio = makeButton("round-icon-btn", "", "volume");
    audio.setAttribute("aria-label", "播放发音");
    audio.addEventListener("click", () => speak(word.word));
    meta.appendChild(audio);
    meta.appendChild(el("span", "stage-badge", Core.stageLabel(word.stage)));
    if (word.freq < 3000) meta.appendChild(el("span", "review-badge", "高频"));
    body.appendChild(meta);

    const senses = el("div", "detail-senses");
    word.senses.forEach((sense) => {
      const row = el("div", "detail-sense");
      row.appendChild(el("span", "sense-pos", sense.pos || "释义"));
      row.appendChild(el("span", "sense-cn", sense.cn));
      senses.appendChild(row);
    });
    body.appendChild(senses);

    if (word.example) {
      const section = el("div", "detail-section");
      section.appendChild(el("p", "detail-section-label", "EXAMPLE / 例句"));
      section.appendChild(el("p", "detail-example-en", word.example.en));
      section.appendChild(el("p", "detail-example-zh", word.example.zh));
      body.appendChild(section);
    }
    if (word.phrases && word.phrases.length) {
      const section = el("div", "detail-section");
      section.appendChild(el("p", "detail-section-label", "PHRASES / 搭配"));
      const list = el("div", "detail-phrases");
      word.phrases.forEach((phrase) => {
        const row = el("div", "detail-phrase");
        row.appendChild(el("b", "", phrase.en));
        row.appendChild(el("span", "", phrase.zh));
        list.appendChild(row);
      });
      section.appendChild(list);
      body.appendChild(section);
    }
    if (word.memory) {
      const section = el("div", "detail-section");
      section.appendChild(el("p", "detail-section-label", "MEMORY / 记忆"));
      section.appendChild(el("p", "detail-memory", word.memory));
      body.appendChild(section);
    }
    if (word.forms && word.forms.length) {
      const section = el("div", "detail-section");
      section.appendChild(el("p", "detail-section-label", "FORMS / 词形"));
      const tags = el("div", "study-extras");
      word.forms.forEach((form) => tags.appendChild(el("span", "study-extra", `${form.label}：${form.value}`)));
      section.appendChild(tags);
      body.appendChild(section);
    }

    const actions = el("div", "detail-actions");
    const bookmark = makeButton(`btn btn-outline detail-bookmark${state.favorites.includes(id) ? " is-marked" : ""}`, "", "bookmark");
    bookmark.dataset.detailBookmark = "true";
    bookmark.appendChild(el("span", "", state.favorites.includes(id) ? "已收藏" : "收藏"));
    bookmark.addEventListener("click", () => toggleFavorite(id));
    actions.appendChild(bookmark);

    const single = makeButton("btn btn-outline", "单独学这个词", "cards");
    single.addEventListener("click", () => {
      closeModal();
      startStudy({ items: [{ word, reason: card && card.reps ? "review" : "new", card: card || null }], mode: "single" });
    });
    actions.appendChild(single);

    const known = makeButton("btn btn-ink", status === "mastered" ? "已掌握" : "标记为已掌握", "award");
    known.disabled = status === "mastered";
    known.addEventListener("click", () => {
      markMastered(id);
      closeModal();
    });
    actions.appendChild(known);
    body.appendChild(actions);
    sheet.appendChild(body);
    openLayer(sheet, { dismissible: true });
  }

  function markMastered(id) {
    const word = WORD_BY_ID.get(id);
    if (!word) return;
    const today = Core.todayKey();
    const wasNew = !state.cards[id] || state.cards[id].reps === 0;
    const card = state.cards[id] ? { ...state.cards[id] } : Core.createCard(id);
    card.manualMastered = true;
    card.interval = Math.max(60, card.interval || 0);
    card.reps = Math.max(4, card.reps || 0);
    card.ease = Math.max(2.6, card.ease || 2.4);
    card.due = Core.addDays(today, 60);
    card.lastReviewed = today;
    card.lastRating = "easy";
    card.easyCount = (card.easyCount || 0) + 1;
    state.cards[id] = card;
    const daily = Core.dailyRecord(state, today);
    if (wasNew) daily.learned += 1;
    daily.ratings += 1;
    persist();
    renderRoute(ui.route);
    toast(`${word.word} 已标记为掌握。`, "success");
  }

  /* ---------------------------------------------------------
     Training view
     --------------------------------------------------------- */
  function renderTraining() {
    const stats = Core.computeStats(WORDS, state);
    ui.stats = stats;
    const newRemaining = Math.max(0, stats.dailyGoal - stats.today.learned);
    setText("training-due", stats.due);
    setText("mode-study-count", Math.max(0, stats.due + newRemaining));
    setText("mode-review-count", stats.due);
    setText("mode-weak-count", stats.weak);
    const next = Core.nextReviewSummary(state);
    if (next) {
      const days = Core.daysBetween(Core.todayKey(), next.date);
      setText("next-review-day", days <= 1 ? "明天" : `${days} 天后`);
      setText("next-review-date", Core.formatDateCN(next.date));
      setText("next-review-count", `${next.count} 个词`);
    } else {
      setText("next-review-day", "—");
      setText("next-review-date", stats.started ? "等待新的复习安排" : "完成第一组后出现");
      setText("next-review-count", stats.started ? "暂无排队" : "还没有开始");
    }
    refreshShell();
  }

  function startStudy(options) {
    const opts = options || {};
    let queue;
    if (opts.items) {
      queue = { items: opts.items, dueCount: 0, newCount: opts.items.filter((item) => item.reason === "new").length, mode: opts.mode || "single" };
    } else {
      queue = Core.buildStudyQueue(WORDS, state, {
        mode: opts.mode || "study",
        allowExtra: Boolean(opts.extra),
        extraCount: opts.extra ? 10 : undefined,
        now: new Date()
      });
    }
    if (!queue.items.length) {
      if ((opts.mode === "review" || opts.mode === "weak") && !opts.items) {
        toast(opts.mode === "review" ? "现在没有到期的复习词。先学几个新词吧。" : "还没有薄弱词。先让词岸认识你。", "info");
        return;
      }
      openStudyEmpty(opts);
      return;
    }
    closeModal();
    ui.session = {
      queue: queue.items,
      index: 0,
      revealed: false,
      answered: 0,
      newAnswered: 0,
      reviewAnswered: 0,
      results: { again: 0, hard: 0, good: 0, easy: 0 },
      startedAt: Date.now(),
      finished: false,
      mode: opts.mode || "study",
      dueCount: queue.dueCount,
      newCount: queue.newCount
    };
    buildStudyOverlay();
    renderStudyCard();
    document.addEventListener("keydown", handleStudyKeys);
    syncBodyScroll();
  }

  function openStudyEmpty(opts) {
    const stats = Core.computeStats(WORDS, state);
    const screen = buildStudyShell("今日已完成");
    const body = screen.querySelector(".study-body");
    const empty = el("div", "study-empty");
    const mark = el("div", "study-empty-mark");
    mark.appendChild(icon("check"));
    empty.appendChild(mark);
    empty.appendChild(el("h2", "", stats.started >= stats.total ? "3,000 个词，已经走完了。" : "这一组，学完了。"));
    let message = "今天的新词目标已经完成。可以去训练场做一次小测，也可以再学 10 个。";
    if (stats.due === 0 && stats.started === 0) message = "从第一个词开始。每次只走一小步，就已经在向前。";
    else if (stats.due > 0) message = `还有 ${stats.due} 个词等待复习。先让它们重新回到记忆里。`;
    empty.appendChild(el("p", "", message));
    const actions = el("div", "empty-actions");
    const extra = makeButton("btn btn-ink", "再学 10 个词", "plus");
    extra.addEventListener("click", () => {
      closeStudyOverlay();
      startStudy({ extra: true, mode: opts.mode === "review" ? "study" : opts.mode });
    });
    actions.appendChild(extra);
    if (stats.due > 0) {
      const review = makeButton("btn btn-outline", "去复习", "refresh");
      review.addEventListener("click", () => {
        closeStudyOverlay();
        startStudy({ mode: "review" });
      });
      actions.appendChild(review);
    }
    const close = makeButton("btn btn-outline", "回到今日", "arrow-left");
    close.addEventListener("click", () => {
      closeStudyOverlay();
      navigate("today");
    });
    actions.appendChild(close);
    empty.appendChild(actions);
    body.appendChild(empty);
    const closeBtn = screen.querySelector(".focus-close");
    closeBtn.addEventListener("click", () => {
      closeStudyOverlay();
      renderRoute(ui.route);
    });
    syncBodyScroll();
  }

  function buildStudyShell(label) {
    const existing = document.querySelector(".study-screen");
    if (existing) existing.remove();
    const screen = el("div", "overlay-screen study-screen");
    screen.setAttribute("role", "dialog");
    screen.setAttribute("aria-modal", "true");
    screen.setAttribute("aria-label", "学习会话");
    const header = el("div", "focus-topbar");
    const brand = el("div", "focus-brand");
    const mark = el("span", "brand-mark");
    mark.appendChild(logoMark());
    brand.appendChild(mark);
    brand.appendChild(el("span", "", "词岸 · 学习"));
    header.appendChild(brand);
    const progress = el("div", "focus-progress");
    const progressMeta = el("div", "focus-progress-meta");
    const progressLabel = el("span", "", label || "学习");
    const progressValue = el("b", "", "0 / 0");
    progressMeta.appendChild(progressLabel);
    progressMeta.appendChild(progressValue);
    const track = el("div", "progress-track");
    const fill = el("span");
    fill.style.width = "0%";
    track.appendChild(fill);
    progress.appendChild(progressMeta);
    progress.appendChild(track);
    header.appendChild(progress);
    const close = makeButton("focus-close", "", "x");
    close.setAttribute("aria-label", "退出学习");
    header.appendChild(close);
    screen.appendChild(header);
    const body = el("div", "study-body");
    screen.appendChild(body);
    $("overlay-root").appendChild(screen);
    return screen;
  }

  function buildStudyOverlay() {
    const screen = buildStudyShell(ui.session.mode === "review" ? "间隔复习" : ui.session.mode === "weak" ? "薄弱词回炉" : "今日学习");
    ui.session.screen = screen;
    const close = screen.querySelector(".focus-close");
    close.addEventListener("click", requestExitStudy);
    const headerValue = screen.querySelector(".focus-progress-meta b");
    headerValue.textContent = `0 / ${ui.session.queue.length}`;
    syncBodyScroll();
  }

  function updateStudyProgress() {
    if (!ui.session || !ui.session.screen) return;
    const total = ui.session.queue.length;
    const current = Math.min(ui.session.index + 1, total);
    const value = ui.session.screen.querySelector(".focus-progress-meta b");
    if (value) value.textContent = `${current} / ${total}`;
    const fill = ui.session.screen.querySelector(".progress-track span");
    if (fill) fill.style.width = `${(ui.session.index / Math.max(1, total)) * 100}%`;
  }

  function renderStudyCard() {
    const session = ui.session;
    if (!session) return;
    const screen = session.screen;
    const body = screen.querySelector(".study-body");
    clear(body);
    updateStudyProgress();
    if (session.index >= session.queue.length) {
      finishStudy();
      return;
    }
    const item = session.queue[session.index];
    const word = item.word;
    const isNew = !state.cards[word.id] || state.cards[word.id].reps === 0;
    const context = el("div", "study-context");
    context.appendChild(el("b", "", isNew ? "新词" : "复习"));
    context.appendChild(el("span", "dot"));
    context.appendChild(el("span", "", Core.stageLabel(word.stage)));
    context.appendChild(el("span", "dot"));
    context.appendChild(el("span", "", isNew ? "先建立第一印象" : `第 ${session.index + 1} 个到期词`));
    body.appendChild(context);

    const card = el("article", "study-card");
    const top = el("div", "study-card-top");
    const meta = el("div", "study-word-meta");
    meta.appendChild(el("span", `stage-badge stage-${word.stage}`, Core.stageLabel(word.stage)));
    meta.appendChild(el("span", "review-badge", isNew ? "NEW" : "REVIEW"));
    if (word.freq < 3000) meta.appendChild(el("span", "review-badge", "高频"));
    top.appendChild(meta);
    const audio = makeButton("study-audio", "", "volume");
    audio.setAttribute("aria-label", "播放单词发音");
    audio.addEventListener("click", () => speak(word.word));
    top.appendChild(audio);
    card.appendChild(top);

    const wordWrap = el("div", "study-word-wrap");
    const wordNode = el("h2", `study-word${displayWord(word).length > 13 ? " is-long" : ""}`, displayWord(word));
    wordWrap.appendChild(wordNode);
    const phonetic = el("div", "study-phonetic");
    phonetic.appendChild(el("span", "phonetic-label", "IPA"));
    phonetic.appendChild(el("span", "", phoneticText(word.phonetic) || "点击右上角听发音"));
    wordWrap.appendChild(phonetic);

    if (!session.revealed) {
      wordWrap.appendChild(el("p", "study-prompt", isNew ? "先在脑子里想一想：它是什么意思？" : "先不看释义，试着把它从记忆里找回来。"));
      card.appendChild(wordWrap);
      const revealWrap = el("div", "study-reveal");
      const reveal = makeButton("reveal-btn", "翻面看释义", "eye");
      reveal.addEventListener("click", revealStudyCard);
      revealWrap.appendChild(reveal);
      card.appendChild(revealWrap);
    } else {
      wordWrap.appendChild(el("p", "study-prompt", "对照一下，你刚才想对了吗？"));
      card.appendChild(wordWrap);
      const revealed = el("div", "revealed");
      const meaning = el("div", "study-meaning");
      word.senses.forEach((sense) => {
        const row = el("div", "sense-row");
        row.appendChild(el("span", "sense-pos", sense.pos || "释义"));
        row.appendChild(el("span", "sense-cn", sense.cn));
        meaning.appendChild(row);
      });
      revealed.appendChild(meaning);
      if (word.example) {
        revealed.appendChild(el("div", "study-divider"));
        const example = el("div", "study-example");
        example.appendChild(el("p", "study-example-label", "IN A SENTENCE"));
        example.appendChild(el("p", "study-example-en", word.example.en));
        example.appendChild(el("p", "study-example-zh", word.example.zh));
        revealed.appendChild(example);
      }
      if (word.phrases && word.phrases.length) {
        const extras = el("div", "study-extras");
        word.phrases.slice(0, 2).forEach((phrase) => extras.appendChild(el("span", "study-extra", `${phrase.en} · ${phrase.zh}`)));
        revealed.appendChild(extras);
      }
      if (word.memory) {
        revealed.appendChild(el("div", "study-divider"));
        const memory = el("div", "study-example");
        memory.appendChild(el("p", "study-example-label", "MEMORY HOOK"));
        memory.appendChild(el("p", "study-example-zh", word.memory));
        revealed.appendChild(memory);
      }
      card.appendChild(revealed);
    }
    body.appendChild(card);

    const footer = el("div", "study-footer");
    if (!session.revealed) {
      const keyboard = el("div", "study-keyboard");
      const span = el("span");
      const kbd = el("kbd", "", "空格");
      span.appendChild(kbd);
      span.appendChild(document.createTextNode("翻面 · 先回忆，再确认"));
      keyboard.appendChild(span);
      footer.appendChild(keyboard);
    } else {
      const rating = el("div", "rating-block");
      rating.appendChild(el("p", "rating-label", "这次的真实感受是？按 1–4 也可以选择"));
      const row = el("div", "rating-row");
      Object.values(Core.RATINGS).forEach((ratingInfo, index) => {
        const previewCard = { ...(state.cards[word.id] || Core.createCard(word.id)), reps: state.cards[word.id] ? state.cards[word.id].reps : 0 };
        const scheduled = Core.schedule(previewCard, ratingInfo.key, new Date());
        const helper = ratingInfo.key === "again" ? "今天" : scheduled.interval === 1 ? "1 天后" : `${scheduled.interval} 天后`;
        const button = el("button", "rating-btn");
        button.type = "button";
        button.dataset.rating = ratingInfo.key;
        button.appendChild(el("b", "", `${index + 1}. ${ratingInfo.label}`));
        button.appendChild(el("small", "", helper));
        button.addEventListener("click", () => rateStudyCard(ratingInfo.key));
        row.appendChild(button);
      });
      rating.appendChild(row);
      footer.appendChild(rating);
      const keyboard = el("div", "study-keyboard");
      keyboard.appendChild(el("span", "", "1 忘记 · 2 模糊 · 3 认识 · 4 很熟 · Esc 退出"));
      footer.appendChild(keyboard);
    }
    body.appendChild(footer);
    const revealButton = card.querySelector(".reveal-btn");
    if (revealButton) window.setTimeout(() => { try { revealButton.focus({ preventScroll: true }); } catch (error) { /* ignore */ } }, 20);
  }

  function revealStudyCard() {
    if (!ui.session) return;
    ui.session.revealed = true;
    renderStudyCard();
  }

  function rateStudyCard(rating) {
    const session = ui.session;
    if (!session || !session.revealed || session.finished) return;
    const item = session.queue[session.index];
    if (!item) return;
    const word = item.word;
    const existing = state.cards[word.id];
    const isNew = !existing || existing.reps === 0;
    const card = Core.schedule(existing || Core.createCard(word.id), rating, new Date());
    state.cards[word.id] = card;
    const daily = Core.dailyRecord(state, Core.todayKey());
    if (isNew) {
      daily.learned += 1;
      session.newAnswered += 1;
    } else {
      daily.reviewed += 1;
      session.reviewAnswered += 1;
    }
    daily.ratings += 1;
    session.answered += 1;
    session.results[rating] += 1;
    session.index += 1;
    session.revealed = false;
    persist();
    vibrate(8);
    renderStudyCard();
  }

  function finishStudy() {
    const session = ui.session;
    if (!session || session.finished) return;
    session.finished = true;
    const elapsed = Math.round((Date.now() - session.startedAt) / 1000);
    const daily = Core.dailyRecord(state, Core.todayKey());
    daily.seconds += Math.min(elapsed, 60 * 60 * 2);
    persist();
    document.removeEventListener("keydown", handleStudyKeys);
    const screen = session.screen;
    const body = screen.querySelector(".study-body");
    clear(body);
    const correct = session.results.good + session.results.easy;
    const total = session.answered;
    const summary = el("div", "session-summary");
    const seal = el("div", "summary-seal");
    seal.appendChild(icon("check"));
    summary.appendChild(seal);
    summary.appendChild(el("h2", "", total === 0 ? "今天先到这里。" : correct >= total * 0.75 ? "这一组，很稳。" : "记住的，正在变多。"));
    summary.appendChild(el("p", "", total === 0 ? "你已经完成了今天的学习安排。" : `这一轮用了 ${Core.formatDuration(elapsed)}。忘记的词会在今天稍后继续出现，别急。`));
    const stats = el("div", "summary-stats");
    [["新词", session.newAnswered], ["复习", session.reviewAnswered], ["正确率", `${total ? Math.round((correct / total) * 100) : 0}%`]].forEach(([label, value]) => {
      const item = el("div", "summary-stat");
      item.appendChild(el("strong", "", typeof value === "number" ? String(value) : value));
      item.appendChild(el("span", "", label));
      stats.appendChild(item);
    });
    summary.appendChild(stats);
    const actions = el("div", "summary-actions");
    const back = makeButton("btn btn-ink", "回到今日", "arrow-left");
    back.addEventListener("click", () => {
      closeStudyOverlay();
      navigate("today");
    });
    actions.appendChild(back);
    const again = makeButton("btn btn-outline", "再学 10 个", "plus");
    again.addEventListener("click", () => {
      closeStudyOverlay();
      startStudy({ extra: true });
    });
    actions.appendChild(again);
    const quiz = makeButton("btn btn-outline", "去做小测", "zap");
    quiz.addEventListener("click", () => {
      closeStudyOverlay();
      startQuiz("quick");
    });
    actions.appendChild(quiz);
    summary.appendChild(actions);
    for (let i = 0; i < 8; i += 1) {
      const confetti = el("span", "summary-confetti");
      confetti.style.left = `${12 + i * 10}%`;
      confetti.style.top = "42%";
      confetti.style.animationDelay = `${i * 0.05}s`;
      confetti.style.background = i % 3 === 0 ? "var(--mint)" : i % 3 === 1 ? "var(--coral)" : "var(--sand)";
      summary.appendChild(confetti);
    }
    body.appendChild(summary);
    updateStudyProgress();
    syncBodyScroll();
  }

  function closeStudyOverlay() {
    document.removeEventListener("keydown", handleStudyKeys);
    const screen = document.querySelector(".study-screen");
    if (screen) screen.remove();
    if (ui.session && !ui.session.finished) {
      const elapsed = Math.round((Date.now() - ui.session.startedAt) / 1000);
      if (elapsed > 5) {
        const daily = Core.dailyRecord(state, Core.todayKey());
        daily.seconds += Math.min(elapsed, 60 * 60 * 2);
        persist();
      }
    }
    ui.session = null;
    syncBodyScroll();
  }

  function requestExitStudy() {
    if (!ui.session) return;
    if (ui.session.finished) {
      closeStudyOverlay();
      renderRoute(ui.route);
      return;
    }
    if (ui.session.answered === 0) {
      closeStudyOverlay();
      renderRoute(ui.route);
      return;
    }
    confirmDialog({
      kicker: "结束本轮",
      title: "要离开这一组吗？",
      body: "已经完成的词会保存。下次打开时，会继续按记忆曲线安排。",
      confirmLabel: "结束本轮",
      cancelLabel: "继续学习"
    }).then((confirmed) => {
      if (confirmed) {
        closeStudyOverlay();
        renderRoute(ui.route);
      }
    });
  }

  function handleStudyKeys(event) {
    if (!ui.session || ui.modal) return;
    if (event.key === "Escape") {
      event.preventDefault();
      requestExitStudy();
      return;
    }
    if (event.key === " " || event.key === "Enter") {
      if (isInteractiveTarget(event.target) && event.target.tagName === "BUTTON") return;
      if (!ui.session.revealed) {
        event.preventDefault();
        revealStudyCard();
      }
      return;
    }
    if (ui.session.revealed && ["1", "2", "3", "4"].includes(event.key)) {
      event.preventDefault();
      const rating = ["again", "hard", "good", "easy"][Number(event.key) - 1];
      rateStudyCard(rating);
    }
  }

  /* ---------------------------------------------------------
     Quiz
     --------------------------------------------------------- */
  function startQuiz(mode) {
    const questions = Core.makeQuiz(WORDS, state, {
      count: 10,
      now: new Date(),
      direction: mode === "listen" ? "en2cn" : undefined
    });
    if (!questions.length) {
      toast("词库还没有准备好，请刷新后再试。", "error");
      return;
    }
    closeModal();
    ui.quiz = {
      mode: mode || "quick",
      questions,
      index: 0,
      correct: 0,
      responses: [],
      locked: false,
      chosen: -1,
      startedAt: Date.now()
    };
    buildQuizOverlay();
    renderQuizQuestion();
    document.addEventListener("keydown", handleQuizKeys);
    syncBodyScroll();
  }

  function buildQuizOverlay() {
    const screen = el("div", "overlay-screen quiz-screen");
    screen.setAttribute("role", "dialog");
    screen.setAttribute("aria-modal", "true");
    screen.setAttribute("aria-label", "随堂小测");
    const header = el("div", "focus-topbar");
    const brand = el("div", "focus-brand");
    const mark = el("span", "brand-mark");
    mark.appendChild(logoMark());
    brand.appendChild(mark);
    brand.appendChild(el("span", "", ui.quiz.mode === "listen" ? "词岸 · 听音辨词" : "词岸 · 随堂小测"));
    header.appendChild(brand);
    const progress = el("div", "focus-progress");
    const meta = el("div", "focus-progress-meta");
    const label = el("span", "", "QUICK CHECK");
    const value = el("b", "", "1 / 10");
    meta.appendChild(label);
    meta.appendChild(value);
    const track = el("div", "progress-track");
    const fill = el("span");
    fill.style.width = "0%";
    track.appendChild(fill);
    progress.appendChild(meta);
    progress.appendChild(track);
    header.appendChild(progress);
    const close = makeButton("focus-close", "", "x");
    close.setAttribute("aria-label", "退出测验");
    close.addEventListener("click", () => {
      closeQuizOverlay();
      renderRoute(ui.route);
    });
    header.appendChild(close);
    screen.appendChild(header);
    const body = el("div", "quiz-body");
    screen.appendChild(body);
    $("overlay-root").appendChild(screen);
    ui.quiz.screen = screen;
    syncBodyScroll();
  }

  function renderQuizQuestion() {
    const quiz = ui.quiz;
    if (!quiz) return;
    if (quiz.index >= quiz.questions.length) {
      finishQuiz();
      return;
    }
    const question = quiz.questions[quiz.index];
    const body = quiz.screen.querySelector(".quiz-body");
    clear(body);
    const meta = el("div", "focus-progress-meta");
    meta.style.maxWidth = "760px";
    meta.style.width = "100%";
    meta.appendChild(el("span", "", `${quiz.mode === "listen" ? "听音辨词" : "QUICK CHECK"} · 第 ${quiz.index + 1} 题`));
    meta.appendChild(el("b", "", `${quiz.index + 1} / ${quiz.questions.length}`));
    body.appendChild(meta);
    const topFill = quiz.screen.querySelector(".focus-progress .progress-track span");
    if (topFill) topFill.style.width = `${(quiz.index / quiz.questions.length) * 100}%`;
    const topValue = quiz.screen.querySelector(".focus-progress-meta b");
    if (topValue) topValue.textContent = `${quiz.index + 1} / ${quiz.questions.length}`;

    const wrap = el("div", "quiz-card");
    const card = el("div", "quiz-question");
    const kicker = el("div", "quiz-kicker");
    if (quiz.mode === "listen") kicker.textContent = "LISTEN & CHOOSE / 听发音，选释义";
    else if (question.direction === "en2cn") kicker.textContent = "READ & CHOOSE / 看英文，选释义";
    else kicker.textContent = "THINK & CHOOSE / 看中文，选英文";
    card.appendChild(kicker);
    if (quiz.mode === "listen") {
      const audioButton = makeButton("btn btn-ink quiz-prompt-audio", "播放发音", "volume");
      audioButton.addEventListener("click", () => speak(question.explanation.word));
      card.appendChild(audioButton);
      card.appendChild(el("p", "quiz-prompt-phonetic", "先听，再选。没听清可以再播一次。"));
      setTimeout(() => speak(question.explanation.word), 250);
    } else {
      const prompt = el("h2", `quiz-prompt${question.direction === "cn2en" ? " is-cn" : ""}`, question.prompt);
      card.appendChild(prompt);
      if (question.direction === "en2cn" && question.phonetic) card.appendChild(el("p", "quiz-prompt-phonetic", phoneticText(question.phonetic)));
    }
    const options = el("div", "quiz-options");
    question.options.forEach((option, index) => {
      const button = el("button", "quiz-option");
      button.type = "button";
      button.disabled = quiz.locked;
      const key = el("span", "option-key", String.fromCharCode(65 + index));
      button.appendChild(key);
      button.appendChild(el("span", "", option.text));
      if (quiz.locked) {
        if (option.correct) button.classList.add("is-correct");
        else if (index === quiz.chosen) button.classList.add("is-wrong");
        else button.classList.add("is-dim");
      }
      button.addEventListener("click", () => answerQuiz(index));
      options.appendChild(button);
    });
    card.appendChild(options);
    wrap.appendChild(card);

    if (quiz.locked) {
      const current = quiz.responses[quiz.responses.length - 1];
      const feedback = el("div", "quiz-feedback");
      const intro = el("b", "", current && current.correct ? "答对了。" : "再记一次，就多一次机会。");
      feedback.appendChild(intro);
      feedback.appendChild(document.createTextNode(` ${question.explanation.word} · ${question.explanation.meaning}`));
      if (question.explanation.example) feedback.appendChild(el("span", "", `　例：${question.explanation.example.en}`));
      wrap.appendChild(feedback);
      const footer = el("div", "quiz-footer");
      footer.appendChild(el("span", "quiz-footer-note", "选择后会立即显示答案"));
      const next = makeButton("btn btn-ink", quiz.index === quiz.questions.length - 1 ? "查看结果" : "下一题", "arrow-right");
      next.addEventListener("click", nextQuizQuestion);
      footer.appendChild(next);
      wrap.appendChild(footer);
    } else {
      const footer = el("div", "quiz-footer");
      footer.appendChild(el("span", "quiz-footer-note", "按 1–4 快速作答"));
      footer.appendChild(el("span", "quiz-footer-note", `${quiz.questions.length} 题 · 约 5 分钟`));
      wrap.appendChild(footer);
    }
    body.appendChild(wrap);
  }

  function answerQuiz(optionIndex) {
    const quiz = ui.quiz;
    if (!quiz || quiz.locked) return;
    const question = quiz.questions[quiz.index];
    const option = question.options[optionIndex];
    if (!option) return;
    quiz.locked = true;
    quiz.chosen = optionIndex;
    if (option.correct) quiz.correct += 1;
    quiz.responses.push({ wordId: question.wordId, correct: option.correct, chosen: option.text, answer: question.options.find((item) => item.correct).text });
    renderQuizQuestion();
  }

  function nextQuizQuestion() {
    if (!ui.quiz || !ui.quiz.locked) return;
    ui.quiz.index += 1;
    ui.quiz.locked = false;
    ui.quiz.chosen = -1;
    renderQuizQuestion();
  }

  function finishQuiz() {
    const quiz = ui.quiz;
    if (!quiz || quiz.finished) return;
    quiz.finished = true;
    document.removeEventListener("keydown", handleQuizKeys);
    const daily = Core.dailyRecord(state, Core.todayKey());
    daily.quizzes += 1;
    daily.quizCorrect += quiz.correct;
    state.quizHistory.push({ at: new Date().toISOString(), total: quiz.questions.length, correct: quiz.correct, mode: quiz.mode === "listen" ? "listening" : "quick" });
    if (state.quizHistory.length > 100) state.quizHistory = state.quizHistory.slice(-100);
    persist();
    const body = quiz.screen.querySelector(".quiz-body");
    clear(body);
    const result = el("div", "quiz-result");
    const score = el("div", "quiz-score", String(quiz.correct));
    score.appendChild(el("small", "", ` / ${quiz.questions.length}`));
    result.appendChild(score);
    const percent = Math.round((quiz.correct / quiz.questions.length) * 100);
    result.appendChild(el("h2", "", percent >= 80 ? "这一轮，记得很牢。" : percent >= 60 ? "基础在长出来。" : "先别急，回炉一次会更稳。"));
    result.appendChild(el("p", "", percent >= 80 ? "继续保持这个节奏。下一步，去把到期词复习一遍。" : "小测不是审判，它只是帮你找到还没稳住的词。错题已经记下，等会儿再见。"));
    if (quiz.responses.some((response) => !response.correct)) {
      const list = el("div", "quiz-review-list");
      quiz.responses.filter((response) => !response.correct).forEach((response) => {
        const word = WORD_BY_ID.get(response.wordId);
        if (!word) return;
        const row = el("div", "quiz-review-row");
        row.appendChild(el("b", "", word.word));
        row.appendChild(el("span", "", shortMeaning(word, 34)));
        row.appendChild(el("em", "", "回炉"));
        list.appendChild(row);
      });
      result.appendChild(list);
    }
    const actions = el("div", "summary-actions");
    const back = makeButton("btn btn-ink", "回到训练场", "arrow-left");
    back.addEventListener("click", () => {
      closeQuizOverlay();
      navigate("training");
    });
    actions.appendChild(back);
    const retry = makeButton("btn btn-outline", "再测一次", "refresh");
    retry.addEventListener("click", () => {
      closeQuizOverlay();
      startQuiz(quiz.mode);
    });
    actions.appendChild(retry);
    result.appendChild(actions);
    body.appendChild(result);
    const progress = quiz.screen.querySelector(".focus-progress-meta b");
    if (progress) progress.textContent = `${quiz.questions.length} / ${quiz.questions.length}`;
    const fill = quiz.screen.querySelector(".focus-progress .progress-track span");
    if (fill) fill.style.width = "100%";
  }

  function closeQuizOverlay() {
    document.removeEventListener("keydown", handleQuizKeys);
    const screen = document.querySelector(".quiz-screen");
    if (screen) screen.remove();
    ui.quiz = null;
    syncBodyScroll();
  }

  function handleQuizKeys(event) {
    if (!ui.quiz || ui.modal) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeQuizOverlay();
      renderRoute(ui.route);
      return;
    }
    if (event.key === "Enter") {
      if (ui.quiz.locked) {
        event.preventDefault();
        nextQuizQuestion();
      }
      return;
    }
    if (!ui.quiz.locked && ["1", "2", "3", "4"].includes(event.key)) {
      event.preventDefault();
      answerQuiz(Number(event.key) - 1);
    }
  }

  /* ---------------------------------------------------------
     Spelling
     --------------------------------------------------------- */
  function startSpelling() {
    const rng = Core.seededRandom(parseInt(Core.hash32(`spell-${Core.todayKey()}`), 16));
    const words = Core.pickSpellingWords(WORDS, state, 8, rng);
    if (!words.length) {
      toast("先学几个词，再来做拼写训练。", "info");
      return;
    }
    closeModal();
    ui.spelling = { words, index: 0, correct: 0, wrong: [], locked: false, startedAt: Date.now() };
    buildSpellingOverlay();
    renderSpellingCard();
    document.addEventListener("keydown", handleSpellingKeys);
    syncBodyScroll();
  }

  function buildSpellingOverlay() {
    const screen = el("div", "overlay-screen spell-screen");
    screen.setAttribute("role", "dialog");
    screen.setAttribute("aria-modal", "true");
    screen.setAttribute("aria-label", "拼写训练");
    const header = el("div", "focus-topbar");
    const brand = el("div", "focus-brand");
    const mark = el("span", "brand-mark");
    mark.appendChild(logoMark());
    brand.appendChild(mark);
    brand.appendChild(el("span", "", "词岸 · 拼写训练"));
    header.appendChild(brand);
    const progress = el("div", "focus-progress");
    const meta = el("div", "focus-progress-meta");
    meta.appendChild(el("span", "", "SPELLING"));
    meta.appendChild(el("b", "", "1 / 8"));
    const track = el("div", "progress-track");
    const fill = el("span");
    fill.style.width = "0%";
    track.appendChild(fill);
    progress.appendChild(meta);
    progress.appendChild(track);
    header.appendChild(progress);
    const close = makeButton("focus-close", "", "x");
    close.setAttribute("aria-label", "退出拼写训练");
    close.addEventListener("click", () => {
      closeSpellingOverlay();
      renderRoute(ui.route);
    });
    header.appendChild(close);
    screen.appendChild(header);
    const body = el("div", "quiz-body");
    screen.appendChild(body);
    $("overlay-root").appendChild(screen);
    ui.spelling.screen = screen;
    syncBodyScroll();
  }

  function renderSpellingCard() {
    const spelling = ui.spelling;
    if (!spelling) return;
    if (spelling.index >= spelling.words.length) {
      finishSpelling();
      return;
    }
    const word = spelling.words[spelling.index];
    const body = spelling.screen.querySelector(".quiz-body");
    clear(body);
    const topValue = spelling.screen.querySelector(".focus-progress-meta b");
    if (topValue) topValue.textContent = `${spelling.index + 1} / ${spelling.words.length}`;
    const topFill = spelling.screen.querySelector(".focus-progress .progress-track span");
    if (topFill) topFill.style.width = `${(spelling.index / spelling.words.length) * 100}%`;

    const card = el("div", "spell-card");
    card.appendChild(el("p", "eyebrow", "FROM MEANING TO WORD"));
    card.appendChild(el("h2", "quiz-prompt is-cn", spelling.index === 0 ? "看中文，拼出英文。" : "下一个。"));
    card.appendChild(el("p", "spell-hint", "不用急。想起几个字母，就先写下来。"));
    const meaning = el("div", "spell-meaning");
    if (word.senses[0] && word.senses[0].pos) meaning.appendChild(el("span", "spell-pos", word.senses[0].pos));
    meaning.appendChild(el("span", "", shortMeaning(word, 50)));
    card.appendChild(meaning);
    card.appendChild(el("p", "spell-hint", `提示：${word.word.length} 个字母，首字母是 ${word.word[0].toUpperCase()}。`));

    if (!spelling.locked) {
      const inputRow = el("div", "spell-input-row");
      const input = document.createElement("input");
      input.className = "spell-input";
      input.type = "text";
      input.autocomplete = "off";
      input.autocapitalize = "none";
      input.spellcheck = false;
      input.placeholder = "在这里拼写…";
      input.setAttribute("aria-label", "拼写答案");
      inputRow.appendChild(input);
      const submit = makeButton("btn btn-ink", "检查拼写");
      submit.addEventListener("click", () => submitSpelling(input.value, input));
      inputRow.appendChild(submit);
      card.appendChild(inputRow);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          submitSpelling(input.value, input);
        }
      });
      const actions = el("div", "spell-actions");
      const skip = makeButton("spell-skip", "想不起来？看答案");
      skip.addEventListener("click", () => revealSpellingAnswer("", true));
      actions.appendChild(skip);
      card.appendChild(actions);
      body.appendChild(card);
      window.setTimeout(() => input.focus({ preventScroll: true }), 40);
    } else {
      const current = spelling.currentResult;
      const result = el("div", `spell-result ${current && current.correct ? "is-ok" : "is-bad"}`);
      result.appendChild(el("b", "", current && current.correct ? "拼对了。" : "再看一眼："));
      result.appendChild(document.createTextNode(` ${word.word} · ${phoneticText(word.phonetic)}`));
      if (word.example) {
        result.appendChild(el("br"));
        result.appendChild(document.createTextNode(`${word.example.en} ${word.example.zh}`));
      }
      card.appendChild(result);
      const actions = el("div", "spell-actions");
      const audio = makeButton("btn btn-outline", "听发音", "volume");
      audio.addEventListener("click", () => speak(word.word));
      actions.appendChild(audio);
      const next = makeButton("btn btn-ink", spelling.index === spelling.words.length - 1 ? "查看结果" : "下一个", "arrow-right");
      next.addEventListener("click", nextSpelling);
      actions.appendChild(next);
      card.appendChild(actions);
      body.appendChild(card);
      window.setTimeout(() => next.focus({ preventScroll: true }), 30);
    }
  }

  function submitSpelling(value, input) {
    const spelling = ui.spelling;
    if (!spelling || spelling.locked) return;
    const word = spelling.words[spelling.index];
    const correct = Core.checkSpelling(value, word);
    if (correct) spelling.correct += 1;
    else spelling.wrong.push(word.id);
    spelling.currentResult = { correct, input: value };
    spelling.locked = true;
    renderSpellingCard();
  }

  function revealSpellingAnswer(value, skipped) {
    const spelling = ui.spelling;
    if (!spelling || spelling.locked) return;
    spelling.wrong.push(spelling.words[spelling.index].id);
    spelling.currentResult = { correct: false, input: value || "", skipped: Boolean(skipped) };
    spelling.locked = true;
    renderSpellingCard();
  }

  function nextSpelling() {
    if (!ui.spelling) return;
    ui.spelling.index += 1;
    ui.spelling.locked = false;
    ui.spelling.currentResult = null;
    renderSpellingCard();
  }

  function finishSpelling() {
    const spelling = ui.spelling;
    if (!spelling || spelling.finished) return;
    spelling.finished = true;
    document.removeEventListener("keydown", handleSpellingKeys);
    const daily = Core.dailyRecord(state, Core.todayKey());
    daily.quizzes += 1;
    daily.quizCorrect += spelling.correct;
    state.quizHistory.push({ at: new Date().toISOString(), total: spelling.words.length, correct: spelling.correct, mode: "spelling" });
    if (state.quizHistory.length > 100) state.quizHistory = state.quizHistory.slice(-100);
    persist();
    const body = spelling.screen.querySelector(".quiz-body");
    clear(body);
    const result = el("div", "quiz-result");
    const score = el("div", "quiz-score", String(spelling.correct));
    score.appendChild(el("small", "", ` / ${spelling.words.length}`));
    result.appendChild(score);
    result.appendChild(el("h2", "", spelling.correct >= spelling.words.length - 1 ? "拼得很稳。" : "写出来，才算真的记住。"));
    result.appendChild(el("p", "", "拼写是把“眼熟”变成“掌握”的一步。错过的词，可以回词库再看一眼。"));
    const actions = el("div", "summary-actions");
    const back = makeButton("btn btn-ink", "回到训练场", "arrow-left");
    back.addEventListener("click", () => {
      closeSpellingOverlay();
      navigate("training");
    });
    actions.appendChild(back);
    const retry = makeButton("btn btn-outline", "再拼一组", "refresh");
    retry.addEventListener("click", () => {
      closeSpellingOverlay();
      startSpelling();
    });
    actions.appendChild(retry);
    result.appendChild(actions);
    body.appendChild(result);
    const value = spelling.screen.querySelector(".focus-progress-meta b");
    if (value) value.textContent = `${spelling.words.length} / ${spelling.words.length}`;
    const fill = spelling.screen.querySelector(".focus-progress .progress-track span");
    if (fill) fill.style.width = "100%";
  }

  function closeSpellingOverlay() {
    document.removeEventListener("keydown", handleSpellingKeys);
    const screen = document.querySelector(".spell-screen");
    if (screen) screen.remove();
    ui.spelling = null;
    syncBodyScroll();
  }

  function handleSpellingKeys(event) {
    if (!ui.spelling || ui.modal) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeSpellingOverlay();
      renderRoute(ui.route);
    }
  }

  /* ---------------------------------------------------------
     Report view
     --------------------------------------------------------- */
  function renderReport() {
    const stats = Core.computeStats(WORDS, state);
    ui.stats = stats;
    setText("report-days", stats.activeDays);
    setText("report-learned", stats.started);
    setText("report-mastered", stats.mastered);
    setText("report-accuracy", stats.retention === null ? "—" : formatPercent(stats.retention));
    setText("report-streak", stats.streak);
    setText("report-week-total", `${stats.week.reduce((sum, day) => sum + day.total, 0)} 词`);
    const overall = stats.started ? Math.round((stats.mastered / Math.max(1, stats.started)) * 100) : 0;
    setText("mastery-overall", `${overall}%`);
    renderHeatmap(stats);
    renderMastery(stats);
    renderTrend(stats);
    renderWeakList(stats);
    refreshShell();
  }

  function renderHeatmap(stats) {
    const heatmap = $("heatmap");
    const months = $("heatmap-months");
    if (!heatmap) return;
    clear(heatmap);
    if (months) clear(months);
    const today = Core.todayKey();
    const todayDate = new Date();
    const startSunday = Core.addDays(today, -((16 * 7) + todayDate.getDay()));
    const cells = [];
    for (let i = 0; i < 17 * 7; i += 1) {
      const key = Core.addDays(startSunday, i);
      const record = state.daily[key];
      const total = record ? record.learned + record.reviewed : 0;
      const cell = el("span", "heat-cell");
      cell.dataset.level = total === 0 ? "0" : total <= 6 ? "1" : total <= 14 ? "2" : total <= 28 ? "3" : "4";
      cell.title = `${key} · 新学 ${record ? record.learned : 0} · 复习 ${record ? record.reviewed : 0}`;
      if (key === today) cell.classList.add("is-today");
      if (key > today) {
        cell.dataset.level = "";
        cell.classList.add("is-future");
      }
      heatmap.appendChild(cell);
      cells.push(key);
    }
    if (months) {
      const monthNames = [];
      let lastMonth = "";
      cells.forEach((key) => {
        const month = key.slice(0, 7);
        if (month !== lastMonth) {
          monthNames.push(`${Number(key.slice(5, 7))}月`);
          lastMonth = month;
        }
      });
      monthNames.slice(-5).forEach((name) => months.appendChild(el("span", "", name)));
    }
  }

  function renderMastery(stats) {
    const list = $("mastery-list");
    if (!list) return;
    clear(list);
    Object.keys(Core.STAGES).forEach((stage) => {
      const stageData = stats.stages[stage];
      const total = stageData ? stageData.total : Core.STAGES[stage].total;
      const mastered = stageData ? stageData.mastered : 0;
      const item = el("div", "mastery-item");
      const head = el("div", "mastery-item-head");
      head.appendChild(el("span", "", `${Core.STAGES[stage].label} · ${mastered} / ${total}`));
      head.appendChild(el("b", "", formatPercent(mastered / Math.max(1, total))));
      item.appendChild(head);
      const track = el("div", "progress-track");
      const fill = el("span");
      fill.style.width = `${(mastered / Math.max(1, total)) * 100}%`;
      track.appendChild(fill);
      item.appendChild(track);
      list.appendChild(item);
    });
  }

  function renderTrend(stats) {
    const chart = $("trend-chart");
    if (!chart) return;
    clear(chart);
    const max = Math.max(1, ...stats.week.map((day) => day.total));
    stats.week.forEach((day) => {
      const wrap = el("div", "trend-bar");
      const bar = el("span");
      bar.style.height = `${Math.max(2, (day.total / max) * 100)}%`;
      wrap.appendChild(bar);
      const value = el("span", "trend-value", day.total ? String(day.total) : "");
      value.style.bottom = `${Math.max(2, (day.total / max) * 100) + 3}%`;
      wrap.appendChild(value);
      wrap.appendChild(el("small", "", day.weekday));
      chart.appendChild(wrap);
    });
  }

  function renderWeakList(stats) {
    const list = $("weak-list");
    if (!list) return;
    clear(list);
    const weak = stats.weakCards.slice(0, 5);
    setText("weak-total", `${stats.weak} 个`);
    const button = $("open-weak");
    if (!weak.length) {
      list.appendChild(el("p", "empty-copy", "还没有反复忘记的词。\n开始学习后，这里会自动收集。"));
      if (button) button.disabled = true;
      return;
    }
    if (button) button.disabled = false;
    weak.forEach((card) => {
      const word = WORD_BY_ID.get(card.id);
      if (!word) return;
      const row = el("div", "weak-row");
      row.appendChild(el("b", "", word.word));
      row.appendChild(el("span", "", shortMeaning(word, 30)));
      row.appendChild(el("em", "", `忘 ${card.lapses} 次`));
      list.appendChild(row);
    });
  }

  /* ---------------------------------------------------------
     Settings + data portability
     --------------------------------------------------------- */
  function renderSettings() {
    const dailySelect = $("setting-daily-new");
    const levelSelect = $("setting-level");
    const themeSelect = $("setting-theme");
    const dateInput = $("setting-target-date");
    if (dateInput) dateInput.value = state.settings.targetDate;
    if (dailySelect) dailySelect.value = String(state.settings.dailyNew);
    if (levelSelect) levelSelect.value = state.settings.level;
    if (themeSelect) themeSelect.value = state.settings.theme;
    updatePaceNote();
    updateStorageNote();
    runSecurityChecks();
  }

  function updatePaceNote() {
    const select = $("setting-daily-new");
    if (!select) return;
    const dailyNew = Number(select.value) || state.settings.dailyNew;
    const dateInput = $("setting-target-date");
    const targetDate = dateInput && Core.isValidDayKey(dateInput.value) ? dateInput.value : state.settings.targetDate;
    const daysLeft = Core.daysUntil(targetDate);
    const needed = Math.ceil(WORDS.length / Math.max(1, dailyNew));
    let text = `${dailyNew} 个/天，约 ${needed} 天走完 3,000 词。`;
    if (needed > Math.max(0, daysLeft - 30)) text += " 按当前日期，时间偏紧，建议增加每日词量或提前开始。";
    else text += ` 还能留出约 ${Math.max(0, daysLeft - needed)} 天复习。`;
    setText("pace-note", text);
  }

  function updateStorageNote() {
    let size = 0;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY) || "";
      size = new Blob([raw]).size;
    } catch (error) {
      size = 0;
    }
    setText("storage-note", `本地存储使用情况：约 ${(size / 1024).toFixed(1)} KB · 只保存在当前浏览器`);
  }

  async function saveSettings() {
    const dateInput = $("setting-target-date");
    const dailySelect = $("setting-daily-new");
    const levelSelect = $("setting-level");
    const themeSelect = $("setting-theme");
    const targetDate = dateInput && Core.isValidDayKey(dateInput.value) ? dateInput.value : state.settings.targetDate;
    state.settings.targetDate = targetDate >= "2026-01-01" && targetDate <= "2035-12-31" ? targetDate : "2028-03-25";
    state.settings.dailyNew = Math.max(1, Math.min(100, Number(dailySelect && dailySelect.value) || 12));
    state.settings.level = levelSelect && ["zero", "basic", "review"].includes(levelSelect.value) ? levelSelect.value : "zero";
    state.settings.theme = themeSelect && ["system", "light", "dark"].includes(themeSelect.value) ? themeSelect.value : "system";
    applyTheme(state.settings.theme);
    persist();
    show($("settings-saved"), true);
    window.setTimeout(() => show($("settings-saved"), false), 1800);
    updatePaceNote();
    toast("设置已保存。", "success");
  }

  async function exportData() {
    try {
      const checksum = await Core.checksumOf(state);
      const payload = {
        app: "wordshore",
        schemaVersion: Core.SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        checksum,
        state
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `词岸备份-${Core.todayKey()}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1200);
      toast("备份已导出。", "success");
    } catch (error) {
      toast("导出失败，请稍后重试。", "error");
    }
  }

  async function importData(file) {
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      toast("备份文件过大，已拒绝导入。", "error");
      return;
    }
    let parsed;
    try {
      const text = await file.text();
      parsed = JSON.parse(text);
    } catch (error) {
      toast("文件不是有效的 JSON，已拒绝导入。", "error");
      return;
    }
    if (!parsed || parsed.app !== "wordshore" || !parsed.state || parsed.schemaVersion !== 1) {
      toast("这不是词岸生成的备份文件。", "error");
      return;
    }
    if (!parsed.checksum || !parsed.checksum.algorithm || !parsed.checksum.value) {
      toast("备份缺少完整性指纹，已取消导入。", "error");
      return;
    }
    let checksum;
    try {
      checksum = await Core.checksumOf(parsed.state);
    } catch (error) {
      toast("当前环境无法校验备份指纹，已取消导入。", "error");
      return;
    }
    if (checksum.algorithm !== parsed.checksum.algorithm || checksum.value !== parsed.checksum.value) {
      toast("备份校验不通过，文件可能已损坏或被修改。", "error");
      return;
    }
    const clean = Core.sanitizeState(parsed.state, WORD_IDS);
    const count = Object.keys(clean.cards).length;
    const confirmed = await confirmDialog({
      kicker: "恢复备份",
      title: "用这份备份替换当前进度？",
      body: `备份包含 ${count.toLocaleString("zh-CN")} 个已学词、${Object.keys(clean.daily).length} 天学习记录。当前浏览器里的进度会被覆盖。`,
      confirmLabel: "导入并替换"
    });
    if (!confirmed) return;
    state = clean;
    state.settings.onboarded = true;
    persist();
    closeModal();
    renderRoute(ui.route);
    toast("备份已恢复。", "success");
  }

  async function resetData() {
    const confirmed = await confirmDialog({
      kicker: "清空学习记录",
      title: "确定要重新开始吗？",
      body: "会删除当前浏览器中的学习进度、收藏和小测记录。词库和设置会保留。此操作无法撤销，建议先导出备份。",
      confirmLabel: "清空记录",
      danger: true
    });
    if (!confirmed) return;
    const settings = { ...state.settings, onboarded: true };
    state = Core.createDefaultState();
    state.settings = settings;
    persist();
    ui.wordOfDay = null;
    renderRoute(ui.route);
    toast("学习记录已清空。", "success");
  }

  /* ---------------------------------------------------------
     Security checks
     --------------------------------------------------------- */
  function cspCheck() {
    const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    const content = meta ? meta.getAttribute("content") || "" : "";
    const required = ["default-src 'self'", "script-src 'self'", "object-src 'none'", "connect-src 'none'"];
    const missing = required.filter((token) => !content.includes(token));
    return {
      key: "csp",
      title: "严格内容安全策略",
      ok: missing.length === 0,
      detail: missing.length ? `缺少：${missing.join("、")}` : "CSP 已启用 · 禁止外部脚本与外部连接"
    };
  }

  async function dataCheck() {
    const ids = new Set();
    let structureOk = WORDS.length === 3000 && META.count === 3000;
    let sensesOk = true;
    WORDS.forEach((word) => {
      if (!word.id || ids.has(word.id) || !word.word || !word.senses || !word.senses.length) structureOk = false;
      ids.add(word.id);
      if (!word.senses.some((sense) => sense.cn)) sensesOk = false;
    });
    const stages = WORDS.reduce((acc, word) => { acc[word.stage] = (acc[word.stage] || 0) + 1; return acc; }, {});
    structureOk = structureOk && stages.entry === 2100 && stages.core === 500 && stages.extend === 400 && sensesOk;
    let hashOk = false;
    let hashDetail = "结构校验通过";
    try {
      const digest = await Core.checksumOf(Core.canonicalDataPayload(WORDS));
      if (digest.algorithm === "SHA-256") {
        hashOk = digest.value === META.integrity;
        hashDetail = hashOk ? "3,000 词 · SHA-256 指纹一致" : "词库指纹不一致";
      } else {
        hashDetail = "结构校验通过 · 当前环境不支持 SHA-256";
      }
    } catch (error) {
      hashDetail = "结构校验通过 · 指纹计算不可用";
    }
    return { key: "data", title: "词库完整性", ok: structureOk && (hashOk || hashDetail.includes("结构校验通过")), detail: hashDetail };
  }

  function storageCheck() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY) || "";
      const bytes = new Blob([raw]).size;
      const parsed = raw ? JSON.parse(raw) : null;
      const valid = !raw || (parsed && typeof parsed === "object" && parsed.cards && typeof parsed.cards === "object");
      return { key: "storage", title: "本地数据与会话", ok: valid && bytes < 4.5 * 1024 * 1024, detail: `${(bytes / 1024).toFixed(1)} KB · 仅存于本机浏览器` };
    } catch (error) {
      return { key: "storage", title: "本地数据与会话", ok: false, detail: "无法读取本地存储（可能被浏览器禁用）" };
    }
  }

  function networkCheck() {
    const loaded = [];
    const blocked = [];
    try {
      const entries = performance.getEntriesByType("resource") || [];
      entries.forEach((entry) => {
        try {
          const url = new URL(entry.name, window.location.href);
          if (url.origin === window.location.origin) return;
          // A CSP-blocked resource has no response/bytes. A loaded resource
          // (even from cache) carries a response status or body bytes.
          const completed = entry.responseStatus > 0 || entry.encodedBodySize > 0 || entry.transferSize > 0;
          (completed ? loaded : blocked).push(entry.name);
        } catch (error) { /* ignore invalid URL */ }
      });
      // Element scan catches injected cross-origin tags that never got a
      // resource-timing entry. They are treated as blocked only when CSP is
      // present; otherwise they count as an attempted external load.
      const cspMeta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
      $$("script[src], link[href], img[src], iframe[src]").forEach((node) => {
        const value = node.getAttribute("src") || node.getAttribute("href");
        if (!value) return;
        try {
          const url = new URL(value, window.location.href);
          if (url.protocol !== "http:" && url.protocol !== "https:") return;
          if (url.origin === window.location.origin) return;
          const known = entries.some((entry) => entry.name === value);
          if (!known) (cspMeta ? blocked : loaded).push(value);
        } catch (error) { /* ignore */ }
      });
    } catch (error) { /* ignore */ }
    const uniqueLoaded = Array.from(new Set(loaded));
    const uniqueBlocked = Array.from(new Set(blocked));
    let detail = "0 个成功跨源请求 · 完全离线可用";
    if (uniqueLoaded.length) detail = `发现 ${uniqueLoaded.length} 个成功跨源请求`;
    else if (uniqueBlocked.length) detail = `CSP 已拦截 ${uniqueBlocked.length} 个跨源资源 · 成功请求 0`;
    return { key: "network", title: "外部请求监控", ok: uniqueLoaded.length === 0, detail };
  }

  async function runSecurityChecks() {
    const token = ++ui.securityToken;
    const checks = [cspCheck(), storageCheck(), networkCheck()];
    let dataResult;
    try {
      dataResult = await dataCheck();
    } catch (error) {
      dataResult = { key: "data", title: "词库完整性", ok: false, detail: "校验失败" };
    }
    if (token !== ui.securityToken) return;
    checks.splice(1, 0, dataResult);
    const allOk = checks.every((check) => check.ok);
    const at = new Date();
    ui.security = { checks, allOk, at };
    updateSecurityUI();
  }

  function updateSecurityUI() {
    const security = ui.security;
    if (!security) return;
    const at = security.at.toLocaleString("zh-CN", { hour12: false });
    setText("security-time", `上次检查：${at}`);
    setText("security-page-time", `上次检查：${at}`);
    const status = $("security-status-pill");
    if (status) {
      status.textContent = security.allOk ? "运行中" : "需注意";
      status.classList.toggle("is-ok", security.allOk);
    }
    security.checks.forEach((check) => {
      const node = document.querySelector(`[data-check="${check.key}"]`);
      if (node) {
        node.textContent = check.ok ? "通过" : "需注意";
        node.classList.toggle("is-warn", !check.ok);
        node.classList.remove("is-pending");
        node.title = check.detail;
      }
    });
    const detail = $("security-detail-list");
    if (detail) {
      clear(detail);
      security.checks.forEach((check) => {
        const item = el("div", "security-detail-item");
        item.appendChild(icon(check.ok ? "check" : "alert"));
        item.appendChild(el("span", "", `${check.title} · ${check.detail}`));
        item.appendChild(el("b", "", check.ok ? "PASS" : "CHECK"));
        detail.appendChild(item);
      });
    }
  }

  function renderSecurityPage() {
    runSecurityChecks();
    updateSecurityUI();
  }

  /* ---------------------------------------------------------
     Guide and method dialogs
     --------------------------------------------------------- */
  function openGuide() {
    const body = el("div");
    const paragraph = el("p");
    paragraph.appendChild(document.createTextNode("零基础不等于“从字母表硬背到 Z”。先用最常用的词建立英语的“手感”，再回到考纲，把不熟的补上。词岸把 3,000 个词分成三层，每天只安排一个小队。"));
    body.appendChild(paragraph);
    const steps = el("div");
    steps.style.marginTop = "14px";
    [
      ["01", "先认词，不拼写", "第一遍只要求看见英文能想起中文。拼写会在后面的训练里自然出现。"],
      ["02", "每天 12 个，不断线", "以 12 个/天计算，250 天可以走完第一轮；到 2028 年 3 月前还有充足时间做两轮复习。"],
      ["03", "按节奏回来", "新词会在 1、3、7、15、30 天后再次出现。忘记不是失败，是系统正在找到你的薄弱点。"],
      ["04", "用例句固定用法", "只背中文意思很容易“认识但不会用”。每个词的例句，尽量读出声。"],
      ["05", "考前看真题语境", "冲刺阶段减少新词，把时间留给真题阅读、翻译和高频短语。"]
    ].forEach(([number, title, text]) => {
      const row = el("div");
      row.style.display = "flex";
      row.style.gap = "10px";
      row.style.padding = "10px 0";
      row.style.borderBottom = "1px solid var(--line)";
      const badge = el("span", "", number);
      badge.style.fontFamily = "var(--font-display)";
      badge.style.color = "var(--coral-deep)";
      badge.style.minWidth = "22px";
      row.appendChild(badge);
      const copy = el("div");
      copy.appendChild(el("b", "", title));
      const small = el("p", "", text);
      small.style.marginTop = "2px";
      small.style.fontSize = "10px";
      copy.appendChild(small);
      row.appendChild(copy);
      steps.appendChild(row);
    });
    body.appendChild(steps);
    openDialog({
      kicker: "ZERO-BASE FIELD NOTES",
      title: "零基础，先学什么？",
      body,
      actions: [{ label: "开始今天的学习", className: "btn btn-ink", icon: "arrow-right", onClick: () => startStudy({ mode: "study" }) }]
    });
  }

  function openMethod() {
    const body = el("div");
    const p = el("p");
    p.appendChild(document.createTextNode("词岸使用一套轻量的间隔重复模型：它不是按“学过一次”来算，而是按你每次回忆的难易程度，安排下一次见面的时间。"));
    body.appendChild(p);
    const table = el("div");
    table.style.marginTop = "14px";
    table.style.borderTop = "1px solid var(--line)";
    [
      ["忘记了", "回到今天", "重新建立第一印象"],
      ["有点模糊", "1 天后", "缩短间隔，再巩固"],
      ["认识", "1 → 3 → 7 → 15 → 30 天", "逐步拉长，形成长期记忆"],
      ["很熟", "3 → 7 天后继续拉长", "适合已有基础的词"]
    ].forEach(([label, interval, note]) => {
      const row = el("div");
      row.style.display = "flex";
      row.style.alignItems = "baseline";
      row.style.gap = "10px";
      row.style.padding = "9px 0";
      row.style.borderBottom = "1px solid var(--line)";
      const strong = el("b", "", label);
      strong.style.minWidth = "72px";
      strong.style.fontSize = "10px";
      row.appendChild(strong);
      row.appendChild(el("span", "", interval));
      const small = el("span", "", note);
      small.style.marginLeft = "auto";
      small.style.color = "var(--muted-2)";
      small.style.fontSize = "8px";
      row.appendChild(small);
      table.appendChild(row);
    });
    body.appendChild(table);
    body.appendChild(el("p", "", "这个模型只做学习辅助，不承诺记忆效果，也不替代老师、教材或真题训练。"));
    openDialog({ kicker: "HOW IT WORKS", title: "复习算法", body, actions: [{ label: "知道了", className: "btn btn-ink" }] });
  }

  function openAbout() {
    const body = el("div");
    body.appendChild(el("p", "", "词岸是一个为山东省 2028 年专升本英语考试准备的单页学习工作台。它把官方词表、开放词典数据、间隔复习和本地优先的安全设计放在一起，适合零基础起步。"));
    body.appendChild(el("p", "", "离线运行、无需登录、不上传数据。学习进度保存在当前浏览器的 localStorage 中，换浏览器或清理浏览器数据前请先导出备份。"));
    const info = el("div");
    info.style.marginTop = "12px";
    info.style.padding = "12px";
    info.style.borderRadius = "9px";
    info.style.background = "var(--bg)";
    info.style.fontSize = "9px";
    info.style.lineHeight = "1.8";
    info.appendChild(el("div", "", `数据版本：${META.version} · 构建于 ${META.builtAt}`));
    info.appendChild(el("div", "", "词表：教育部《高等职业教育专科英语课程标准（2021 年版）》附录 3,000 词"));
    info.appendChild(el("div", "", "释义/例句：ECDICT（MIT）与 CET4 / 高中开放词典数据"));
    info.appendChild(el("div", "", "安全提示：这是应用层防护，不替代 Windows Defender 或系统防火墙。"));
    body.appendChild(info);
    openDialog({ kicker: "ABOUT WORDSHORE", title: "词岸 v1.0", body, actions: [{ label: "开始学习", className: "btn btn-ink" }] });
  }

  /* ---------------------------------------------------------
     Speech
     --------------------------------------------------------- */
  function chooseVoice() {
    if (!window.speechSynthesis) return null;
    if (speechVoice) return speechVoice;
    const voices = window.speechSynthesis.getVoices();
    speechVoice = voices.find((voice) => /en-US/i.test(voice.lang) && /Google|Samantha|Microsoft/i.test(voice.name))
      || voices.find((voice) => /en-GB/i.test(voice.lang))
      || voices.find((voice) => /^en/i.test(voice.lang))
      || null;
    return speechVoice;
  }

  function speak(text) {
    if (!text) return;
    if (!window.speechSynthesis) {
      toast("当前浏览器不支持语音朗读。", "info");
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(String(text));
      utterance.lang = "en-US";
      utterance.rate = 0.82;
      utterance.pitch = 1;
      const voice = chooseVoice();
      if (voice) utterance.voice = voice;
      window.speechSynthesis.speak(utterance);
    } catch (error) {
      toast("发音暂不可用。", "info");
    }
  }

  /* ---------------------------------------------------------
     Initial event bindings
     --------------------------------------------------------- */
  function bindEvents() {
    window.addEventListener("hashchange", handleRoute);
    document.addEventListener("click", (event) => {
      const routeNode = event.target.closest("[data-route]");
      if (!routeNode) return;
      event.preventDefault();
      navigate(routeNode.dataset.route);
    });

    $("theme-toggle").addEventListener("click", toggleTheme);
    $("hero-start").addEventListener("click", () => startStudy({ mode: "study" }));
    $("today-start").addEventListener("click", () => startStudy({ mode: "study" }));
    $("mobile-study").addEventListener("click", () => startStudy({ mode: "study" }));
    $("wod-audio").addEventListener("click", () => speak(ui.wordOfDay ? ui.wordOfDay.word : "shore"));
    $("wod-open").addEventListener("click", () => {
      if (ui.wordOfDay) openWordDetail(ui.wordOfDay.id);
    });
    $("open-guide").addEventListener("click", openGuide);
    $("open-method").addEventListener("click", openMethod);
    $("open-about").addEventListener("click", openAbout);

    $("mode-study").addEventListener("click", () => startStudy({ mode: "study" }));
    $("mode-review").addEventListener("click", () => startStudy({ mode: "review" }));
    $("mode-quiz").addEventListener("click", () => startQuiz("quick"));
    $("mode-spell").addEventListener("click", startSpelling);
    $("mode-listen").addEventListener("click", () => startQuiz("listen"));
    $("mode-weak").addEventListener("click", () => startStudy({ mode: "weak" }));
    $("open-weak").addEventListener("click", () => startStudy({ mode: "weak" }));

    $("word-search").addEventListener("input", (event) => {
      ui.filters.query = event.target.value.trim();
      ui.libraryLimit = 80;
      window.clearTimeout(ui.searchTimer);
      ui.searchTimer = window.setTimeout(renderLibrary, 110);
    });
    $("filter-toggle").addEventListener("click", () => {
      const panel = $("filter-panel");
      const expanded = $("filter-toggle").getAttribute("aria-expanded") === "true";
      show(panel, !expanded);
      $("filter-toggle").setAttribute("aria-expanded", String(!expanded));
    });
    $$('[data-filter-group="stage"] .chip').forEach((button) => {
      button.addEventListener("click", () => {
        ui.filters.stage = button.dataset.filterValue;
        ui.libraryLimit = 80;
        renderLibrary();
      });
    });
    $$('[data-filter-group="status"] .chip').forEach((button) => {
      button.addEventListener("click", () => {
        ui.filters.status = button.dataset.filterValue;
        ui.libraryLimit = 80;
        renderLibrary();
      });
    });
    $("reset-filters").addEventListener("click", () => {
      ui.filters = { query: "", stage: "all", status: "all", letter: "all" };
      ui.libraryLimit = 80;
      const input = $("word-search");
      if (input) input.value = "";
      renderLibrary();
    });
    $("clear-search").addEventListener("click", () => {
      ui.filters.query = "";
      const input = $("word-search");
      if (input) input.value = "";
      renderLibrary();
    });
    $("load-more").addEventListener("click", () => {
      ui.libraryLimit += 80;
      renderLibrary();
    });
    $("view-list-btn").addEventListener("click", () => {
      ui.libraryMode = "list";
      renderLibrary();
    });
    $("view-cards-btn").addEventListener("click", () => {
      ui.libraryMode = "cards";
      renderLibrary();
    });

    $("save-settings").addEventListener("click", saveSettings);
    $("setting-daily-new").addEventListener("change", updatePaceNote);
    $("setting-target-date").addEventListener("change", updatePaceNote);
    $("setting-theme").addEventListener("change", (event) => {
      state.settings.theme = event.target.value;
      applyTheme(state.settings.theme);
      persist();
    });
    $("export-data").addEventListener("click", exportData);
    $("import-data").addEventListener("click", () => $("import-file").click());
    $("import-file").addEventListener("change", async (event) => {
      const file = event.target.files && event.target.files[0];
      event.target.value = "";
      await importData(file);
    });
    $("reset-data").addEventListener("click", resetData);
    $("run-security-check").addEventListener("click", () => {
      toast("正在重新检查本地护盾…", "info");
      runSecurityChecks();
    });
    $("security-recheck").addEventListener("click", () => {
      toast("正在重新检查本地护盾…", "info");
      runSecurityChecks();
    });

    document.addEventListener("keydown", (event) => {
      const tag = event.target && event.target.tagName;
      const inField = ["INPUT", "TEXTAREA", "SELECT"].includes(tag) || (event.target && event.target.isContentEditable);
      if (event.key === "/" && !inField && !ui.session && !ui.quiz && !ui.spelling && !ui.modal) {
        event.preventDefault();
        if (ui.route !== "words") navigate("words");
        window.setTimeout(() => { const input = $("word-search"); if (input) input.focus(); }, 30);
      }
    });

    if (window.matchMedia) {
      const query = window.matchMedia("(prefers-color-scheme: dark)");
      const listener = () => {
        if (state && state.settings.theme === "system") applyTheme("system");
      };
      if (typeof query.addEventListener === "function") query.addEventListener("change", listener);
      else if (typeof query.addListener === "function") query.addListener(listener);
    }
    if (window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = () => {
        speechVoice = null;
        chooseVoice();
      };
    }
    window.addEventListener("beforeunload", () => persist());
  }

  /* ---------------------------------------------------------
     Demo data (only via ?demo=1, never persisted)
     --------------------------------------------------------- */
  function buildDemoState() {
    const demo = Core.createDefaultState();
    demo.settings.onboarded = true;
    demo.settings.dailyNew = 12;
    demo.settings.level = "zero";
    demo.settings.targetDate = META.defaultTargetDate;
    const today = Core.todayKey();
    const order = WORDS.slice().sort(Core.learnerOrder);
    const selected = order.slice(0, 286);
    selected.forEach((word, index) => {
      const daysAgo = 2 + (index % 38);
      const firstSeen = Core.addDays(today, -daysAgo);
      const mastered = index % 5 === 0;
      const reps = mastered ? 5 : 1 + (index % 4);
      const interval = mastered ? 38 + (index % 20) : [1, 3, 7, 15][index % 4];
      let dueOffset;
      if (mastered) dueOffset = 20 + (index % 20);
      else if (index % 7 === 0) dueOffset = -1;
      else dueOffset = (index % 5) - 1;
      const card = Core.createCard(word.id);
      card.firstSeen = firstSeen;
      card.lastReviewed = Core.addDays(today, -Math.max(1, index % 4));
      card.interval = interval;
      card.ease = 2.35 + (index % 4) * 0.08;
      card.reps = reps;
      card.lapses = index % 9 === 0 ? 2 : index % 4 === 0 ? 1 : 0;
      card.againCount = card.lapses;
      card.hardCount = index % 6 === 0 ? 1 : 0;
      card.goodCount = mastered ? 4 : 1 + (index % 2);
      card.easyCount = mastered ? 2 : 0;
      card.lastRating = index % 11 === 0 ? "again" : index % 3 === 0 ? "good" : "easy";
      card.manualMastered = mastered;
      card.due = Core.addDays(today, dueOffset);
      demo.cards[word.id] = card;
    });
    demo.favorites = selected.slice(0, 8).map((word) => word.id);
    demo.daily = {};
    for (let day = 34; day >= 0; day -= 1) {
      const key = Core.addDays(today, -day);
      if (day === 13 || day === 29) continue;
      const learned = day < 8 ? (day % 4 === 0 ? 12 : 6) : 4 + (day % 9);
      const reviewed = day < 8 ? 10 + (day % 12) : 5 + (day % 20);
      demo.daily[key] = { learned, reviewed, ratings: learned + reviewed, quizzes: day % 5 === 0 ? 1 : 0, quizCorrect: day % 5 === 0 ? 8 : 0, seconds: (learned + reviewed) * 22 };
    }
    demo.daily[today].learned = 6;
    demo.daily[today].reviewed = 12;
    demo.daily[today].ratings = 18;
    demo.daily[today].quizzes = 1;
    demo.daily[today].quizCorrect = 8;
    demo.quizHistory = [
      { at: new Date(Date.now() - 86400000).toISOString(), total: 10, correct: 8, mode: "quick" },
      { at: new Date(Date.now() - 2 * 86400000).toISOString(), total: 8, correct: 6, mode: "spelling" },
      { at: new Date(Date.now() - 4 * 86400000).toISOString(), total: 10, correct: 9, mode: "listening" }
    ];
    return demo;
  }

  /* ---------------------------------------------------------
     Init
     --------------------------------------------------------- */
  function init() {
    buildLetterFilter();
    bindEvents();
    state = ui.demo ? buildDemoState() : loadState();
    if (previewMode) state.settings.onboarded = true;
    if (params.get("theme") === "dark") state.settings.theme = "dark";
    if (params.get("theme") === "light") state.settings.theme = "light";
    applyTheme(state.settings.theme);
    handleRoute();
    if (!state.settings.onboarded) buildOnboarding();
    if (!previewMode && !demoMode && "serviceWorker" in navigator && /^https?:$/.test(window.location.protocol)) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
    refreshShell();
    window.setInterval(() => {
      if (ui.route === "today") {
        const days = Core.daysUntil(state.settings.targetDate);
        setText("days-left", days.toLocaleString("zh-CN"));
        refreshShell();
      }
    }, 60 * 1000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
