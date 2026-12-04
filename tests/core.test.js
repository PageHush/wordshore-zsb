/* Node built-in test runner: node --test tests/core.test.js */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = path.resolve(__dirname, "..");
const Core = require(path.join(root, "assets", "js", "core.js"));

function loadBundle() {
  const source = fs.readFileSync(path.join(root, "assets", "js", "data.js"), "utf8");
  const match = source.match(/window\.WS_DATA\s*=\s*(\{.*\});\s*$/s);
  assert.ok(match, "data.js should contain the WS_DATA envelope");
  return JSON.parse(match[1]);
}

const bundle = loadBundle();
const words = bundle.words;
const byId = new Map(words.map((word) => [word.id, word]));
const today = Core.todayKey(new Date(2026, 11, 4, 20, 0, 0));

test("word bank keeps all 3,000 official entries and three stages", () => {
  assert.equal(words.length, 3000);
  assert.equal(bundle.meta.count, 3000);
  assert.equal(new Set(words.map((word) => word.id)).size, 3000);
  assert.deepEqual(
    words.reduce((counts, word) => {
      counts[word.stage] = (counts[word.stage] || 0) + 1;
      return counts;
    }, {}),
    { entry: 2100, core: 500, extend: 400 }
  );
  for (const word of words) {
    assert.ok(word.senses.length > 0, `${word.word} has a sense`);
    assert.ok(word.senses.some((sense) => /[\u3400-\u9fff]/.test(sense.cn)), `${word.word} has Chinese meaning`);
    assert.ok(word.phonetic, `${word.word} has a phonetic`);
  }
});

test("compiled labels cover the official vocabulary one-to-one", () => {
  const official = JSON.parse(fs.readFileSync(path.join(root, "sources", "official-3000.json"), "utf8"));
  const normalize = (value) => String(value).replace(/[’‘]/g, "'").replace(/\s+/g, "");
  assert.equal(official.length, 3000);
  assert.deepEqual(
    [...new Set(words.map((word) => normalize(word.label)))].sort(),
    [...new Set(official.map((item) => normalize(item.display)))].sort()
  );
});

test("data SHA-256 fingerprint matches the bundled metadata", async () => {
  const payload = Core.canonicalDataPayload(words);
  const digest = crypto.createHash("sha256").update(payload, "utf8").digest("hex");
  assert.equal(digest, bundle.meta.integrity);
  const result = await Core.checksumOf(payload);
  assert.equal(result.algorithm, "SHA-256");
  assert.equal(result.value, bundle.meta.integrity);
});

