import assert from "node:assert/strict";
import { sample, start, tool } from "./server.mjs";
const { url, browser, stop } = await start();
const problems = [], outside = [];
async function open(opt = {}) {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", colorScheme: "light", ...opt });
  const p = await c.newPage(); p.setDefaultTimeout(6000);
  p.on("console", (m) => m.type() === "error" && problems.push(m.text())); p.on("pageerror", (e) => problems.push(String(e)));
  p.on("request", (r) => { if (!/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(r.url())) outside.push(r.url()); });
  await p.goto(url); await p.waitForFunction(() => document.documentElement.dataset.theme); return p;
}
const B = (p, name) => p.getByRole("button", { name }), H = (p, name) => p.getByRole("heading", { name, level: 1 });
const main = (p) => p.locator("[data-main]"), result = (p) => p.getByRole("complementary", { name: "Result" });
const pick = async (p, label, opt) => { await p.getByRole("combobox", { name: label, exact: true }).click(); await p.getByRole("option", { name: opt }).first().click(); };
const seg = (p, group, opt) => p.getByRole("radiogroup", { name: group }).getByText(opt, { exact: true }).click();
const advanced = (p) => B(p, /^Advanced/).click(), cmd = (p) => p.locator("pre").innerText();
const fast = async (p) => { await B(p, "Prototype").click(); await p.getByRole("switch", { name: "Speed up processing" }).check(); await p.keyboard.press("Escape"); };
const outcomes = (p) => result(p).locator("li").evaluateAll((l) => l.map((x) => x.dataset.outcome).join());
function wav(sec) { const n = 8000 * sec, b = Buffer.alloc(44 + n, 128); b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40); return b; }

