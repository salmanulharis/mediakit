// Scenario N: uses the compiled app over and over and watches what it holds on to.
// Usage: node tests/endurance.mjs [work folder] [rounds]
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { btn, children, data, exited, f, ff, finish, more, nav, ok, open, page, proc, sleep, step, work } from "./app-kit.mjs";

const rounds = +(process.argv[3] ?? 12), lav = (...x) => x.flatMap((i) => ["-f", "lavfi", "-i", i]);
writeFileSync(f("lines.srt"), Array.from({ length: 300 }, (_, i) => { const t = (x) => new Date(x * 1000).toISOString().slice(11, 23).replace(".", ","); return `${i + 1}\n${t(i)} --> ${t(i + 0.8)}\nവരി ${i + 1}\n`; }).join("\n"));
ff(...lav("testsrc2=s=1920x1080:r=30:d=60"), ...lav("anoisesrc=d=60:a=0.2"), "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "6M", "-g", "60", "-c:a", "aac", "clip.mp4");
ff(...lav("testsrc2=s=1280x720:r=25:d=30,format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc"), ...lav("sine=440:d=30"), "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error", "-c:a", "ac3", "hdr.mkv");
ff(...lav("anoisesrc=d=900:a=0.3"), "-ac", "2", "-c:a", "aac", "sound.m4a");
mkdirSync(join(work, "out")); const many = Array.from({ length: 40 }, (_, i) => `part ${i + 1}.mp4`); many.forEach((n) => ff("-ss", "0", "-t", "2", "-i", "clip.mp4", "-c", "copy", n));

const call = (name, args = {}) => page.evaluate(([n, a]) => window.__TAURI_INTERNALS__.invoke(n, a), [name, args]);
const drop = (...paths) => page.evaluate((paths) => window.__TAURI_INTERNALS__.invoke("plugin:event|emit_to", { target: { kind: "Webview", label: "main" }, event: "tauri://drag-drop", payload: { paths, position: { x: 1, y: 1 } } }), paths);
const tab = (n) => page.getByRole("tab", { name: new RegExp("^" + n) }).click();
const until = async (test, what, ms = 60000) => { for (const t = Date.now(); !(await test()); await sleep(100)) if (Date.now() - t > ms) throw new Error("timed out: " + what); };
const jobs = async () => (await call("boot")).jobs;
const idle = () => until(async () => (await jobs()).every((j) => ["completed", "failed", "cancelled"].includes(j.status)), "the queue to finish");
const files = (d) => { let n = [0, 0]; for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); try { const [a, b] = e.isDirectory() ? files(p) : [1, statSync(p).size]; n = [n[0] + a, n[1] + b]; } catch { /* gone meanwhile */ } } return n; };
const temps = () => readdirSync(f(".")).filter((n) => n.startsWith(".mediakit-")).length;

/* Memory, handles and processes, twice a second */
let seen = [], watch;
const monitor = () => {
  const code = `$root=${proc.pid}; while($true){ $all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId; $ids=@($root); do{ $n=$ids.Count; $ids=@($ids+@($all|?{$ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId}|%{[int]$_.ProcessId})) }while($ids.Count -ne $n); $p=@(Get-Process -Id $ids -ErrorAction SilentlyContinue); $ff=@($p|?{$_.Name -match '^ff'}); $me=$p|?{$_.Id -eq $root}; if(!$me){break}; $web=@($p|?{$_.Name -match 'webview'}); '{0:F1} {1:F1} {2:F1} {3} {4} {5} {6} {7:F2}' -f ($me.PrivateMemorySize64/1MB),(($web|measure PrivateMemorySize64 -Sum).Sum/1MB),((@($me)+$web|measure WorkingSet64 -Sum).Sum/1MB),$me.HandleCount,(($web|measure Handles -Sum).Sum),$web.Count,$ff.Count,((@($me)+$web|measure CPU -Sum).Sum); Start-Sleep -Milliseconds 400 }`;
  watch = spawn("powershell", ["-NoProfile", "-Command", code]);
  watch.stdout.on("data", (d) => String(d).trim().split(/\r?\n/).forEach((l) => { const [app, web, ws, handles, webHandles, n, ffs, cpu] = l.split(" ").map(Number); if (n) seen.push({ t: Date.now(), app, web, ws, handles, webHandles, n, ffs, cpu }); }));
};
const table = [];
/** State after a round, when everything is closed. Script memory is measured after a collection, so caches don't count as leaks. */
async function settle(round) {
  const s = await page.context().newCDPSession(page); await s.send("HeapProfiler.collectGarbage"); await sleep(2500);
  const m = await s.send("Performance.enable").then(() => s.send("Performance.getMetrics")), v = (k) => m.metrics.find((x) => x.name === k).value; await s.detach();
  const l = seen[seen.length - 1], row = { round, app: l.app, web: l.web, workingSet: l.ws, handles: l.handles, webHandles: l.webHandles, processes: l.n, ffmpeg: l.ffs, scriptMB: v("JSHeapUsedSize") / 1048576, nodes: v("Nodes"), listeners: v("JSEventListeners"), temps: temps(), dataMB: files(data)[1] / 1048576 };
  table.push(row); console.log(Object.entries(row).map(([k, x]) => `${k} ${Math.round(x * 10) / 10}`).join(", "));
}

