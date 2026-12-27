// The portable ZIP: started from a folder far from the repository, moved, and in a folder that can't be changed.
// Usage: node tests/portable.mjs [folder] <zip>
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { env, exited, f, ff, finish, nav, noEngine, ok, open, page, proc, shot, sleep, step, use, work } from "./app-kit.mjs";

const zip = resolve(process.argv[3]), one = join(work, "USB drive മീഡിയ"), far = join(work, "moved", ...Array(4).fill("a folder with quite a long name")), sys = join(process.env.SystemRoot, "System32");
const call = (cmd, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a).then((v) => v, (e) => ({ e })), [cmd, args]);
const quit = async () => { await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("quit")).catch(() => {}); if (!(await exited(5000))) proc.kill(); await sleep(800); };
const until = async (t, what, ms = 40000) => { for (const s = Date.now(); !(await t()); await sleep(200)) if (Date.now() - s > ms) throw new Error("timed out: " + what); };
const real = [join(process.env.LOCALAPPDATA, "app.mediakit.desktop"), join(process.env.APPDATA, "app.mediakit.desktop")], mark = () => JSON.stringify(real.map((d) => (existsSync(d) ? readdirSync(d).sort().map((n) => [n, statSync(join(d, n)).mtimeMs]) : null))), before = mark();
const job = { source: f("t.wav"), folder: null, name: null, labelTrack: false, operation: { op: "convert", track: 0, audio: { format: "m4a", kbps: 192, rate: 0, channels: 0, depth: 0 } } };
ff("-f", "lavfi", "-i", "sine=d=2", "t.wav"); mkdirSync(one, { recursive: true }); execFileSync(join(sys, "tar.exe"), ["-x", "-f", zip], { cwd: one });
// It finds its own folder: no variable tells it.
env.MEDIAKIT_DATA_DIR = ""; env.WEBVIEW2_USER_DATA_FOLDER = "";
let at = join(one, "MediaKit");

await step("the ZIP holds only what it needs", async () => { ok(readdirSync(at).sort().join() === "README.txt,THIRD-PARTY-NOTICES.txt,mediakit.exe,portable.txt", readdirSync(at).join()); });
await step("works, and keeps everything beside itself", async () => {
  use(join(at, "mediakit.exe")); await open(); const b = await call("boot"); ok(b.about.kind === "portable" && !b.about.temporary && !b.about.updates, JSON.stringify(b.about));
  await nav("Settings"); await page.getByRole("radio", { name: "Dark" }).check({ force: true }); await sleep(500); await call("put_preset", { preset: { ...(await call("presets"))[0], id: "", name: "On the drive" } }); await call("start", { requests: [job] }); await until(async () => (await call("boot")).jobs.some((j) => j.status === "completed"), "job");
  const d = readdirSync(join(at, "data")); for (const n of ["settings.json", "presets.json", "webview", "mediakit.log"]) ok(d.includes(n), n + " not in " + d); await nav("Settings"); await page.getByRole("region", { name: "About MediaKit" }).scrollIntoViewIfNeeded(); await shot("1-portable");
});
await step("an engine inside the folder is remembered relative to it", async () => {
  const from = execFileSync("where", ["ffmpeg"]).toString().split(/\r?\n/)[0], real = JSON.parse(execFileSync("powershell", ["-NoProfile", "-Command", `$i=Get-Item -LiteralPath '${from}'; ConvertTo-Json ([string]$(if($i.Target){$i.Target}else{$i.FullName}))`]).toString()), bin = join(at, "tools"); mkdirSync(bin);
  for (const n of ["ffmpeg.exe", "ffprobe.exe"]) execFileSync("cmd", ["/c", "copy", "/y", join(real, "..", n), bin], { stdio: "ignore" });
  const e = await call("set_engine", { ffmpeg: join(bin, "ffmpeg.exe"), ffprobe: null }); ok(e.source === "chosen", JSON.stringify(e)); const s = JSON.parse(readFileSync(join(at, "data/settings.json"), "utf8")); ok(!/^[a-z]:/i.test(s.ffmpeg), s.ffmpeg);
});
await step("still works after moving the folder, with a path near the limit of Windows", async () => {
  await quit(); mkdirSync(far, { recursive: true }); await until(() => { try { renameSync(at, join(far, "MediaKit")); return true; } catch { return false; } }, "move", 15000); at = join(far, "MediaKit"); console.log("     path of", join(at, "mediakit.exe").length, "characters");
  Object.assign(env, noEngine, { MEDIAKIT_DATA_DIR: "" }); use(join(at, "mediakit.exe")); await open(); const b = await call("boot"); ok(b.settings.theme === "dark" && b.jobs.length === 1, "settings or history"); ok((await call("presets")).some((p) => p.name === "On the drive"), "preset");
  const e = await call("engine", { refresh: false }); ok(e.ffmpeg?.startsWith(at), JSON.stringify(e)); await call("start", { requests: [job] }); await until(async () => (await call("boot")).jobs.filter((j) => j.status === "completed").length === 2, "job"); await quit();
});
await step("in a folder that can't be changed, it works and says what it forgets", async () => {
  const who = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`, acl = (...a) => execFileSync(join(sys, "icacls.exe"), [at, ...a], { stdio: "ignore" });
  await until(() => { try { renameSync(join(at, "data"), join(far, "data")); return true; } catch { return false; } }, "closing", 15000); acl("/deny", `${who}:(OI)(CI)(WD,AD,WEA,WA)`);
  try { await open(); ok((await call("boot")).about.temporary, "not noticed"); await page.getByText(/can't save anything in its folder/).waitFor(); await shot("2-read-only"); ok(!existsSync(join(at, "data")), "written anyway"); await quit(); } finally { acl("/remove:d", who); }
});
await step("the data of an installed MediaKit wasn't touched", async () => ok(mark() === before, "changed"));
await finish();
