// Installing, updating and removing, with a test copy that has its own name, data folder and signing key.
//   node tests/installer.mjs [folder] build    makes the key and two test installers (0.9.0-beta.0 and 9.0.0), in <folder>-build
//   node tests/installer.mjs [folder]          runs the scenarios with them
// Never touches an installed MediaKit or its data. The key is only for this test: delete the folders afterwards.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const NAME = "MediaKit Test", ID = "app.mediakit.test", PORT = 18431, OLD = "0.9.0-beta.0", NEW = "9.0.0";
const base = resolve(process.argv[2] ?? join(tmpdir(), "mediakit-app-test")), made = base + "-build", root = fileURLToPath(new URL("..", import.meta.url));
const tauri = (...a) => execFileSync(process.execPath, [join(root, "node_modules/@tauri-apps/cli/tauri.js"), ...a], { cwd: root, stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "test" } }).toString();
const setup = (v) => join(made, `setup-${v}.exe`);

if (process.argv[3] === "build") {
  mkdirSync(made, { recursive: true });
  for (const k of ["good", "other"]) tauri("signer", "generate", "--ci", "-f", "-p", "test", "-w", join(made, k + ".key"));
  for (const v of [OLD, NEW]) {
    const c = join(made, "config.json");
    writeFileSync(c, JSON.stringify({ productName: NAME, identifier: ID, version: v, bundle: { createUpdaterArtifacts: true }, plugins: { updater: { pubkey: readFileSync(join(made, "good.key.pub"), "utf8"), endpoints: [`http://127.0.0.1:${PORT}/latest.json`], dangerousInsecureTransportProtocol: true } } }));
    execFileSync(process.execPath, [join(root, "scripts/dist.mjs"), "--config", c], { stdio: "inherit", env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(join(made, "good.key"), "utf8"), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "test" } });
    const at = join(root, "src-tauri/target/release/bundle/nsis"), n = `${NAME}_${v}_x64-setup.exe`;
    for (const x of ["", ".sig"]) { copyFileSync(join(at, n + x), setup(v) + x); rmSync(join(at, n + x)); }
  }
  copyFileSync(setup(NEW), join(made, "other.exe")); tauri("signer", "sign", "-f", join(made, "other.key"), "-p", "test", "--app-version", NEW, join(made, "other.exe"));
  // Signed with the right key, but as an old version: a manifest can't pass it off as a new one.
  copyFileSync(setup(OLD), join(made, "back.exe")); tauri("signer", "sign", "-f", join(made, "good.key"), "-p", "test", "--app-version", OLD, join(made, "back.exe"));
  console.log("ready:", readdirSync(made).join(", ")); process.exit(0);
}

const kit = await import("./app-kit.mjs"), { btn, env, exited, f, ff, finish, nav, ok, open, shot, sleep, step, use, work } = kit;
const ps = (c) => execFileSync("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + c]).toString().trim();
const until = async (t, what, ms = 60000) => { for (const s = Date.now(); !(await t()); await sleep(250)) if (Date.now() - s > ms) throw new Error("timed out: " + what); };
const KEY = `HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${NAME}`;
const entry = () => JSON.parse(ps(`$k=Get-ItemProperty -LiteralPath '${KEY}' -ErrorAction SilentlyContinue; if($k){$k|Select-Object DisplayName,DisplayVersion,Publisher,InstallLocation,UninstallString,DisplayIcon|ConvertTo-Json -Compress}else{'null'}`));
const [desk, start] = ps("[Environment]::GetFolderPath('Desktop'); [Environment]::GetFolderPath('Programs')").split(/\r?\n/), links = [desk, start].map((d) => join(d, NAME + ".lnk"));
const home = join(process.env.LOCALAPPDATA, ID), roam = join(process.env.APPDATA, ID), dir = join(work, "Installed മീഡിയ"), app = join(dir, "mediakit.exe");
const install = (v, ...a) => spawnSync(setup(v), [...a, `/D=${dir}`], { windowsVerbatimArguments: true }).status;
const remove = async (...a) => { spawnSync(join(dir, "uninstall.exe"), a); await until(() => !entry() && !existsSync(app), "uninstall"); await sleep(1500); };
const call = (cmd, args = {}) => kit.page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a).then((v) => v, (e) => ({ failed: e })), [cmd, args]).then((v) => { if (v?.failed) throw Object.assign(new Error(v.failed.message ?? v.failed), v.failed); return v; });
const running = () => +ps(`@(Get-Process mediakit -ErrorAction SilentlyContinue|Where-Object{$_.Path -eq '${app}'}).Count`), stop = () => ps(`Get-Process mediakit -ErrorAction SilentlyContinue|Where-Object{$_.Path -eq '${app}'}|Stop-Process -Force`);
const quit = async () => { await call("quit").catch(() => {}); if (!(await exited(5000))) kit.proc.kill(); await sleep(2000); };
const autostart = () => ps("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').PSObject.Properties|Where-Object{$_.Value -like '*mediakit*'}|ForEach-Object Name");
if (entry() || existsSync(home) || existsSync(roam) || links.some(existsSync)) throw new Error(`Something named ${NAME} is already on this computer`);
for (const v of [OLD, NEW]) if (!existsSync(setup(v))) throw new Error("Run with 'build' first");

