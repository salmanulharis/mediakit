// Measures the compiled app with real files. Run it on two executables to compare them.
// Usage: node tests/perf.mjs <work folder> <media folder> [groups] with MEDIAKIT_EXE for another executable.
// Media: full1080.mp4, uhd.mp4, uhd_hdr10.mkv, hour.mp4, hour.m4a and a folder named many. Groups: launch, open, preview, list, batch, export.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const exe = process.env.MEDIAKIT_EXE ?? join(fileURLToPath(new URL("..", import.meta.url)), "src-tauri/target/release/mediakit.exe");
const work = resolve(process.argv[2]), media = resolve(process.argv[3]), groups = (process.argv[4] ?? "launch,open,preview,list,batch,export").split(","), port = 9950;
const out = {}, data = join(work, "data"), web = join(work, "webview"), result = join(work, "out");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), note = (k, v) => { out[k] = v; console.log(`${k.padEnd(44)} ${typeof v === "number" ? Math.round(v * 10) / 10 : JSON.stringify(v)}`); };
const mid = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
let proc, browser, page, watch, seen = [];

/** One line for each half second: private MB, working set MB, processor seconds, handles, processes, FFmpeg processes. */
function monitor(pid) {
  const code = `$root=${pid}; while($true){ $all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name; $ids=@($root); do{ $n=$ids.Count; $ids=@($ids+@($all|?{$ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId}|%{[int]$_.ProcessId})) }while($ids.Count -ne $n); $p=@(Get-Process -Id $ids -ErrorAction SilentlyContinue); $ff=@($p|?{$_.Name -match '^ff'}); $app=@($p|?{$_.Name -notmatch '^ff|conhost'}); if(!$app.Count){break}; '{0:F1} {1:F1} {2:F2} {3} {4} {5} {6:F1}' -f (($app|measure PrivateMemorySize64 -Sum).Sum/1MB),(($app|measure WorkingSet64 -Sum).Sum/1MB),(($app|measure CPU -Sum).Sum),(($app|measure Handles -Sum).Sum),$app.Count,$ff.Count,(($ff|measure PrivateMemorySize64 -Sum).Sum/1MB); Start-Sleep -Milliseconds 400 }`;
  const p = spawn("powershell", ["-NoProfile", "-Command", code]);
  seen = [];
  p.stdout.on("data", (d) => String(d).trim().split(/\r?\n/).forEach((l) => { const [priv, ws, cpu, handles, n, ff, ffmem] = l.split(" ").map(Number); if (n) seen.push({ t: Date.now(), priv, ws, cpu, handles, n, ff, ffmem }); }));
  return p;
}
async function open(...args) {
  const t = Date.now();
  proc = spawn(exe, args, { env: { ...process.env, MEDIAKIT_DATA_DIR: data, WEBVIEW2_USER_DATA_FOLDER: web, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` }, stdio: "ignore" });
  for (let i = 0; ; i++) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; } catch (e) { if (i > 200) throw e; await sleep(50); } }
  while (!(page = browser.contexts()[0]?.pages()[0])) await sleep(30);
  await page.waitForSelector("html[data-theme] nav");
  const painted = await page.evaluate(async () => { for (;;) { const p = performance.getEntriesByName("first-contentful-paint")[0]; if (p) return performance.timeOrigin + p.startTime; await new Promise((r) => setTimeout(r, 20)); } });
  await call("engine", { refresh: false });
  return { paint: painted - t, engine: Date.now() - t };
}
const close = async () => { watch?.kill(); await browser?.close().catch(() => {}); if (proc.exitCode === null) { proc.kill(); await new Promise((r) => proc.once("exit", r)); } await sleep(700); };
const call = (name, args = {}) => page.evaluate(([n, a]) => window.__TAURI_INTERNALS__.invoke(n, a), [name, args]);
/** Milliseconds for a call, measured in the window. */
const timed = (name, args) => page.evaluate(async ([n, a]) => { const t = performance.now(); await window.__TAURI_INTERNALS__.invoke(n, a); return performance.now() - t; }, [name, args]);
const drop = (...paths) => page.evaluate((paths) => window.__TAURI_INTERNALS__.invoke("plugin:event|emit_to", { target: { kind: "Webview", label: "main" }, event: "tauri://drag-drop", payload: { paths, position: { x: 1, y: 1 } } }), paths);
/** Runs an action in the page and waits, frame by frame, until the test holds. */
const until = (act, test, every = 0) => page.evaluate(`(async () => { const at = performance.now(); ${act}; while (!(${test})) { if (performance.now() - at > 240000) throw new Error("never: " + ${JSON.stringify(test)}); await new Promise((r) => (${every} ? setTimeout(r, ${every}) : requestAnimationFrame(r))); } return performance.now() - at; })()`);
const click = (name) => `[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.innerText).trim().startsWith(${JSON.stringify(name)})).click()`;
const f = (n) => join(media, n);

const edit = { crop: null, rotate: 0, flipH: false, flipV: false, resize: null };
const encode = { copy: false, processor: "cpu", family: "h264", mode: "quality", level: 60, native: null, kbps: 5000, target: 25 * 1048576, speed: 3, fps: 0, pixFmt: "", profile: "", tier: "", twoPass: true, extra: [] };
const recipe = (p = {}, e = {}) => ({ op: "video", recipe: { container: "mp4", edit, segments: [], precise: true, speed: 1, encode: { ...encode, ...e }, sound: { mode: "auto", format: "", kbps: 0, channels: 0, tracks: null }, subtitles: true, metadata: true, burn: null, gifLoop: true, gifColors: 256, filters: [], overlays: [], audio: [], hdr: "", embed: null, ...p } });
const request = (source, operation) => ({ source, folder: result, name: null, labelTrack: false, operation });
async function jobs(requests) {
  const t = Date.now(), r = await call("start", { requests });
  for (;;) { const l = (await call("boot")).jobs.filter((j) => r.ids.includes(j.id)); if (l.every((j) => ["completed", "failed", "cancelled"].includes(j.status))) return { ms: Date.now() - t, l }; await sleep(100); }
}

rmSync(work, { recursive: true, force: true }); mkdirSync(result, { recursive: true });
console.log(exe);
if (groups.includes("launch")) {
  const first = await open(); note("launch, first ever, picture ms", first.paint); note("launch, first ever, engine ready ms", first.engine); await close();
  const l = []; for (let i = 0; i < 5; i++) { l.push(await open()); if (i < 4) await close(); }
  note("launch, warm, picture ms (median of 5)", mid(l.map((x) => x.paint))); note("launch, warm, engine ready ms", mid(l.map((x) => x.engine)));
  await sleep(4000); watch = monitor(proc.pid); await sleep(14000);
  const a = seen[1], b = seen[seen.length - 1]; note("idle private MB", b.priv); note("idle working set MB", b.ws); note("idle processes", b.n); note("idle handles", b.handles); note("idle CPU, % of one core", ((b.cpu - a.cpu) / ((b.t - a.t) / 1000)) * 100);
  await close();
}
await open(); watch = monitor(proc.pid);
if (groups.includes("open")) for (const n of ["full1080.mp4", "uhd.mp4", "uhd_hdr10.mkv", "hour.mp4"]) {
  await drop(f(n)); await page.getByRole("heading", { name: n }).first().waitFor();
  await until("", `[...document.querySelectorAll("button")].some((b) => b.innerText.trim() === "Edit video")`, 100);
  note(`${n}: details ms`, await page.evaluate(async (p) => { const i = window.__TAURI_INTERNALS__; await i.invoke("close_file", { path: p }); const t = performance.now(); await i.invoke("inspect", { path: p }); return performance.now() - t; }, f(n)));
  note(`${n}: thumbnail ms`, await timed("thumbnail", { path: f(n) }));
  note(`${n}: editor picture ms`, await until(click("Edit video"), `(document.querySelector("video")?.readyState >= 2) || [...document.querySelectorAll("img")].some((i) => i.src.startsWith("data:") && i.closest(".absolute") && i.naturalWidth > 300 && !i.closest("[data-strip]"))`));
  note(`${n}: timeline pictures ms, after that`, await until("", `!!document.querySelector("[data-strip] img")?.naturalWidth`));
  const direct = await page.evaluate(`!!document.querySelector("video")?.videoWidth`); note(`${n}: plays directly`, direct);
  if (direct) note(`${n}: seek ms (median of 12)`, await page.evaluate(async () => { const v = document.querySelector("video"), l = []; for (let i = 0; i < 12; i++) { const t = performance.now(); v.currentTime = ((i * 7) % 12) / 12 * v.duration + 0.3; await new Promise((r) => v.addEventListener("seeked", r, { once: true })); l.push(performance.now() - t); } return l.sort((a, b) => a - b)[6]; }));
  await page.keyboard.press("Escape"); await page.getByRole("button", { name: "Close file" }).click(); await sleep(400);
}
if (groups.includes("preview")) {
  for (const n of ["full1080.mp4", "uhd.mp4", "uhd_hdr10.mkv", "hour.mp4"]) {
    await call("inspect", { path: f(n) }); const many = async (run) => { const l = []; for (let i = 0; i < 5; i++) l.push(await run(i)); return mid(l); };
    note(`${n}: single frame ms`, await many((i) => timed("preview_frame", { path: f(n), at: 0.7 + i * 0.9 }))); note(`${n}: 10 s clip for playing ms`, await timed("preview_chunk", { path: f(n), n: 0 }));
    const steps = [{ id: "light", on: true, values: { brightness: 5 }, start: 0, end: 0 }]; note(`${n}: filtered frame ms`, await many((i) => timed("drawn", { request: request(f(n), recipe({ filters: steps })), at: 0.5 + i * 0.8 })).catch((e) => String(e).slice(0, 120)));
  }
  await call("preview_close"); await call("inspect", { path: f("hour.m4a") });
  note("one hour of sound: first columns ms", await page.evaluate(async (p) => { const t = performance.now(); for (;;) { const v = await window.__TAURI_INTERNALS__.invoke("wave", { path: p, track: 0, from: 0, to: 3600, columns: 1000 }); if (v.ready > 0) { globalThis.at = t; return performance.now() - t; } await new Promise((r) => setTimeout(r, 30)); } }, f("hour.m4a")));
  note("one hour of sound: whole waveform ms", await page.evaluate(async (p) => { for (;;) { const v = await window.__TAURI_INTERNALS__.invoke("wave", { path: p, track: 0, from: 0, to: 3600, columns: 1000 }); if (v.done) return performance.now() - globalThis.at; await new Promise((r) => setTimeout(r, 50)); } }, f("hour.m4a")));
  await call("preview_close");
}
if (groups.includes("list")) {
  await page.evaluate(() => { globalThis.long = 0; globalThis.worst = 0; new PerformanceObserver((l) => l.getEntries().forEach((e) => { globalThis.long += e.duration; globalThis.worst = Math.max(globalThis.worst, e.duration); })).observe({ type: "longtask", buffered: false }); });
  const t = Date.now(); await page.getByRole("button", { name: "Settings", exact: true }).click(); await page.getByRole("button", { name: /^Home/ }).click();
  const all = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(join(d, e.name)) : [join(d, e.name)])); await drop(...all(f("many")));
  await page.getByRole("heading", { name: "500 files" }).waitFor(); note("500 files: listed ms", Date.now() - t);
  // Rows are found by role, because the list may draw only those in view. Files are read in order, so the last one tells when all are done.
  const rows = `[...document.querySelectorAll("[aria-label='Open files'] li, [aria-label='Open files'] [role=listitem]")]`, box = `document.querySelector("[aria-label='Open files'][data-keep]")`, visible = `${rows}.filter((l) => { const a = l.getBoundingClientRect(), b = ${box}.getBoundingClientRect(); return a.bottom > b.top + 4 && a.top < b.bottom - 4; })`;
  await until("", `${visible}.length > 3 && ${visible}.every((l) => l.querySelector("img"))`, 100); note("500 files: visible rows complete with pictures ms", Date.now() - t);
  await page.evaluate(`void (${box}.scrollTop = 1e7)`); await until("", `(${rows}.length === 500 || ${rows}.at(-1).ariaPosInSet === "500") && !${rows}.some((l) => /Reading/.test(l.innerText))`, 100); note("500 files: details read ms", Date.now() - t);
  await until("", `${visible}.length > 3 && ${visible}.every((l) => l.querySelector("img"))`, 100); note("500 files: pictures at the end of the list ms", Date.now() - t);
  note("500 files: window blocked in all, ms", await page.evaluate(() => globalThis.long)); note("500 files: longest block ms", await page.evaluate(() => globalThis.worst));
  const paths = all(f("many")); note("500 files: plan ms", await timed("plan", { requests: paths.map((p) => request(p, recipe())) }));
  note("private MB with 500 files", seen[seen.length - 1].priv);
}
if (groups.includes("batch")) {
  const paths = readdirSync(f("many")).filter((n) => n.endsWith(".mp4")).slice(0, 120).map((n) => join(f("many"), n)); await page.evaluate(() => { globalThis.sent = 0; globalThis.long = 0; });
  const b = await jobs(paths.map((p) => request(p, { op: "container", container: "mkv", skip: [], audioFit: "ask", otherFit: "ask", faststart: true, metadata: true }))); note("120 container changes ms", b.ms); note("120 container changes: completed", b.l.filter((j) => j.status === "completed").length);
  const c = await jobs(paths.slice(0, 30).map((p) => request(p, recipe({}, { speed: 5 })))); note("30 short encodes ms", c.ms);
  note("window blocked during both, ms", await page.evaluate(() => globalThis.long));
}
if (groups.includes("export")) {
  await call("hardware"); const run = async (name, src, op) => { const r = await jobs([request(f(src), op)]), j = r.l[0]; note(`${name} ms`, j.status === "completed" ? r.ms : `${j.status} ${j.error?.message}`); if (j.resultSize) note(`${name} MB`, j.resultSize / 1048576); return join(j.plan.folder, j.plan.output); };
  out.files = {}; for (const [n, s, o] of [["1080p 60 s, H.264 CPU medium", "full1080.mp4", recipe()], ["1080p 60 s, H.265 CPU fast", "full1080.mp4", recipe({}, { family: "hevc", speed: 4 })], ["1080p 60 s, H.264 AMD", "full1080.mp4", recipe({}, { processor: "amf", speed: 5 })], ["1080p 60 s, H.265 AMD", "full1080.mp4", recipe({}, { processor: "amf", family: "hevc", speed: 5 })], ["one hour, container change", "hour.mp4", { op: "container", container: "mkv", skip: [], audioFit: "ask", otherFit: "ask", faststart: true, metadata: true }]]) out.files[n] = await run(n, s, o);
}
await sleep(1200);
note("peak private MB, app and WebView2", Math.max(...seen.map((x) => x.priv))); note("peak working set MB", Math.max(...seen.map((x) => x.ws))); note("peak FFmpeg private MB", Math.max(...seen.map((x) => x.ffmem))); note("most FFmpeg processes at once", Math.max(...seen.map((x) => x.ff)));
const size = (d) => { let n = 0; try { for (const e of readdirSync(d, { withFileTypes: true })) n += e.isDirectory() ? size(join(d, e.name)) : statSync(join(d, e.name)).size; } catch { /* gone meanwhile */ } return n; };
note("app data MB", size(data) / 1048576); note("executable bytes", statSync(exe).size);
await close(); writeFileSync(join(work, "result.json"), JSON.stringify(out, null, 1)); process.exit(0);
