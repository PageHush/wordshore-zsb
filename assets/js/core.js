/* =========================================================
   词岸 · core.js
   Pure application logic. No DOM, no network, no third parties.
   It can be loaded in a browser or required from Node for tests.
   ========================================================= */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.WSCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const SCHEMA_VERSION = 1;
  const DAY_MS = 86400000;
  const MISSING_FREQ = 999999;
  const STAGES = Object.freeze({
    entry: Object.freeze({ key: "entry", label: "入门层", total: 2100, order: 0 }),
    core: Object.freeze({ key: "core", label: "核心层", total: 500, order: 1 }),
    extend: Object.freeze({ key: "extend", label: "拓展层", total: 400, order: 2 })
  });
  const RATINGS = Object.freeze({
    again: Object.freeze({ key: "again", label: "忘记了", helper: "今天再来", tone: "again" }),
    hard: Object.freeze({ key: "hard", label: "有点模糊", helper: "明天再见", tone: "hard" }),
    good: Object.freeze({ key: "good", label: "认识", helper: "按计划复习", tone: "good" }),
    easy: Object.freeze({ key: "easy", label: "很熟", helper: "拉长间隔", tone: "easy" })
  });
  const POS_LABELS = Object.freeze({
    "n.": "名词", "v.": "动词", "adj.": "形容词", "adv.": "副词",
    "prep.": "介词", "pron.": "代词", "conj.": "连词", "art.": "冠词",
    "aux.": "助动词", "num.": "数词", "int.": "感叹词", "abbr.": "缩写",
    "phr.": "短语", "": "释义"
  });
  const DEFAULT_SETTINGS = Object.freeze({
    targetDate: "2028-03-25",
    dailyNew: 12,
    level: "zero",
    theme: "system",
    sound: true,
    onboarded: false
  });
  const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const WEEKDAYS_SHORT = ["日", "一", "二", "三", "四", "五", "六"];

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function toNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function todayKey(date) {
    const d = date instanceof Date ? date : (date ? new Date(date) : new Date());
    if (Number.isNaN(d.getTime())) return todayKey(new Date());
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0")
    ].join("-");
  }

  function dayParts(key) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ""));
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const check = new Date(year, month - 1, day, 12, 0, 0, 0);
    if (check.getFullYear() !== year || check.getMonth() !== month - 1 || check.getDate() !== day) return null;
    return { year, month, day };
  }

  function isValidDayKey(key) {
    return Boolean(dayParts(key));
  }

  function dateFromKey(key) {
    const parts = dayParts(key);
    if (!parts) return null;
    return new Date(parts.year, parts.month - 1, parts.day, 12, 0, 0, 0);
  }

  function addDays(key, amount) {
    const parts = dayParts(key);
    if (!parts) return key;
    const d = new Date(parts.year, parts.month - 1, parts.day + amount, 12, 0, 0, 0);
    return todayKey(d);
  }

  function daysBetween(fromKey, toKey) {
    const a = dayParts(fromKey);
    const b = dayParts(toKey);
    if (!a || !b) return 0;
    const aUtc = Date.UTC(a.year, a.month - 1, a.day);
    const bUtc = Date.UTC(b.year, b.month - 1, b.day);
    return Math.round((bUtc - aUtc) / DAY_MS);
  }

  function daysUntil(targetKey, now) {
    return Math.max(0, daysBetween(todayKey(now), targetKey));
  }

  function formatDateCN(key, includeYear) {
    const parts = dayParts(key);
    if (!parts) return "";
    return `${includeYear ? `${parts.year} 年 ` : ""}${parts.month} 月 ${parts.day} 日`;
  }

  function formatDateShort(key) {
    const parts = dayParts(key);
    if (!parts) return "";
    return `${parts.month}月${parts.day}日`;
  }

  function weekdayCN(key) {
    const date = dateFromKey(key);
    return date ? WEEKDAYS[date.getDay()] : "";
  }

  function weekdayShort(key) {
    const date = dateFromKey(key);
    return date ? WEEKDAYS_SHORT[date.getDay()] : "";
  }

  function formatDuration(seconds) {
    const total = Math.max(0, Math.round(toNumber(seconds, 0)));
    if (total < 60) return `${total} 秒`;
    const minutes = Math.round(total / 60);
    if (minutes < 60) return `${minutes} 分钟`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
  }

  function normalizeText(value) {
    if (value === null || value === undefined) return "";
    return String(value)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[’‘]/g, "'")
      .replace(/[–—−]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function hash32(value) {
    let hash = 2166136261;
    const text = String(value);
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function canonicalDataPayload(words) {
    return (words || []).map((word) => [
      word.id,
      word.word,
      word.label,
      word.stage,
      word.phonetic || "",
      (word.senses || []).map((sense) => `${sense.pos || ""}:${sense.cn || ""}`).join("|"),
      word.example && word.example.en ? word.example.en : ""
    ].join("\x1f")).join("\n");
  }

  function canonicalState(state) {
    function sortValue(value) {
      if (Array.isArray(value)) return value.map(sortValue);
      if (value && typeof value === "object") {
        const out = {};
        Object.keys(value).sort().forEach((key) => { out[key] = sortValue(value[key]); });
        return out;
      }
      return value;
    }
    return JSON.stringify(sortValue(state));
  }

  async function sha256Hex(text) {
    if (!globalThis.crypto || !globalThis.crypto.subtle || typeof globalThis.TextEncoder === "undefined") {
      throw new Error("SHA-256 unavailable");
    }
    const bytes = new globalThis.TextEncoder().encode(String(text));
    const buffer = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(buffer)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function checksumOf(value) {
    const text = typeof value === "string" ? value : canonicalState(value);
    try {
      return { algorithm: "SHA-256", value: await sha256Hex(text) };
    } catch (error) {
      return { algorithm: "FNV-1a-32", value: hash32(text) };
    }
  }

  function stageInfo(stage) {
    return STAGES[stage] || STAGES.entry;
  }

  function stageLabel(stage) {
    return stageInfo(stage).label;
  }

  function posLabel(pos) {
    return POS_LABELS[pos] || pos || "释义";
  }

  function meaningText(senses, maxLength) {
    const text = (senses || []).map((sense) => sense.cn).filter(Boolean).join("；");
    if (!maxLength || text.length <= maxLength) return text;
    return `${text.slice(0, Math.max(1, maxLength - 1)).trim()}…`;
  }

  function senseWithPos(senses) {
    return (senses || []).map((sense) => ({
      pos: sense.pos || "",
      posLabel: posLabel(sense.pos),
      cn: sense.cn || ""
    }));
  }

  function displayLabel(word) {
    if (!word) return "";
    return word.label || word.word || "";
  }

  function wordVariants(word) {
    if (!word) return [];
    const label = displayLabel(word);
    const pieces = label.split(/\s*\/\s*/).map((piece) => piece.trim()).filter(Boolean);
    return pieces.filter((piece) => normalizeText(piece) !== normalizeText(word.word));
  }

  function createCard(id, now) {
    return {
      id,
      firstSeen: todayKey(now),
      lastReviewed: null,
      due: todayKey(now),
      interval: 0,
      ease: 2.4,
      reps: 0,
      lapses: 0,
      againCount: 0,
      hardCount: 0,
      goodCount: 0,
      easyCount: 0,
      lastRating: "",
      manualMastered: false
    };
  }

  function schedule(card, rating, now) {
    const base = {
      ...createCard(card && card.id ? card.id : "w0000", now),
      ...(card || {})
    };
    const validRating = RATINGS[rating] ? rating : "good";
    const today = todayKey(now);
    let interval = Math.max(0, toNumber(base.interval, 0));
    let ease = clamp(toNumber(base.ease, 2.4), 1.3, 3.0);
    let reps = Math.max(0, Math.round(toNumber(base.reps, 0)));
    let lapses = Math.max(0, Math.round(toNumber(base.lapses, 0)));
    const counts = {
      againCount: Math.max(0, Math.round(toNumber(base.againCount, 0))),
      hardCount: Math.max(0, Math.round(toNumber(base.hardCount, 0))),
      goodCount: Math.max(0, Math.round(toNumber(base.goodCount, 0))),
      easyCount: Math.max(0, Math.round(toNumber(base.easyCount, 0)))
    };
    let due = today;

    if (validRating === "again") {
      ease = Math.max(1.3, ease - 0.2);
      interval = 0;
      lapses += 1;
      counts.againCount += 1;
      due = today;
    } else if (validRating === "hard") {
      ease = Math.max(1.3, ease - 0.15);
      interval = reps === 0 ? 1 : Math.max(1, Math.round(Math.max(interval, 1) * 1.25));
      counts.hardCount += 1;
      due = addDays(today, interval);
    } else if (validRating === "easy") {
      if (reps === 0) interval = 3;
      else if (reps === 1) interval = 7;
      else interval = Math.max(10, Math.round(Math.max(interval, 1) * ease * 1.3));
      ease = Math.min(3.0, ease + 0.1);
      counts.easyCount += 1;
      due = addDays(today, interval);
    } else {
      if (reps === 0) interval = 1;
      else if (reps === 1) interval = 3;
      else if (reps === 2) interval = 7;
      else interval = Math.max(8, Math.round(Math.max(interval, 1) * ease));
      counts.goodCount += 1;
      due = addDays(today, interval);
    }

    reps += 1;
    return {
      ...base,
      due,
      lastReviewed: today,
      interval,
      ease: Number(ease.toFixed(2)),
      reps,
      lapses,
      lastRating: validRating,
      ...counts,
      manualMastered: Boolean(base.manualMastered) && validRating !== "again"
    };
  }

  function cardStatus(card) {
    if (!card || !card.reps) return "new";
    if (isMastered(card)) return "mastered";
    return "learning";
  }

  function isMastered(card) {
    if (!card) return false;
    if (card.manualMastered) return true;
    return toNumber(card.interval, 0) >= 30 && toNumber(card.reps, 0) >= 4;
  }

  function masteryScore(card) {
    if (!card || !card.reps) return 0;
    if (isMastered(card)) return 100;
    const interval = Math.max(0, toNumber(card.interval, 0));
    const reps = Math.max(0, toNumber(card.reps, 0));
    return clamp(Math.round(12 + 18 * Math.log2(interval + 1) + Math.min(20, reps * 4)), 1, 99);
  }

  function isDue(card, now) {
    if (!card || !card.reps) return false;
    return String(card.due) <= todayKey(now);
  }

  function isWeak(card) {
    if (!card || !card.reps) return false;
    return toNumber(card.lapses, 0) >= 2 || card.lastRating === "again";
  }

  function ratingRetention(card) {
    if (!card) return null;
    const total = toNumber(card.againCount, 0) + toNumber(card.hardCount, 0) + toNumber(card.goodCount, 0) + toNumber(card.easyCount, 0);
    if (!total) return null;
    return (toNumber(card.goodCount, 0) + toNumber(card.easyCount, 0)) / total;
  }

  function createDefaultState() {
    return {
      version: SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      settings: { ...DEFAULT_SETTINGS },
      cards: {},
      favorites: [],
      daily: {},
      quizHistory: [],
      meta: { lastOpened: new Date().toISOString() }
    };
  }

  function cleanNumber(value, fallback, min, max, decimals) {
    let number = toNumber(value, fallback);
    number = clamp(number, min, max);
    if (decimals !== undefined) {
      const factor = Math.pow(10, decimals);
      number = Math.round(number * factor) / factor;
    }
    return number;
  }

  function sanitizeCard(raw, id, now) {
    if (!raw || typeof raw !== "object") return null;
    const today = todayKey(now);
    const firstSeen = isValidDayKey(raw.firstSeen) ? raw.firstSeen : today;
    const due = isValidDayKey(raw.due) ? raw.due : today;
    const lastReviewed = isValidDayKey(raw.lastReviewed) ? raw.lastReviewed : null;
    return {
      id,
      firstSeen,
      lastReviewed,
      due,
      interval: cleanNumber(raw.interval, 0, 0, 3650, 0),
      ease: cleanNumber(raw.ease, 2.4, 1.3, 3.0, 2),
      reps: cleanNumber(raw.reps, 0, 0, 100000, 0),
      lapses: cleanNumber(raw.lapses, 0, 0, 100000, 0),
      againCount: cleanNumber(raw.againCount, 0, 0, 100000, 0),
      hardCount: cleanNumber(raw.hardCount, 0, 0, 100000, 0),
      goodCount: cleanNumber(raw.goodCount, 0, 0, 100000, 0),
      easyCount: cleanNumber(raw.easyCount, 0, 0, 100000, 0),
      lastRating: RATINGS[raw.lastRating] ? raw.lastRating : "",
      manualMastered: Boolean(raw.manualMastered)
    };
  }

  function sanitizeDaily(raw) {
    const out = {};
    const entries = raw && typeof raw === "object" ? Object.entries(raw) : [];
    for (const [key, value] of entries.slice(0, 1600)) {
      if (!isValidDayKey(key) || !value || typeof value !== "object") continue;
      out[key] = {
        learned: cleanNumber(value.learned, 0, 0, 5000, 0),
        reviewed: cleanNumber(value.reviewed, 0, 0, 5000, 0),
        ratings: cleanNumber(value.ratings, 0, 0, 5000, 0),
        quizzes: cleanNumber(value.quizzes, 0, 0, 500, 0),
        quizCorrect: cleanNumber(value.quizCorrect, 0, 0, 5000, 0),
        seconds: cleanNumber(value.seconds, 0, 0, 86400 * 3, 0)
      };
    }
    return out;
  }

  function sanitizeQuizHistory(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.slice(-120).map((item) => {
      if (!item || typeof item !== "object") return null;
      return {
        at: typeof item.at === "string" && item.at.length <= 40 ? item.at : new Date().toISOString(),
        total: cleanNumber(item.total, 0, 0, 100, 0),
        correct: cleanNumber(item.correct, 0, 0, 100, 0),
        mode: ["quick", "listening", "spelling"].includes(item.mode) ? item.mode : "quick"
      };
    }).filter(Boolean);
  }

  function sanitizeSettings(raw) {
    const settings = raw && typeof raw === "object" ? raw : {};
    const targetDate = isValidDayKey(settings.targetDate) ? settings.targetDate : DEFAULT_SETTINGS.targetDate;
    return {
      targetDate: targetDate >= "2026-01-01" && targetDate <= "2035-12-31" ? targetDate : DEFAULT_SETTINGS.targetDate,
      dailyNew: cleanNumber(settings.dailyNew, DEFAULT_SETTINGS.dailyNew, 1, 100, 0),
      level: ["zero", "basic", "review"].includes(settings.level) ? settings.level : "zero",
      theme: ["system", "light", "dark"].includes(settings.theme) ? settings.theme : "system",
      sound: settings.sound !== false,
      onboarded: Boolean(settings.onboarded)
    };
  }

  /**
   * Rebuild a clean state from untrusted input. Unknown keys are dropped and
   * every value is cloned, so an imported JSON file can never pollute prototypes.
   */
  function sanitizeState(raw, knownIds, now) {
    const ids = knownIds instanceof Set ? knownIds : new Set(knownIds || []);
    const base = createDefaultState();
    if (!raw || typeof raw !== "object") return base;
    const cards = {};
    if (raw.cards && typeof raw.cards === "object") {
      for (const [id, card] of Object.entries(raw.cards)) {
        if (!/^w\d{4}$/.test(id) || !ids.has(id)) continue;
        const clean = sanitizeCard(card, id, now);
        if (clean) cards[id] = clean;
      }
    }
    const favorites = Array.isArray(raw.favorites)
      ? raw.favorites.filter((id) => typeof id === "string" && ids.has(id)).slice(0, 3000)
      : [];
    return {
      version: SCHEMA_VERSION,
      createdAt: typeof raw.createdAt === "string" && raw.createdAt.length < 60 ? raw.createdAt : base.createdAt,
      settings: sanitizeSettings(raw.settings),
      cards,
      favorites: Array.from(new Set(favorites)),
      daily: sanitizeDaily(raw.daily),
      quizHistory: sanitizeQuizHistory(raw.quizHistory),
      meta: {
        lastOpened: new Date().toISOString()
      }
    };
  }

  function dailyRecord(state, key) {
    const day = todayKey(key);
    if (!state.daily[day]) {
      state.daily[day] = { learned: 0, reviewed: 0, ratings: 0, quizzes: 0, quizCorrect: 0, seconds: 0 };
    }
    return state.daily[day];
  }

  function hadActivity(record) {
    if (!record) return false;
    return toNumber(record.learned, 0) + toNumber(record.reviewed, 0) + toNumber(record.quizzes, 0) > 0;
  }

  function computeStreak(daily, now) {
    const today = todayKey(now);
    let cursor = today;
    if (!hadActivity(daily[cursor])) cursor = addDays(cursor, -1);
    let streak = 0;
    while (hadActivity(daily[cursor]) && streak < 2000) {
      streak += 1;
      cursor = addDays(cursor, -1);
    }
    return streak;
  }

  function lastSevenDays(now) {
    const today = todayKey(now);
    const out = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const key = addDays(today, -offset);
      out.push({ key, weekday: weekdayShort(key), isToday: key === today });
    }
    return out;
  }

  function weekSeries(state, now) {
    return lastSevenDays(now).map((day) => {
      const record = state.daily[day.key] || {};
      const learned = toNumber(record.learned, 0);
      const reviewed = toNumber(record.reviewed, 0);
      return { ...day, learned, reviewed, total: learned + reviewed };
    });
  }

  function stageStats(words, state) {
    const result = {};
    Object.keys(STAGES).forEach((stage) => {
      result[stage] = { total: 0, seen: 0, mastered: 0 };
    });
    (words || []).forEach((word) => {
      const bucket = result[word.stage] || result.entry;
      bucket.total += 1;
      const card = state.cards[word.id];
      if (card && card.reps > 0) {
        bucket.seen += 1;
        if (isMastered(card)) bucket.mastered += 1;
      }
    });
    return result;
  }

  function computeStats(words, state, now) {
    const today = todayKey(now);
    const known = new Set((words || []).map((word) => word.id));
    const cards = Object.values(state.cards || {}).filter((card) => known.has(card.id));
    const started = cards.filter((card) => card.reps > 0);
    const mastered = cards.filter((card) => isMastered(card));
    const due = cards.filter((card) => isDue(card, now)).sort((a, b) => String(a.due).localeCompare(String(b.due)) || b.lapses - a.lapses);
    const weak = cards.filter(isWeak).sort((a, b) => b.lapses - a.lapses);
    const ratings = cards.reduce((sum, card) => sum + card.againCount + card.hardCount + card.goodCount + card.easyCount, 0);
    const positive = cards.reduce((sum, card) => sum + card.goodCount + card.easyCount, 0);
    const retention = ratings > 0 ? positive / ratings : null;
    const week = weekSeries(state, now);
    const todayRecord = state.daily[today] || { learned: 0, reviewed: 0, quizzes: 0, quizCorrect: 0, seconds: 0 };
    const stages = stageStats(words, state);
    const activeDays = Object.keys(state.daily).filter((key) => hadActivity(state.daily[key])).length;
    let nextReview = null;
    const future = cards.filter((card) => card.reps > 0 && String(card.due) > today).sort((a, b) => String(a.due).localeCompare(String(b.due)));
    if (future.length) nextReview = { date: future[0].due, count: future.filter((card) => card.due === future[0].due).length };
    return {
      total: (words || []).length,
      started: started.length,
      mastered: mastered.length,
      learning: Math.max(0, started.length - mastered.length),
      due: due.length,
      dueCards: due,
      weak: weak.length,
      weakCards: weak,
      retention,
      today: {
        learned: toNumber(todayRecord.learned, 0),
        reviewed: toNumber(todayRecord.reviewed, 0),
        quizzes: toNumber(todayRecord.quizzes, 0),
        quizCorrect: toNumber(todayRecord.quizCorrect, 0),
        seconds: toNumber(todayRecord.seconds, 0)
      },
      week,
      stages,
      activeDays,
      streak: computeStreak(state.daily, now),
      nextReview,
      dailyGoal: toNumber(state.settings.dailyNew, 12)
    };
  }

  function learnerOrder(a, b) {
    const stageDiff = stageInfo(a.stage).order - stageInfo(b.stage).order;
    if (stageDiff) return stageDiff;
    const freqDiff = toNumber(a.freq, MISSING_FREQ) - toNumber(b.freq, MISSING_FREQ);
    if (freqDiff) return freqDiff;
    return a.order - b.order;
  }

  function queueItem(word, reason, card) {
    return { word, reason, card: card || null };
  }

  function buildStudyQueue(words, state, options) {
    const opts = options || {};
    const now = opts.now || new Date();
    const mode = opts.mode || "study";
    const knownIds = new Set();
    (words || []).forEach((word) => knownIds.add(word.id));
    const cards = state.cards || {};
    const dueCards = Object.values(cards)
      .filter((card) => knownIds.has(card.id) && isDue(card, now))
      .sort((a, b) => String(a.due).localeCompare(String(b.due)) || b.lapses - a.lapses)
      .slice(0, opts.limitDue || 60);
    const dueItems = dueCards.map((card) => {
      const word = words.find((item) => item.id === card.id);
      return word ? queueItem(word, "review", card) : null;
    }).filter(Boolean);

    if (mode === "review") {
      return { items: dueItems, dueCount: dueItems.length, newCount: 0, mode };
    }

    if (mode === "weak") {
      const weakCards = Object.values(cards)
        .filter((card) => knownIds.has(card.id) && isWeak(card))
        .sort((a, b) => b.lapses - a.lapses);
      const items = weakCards.slice(0, opts.limit || 30).map((card) => {
        const word = words.find((item) => item.id === card.id);
        return word ? queueItem(word, "weak", card) : null;
      }).filter(Boolean);
      return { items, dueCount: 0, newCount: 0, mode };
    }

    const todayRecord = state.daily[todayKey(now)] || { learned: 0 };
    let newTarget = opts.allowExtra
      ? (opts.extraCount || 10)
      : Math.max(0, toNumber(state.settings.dailyNew, 12) - toNumber(todayRecord.learned, 0));
    if (opts.limitNew !== undefined) newTarget = Math.max(0, opts.limitNew);
    const unseen = words
      .filter((word) => !cards[word.id] || !cards[word.id].reps)
      .sort(learnerOrder)
      .slice(0, newTarget)
      .map((word) => queueItem(word, "new", null));

    let items = opts.reviewFirst === false ? [...unseen, ...dueItems] : [...dueItems, ...unseen];
    if (opts.onlyIds) {
      const allowed = new Set(opts.onlyIds);
      items = items.filter((item) => allowed.has(item.word.id));
    }
    return { items, dueCount: dueItems.length, newCount: unseen.length, mode };
  }

  function nextReviewSummary(state, now) {
    const today = todayKey(now);
    const cards = Object.values(state.cards || {}).filter((card) => card.reps > 0);
    const future = cards
      .filter((card) => String(card.due) > today)
      .sort((a, b) => String(a.due).localeCompare(String(b.due)));
    if (!future.length) return null;
    const date = future[0].due;
    return { date, count: future.filter((card) => card.due === date).length };
  }

  function searchWords(words, state, options) {
    const opts = options || {};
    const query = normalizeText(opts.query || "");
    const stage = opts.stage || "all";
    const status = opts.status || "all";
    const letter = opts.letter || "all";
    const favoriteSet = new Set(state.favorites || []);
    const queryTokens = query.split(" ").filter(Boolean);
    let result = (words || []).filter((word) => {
      if (stage !== "all" && word.stage !== stage) return false;
      if (letter !== "all" && word.word[0].toUpperCase() !== letter) return false;
      const card = state.cards[word.id];
      const wordStatus = cardStatus(card);
      if (status === "unseen" && wordStatus !== "new") return false;
      if (status === "learning" && wordStatus !== "learning") return false;
      if (status === "mastered" && wordStatus !== "mastered") return false;
      if (status === "marked" && !favoriteSet.has(word.id)) return false;
      if (queryTokens.length) {
        const haystack = normalizeText([
          word.word, word.label,
          (word.senses || []).map((sense) => sense.cn).join(" "),
          (word.phrases || []).map((phrase) => `${phrase.en} ${phrase.zh}`).join(" "),
          word.example ? `${word.example.en} ${word.example.zh}` : ""
        ].join(" "));
        if (!queryTokens.every((token) => haystack.includes(token))) return false;
      }
      return true;
    });
    if (query) {
      result = result.sort((a, b) => {
        const aExact = normalizeText(a.word) === query ? 0 : normalizeText(a.word).startsWith(query) ? 1 : 2;
        const bExact = normalizeText(b.word) === query ? 0 : normalizeText(b.word).startsWith(query) ? 1 : 2;
        if (aExact !== bExact) return aExact - bExact;
        return a.order - b.order;
      });
    } else {
      result = result.sort((a, b) => a.order - b.order);
    }
    return result;
  }

  function seededRandom(seed) {
    let a = seed >>> 0;
    return function random() {
      a += 0x6D2B79F5;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(array, rng) {
    const copy = array.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function makeQuiz(words, state, options) {
    const opts = options || {};
    const count = clamp(toNumber(opts.count, 10), 1, 30);
    const rng = opts.rng || seededRandom(Date.now() % 2147483647);
    const seen = (words || []).filter((word) => state.cards[word.id] && state.cards[word.id].reps > 0);
    let pool = seen.length >= 8 ? seen : words.slice().sort(learnerOrder).slice(0, 120);
    if (pool.length < 4) return [];
    const selected = shuffle(pool, rng).slice(0, Math.min(count, pool.length));
    const all = words || [];
    return selected.map((word, index) => {
      const direction = opts.direction || (index % 2 === 0 ? "en2cn" : "cn2en");
      const prompt = direction === "en2cn" ? word.word : meaningText(word.senses, 38);
      const correctText = direction === "en2cn" ? meaningText(word.senses, 32) : word.word;
      const distractors = [];
      const used = new Set([correctText]);
      const candidates = shuffle(all, rng);
      for (const candidate of candidates) {
        if (candidate.id === word.id) continue;
        const text = direction === "en2cn" ? meaningText(candidate.senses, 32) : candidate.word;
        if (!text || used.has(text)) continue;
        used.add(text);
        distractors.push(text);
        if (distractors.length >= 3) break;
      }
      while (distractors.length < 3) {
        distractors.push(`选项 ${distractors.length + 1}`);
      }
      const optionsList = shuffle([correctText, ...distractors], rng).map((text) => ({ text, correct: text === correctText }));
      return {
        wordId: word.id,
        direction,
        prompt,
        phonetic: word.phonetic || "",
        options: optionsList,
        correctIndex: optionsList.findIndex((item) => item.correct),
        explanation: {
          word: word.word,
          label: word.label,
          phonetic: word.phonetic || "",
          meaning: meaningText(word.senses, 70),
          example: word.example || null
        }
      };
    });
  }

  function checkSpelling(input, word) {
    if (!word) return false;
    const value = normalizeText(input).replace(/[.。]$/, "");
    if (!value) return false;
    const candidates = new Set([normalizeText(word.word)]);
    (wordVariants(word) || []).forEach((variant) => candidates.add(normalizeText(variant)));
    return candidates.has(value);
  }

  function pickSpellingWords(words, state, count, rng) {
    const random = rng || seededRandom(Date.now() % 2147483647);
    const seen = words.filter((word) => state.cards[word.id] && state.cards[word.id].reps > 0);
    const pool = seen.length >= 4 ? seen : words.slice().sort(learnerOrder).slice(0, 80);
    return shuffle(pool, random).slice(0, clamp(count || 8, 1, 20));
  }

  function volumeOf(state) {
    const cards = Object.keys(state.cards || {}).length;
    return { cards };
  }

  function estimateMinutes(stats) {
    const newRemaining = Math.max(0, stats.dailyGoal - stats.today.learned);
    const reviewRemaining = stats.due;
    return Math.max(2, Math.round(newRemaining * 1.1 + reviewRemaining * 0.45 + (stats.today.quizzes ? 0 : 5)));
  }

  function targetPace(daysLeft, total) {
    if (!Number.isFinite(daysLeft) || daysLeft <= 0) return Math.ceil(total / 30);
    return Math.max(1, Math.ceil(total / Math.max(30, daysLeft - 60)));
  }

  return Object.freeze({
    SCHEMA_VERSION, DEFAULT_SETTINGS, STAGES, RATINGS, POS_LABELS,
    todayKey, addDays, daysBetween, daysUntil, isValidDayKey, formatDateCN,
    formatDateShort, weekdayCN, weekdayShort, formatDuration, normalizeText,
    clamp, toNumber, stageInfo, stageLabel, posLabel, meaningText, senseWithPos,
    displayLabel, wordVariants, createCard, schedule, cardStatus, isMastered,
    masteryScore, isDue, isWeak, ratingRetention, createDefaultState, sanitizeState,
    sanitizeCard, sanitizeDaily, sanitizeSettings, dailyRecord, computeStats,
    computeStreak, weekSeries, learnerOrder, buildStudyQueue, nextReviewSummary,
    searchWords, seededRandom, shuffle, makeQuiz, checkSpelling, pickSpellingWords,
    estimateMinutes, targetPace, canonicalDataPayload, canonicalState, checksumOf,
    hash32, escapeRegExp
  });
});