// The update service of this test.
const file = (n) => readFileSync(join(made, n)), manifest = { version: NEW, notes: "First line <b>not bold</b>\nSecond line", pub_date: "2026-12-27T10:00:00Z", platforms: {} };
let mode = "good";
const server = createServer((q, r) => {
  if (q.url === "/latest.json") {
    if (mode === "none") return r.writeHead(204).end();
    if (mode === "broken") return r.writeHead(200).end("<html>");
    const [exe, sig] = mode === "other" ? ["other.exe", "other.exe.sig"] : mode === "back" ? ["back.exe", "back.exe.sig"] : [`setup-${NEW}.exe`, `setup-${NEW}.exe.sig`];
    return r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...manifest, version: mode === "same" ? OLD : NEW, platforms: { "windows-x86_64": { url: `http://127.0.0.1:${PORT}/${exe}`, signature: file(sig).toString() } } }));
  }
  const b = file(q.url.slice(1)); r.writeHead(200, { "content-length": b.length });
  if (mode === "cut") return r.write(b.subarray(0, b.length >> 1), () => setTimeout(() => r.destroy(), 300));
  if (mode === "slow") { let at = 0; const t = setInterval(() => { if (r.destroyed) return clearInterval(t); r.write(b.subarray(at, (at += 40000))); }, 100); return; }
  r.end(b);
});
const serve = (on) => new Promise((d) => (on ? server.listen(PORT, "127.0.0.1", d) : (server.close(d), server.closeAllConnections())));

ff("-f", "lavfi", "-i", "anoisesrc=d=2400:r=48000:a=0.3", "-ac", "2", "long.wav"); ff("-f", "lavfi", "-i", "sine=d=2", "short.wav");
// The installed copy uses its own folders, as it does for a user.
env.MEDIAKIT_DATA_DIR = ""; use(app);
const about = async () => { await nav("Settings"); const s = kit.page.getByRole("region", { name: "About MediaKit" }); await s.scrollIntoViewIfNeeded(); return s; };
const job = (source, kbps) => ({ source, folder: null, name: null, labelTrack: false, operation: { op: "convert", track: 0, audio: { format: "mp3", kbps, rate: 0, channels: 0, depth: 0 } } });

