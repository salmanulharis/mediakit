// Scenario F: drives the compiled desktop app end to end with synthetic media.
// Usage: node tests/app.mjs [work folder]. Needs the release build and FFmpeg on PATH.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("..", import.meta.url)), exe = join(root, "src-tauri/target/release/mediakit.exe");
const work = resolve(process.argv[2] ?? join(tmpdir(), "mediakit-app-test")), media = join(work, "മീഡിയ & clips"), shots = join(work, "shots"), data = join(work, "data");
if (existsSync(work) && !existsSync(shots)) throw new Error(`${work} exists and isn't from an earlier test run`);
rmSync(work, { recursive: true, force: true });
for (const d of [media, shots]) mkdirSync(d, { recursive: true });
const ff = (...a) => execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...a], { cwd: media });
ff("-f", "lavfi", "-i", "testsrc2=s=1280x720:r=25:d=20", "-f", "lavfi", "-i", "sine=440:d=20", "-f", "lavfi", "-i", "sine=660:d=20", "-map", "0", "-map", "1", "-map", "2", "-c:v", "libx264", "-preset", "ultrafast", "-c:a:0", "aac", "-c:a:1", "ac3", "-metadata:s:a:0", "language=mal", "-metadata:s:a:0", "title=മലയാളം", "-metadata:s:a:1", "language=eng", "ചിത്രം.mkv");
ff("-f", "lavfi", "-i", "sine=300:d=14", "dub.wav"); ff("-f", "lavfi", "-i", "sine=300:d=9", "-c:a", "flac", "tone.flac");
ff("-f", "lavfi", "-i", "anoisesrc=d=3000:r=48000:a=0.3", "-ac", "2", "long.wav");
const f = (n) => join(media, n);

