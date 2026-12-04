#!/usr/bin/env node
/* Local QA helper: capture the main views and a true mobile full-page view. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CDP = process.env.CDP_URL || "http://127.0.0.1:9223";
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../docs");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const target = (await fetch(`${CDP}/json/list`).then((response) => response.json()))
  .find((item) => item.type === "page" && item.url.includes("127.0.0.1:8787"));
if (!target) throw new Error("target not found");

const socket = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
socket.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
  }
};
await new Promise((resolve, reject) => {
  socket.onopen = resolve;
  socket.onerror = reject;
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
};
const shot = async (name) => {
  const result = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(result.data, "base64"));
};
const fullShot = async (name) => {
  const metrics = await send("Page.getLayoutMetrics");
  const size = metrics.cssContentSize || metrics.contentSize;
  const result = await send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: Math.ceil(size.width), height: Math.ceil(size.height), scale: 1 }
  });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(result.data, "base64"));
};

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false
});
await send("Page.navigate", { url: "http://127.0.0.1:8787/index.html?preview=1&demo=1&theme=light&v=40" });
await sleep(1400);
await shot("view-today.png");

for (const [route, name] of [["words", "view-words.png"], ["training", "view-training.png"], ["report", "view-report.png"], ["settings", "view-settings.png"], ["security", "view-security.png"]]) {
  await evaluate(`location.hash = '#/${route}'`);
  await sleep(route === "settings" || route === "security" ? 900 : 400);
  await shot(name);
}

// Study view
await evaluate(`location.hash = '#/today'`);
await sleep(300);
await evaluate(`document.getElementById('hero-start').click()`);
await sleep(350);
await evaluate(`document.querySelector('.reveal-btn')?.click()`);
await sleep(300);
await shot("view-study.png");
await evaluate(`document.querySelector('.study-screen .focus-close')?.click()`);
await sleep(200);
await evaluate(`document.querySelector('.dialog-actions button')?.click()`);
await sleep(200);

// Quiz view
await evaluate(`location.hash = '#/training'`);
await sleep(250);
await evaluate(`document.getElementById('mode-quiz').click()`);
await sleep(400);
await shot("view-quiz.png");
await evaluate(`document.querySelector('.quiz-screen .focus-close')?.click()`);
await sleep(200);

// Real mobile viewport, true full page
await send("Emulation.setDeviceMetricsOverride", {
  width: 390, height: 844, deviceScaleFactor: 1, mobile: true, screenWidth: 390, screenHeight: 844
});
await sleep(400);
await evaluate(`location.hash = '#/today'`);
await sleep(400);
const widths = await evaluate(`({inner: innerWidth, scroll: document.documentElement.scrollWidth, body: document.body.scrollWidth})`);
console.log("mobile widths", widths);
await fullShot("preview-mobile-full-cdp.png");

socket.close();
console.log("captured");
