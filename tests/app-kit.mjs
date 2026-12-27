// Shared by the scenarios that drive the compiled desktop app. Needs the release build and FFmpeg on PATH.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

export const root = fileURLToPath(new URL("..", import.meta.url)), exe = resolve(process.env.MEDIAKIT_EXE ?? join(root, "src-tauri/target/release/mediakit.exe"));
/** More environment variables for the app. An empty value removes one. */
export const env = {};
export const work = resolve(process.argv[2] ?? join(tmpdir(), "mediakit-app-test")), media = join(work, "മീഡിയ & clips"), shots = join(work, "shots"), data = join(work, "data");
if (existsSync(work) && !existsSync(shots)) throw new Error(`${work} exists and isn't from an earlier test run`);
rmSync(work, { recursive: true, force: true });
for (const d of [media, shots]) mkdirSync(d, { recursive: true });
export const ff = (...a) => execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...a], { cwd: media });
export const f = (n) => join(media, n);

export let proc, browser, page;
// A port for each folder, so scripts can run side by side.
const port = 9300 + [...work].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 600, 7);
let passed = 0, program = exe;
/** Another copy of the app, for the next `open`. */
export const use = (p) => (program = p);
/** A computer without FFmpeg: none of the usual places has one. */
export const noEngine = { PATH: `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}`, Path: "", LOCALAPPDATA: join(work, "local"), ProgramFiles: join(work, "local"), "ProgramFiles(x86)": join(work, "local"), ProgramData: join(work, "local") };
export const failed = [], problems = [];
export async function open(...args) {
  const t = performance.now();
  const all = { ...process.env, MEDIAKIT_DATA_DIR: data, WEBVIEW2_USER_DATA_FOLDER: join(work, "webview"), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, ...env };
  proc = spawn(program, args, { env: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== "")), stdio: "ignore" });
  for (let i = 0; ; i++) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; } catch (e) { if (i > 80) throw e; await sleep(150); } }
  for (let i = 0; !(page = browser.contexts()[0]?.pages()[0]) && i < 50; i++) await sleep(100);
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  await page.waitForSelector("html[data-theme] nav");
  return performance.now() - t;
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const exited = (ms = 8000) => new Promise((r) => { if (proc.exitCode !== null || proc.signalCode) return r(true); const t = setTimeout(() => r(false), ms); proc.once("exit", () => { clearTimeout(t); r(true); }); });
/** Less common tools sit behind one heading, which stays open once opened. */
export const more = async () => { const b = page.getByRole("button", { name: /^More tools/ }); await b.waitFor(); if ((await b.getAttribute("aria-expanded")) === "false") await b.click(); };
export const menu = async (of, item) => { await btn(of).click(); await page.getByRole("menuitem", { name: item, exact: true }).click(); };
export const native = (what, text = "") => new Promise((done) => { const p = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "tests/native.ps1"), "-AppPid", proc.pid, "-Do", what, "-Text", text]); let o = ""; p.stdout.on("data", (d) => (o += d)); p.on("close", () => done(o.trim())); });
export const children = () => { const o = execFileSync("powershell", ["-NoProfile", "-Command", `@(Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${work}') }).Count`]); return +String(o).trim(); };
export const btn = (name, exact = true) => page.getByRole("button", { name, exact });
export const nav = (n) => page.getByRole("navigation").getByRole("button", { name: new RegExp("^" + n) }).click();
export const shot = (n) => page.screenshot({ path: join(shots, n + ".png") });
export const choose = async (label, option) => { await page.getByRole("combobox", { name: label, exact: true }).click(); await page.getByRole("option", { name: option }).first().click(); };
export const saved = (t = 60000) => page.getByRole("status").filter({ hasText: "saved" }).waitFor({ timeout: t });
export const probe = (p) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", p]));
export const ok = (c, m) => { if (!c) throw new Error(m); };
export async function step(name, run) { try { await run(); passed++; console.log("pass", name); } catch (e) { failed.push(name); console.log("FAIL", name, "\n    ", String(e.message).split("\n").slice(0, 6).join("\n     ")); await shot("fail-" + failed.length).catch(() => {}); } }

export async function finish(note = "") {
  if (proc && proc.exitCode === null && !proc.signalCode) proc.kill();
  await step("no script errors", async () => ok(!problems.length, problems.join("\n")));
  console.log(`\n${passed} passed, ${failed.length} failed. ${note}\nExecutable ${(statSync(exe).size / 1048576).toFixed(1)} MB. Log lines: ${existsSync(join(data, "mediakit.log")) ? readFileSync(join(data, "mediakit.log"), "utf8").trim().split("\n").length : 0}. Screenshots: ${shots}`);
  process.exit(failed.length ? 1 : 0);
}
