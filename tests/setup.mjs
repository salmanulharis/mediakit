// The first start without FFmpeg, and the engine section in Settings, in the compiled app.
//   node tests/setup.mjs [folder] [--download]
// With --download it installs the real engine from its provider once, about 120 MB.
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { btn, data, env, exited, f, ff, finish, nav, noEngine, ok, open, page, proc, saved, shot, sleep, step, work, choose, probe } from "./app-kit.mjs";

const real = process.argv.includes("--download"), engines = join(data, "engines/ffmpeg");
const kept = () => (existsSync(engines) ? readdirSync(engines).filter((n) => n !== ".lock") : []);
const quit = async () => { proc.kill(); await exited(); await sleep(400); };
const call = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a).then((v) => ({ v }), (e) => ({ e })), [cmd, args]);
ff("-f", "lavfi", "-i", "sine=440:d=3", "tone.wav");
const mine = execFileSync("where", ["ffmpeg"]).toString().split(/\r?\n/)[0];

Object.assign(env, noEngine);
await open();
await step("without FFmpeg, home explains it and offers three ways", async () => {
  const s = page.getByRole("region", { name: "Set up the media engine" }); await s.waitFor();
  for (const t of ["Set up automatically", "Use installed FFmpeg", "Choose manually"]) ok(await s.getByRole("heading", { name: t }).count(), t);
  const t = await s.innerText();
  for (const x of ["119 MB", "never leave it", "internet connection once", "no administrator rights"]) ok(t.includes(x), `${x} missing in: ${t}`);
  await shot("1-first-start");
});
await step("everything else can still be opened", async () => {
  await nav("Settings"); ok(await page.getByRole("region", { name: "Media engine" }).getByText("No media engine yet").count(), "settings");
  await shot("2-settings-missing"); await nav("Presets"); ok(await page.getByText("Set up").count(), "notice"); await shot("3-notice");
});
await step("looking again without a result says so", async () => { await nav("Home"); await btn("Look again").click(); await page.getByText("No usable FFmpeg was found.").waitFor(); });
await step("wrong files are refused, and explained", async () => {
  const no = async (ffmpeg, ffprobe, code) => { const r = await call("set_engine", { ffmpeg, ffprobe }); ok(r.e?.code === code, `${ffmpeg}: ${JSON.stringify(r)}`); };
  writeFileSync(join(work, "ffmpeg.exe"), "not a program");
  await no(join(work, "none.exe"), null, "missing"); await no(join(work, "ffmpeg.exe"), join(work, "ffmpeg.exe"), "invalid"); await no(join(process.env.SystemRoot, "System32/where.exe"), join(process.env.SystemRoot, "System32/where.exe"), "invalid");
  if (process.env.OTHER_FFPROBE) await no(mine, process.env.OTHER_FFPROBE, "invalid");
});
await quit();

env.HTTPS_PROXY = "http://127.0.0.1:9";
await open();
await step("without internet, setting up fails clearly and can be tried again", async () => {
  await btn("Set up").click(); await page.getByRole("alert").getByRole("button", { name: "Try again" }).waitFor({ timeout: 60000 });
  await shot("4-no-internet"); ok(!kept().length, "leftovers: " + kept());
});
await quit(); delete env.HTTPS_PROXY;

await open();
await step("a download can be cancelled", async () => {
  await btn("Set up").click(); await page.getByText(/Downloading, [1-9][\d.]* MB of 119 MB/).waitFor({ timeout: 60000 }); await shot("5-downloading");
  await btn("Cancel").click(); await btn("Set up").waitFor(); ok(!kept().length, "leftovers: " + kept()); ok(!(await page.getByRole("alert").count()), "an error was shown");
});
await step("closing in the middle leaves nothing behind", async () => {
  await btn("Set up").click(); await page.getByText(/Downloading, [1-9]/).waitFor({ timeout: 60000 }); await quit();
  ok(kept().length, "nothing was being written"); await open(); await btn("Set up").waitFor(); await sleep(1500); ok(!kept().length, "leftovers: " + kept());
});
if (real) {
  await step("setting up works from start to end", async () => {
    await btn("Set up").click(); await page.getByText(/is ready\./).waitFor({ timeout: 600000 }); ok(kept().length === 1 && !kept()[0].startsWith("."), "installed: " + kept());
    await page.getByRole("region", { name: "Open files" }).waitFor(); await shot("6-ready");
  });
  await step("the new engine is used for work", async () => {
    await quit(); await open(f("tone.wav")); await page.getByText("tone.wav").first().waitFor();
    const e = (await call("engine", { refresh: false })).v; ok(e.source === "managed" && e.ffmpeg.startsWith(data), JSON.stringify(e.ffmpeg));
    await page.getByRole("button", { name: /^Convert/ }).first().click(); await choose("Format", /^M4A/).catch(() => {}); await page.getByRole("button", { name: /^(Convert|Export)/ }).last().click(); await saved();
    await shot("7-converted");
  });
  await step("settings show it, and check it", async () => {
    await nav("Settings"); const s = page.getByRole("region", { name: "Media engine" });
    await s.getByText("Installed and managed by MediaKit").waitFor(); await btn("Check installation").click(); await page.getByText("The media engine works.").waitFor({ timeout: 60000 }); await shot("8-settings-managed");
  });
  await step("removing it goes back to setup", async () => {
    await btn("Remove").click(); await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click(); await page.getByText("No media engine yet").waitFor({ timeout: 30000 }); ok(!kept().length, "left: " + kept()); ok(existsSync(mine), "the installed FFmpeg is gone");
  });
}
await quit();

for (const k of Object.keys(env)) delete env[k];
env.MEDIAKIT_DATA_DIR = join(work, "data2");
await open();
await step("an installed FFmpeg is found and used", async () => {
  await page.getByText(/found on this computer\./).waitFor(); await shot("9-found"); await nav("Settings");
  const s = page.getByRole("region", { name: "Media engine" }); await s.getByText("Installed on this computer, not by MediaKit").waitFor();
  await btn("Test").click(); await s.getByText(/^(Works:|No graphics encoder)/).waitFor({ timeout: 60000 }); await shot("10-settings-found");
  await btn("Choose another").click(); await shot("11-choose"); await page.keyboard.press("Escape");
});
await step("about shows the version, and no update service yet", async () => {
  const s = page.getByRole("region", { name: "About MediaKit" }); await s.scrollIntoViewIfNeeded(); await s.getByText(/^Version \d/).waitFor(); await shot("12-about");
});
await step("the diagnostic report has no folders or names", async () => {
  await page.evaluate(() => { navigator.clipboard.writeText = (t) => { window.copied = t; return Promise.resolve(); }; });
  await btn("Copy report").click(); await sleep(300); const t = await page.evaluate(() => window.copied); ok(t && /MediaKit \d/.test(t), "nothing copied"); ok(!/[A-Z]:\\|Users/i.test(t), t); console.log(t.replace(/^/gm, "    "));
});
await step("in dark and in a small window", async () => {
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark")); await nav("Settings"); await page.setViewportSize({ width: 720, height: 540 }); await page.getByRole("region", { name: "Media engine" }).scrollIntoViewIfNeeded(); await shot("13-dark-small");
  const l = page.getByRole("region", { name: "About MediaKit" }).getByRole("img", { name: "MediaKit" }); ok((await l.count()) === 1 && (await l.getAttribute("src")).includes("dark"), "logo for the other theme");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "wider than the window");
});
await finish();