const recipe = (r = {}, e = {}) => ({ op: "video", recipe: { encode: { copy: false, processor: "cpu", family: "h264", speed: 5, ...e }, ...r } });
const request = (source, operation) => ({ source, folder: join(work, "out"), name: null, labelTrack: false, operation });
async function round(i) {
  await nav("Home"); await drop(f("clip.mp4")); await btn(/^Edit video/).click(); await page.locator("video").first().waitFor({ state: "attached" }); await sleep(500);
  const strip = page.locator("[data-strip]"), box = await strip.boundingBox(); for (let k = 1; k < 9; k++) await page.mouse.click(box.x + (box.width * k) / 9, box.y + box.height / 2);
  await btn("Play").click(); await sleep(500); await btn("Pause").click();
  await tab("Filters"); await btn("Add filter").click(); await page.getByLabel("Search filters").fill("brightness"); await page.keyboard.press("Enter"); await sleep(600); for (const k of [2, 4, 6]) { await page.mouse.click(box.x + (box.width * k) / 9, box.y + box.height / 2); await sleep(120); }
  await nav("Home"); await btn(/^Close (file|all)$/).click();
  // HDR with sound the window can't play: pictures and clips made on demand.
  await drop(f("hdr.mkv")); await btn(/^Edit video/).click(); await sleep(700); await btn("Play").click(); await sleep(900); await btn("Pause").click(); await nav("Home"); await btn(/^Close (file|all)$/).click();
  // A waveform that is left before it is complete, then one that is finished.
  await drop(f("sound.m4a")); await btn(/^Edit audio/).click(); await sleep(i % 2 ? 100 : 1500); await tab("Silence"); await sleep(300); await nav("Home"); await btn(/^Close (file|all)$/).click();
  await drop(f("lines.srt")); await btn(/^Edit subtitles/).click(); await page.getByText("300 lines").first().waitFor(); await page.locator("[data-cue]").nth(5).click(); await nav("Home"); await btn(/^Close (file|all)$/).click();
  // Many files, closed while they are still being read.
  await drop(...many.map(f)); await sleep(i % 2 ? 150 : 1500); await btn("Close all").click();
  // A batch, one long job that is cancelled, and a full encode.
  await call("inspect", { path: f("clip.mp4") }); for (const n of many.slice(0, 12)) await call("inspect", { path: f(n) });
  const r = await call("start", { requests: [request(f("clip.mp4"), recipe({}, { speed: 1 })), ...many.slice(0, 12).map((n) => request(f(n), { op: "container", container: "mkv", skip: [], audioFit: "ask", otherFit: "ask", faststart: true, metadata: true })), request(f(many[0]), recipe({ filters: [{ id: "light", on: true, values: { brightness: 5 }, start: 0, end: 0 }] }))] });
  await nav("Queue"); await sleep(900); await call("cancel", { id: r.ids[0] }); await idle();
  const l = (await jobs()).filter((j) => r.ids.includes(j.id)); ok(l[0].status === "cancelled" && l.slice(1).every((j) => j.status === "completed"), "jobs: " + l.map((j) => j.status + (j.error?.message ?? "")).join(", "));
  await nav("Home");
}

await open(); monitor();
await step(`${rounds} rounds of ordinary use`, async () => { await sleep(3000); await settle(0); for (let i = 1; i <= rounds; i++) { await round(i); if (i % 2 === 0 || i === 1) await settle(i); } });
await step("memory, handles and processes level off", async () => {
  // The first rounds fill caches of a fixed size. After that nothing may keep growing.
  const late = table.filter((r) => r.round >= Math.max(2, rounds / 3)), a = late[0], b = late[late.length - 1], per = (k) => (b[k] - a[k]) / (b.round - a.round);
  console.log("growth in each later round: " + ["app", "web", "scriptMB", "handles", "webHandles", "nodes", "listeners"].map((k) => `${k} ${per(k).toFixed(2)}`).join(", "));
  ok(per("app") < 1.5 && per("scriptMB") < 0.6 && per("handles") < 6 && per("listeners") < 25, "something keeps growing"); ok(b.ffmpeg === 0 && b.temps === 0, "leftovers");
});
await step("nothing runs while idle", async () => { const a = seen[seen.length - 1]; await sleep(10000); const b = seen[seen.length - 1], use = ((b.cpu - a.cpu) / ((b.t - a.t) / 1000)) * 100; console.log(`idle: ${use.toFixed(1)} % of one processor core`); ok(use < 5, "busy while idle"); });
await step("a killed app takes FFmpeg with it and doesn't restart jobs", async () => {
  await call("start", { requests: [request(f("clip.mp4"), recipe({}, { speed: 1 })), request(f("clip.mp4"), recipe({}, { speed: 1 }))] }); await until(async () => (await jobs()).some((j) => j.status === "processing" && j.progress > 0), "a running job"); ok(children() > 0, "FFmpeg isn't running");
  proc.kill(); ok(await exited(), "still open"); await sleep(1200); ok(children() === 0, "FFmpeg left running"); await sleep(1500);
  await open(); await sleep(2500); const l = await jobs(), left = l.filter((j) => !["completed", "failed", "cancelled"].includes(j.status)); ok(children() === 0, "a job started by itself"); ok(left.every((j) => j.status === "waiting" || j.status === "interrupted"), "states " + left.map((j) => j.status)); console.log("after restart: " + [...new Set(l.slice(-2).map((j) => j.status))].join(", "));
  ok(!readdirSync(join(work, "out")).some((n) => n.startsWith(".mediakit-")), "temporary files left after the restart");
});
watch?.kill(); writeFileSync(join(work, "endurance.json"), JSON.stringify({ table, peak: { app: Math.max(...seen.map((x) => x.app)), web: Math.max(...seen.map((x) => x.web)), workingSet: Math.max(...seen.map((x) => x.ws)), ffmpeg: Math.max(...seen.map((x) => x.ffs)) } }, null, 1));
console.log("peak: " + ["app", "web", "ws", "ffs"].map((k) => `${k} ${Math.max(...seen.map((x) => x[k]))}`).join(", "));
await finish();