const tests = {
  async "navigation, sidebar and shortcuts"() {
    const p = await open();
    for (const [n, h] of [["Tools", "Tools"], ["Queue", "Nothing in the queue"], ["Settings", "Settings"]]) { await p.getByRole("navigation").getByRole("button", { name: n }).click(); await H(p, h).waitFor(); }
    await p.keyboard.press("Alt+1"); await p.getByText("Drop video or audio here").waitFor(); await p.keyboard.press("Alt+3"); await H(p, "Nothing in the queue").waitFor();
    await p.keyboard.press("Control+,"); await H(p, "Settings").waitFor(); await p.keyboard.press("Control+k"); assert(await p.getByRole("textbox", { name: "Search tools" }).evaluate((e) => e === document.activeElement));
    await p.keyboard.press("Control+b"); assert((await p.getByRole("navigation").boundingBox()).width < 80 || (await p.waitForTimeout(250), (await p.getByRole("navigation").boundingBox()).width < 80));
    await p.getByRole("navigation").getByRole("button", { name: "Queue" }).click(); await p.keyboard.press("?"); await p.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor(); await p.keyboard.press("Escape"); assert.equal(await p.getByRole("dialog").count(), 0);
    const min = B(p, "Minimize"); assert.equal(await min.getAttribute("aria-disabled"), "true"); await min.hover(); await p.getByRole("tooltip").getByText("Available in the desktop app").waitFor();
  },
  async "home quick actions and tool search"() {
    const p = await open();
    for (const [n, h] of [["Extract audio", "Extract audio"], ["Convert audio", "Convert audio"], ["Replace audio", "Replace audio"], ["Remove audio", "Remove audio"], ["Remux", "Remux"], ["All tools", "Tools"]]) { await p.keyboard.press("Alt+1"); await p.getByRole("main").getByRole("button", { name: n, exact: true }).click(); await H(p, h).waitFor(); }
    const s = p.getByRole("textbox", { name: "Search tools" }); await s.fill("mute"); assert.equal(await p.getByRole("main").getByRole("listitem").count(), 1); await s.fill("zzz"); await p.getByText("No tool matches").waitFor(); await B(p, "Clear search").last().click(); await s.fill("dub"); await s.press("Enter"); await H(p, "Replace audio").waitFor();
    await tool(p, /^Choose subtitle/); await sample(p, /^Movie/); await H(p, "Choose subtitle tracks").waitFor(); await p.getByRole("checkbox", { name: /English \(signs\)/ }).uncheck(); assert.match(await outcomes(p), /remove$/); await p.keyboard.press("Escape"); await H(p, "File details").waitFor();
  },
  async "inspector, damaged file and dead ends"() {
    const p = await open(); await sample(p, /^Movie/); await p.getByText("Audio (4)").waitFor(); await p.getByText("Subtitles (3)").waitFor(); assert.equal(await p.getByRole("table").count(), 0); await B(p, /^Technical details/).click(); assert.equal(await p.getByRole("table").getByRole("row").count(), 10);
    await sample(p, /^Damaged/); await p.getByRole("alert").getByText("This file can't be opened").waitFor(); await tool(p, /^Extract audio/); await p.getByText("This file is damaged.").waitFor();
    await sample(p, /^WAV/); await H(p, "Extract audio").waitFor(); await p.getByText("already an audio file").waitFor(); await p.getByRole("main").getByRole("button", { name: "Convert audio" }).click(); await H(p, "Convert audio").waitFor();
    await p.keyboard.press("Escape"); await B(p, /^Use with a video/).click(); await p.getByText(/^New audio:/).waitFor(); await sample(p, /^MP4/); await H(p, "Replace audio").waitFor();
  },
  async "extract audio"() {
    const p = await open(); await sample(p, /^Movie/); await tool(p, /^Extract audio/); assert.equal(await outcomes(p), "remove,copy,remove,remove,remove,remove,remove,remove");
    await pick(p, "Audio track", /stereo/); await p.getByText("Original (M4A)").waitFor(); await advanced(p); assert.match(await cmd(p), /-map 0:a:1 -c copy .*\.m4a"$/);
    await pick(p, "Format", /^MP3/); await result(p).getByText("Slight quality loss").waitFor(); await seg(p, "Quality", "Best"); await pick(p, "Channels", "Mono"); assert.match(await cmd(p), /-c:a libmp3lame -b:a 320k -ac 1/); await pick(p, "Bitrate", "160 kbps"); await p.getByText("Custom, 160 kbps").waitFor();
    await pick(p, "Format", /^Opus/); await p.getByRole("combobox", { name: "Sample rate" }).click(); assert.equal(await p.getByRole("option", { name: /44.1/ }).getAttribute("aria-disabled"), "true"); await p.keyboard.press("Escape"); await H(p, "Extract audio").waitFor();
    const n = p.getByRole("textbox", { name: "File name" }); await n.fill("a/b"); await p.getByRole("alert").getByText("can't contain").waitFor(); assert.equal(await main(p).getAttribute("aria-disabled"), "true"); await n.fill("CON"); await p.getByText("Windows reserves").first().waitFor(); await n.fill("പാട്ട്"); assert.equal(await main(p).getAttribute("aria-disabled"), null);
    await p.keyboard.press("Alt+2"); await tool(p, /^Extract audio/); assert.equal(await n.inputValue(), "പാട്ട്", "draft kept");
  },
  async "convert audio"() {
    const p = await open(); await sample(p, /^WAV/); await tool(p, /^Convert audio/); await advanced(p); await pick(p, "Format", /^FLAC/); await result(p).getByText("No quality loss").waitFor(); await pick(p, "Bit depth", "16-bit"); await result(p).getByText("Some detail is reduced").waitFor(); await pick(p, "Sample rate", "44.1"); assert.match(await cmd(p), /-c:a flac -sample_fmt s16 -ar 44100/);
    await sample(p, /^MP3/); assert.equal(await p.getByRole("combobox", { name: "Format" }).innerText(), "M4A (AAC)"); await pick(p, "Format", /^MP3/); await p.getByText("already MP3").waitFor(); await p.getByText("Your original has this name").waitFor();
  },
  async "replace audio"() {
    const p = await open(); await sample(p, /^MP4/); await tool(p, /^Replace audio/); assert.equal(await main(p).getAttribute("aria-disabled"), "true"); await p.getByText("Choose the new audio first.").waitFor();
    await B(p, "Song").click(); await p.getByText("ends 20:30 before").waitFor(); await pick(p, "Length", /^Repeat/); assert.match(await outcomes(p), /convert/); await pick(p, "Length", /^End the video/); assert.match(await result(p).locator("dl").innerText(), /3:48/); assert.equal(await outcomes(p), "copy,add,remove");
    await seg(p, "Original audio", "Keep as extra track"); assert.equal(await outcomes(p), "copy,add,copy"); await pick(p, "Language", "Tamil"); await advanced(p); await B(p, "100 ms later").click(); await p.getByText("starts 100 ms later").waitFor(); assert.match(await cmd(p), /-itsoffset 0.1 -i .*language=tam.*-shortest/);
    await B(p, "Remove new audio").click(); await B(p, "Interview").click(); await p.getByText("longer than the video").waitFor();
  },
  async "remove audio and remux"() {
    const p = await open(); await sample(p, /^Movie/); await tool(p, /^Remove audio/); assert.equal(await outcomes(p), "copy,remove,remove,remove,remove,copy,copy,copy"); await p.getByText("Only some tracks").click(); assert.equal(await main(p).getAttribute("aria-disabled"), "true"); await p.getByRole("checkbox", { name: /commentary/ }).check(); assert.equal(await outcomes(p), "copy,copy,copy,copy,remove,copy,copy,copy");
    await tool(p, /^Remux/); await p.getByText("MP4 can't hold image subtitles").waitFor(); await seg(p, "Container", "WebM"); await result(p).getByText("WebM can't hold H.265 video").waitFor(); assert.equal(await main(p).getAttribute("aria-disabled"), "true"); await seg(p, "Audio that doesn't fit", "Leave out"); assert.match(await outcomes(p), /^blocked,remove,remove,remove,copy/); await B(p, "Switch to MKV").click(); assert.equal(await main(p).getAttribute("aria-disabled"), null); assert(!/blocked|convert/.test(await outcomes(p)));
    await seg(p, "Container", "MP4"); await advanced(p); assert.match(await cmd(p), /faststart/); await p.getByRole("switch", { name: "Fast start" }).uncheck(); assert.doesNotMatch(await cmd(p), /faststart/);
  },
  async "queue: progress while navigating, collision names, cancel, fail, retry"() {
    const p = await open(); await sample(p, /^MP4/); await tool(p, /^Extract audio/); await p.getByText("Kerala Backwaters.m4a already exists").waitFor(); await p.getByText("Kerala Backwaters (1).m4a").waitFor(); await p.keyboard.press("Control+Enter"); await p.getByRole("progressbar").waitFor(); assert.equal(await p.getByText("already exists").count(), 0, "a started job must not report its own file as a clash");
    await tool(p, /^Remove audio/); assert.equal(await main(p).innerText(), "Add to queue"); await main(p).click(); await p.getByText("Added to the queue.").waitFor(); await p.getByRole("navigation").getByRole("button", { name: /Queue, 2 jobs/ }).click();
    const pct = async () => +(await p.getByRole("progressbar").getAttribute("aria-valuenow")); const a = await pct(); await p.keyboard.press("Alt+2"); await p.waitForTimeout(1200); await p.keyboard.press("Alt+3"); assert(await pct() > a, "progress continues while away");
    await p.locator('[data-status="waiting"]').getByRole("button", { name: "Cancel" }).click(); await p.locator('[data-status="cancelled"]').waitFor(); await fast(p); await p.locator('[data-status="completed"]').waitFor(); await B(p, "Open folder").click(); await p.getByText("would open").waitFor();
    await B(p, "Prototype").click(); await p.getByRole("switch", { name: "Make the next job fail" }).check(); await p.keyboard.press("Escape"); await tool(p, /^Remux/); await main(p).click(); await p.getByRole("alert").getByText("enough free space").waitFor(); await p.getByRole("main").getByRole("button", { name: "View queue" }).click();
    await p.locator('[data-status="failed"]').getByRole("button", { name: "Retry" }).click(); await p.waitForFunction(() => document.querySelectorAll('[data-status="completed"]').length === 2); await B(p, "Clear completed").click(); assert.equal(await p.locator("[data-status]").count(), 1); await B(p, "Remove from list").click(); await H(p, "Nothing in the queue").waitFor();
  },
  async "queue: example, details, cancel all, concurrency"() {
    const p = await open(); await sample(p, "Load example queue"); for (const s of ["processing", "waiting", "completed", "cancelled", "failed"]) await p.locator(`[data-status="${s}"]`).first().waitFor();
    await B(p, "Show job details").first().click(); await p.locator("pre").waitFor(); await B(p, "Settings").click(); await seg(p, "Jobs at once", "3"); await p.keyboard.press("Alt+3"); await p.waitForTimeout(500); assert.equal(await p.locator('[data-status="processing"]').count(), 3);
    await B(p, "Cancel all").click(); const d = p.getByRole("dialog"); await d.getByText("Cancel 3 jobs?").waitFor(); await d.getByRole("button", { name: "Go back" }).click(); assert.equal(await p.locator('[data-status="processing"]').count(), 3); await B(p, "Cancel all").click(); await d.getByRole("button", { name: "Cancel jobs" }).click(); await p.getByText("All jobs are finished").waitFor();
  },
  async "batch"() {
    const p = await open(); await sample(p, /^Four/); await p.getByRole("checkbox").first().uncheck(); await p.getByRole("main").getByRole("button", { name: /^Extract audio For all/ }).waitFor({ timeout: 500 }).catch(() => {}); await p.getByRole("main").getByRole("button", { name: /^Extract audio/ }).click(); assert.equal(await main(p).innerText(), "Extract audio from 3 files"); await fast(p); await main(p).click(); await p.getByText("3 files saved").waitFor({ timeout: 25000 });
    await sample(p, /^MP3/); await tool(p, /^Convert audio/); await main(p).click(); await p.getByText("Running this again saves another copy as Monsoon Theme (1).m4a").waitFor(); await sample(p, /^Four/);
    await p.keyboard.press("Alt+1"); await tool(p, /^Remux/); assert.equal(await main(p).innerText(), "Remux 4 files");
  },
  async "settings persist, existing-file choices"() {
    const p = await open(); await B(p, "Settings").click(); await seg(p, "Theme", "Dark"); await pick(p, "File names", "Add what was done"); await p.reload(); assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), "dark"); await B(p, "Settings").click(); await p.getByText("Holiday - audio.m4a").waitFor(); await pick(p, "File names", "Same as"); await pick(p, "When a file already exists", "Ask me");
    await sample(p, /^MP4/); await tool(p, /^Extract audio/); await main(p).click(); await p.getByRole("dialog").getByText("This file already exists").waitFor(); await B(p, "Keep both").click(); await p.getByRole("progressbar").waitFor(); await p.keyboard.press("Alt+3"); await p.getByText("Kerala Backwaters (1).m4a").waitFor(); await p.locator('[data-status="processing"]').getByRole("button", { name: "Cancel" }).click();
    await B(p, "Settings").click(); await pick(p, "When a file already exists", "Skip"); await tool(p, /^Extract audio/); await p.getByText("This file will be skipped").waitFor(); await B(p, "Settings").click(); await B(p, "Reset settings").click(); await p.getByRole("dialog").getByRole("button", { name: "Reset settings" }).click(); assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), "light");
    await p.emulateMedia({ colorScheme: "dark" }); await p.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  },
  async "real local files: picker, drop, rejection"() {
    const p = await open(); const ch = p.waitForEvent("filechooser"); await p.keyboard.press("Control+o"); await (await ch).setFiles({ name: "എന്റെ ശബ്ദം.wav", mimeType: "audio/wav", buffer: wav(3) }); await p.getByText("track list is a guess").waitFor(); await p.getByText("0:03").first().waitFor();
    const drop = (name, data) => p.evaluate(([name, data]) => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array(data)], name)); for (const t of ["dragenter", "dragover", "drop"]) dispatchEvent(new DragEvent(t, { dataTransfer: d, bubbles: true, cancelable: true })); }, [name, data]);
    await drop("notes.txt", [1]); await p.getByText("isn't a video or audio file").waitFor(); await drop("second.wav", [...wav(1)]); await H(p, "2 files").waitFor();
    await sample(p, /^MP4/); await tool(p, /^Replace audio/); await drop("dub.wav", [...wav(2)]); await p.getByText("dub.wav").waitFor();
  },
  async "keyboard only: select and sidebar"() {
    const p = await open(); await sample(p, /^Movie/); await tool(p, /^Extract audio/); const f = p.getByRole("combobox", { name: "Format" }); await f.focus(); await p.keyboard.press("ArrowDown"); await p.keyboard.type("fl"); await p.keyboard.press("Enter"); assert.equal(await f.innerText(), "FLAC"); assert(await f.evaluate((e) => e === document.activeElement));
    const o = await f.evaluate((e) => getComputedStyle(e).outlineStyle); assert.equal(o, "solid", "focus ring visible"); await p.keyboard.press("Shift+Tab"); await p.keyboard.press("Tab"); assert(await f.evaluate((e) => e === document.activeElement));
  },
};
/* Layout: no sideways scrolling, nothing past the window edge, main button always visible. */
for (const [w, h, s] of [[960, 640, 1], [1280, 800, 1], [1366, 768, 1], [1440, 900, 1], [1920, 1080, 1], [853, 533, 1.5]]) tests[`layout ${w}x${h}${s > 1 ? ` at ${s * 100}% scaling` : ""}`] = async () => {
  const p = await open({ viewport: { width: w, height: h }, deviceScaleFactor: s }), bad = [];
  const look = async (n) => { const r = await p.evaluate(() => {
    const o = [], m = document.querySelector("main"); if (document.documentElement.scrollWidth > innerWidth) o.push("page scrolls sideways");
    for (const e of [m, ...m.querySelectorAll("*")]) { const c = getComputedStyle(e); if (/auto|scroll/.test(c.overflowX) && e.scrollWidth > e.clientWidth + 1) o.push("scrolls sideways: " + e.className.slice(0, 50)); }
    for (const e of document.querySelectorAll("button,input:not([type=radio]):not([type=checkbox])")) { const r = e.getBoundingClientRect(); if (r.width && (r.right > innerWidth + 1 || r.left < -1)) o.push("off window: " + (e.innerText || e.ariaLabel)); if (e.tagName === "BUTTON" && e.scrollWidth > e.clientWidth + 2 && !e.querySelector(".truncate")) o.push("text clipped: " + e.innerText); }
    const b = document.querySelector("[data-main]")?.getBoundingClientRect(); if (b && b.bottom > innerHeight) o.push("main button hidden"); return o; }); r.forEach((x) => bad.push(`${n}: ${x}`)); };
  await look("home"); await tool(p, /^Extract/); await look("empty tool"); await sample(p, /^Movie/);
  for (const t of [/^Extract/, /^Replace/, /^Remove/, /^Remux/, /^Choose sub/]) { await tool(p, t); await advanced(p); await look(String(t)); }
  await sample(p, /^Four/); await p.keyboard.press("Alt+1"); await look("batch"); await tool(p, /^Remux/); await look("batch remux"); await sample(p, /^WAV/); await tool(p, /^Convert/); await advanced(p); await look("convert");
  await sample(p, "Load example queue"); await B(p, "Show job details").last().click(); await look("queue"); await B(p, "Settings").click(); await look("settings"); await p.keyboard.press("Alt+2"); await look("tools");
  assert.deepEqual(bad, []);
};
for (const theme of ["light", "dark"]) tests[`text contrast, ${theme}`] = async () => {
  const p = await open({ colorScheme: theme }), bad = new Set();
  const scan = async () => (await p.evaluate(() => {
    const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true }), rgba = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const lum = (c) => { const [r, g, b] = c.map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }; const o = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const e = w.currentNode.parentElement; if (!w.currentNode.data.trim() || !e.getClientRects().length || e.closest("script,style,[aria-disabled=true],.sr-only")) continue;
      const st = []; for (let x = e; x; x = x.parentElement) { const b = rgba(getComputedStyle(x).backgroundColor); if (b[3]) st.unshift(b); } let bg = [255, 255, 255]; for (const b of st) bg = bg.map((v, i) => v * (1 - b[3]) + b[i] * b[3]);
      const a = lum(rgba(getComputedStyle(e).color).slice(0, 3)), b = lum(bg), k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); if (k < 4.5) o.push(`${k.toFixed(2)} "${w.currentNode.data.slice(0, 30)}"`); } return o; })).forEach((x) => bad.add(x));
  await scan(); await p.keyboard.press("Alt+2"); await scan(); await sample(p, /^Four/); await p.keyboard.press("Alt+1"); await scan(); await sample(p, /^Movie/); await tool(p, /^Remux/); await seg(p, "Container", "WebM"); await advanced(p); await scan(); await sample(p, "Load example queue"); await scan(); await B(p, "Settings").click(); await scan(); await sample(p, /^Damaged/); await p.keyboard.press("Alt+1"); await scan();
  assert.deepEqual([...bad], []);
};

let failed = 0; const list = Object.entries(tests).filter(([n]) => !process.argv[2] || n.includes(process.argv[2]));
await Promise.all(Array.from({ length: 4 }, async () => { for (let t; (t = list.shift()); ) { try { await t[1](); console.log("pass  " + t[0]); } catch (e) { failed++; console.log("FAIL  " + t[0] + "\n      " + String(e.message).replace(/\x1b\[\d+m/g, "").split("\n").slice(0, 14).join("\n      ")); } } }));
console.log(problems.length ? "FAIL  console errors: " + [...new Set(problems)].join(" | ") : "pass  no console errors"); console.log(outside.length ? "FAIL  outside requests: " + outside : "pass  no requests outside this computer");
await stop(); process.exit(failed || problems.length || outside.length ? 1 : 0);