let proc, browser, page, passed = 0; const failed = [], problems = [];
async function open(...args) {
  const t = performance.now();
  proc = spawn(exe, args, { env: { ...process.env, MEDIAKIT_DATA_DIR: data, WEBVIEW2_USER_DATA_FOLDER: join(work, "webview"), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9333" }, stdio: "ignore" });
  for (let i = 0; ; i++) { try { browser = await chromium.connectOverCDP("http://127.0.0.1:9333"); break; } catch (e) { if (i > 80) throw e; await sleep(150); } }
  for (let i = 0; !(page = browser.contexts()[0]?.pages()[0]) && i < 50; i++) await sleep(100);
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  await page.waitForSelector("html[data-theme] nav");
  return performance.now() - t;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exited = (ms = 8000) => new Promise((r) => { if (proc.exitCode !== null || proc.signalCode) return r(true); const t = setTimeout(() => r(false), ms); proc.once("exit", () => { clearTimeout(t); r(true); }); });
const native = (what, text = "") => new Promise((done) => { const p = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "tests/native.ps1"), "-AppPid", proc.pid, "-Do", what, "-Text", text]); let o = ""; p.stdout.on("data", (d) => (o += d)); p.on("close", () => done(o.trim())); });
const children = () => { const o = execFileSync("powershell", ["-NoProfile", "-Command", `@(Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe'" | Where-Object { $_.CommandLine -like '*mediakit-app-test*' -or $_.CommandLine -like '*${work.split("\\").pop()}*' }).Count`]); return +String(o).trim(); };
const btn = (name, exact = true) => page.getByRole("button", { name, exact });
const nav = (n) => page.getByRole("navigation").getByRole("button", { name: new RegExp("^" + n) }).click();
const shot = (n) => page.screenshot({ path: join(shots, n + ".png") });
const choose = async (label, option) => { await page.getByRole("combobox", { name: label, exact: true }).click(); await page.getByRole("option", { name: option }).first().click(); };
const saved = (t = 60000) => page.getByRole("status").filter({ hasText: "saved" }).waitFor({ timeout: t });
const probe = (p) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", p]));
const ok = (c, m) => { if (!c) throw new Error(m); };
async function step(name, run) { try { await run(); passed++; console.log("pass", name); } catch (e) { failed.push(name); console.log("FAIL", name, "\n    ", String(e.message).split("\n").slice(0, 6).join("\n     ")); await shot("fail-" + failed.length).catch(() => {}); } }

const cold = await open();
await step("starts, finds FFmpeg, no prototype content", async () => {
  await btn("Choose files").waitFor(); await sleep(1500);
  const t = await page.locator("body").innerText();
  ok(!/prototype|sample|simulat/i.test(t), "prototype text found"); ok(!(await page.getByRole("alert").count()), "engine notice shown"); await shot("01-home");
});
await step("native window controls", async () => {
  await btn("Maximize").click(); await btn("Restore").waitFor(); ok((await native("state")).includes("zoomed=True"), "not maximized");
  await btn("Restore").click(); await btn("Maximize").waitFor();
  await btn("Minimize").click(); await sleep(500); ok((await native("state")).includes("iconic=True"), "not minimized"); await native("restore"); await sleep(300);
});
await step("native file dialog, inspection, thumbnail", async () => {
  await btn("Choose files").click(); ok((await native("dialog", f("ചിത്രം.mkv"))) === "ok", "no dialog");
  await page.getByRole("heading", { name: "ചിത്രം.mkv" }).waitFor(); await page.getByText("Audio (2)").waitFor(); await page.locator("img[src^='data:image/jpeg']").waitFor();
  await btn("Technical details Codecs, bitrates and sample rates").click(); await page.getByText("25 frames per second").waitFor(); await shot("02-file");
});
await step("extract both tracks unchanged", async () => {
  await btn(/^Extract audio/).click(); await page.getByRole("checkbox").nth(1).check(); await shot("03-extract");
  await btn("Extract 2 tracks").click(); await saved();
  const a = probe(f("ചിത്രം - മലയാളം.m4a")).streams[0], b = probe(f("ചിത്രം - English.ac3")).streams[0];
  ok(a.codec_name === "aac" && b.codec_name === "ac3", "wrong codecs"); await shot("04-extracted");
});
await step("replace audio through a second native dialog", async () => {
  await btn("Back").click(); await btn(/^Replace audio/).click();
  await btn("Choose audio").click(); ok((await native("dialog", f("dub.wav"))) === "ok", "no dialog");
  await page.getByText("dub.wav").first().waitFor(); await choose("Language", "Hindi"); await page.getByText("Keep as extra", { exact: false }).or(page.getByText("Keep all")).first().click();
  await page.getByLabel("Result").getByText("Hindi").waitFor(); await shot("05-replace");
  await btn("Replace audio").click(); await saved();
  const p = probe(f("ചിത്രം (1).mkv")); const v = p.streams.filter((s) => s.codec_type === "audio");
  ok(v.length === 3 && v[0].tags.language === "hin" && v[0].disposition.default === 1, "wrong tracks"); ok(Math.abs(p.format.duration - 20) < 0.3, "video length changed");
});
await step("change container, with a blocked case explained", async () => {
  await btn("Back").click(); await btn(/^Change container/).click();
  await page.getByText("WebM", { exact: true }).click(); await page.getByText("WebM can't hold H.264 video").first().waitFor(); await shot("06-blocked");
  ok((await page.locator("[data-main]").getAttribute("aria-disabled")) === "true", "can start a blocked job");
  await btn("Switch to MKV").click(); await page.getByText("MP4", { exact: true }).first().click(); await page.getByLabel("Result").getByText("Original quality").waitFor();
  await btn("Change container").click(); await saved(); ok(probe(f("ചിത്രം.mp4")).streams.length >= 3, "streams missing");
});
await step("remove audio", async () => { await btn("Back").click(); await btn(/^Remove audio/).click(); await btn("Remove audio").click(); await saved(); ok(probe(f("ചിത്രം (2).mkv")).streams.every((s) => s.codec_type !== "audio"), "audio left"); });
await step("themes and settings", async () => {
  await nav("Settings"); await page.getByText("Dark", { exact: true }).click(); await page.waitForSelector("html[data-theme=dark]"); await page.getByText("FFprobe matches", { exact: false }).waitFor(); await shot("07-settings-dark");
  await choose("File names", "Add what was done"); await choose("Save new files to", "Choose a folder"); mkdirSync(f("Out")); ok((await native("dialog", f("Out"))) === "ok", "no folder dialog"); await page.getByText(f("Out")).first().waitFor();
  await nav("Queue"); await page.getByText("All jobs are finished").waitFor(); await shot("08-queue-dark");
});
await step("closes normally when idle", async () => { await btn("Close").click(); ok(await exited(), "still running"); });

const warm = await open(f("tone.flac"), f("dub.wav"), f("ചിത്രം.mkv"));
await step("settings persist, files open from the command line", async () => {
  await page.waitForSelector("html[data-theme=dark]"); await page.getByText("3 files").first().waitFor(); await page.getByText("For all 3 files").waitFor(); await shot("09-batch");
});
await step("batch convert with suffix into the chosen folder", async () => {
  await btn(/^Convert audio/).click(); await choose("Format", "Opus"); await btn("Convert 3 files").click(); await saved();
  ok(readdirSync(f("Out")).sort().join() === ["dub - converted.opus", "tone - converted.opus", "ചിത്രം - converted.opus"].sort().join(), readdirSync(f("Out")).join());
});
await step("closing during a job asks first, a crash leaves nothing running", async () => {
  await btn("Close").first().click().catch(() => {}); ok(await exited(), "still running"); await open(f("long.wav"));
  await btn(/^Convert audio/).click(); await choose("Format", "Opus"); await btn("Convert audio").click(); await page.getByRole("progressbar").waitFor(); await sleep(1200); await shot("10-running");
  await btn("Close").click(); await page.getByText("Stop 1 job and close?").waitFor(); await shot("11-confirm"); await btn("Keep working").click();
  ok(children() === 1, "expected one FFmpeg"); proc.kill(); await exited(); await sleep(500); ok(children() === 0, "FFmpeg outlived the app");
  ok(readdirSync(f("Out")).some((n) => n.startsWith(".mediakit-")), "expected a leftover after a crash");
});
await step("next start cleans up, then stops a job and closes", async () => {
  await open(f("long.wav")); await page.getByText("long.wav").first().waitFor(); ok(!readdirSync(f("Out")).some((n) => n.startsWith(".mediakit-")), "leftover not cleaned");
  await btn(/^Convert audio/).click(); await btn("Convert audio").click(); await page.getByRole("progressbar").waitFor(); await sleep(800);
  await btn("Close").click(); await btn("Stop and close").click(); ok(await exited(), "still running"); ok(children() === 0, "FFmpeg left"); ok(!readdirSync(f("Out")).some((n) => n.startsWith(".mediakit-") || n.startsWith("long")), "partial output left");
});
if (proc.exitCode === null && !proc.signalCode) proc.kill();
await step("no script errors", async () => ok(!problems.length, problems.join("\n")));
console.log(`\n${passed} passed, ${failed.length} failed. First window ${Math.round(cold)} ms, second start ${Math.round(warm)} ms. Executable ${(statSync(exe).size / 1048576).toFixed(1)} MB.`);
console.log("Log lines:", readFileSync(join(data, "mediakit.log"), "utf8").trim().split("\n").length, "\nScreenshots:", shots);
process.exit(failed.length ? 1 : 0);