await step("setup installs for this user, without extras", async () => {
  ok(install(OLD, "/S") === 0, "exit code"); const e = entry();
  ok(e.DisplayName === NAME && e.DisplayVersion === OLD && e.InstallLocation.includes(dir), JSON.stringify(e)); console.log("    ", JSON.stringify({ ...e, InstallLocation: "", UninstallString: "", DisplayIcon: "" }));
  ok(readdirSync(dir).sort().join() === "THIRD-PARTY-NOTICES.txt,mediakit.exe,uninstall.exe", "files: " + readdirSync(dir)); ok(links.every(existsSync), "shortcuts"); ok(!autostart(), "starts with Windows");
  ok(!ps(`Get-ChildItem HKCU:\\Software\\Classes -ErrorAction SilentlyContinue|Where-Object{$_.PSChildName -like '*mediakit*'}|ForEach-Object Name`), "file associations"); ok(!existsSync(home), "data before the first start");
});
let preset;
await step("the installed copy starts, works and remembers", async () => {
  await open(); const b = await call("boot"); ok(b.about.kind === "installed" && b.about.version === OLD && b.about.channel === "beta" && b.about.updates, JSON.stringify(b.about));
  await nav("Settings"); await kit.page.getByText("Works on this computer.").waitFor(); await btn("Dismiss").click(); await sleep(300); await kit.page.getByRole("radio", { name: "Dark" }).check({ force: true }); await kit.page.getByRole("combobox", { name: "Keep them for" }).scrollIntoViewIfNeeded(); await sleep(300); await kit.choose("Keep them for", "90 days"); await sleep(500); preset = await call("put_preset", { preset: { ...(await call("presets"))[0], id: "", name: "Mine മലയാളം" } });
  await call("start", { requests: [job(f("short.wav"), 192)] }); await until(async () => (await call("boot")).jobs.some((j) => j.status === "completed"), "job"); ok(existsSync(join(home, "settings.json")), "data folder");
});
await step("update: service away, nothing new, unusable answer", async () => {
  const s = await about(); await btn("Check for updates").click(); await s.getByText(/couldn't reach the update service/).waitFor({ timeout: 40000 }); await shot("1-away"); await serve(true);
  for (const m of ["none", "same"]) { mode = m; await btn(m === "none" ? "Try again" : "Check for updates").click(); await s.getByText("This is the newest version.").waitFor(); }
  mode = "broken"; await btn("Check for updates").click(); await s.getByRole("alert").waitFor();
});
await step("update: notes are plain text, and it can wait", async () => {
  mode = "good"; await btn("Try again").click(); const s = await about(); await s.getByText(`MediaKit ${NEW} is available`).waitFor(); await s.getByText("<b>not bold</b>").waitFor(); await shot("2-available");
  await btn("Later").click(); await btn("Check for updates").waitFor();
});
for (const [m, why] of [["other", "another key"], ["back", "an old version named as new"]]) await step(`update: signed with ${why}, refused`, async () => {
  mode = m; const s = await about(); await btn("Check for updates").click(); await btn("Download").click(); await s.getByText(/isn't signed by MediaKit/).waitFor(); ok(!(await btn("Install and restart").count()), "can be installed"); await btn("Later").click();
});
await step("update: a download that breaks off or is cancelled", async () => {
  mode = "cut"; const s = await about(); await btn("Check for updates").click(); await btn("Download").click(); await s.getByRole("alert").waitFor(); ok(!(await btn("Install and restart").count()), "half an update");
  mode = "slow"; await btn("Try again").click(); await s.getByText(/[\d.]+ MB of [\d.]+ MB/).waitFor(); await shot("3-downloading"); await btn("Cancel").click(); await btn("Download").waitFor(); ok(!(await s.getByRole("alert").count()), "error after cancel");
});
await step("update: waits for a running job", async () => {
  mode = "good"; const s = await about(); await btn("Download").click(); await s.getByText(/Downloaded and checked/).waitFor(); const { ids } = await call("start", { requests: [job(f("long.wav"), 320)] });
  await until(async () => (await btn("Install and restart").getAttribute("aria-disabled")) === "true", "button"); const e = await call("update_install").then(() => null, (e) => e); ok(e?.code === "busy", JSON.stringify(e)); await shot("4-busy");
  await call("cancel", { id: ids[0] }); await until(async () => (await btn("Install and restart").getAttribute("aria-disabled")) !== "true", "button again");
});
await step("update: installs, opens again and keeps everything", async () => {
  await btn("Install and restart").click(); await until(() => entry()?.DisplayVersion === NEW, "new version", 90000); await until(() => running() === 1, "opened again"); await shot("5").catch(() => {}); stop(); await sleep(1500);
  await open(); const b = await call("boot"); ok(b.about.version === NEW && b.about.channel === "stable", JSON.stringify(b.about)); ok(b.settings.theme === "dark" && b.settings.keepDays === 90, "settings"); ok((await call("presets")).some((p) => p.id === preset.id && p.name === "Mine മലയാളം"), "preset"); ok(b.jobs.some((j) => j.source.endsWith("short.wav") && j.status === "completed"), "history");
});
await step("an older setup doesn't replace a newer version unasked", async () => { await quit(); ok(install(OLD, "/S") !== 0, "exit code 0"); ok(entry().DisplayVersion === NEW, "downgraded"); });
await step("setup closes a running copy and replaces it", async () => {
  await open(); const from = statSync(app).mtimeMs; ok(install(NEW, "/S") === 0, "exit code"); ok(running() === 0, "still running"); ok(entry().DisplayVersion === NEW && existsSync(app) && from, "files");
});
await step("removing it keeps the user's data and files", async () => {
  await remove("/S"); ok(!existsSync(dir) || !readdirSync(dir).length, "left: " + (existsSync(dir) && readdirSync(dir))); ok(!links.some(existsSync), "shortcuts left"); ok(existsSync(join(home, "settings.json")) && existsSync(join(home, "presets.json")), "data gone"); ok(existsSync(f("short.wav")) && existsSync(f("short.mp3")), "media gone");
});
await step("only the ticked box deletes the data, and nothing else", async () => {
  ok(install(NEW, "/S") === 0, "exit code"); await open(); ok((await call("boot")).settings.theme === "dark", "settings after installing again"); await quit(); await remove("/S", "/DELETEAPPDATA"); await until(() => !existsSync(home), "data", 15000); ok(!existsSync(roam), "roaming data"); ok(existsSync(f("short.mp3")), "media gone");
});
if (existsSync(join(dir, "uninstall.exe"))) await remove("/S", "/DELETEAPPDATA").catch((e) => console.log("CLEAN UP BY HAND:", e.message));
await serve(false).catch(() => {});
await finish();