test("local date arithmetic is stable and timezone-safe", () => {
  assert.equal(Core.todayKey(new Date(2026, 11, 4)), "2026-12-04");
  assert.equal(Core.addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(Core.addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(Core.daysBetween("2026-12-04", "2028-03-25"), 477);
  assert.equal(Core.daysUntil("2028-03-25", new Date(2026, 11, 4, 23, 0)), 477);
  assert.equal(Core.weekdayCN("2026-12-04"), "周五");
  assert.equal(Core.formatDateCN("2028-03-25", true), "2028 年 3 月 25 日");
});

test("spaced repetition expands good intervals and resets forgotten words", () => {
  const newCard = Core.createCard("w0001", new Date(2026, 11, 4));
  const first = Core.schedule(newCard, "good", new Date(2026, 11, 4));
  assert.equal(first.interval, 1);
  assert.equal(first.due, "2026-12-05");
  assert.equal(first.reps, 1);
  const second = Core.schedule(first, "good", new Date(2026, 11, 4));
  assert.equal(second.interval, 3);
  const third = Core.schedule(second, "good", new Date(2026, 11, 4));
  assert.equal(third.interval, 7);
  const forgotten = Core.schedule(third, "again", new Date(2026, 11, 4));
  assert.equal(forgotten.interval, 0);
  assert.equal(forgotten.due, "2026-12-04");
  assert.equal(forgotten.lapses, 1);
  assert.ok(forgotten.ease < third.ease);
  const mastered = Core.schedule({ ...third, interval: 30, reps: 4 }, "good", new Date(2026, 11, 4));
  assert.equal(Core.isMastered(mastered), true);
});

test("study queue respects the daily new-word goal and due order", () => {
  const state = Core.createDefaultState();
  state.settings.dailyNew = 5;
  const firstQueue = Core.buildStudyQueue(words, state, { now: new Date(2026, 11, 4) });
  assert.equal(firstQueue.newCount, 5);
  assert.equal(firstQueue.items.length, 5);
  assert.ok(firstQueue.items.every((item) => item.reason === "new"));

  const due = Core.schedule(Core.createCard("w0001", new Date(2026, 11, 4)), "again", new Date(2026, 11, 4));
  state.cards.w0001 = due;
  state.daily[today] = { learned: 2, reviewed: 0, ratings: 2, quizzes: 0, quizCorrect: 0, seconds: 0 };
  const secondQueue = Core.buildStudyQueue(words, state, { now: new Date(2026, 11, 4) });
  assert.equal(secondQueue.dueCount, 1);
  assert.equal(secondQueue.newCount, 3);
  assert.equal(secondQueue.items[0].reason, "review");
  assert.equal(new Set(secondQueue.items.map((item) => item.word.id)).size, secondQueue.items.length);

  const reviewOnly = Core.buildStudyQueue(words, state, { mode: "review", now: new Date(2026, 11, 4) });
  assert.equal(reviewOnly.items.length, 1);
  assert.equal(reviewOnly.items[0].word.id, "w0001");
});

test("search handles English, Chinese, stage and status filters", () => {
  const state = Core.createDefaultState();
  state.cards.w0139 = Core.schedule(Core.createCard("w0139"), "good", new Date(2026, 11, 4));
  const apple = Core.searchWords(words, state, { query: "苹果" });
  assert.ok(apple.some((word) => word.word === "apple"));
  const english = Core.searchWords(words, state, { query: "abandon" });
  assert.equal(english[0].word, "abandon");
  const stageFiltered = Core.searchWords(words, state, { stage: "extend" });
  assert.ok(stageFiltered.length === 400 && stageFiltered.every((word) => word.stage === "extend"));
  const mastered = Core.searchWords(words, state, { status: "mastered" });
  assert.ok(mastered.every((word) => Core.isMastered(state.cards[word.id])));
});

test("quiz generates four unique options and a valid correct answer", () => {
  const rng = Core.seededRandom(123456);
  const questions = Core.makeQuiz(words, Core.createDefaultState(), { count: 10, rng });
  assert.equal(questions.length, 10);
  for (const question of questions) {
    assert.equal(question.options.length, 4);
    assert.equal(new Set(question.options.map((option) => option.text)).size, 4);
    assert.equal(question.options.filter((option) => option.correct).length, 1);
    assert.equal(question.options[question.correctIndex].correct, true);
    assert.ok(question.explanation.word);
  }
});

test("spelling accepts primary and variant forms", () => {
  const a = byId.get("w0001");
  assert.ok(a);
  assert.equal(Core.checkSpelling("a", a), true);
  assert.equal(Core.checkSpelling("A", a), true);
  assert.equal(Core.checkSpelling("an", a), true);
  assert.equal(Core.checkSpelling("abandon", byId.get("w0002")), true);
  assert.equal(Core.checkSpelling("abandan", byId.get("w0002")), false);
});

test("import sanitizer rejects unknown cards and prototype pollution", () => {
  const malicious = JSON.parse(JSON.stringify({
    version: 1,
    settings: { dailyNew: 9999, targetDate: "2099-01-01", theme: "neon", onboarded: true },
    cards: {
      w0001: { id: "w0001", reps: 2, interval: 2, due: "2026-12-05" },
      w9999: { id: "w9999", reps: 2 },
      "__proto__": { polluted: true }
    },
    favorites: ["w0001", "w9999", "__proto__"],
    daily: { "2026-12-04": { learned: 2, reviewed: 1 }, "__proto__": { learned: 999 } },
    quizHistory: [{ total: 10, correct: 8, mode: "quick" }]
  }));
  const clean = Core.sanitizeState(malicious, new Set(["w0001"]), new Date(2026, 11, 4));
  assert.equal(Object.keys(clean.cards).length, 1);
  assert.equal(clean.favorites.length, 1);
  assert.equal(clean.settings.dailyNew, 100);
  assert.equal(clean.settings.targetDate, "2028-03-25");
  assert.equal(clean.settings.theme, "system");
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(clean.cards, "__proto__"), false);
});

test("stats and streak describe real study records", () => {
  const state = Core.createDefaultState();
  const d0 = "2026-12-02";
  const d1 = "2026-12-03";
  const d2 = "2026-12-04";
  state.daily[d0] = { learned: 3, reviewed: 0, ratings: 3, quizzes: 0, quizCorrect: 0, seconds: 300 };
  state.daily[d1] = { learned: 4, reviewed: 2, ratings: 6, quizzes: 1, quizCorrect: 8, seconds: 600 };
  state.daily[d2] = { learned: 2, reviewed: 3, ratings: 5, quizzes: 1, quizCorrect: 9, seconds: 500 };
  state.cards.w0001 = Core.schedule(Core.createCard("w0001", new Date(2026, 11, 4)), "good", new Date(2026, 11, 4));
  const stats = Core.computeStats(words, state, new Date(2026, 11, 4, 20));
  assert.equal(stats.streak, 3);
  assert.equal(stats.started, 1);
  assert.equal(stats.today.learned, 2);
  assert.equal(stats.week.length, 7);
  assert.equal(Core.computeStreak(state.daily, new Date(2026, 11, 4)), 3);
});

test("sanitized state round-trips through canonical checksum", async () => {
  const state = Core.createDefaultState();
  state.cards.w0001 = Core.schedule(Core.createCard("w0001"), "good", new Date(2026, 11, 4));
  const checksum = await Core.checksumOf(state);
  assert.ok(["SHA-256", "FNV-1a-32"].includes(checksum.algorithm));
  const clean = Core.sanitizeState(JSON.parse(JSON.stringify(state)), new Set(["w0001"]));
  assert.equal(clean.cards.w0001.reps, 1);
});
