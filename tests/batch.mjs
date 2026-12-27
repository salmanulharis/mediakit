// Scenario Q: batches, the queue across a crash, engine capabilities and expert controls, in the compiled app.
// Usage: node tests/batch.mjs [work folder]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { btn, children, choose, data, exited, f, failed, ff, finish, native, nav, ok, open, page, probe, proc, saved, shot, sleep, step } from "./app-kit.mjs";

const lav = (...x) => x.flatMap((i) => ["-f", "lavfi", "-i", i]), x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac"];
ff(...lav("color=c=0x405060:s=640x360:r=25:d=8", "sine=300:d=8", "sine=500:d=8", "sine=700:d=8"), "-map", "0", "-map", "1", "-map", "2", "-map", "3", ...x264, "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=mal", "-metadata:s:a:2", "language=mal", "-metadata:s:a:2", "title=Director", "film.mkv");
mkdirSync(join(f("Batch"), "ഉള്ളിൽ"), { recursive: true });
for (const [n, s] of [["one.mp4", "1280x720"], ["two.mp4", "640x480"], ["ഉള്ളിൽ/three.mp4", "854x480"]]) ff(...lav(`testsrc2=s=${s}:r=25:d=2`, "sine=400:d=2"), ...x264, "Batch/" + n);
ff(...lav("sine=600:d=2"), "Batch/voice.wav");
ff(...lav("testsrc2=s=1920x1080:r=50:d=60", "sine=400:d=60"), ...x264, "long.mp4");

const tab = (n) => page.getByRole("tab", { name: new RegExp("^" + n) }).click(), seen = (t, exact = false) => page.getByText(t, { exact }).first().waitFor();
const until = async (test, what, ms = 15000) => { for (const t = Date.now(); !(await test()); await sleep(100)) if (Date.now() - t > ms) throw new Error("timed out: " + what); };
const fill = async (label, v) => { const b = page.getByRole("textbox", { name: label, exact: true }); await b.fill(v); await b.press("Enter"); };
const jobs = (s) => page.locator(`li[data-status=${s}]`), ask = async (q) => { await page.keyboard.press("Control+k"); await page.getByRole("combobox", { name: /^Search tools/ }).fill(q); await sleep(60); };
const options = () => page.getByRole("option").locator("span.font-semibold").allInnerTexts(), wide = () => page.evaluate(() => [document.documentElement, ...document.querySelectorAll("main *")].filter((e) => e.scrollWidth > e.clientWidth + 1 && ["auto", "scroll"].includes(getComputedStyle(e).overflowX)).map((e) => e.className));
const pixel = (file, t, x, y) => [...execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", `format=rgb24,crop=4:4:${x}:${y}`, "-f", "rawvideo", "-"])].slice(0, 3);
const files = (d = ".") => readdirSync(f(d)), newFile = (re, d) => files(d).find((n) => re.test(n));

const first = await open();
await step("one preset for a folder of files", async () => {
  await nav("Presets"); await btn(/^720p H\.264/).click(); await page.getByText("With subfolders").click(); await btn("Folder").click(); ok((await native("dialog", f("Batch"))) === "ok", "no folder dialog"); await until(async () => (await page.locator("[data-out]").count()) === 3, "three planned files");
  await page.getByLabel("File name pattern").fill("{index:2} {name} {resolution}"); await until(async () => /^\d\d .* \d+p\.mp4$/.test(await page.locator("[data-out]").first().innerText()), "live names"); const row = page.locator("[data-file='voice.wav']"); ok(/Skipped/.test(await row.innerText()), "sound isn't skipped"); const box = row.getByRole("checkbox"); ok((await box.isDisabled()) && !(await box.isChecked()) && /Not included/.test(await row.innerText()), "a file that doesn't fit looks included");
  await btn("Change two.mp4").click(); await page.getByLabel("New name for two.mp4").fill("പ്രത്യേകം"); await page.keyboard.press("Escape"); await sleep(600); await shot("p11-batch"); await btn(/^Process 3 files/).click(); await until(async () => (await jobs("completed").count()) === 3, "batch", 60000); await shot("p12-queue");
  const out = files("Batch").concat(files("Batch/ഉള്ളിൽ")); ok(out.includes("പ്രത്യേകം.mp4") && out.filter((n) => /^0\d (one|three) \d+p\.mp4$/.test(n)).length === 2, "names " + out);
});
await step("the queue can be paused, sorted, changed and copied", async () => {
  await nav("Home"); await btn("Close all").click(); await btn("Open files").click(); await native("dialog", f("long.mp4")); await page.getByRole("heading", { name: "long.mp4" }).waitFor(); await nav("Presets"); await btn(/^High quality archive/).click(); await btn("Process").click(); await until(async () => (await jobs("processing").count()) === 1, "running");
  await nav("Presets"); await btn(/^Smaller video/).click(); await btn("Process").click();
  await until(async () => (await jobs("waiting").count()) > 0, "waiting"); await btn("Pause queue").click(); await seen("The queue is paused"); await btn(/^More for long/).first().click(); await page.getByRole("menuitem", { name: "Add a copy to the queue" }).click(); await until(async () => (await jobs("waiting").count()) === 2, "copy"); await btn(/^Change long/).last().click(); await page.getByLabel("New file name").fill("Renamed"); await btn("Change job").click(); await seen("Renamed.mp4");
  const order = () => jobs("waiting").allInnerTexts(); ok(!(await order())[0].includes("Renamed"), "already first"); await btn("Move Renamed.mp4. Use the up and down arrow keys.").focus(); await page.keyboard.press("ArrowUp"); await until(async () => (await order())[0].includes("Renamed"), "order"); await sleep(1500); await shot("p13-paused");
});
await step("a crash marks the job as interrupted and nothing restarts by itself", async () => {
  proc.kill(); await exited(); await sleep(1500); ok(children() === 0, "FFmpeg outlived the app"); await open(); await nav("Queue"); await until(async () => (await jobs("interrupted").count()) === 1, "interrupted"); ok((await jobs("waiting").count()) === 2 && (await jobs("completed").count()) === 3, "restored lists"); await sleep(1500); ok((await jobs("processing").count()) === 0, "restarted by itself"); await shot("p14-restored"); ok(!files().some((n) => n.startsWith(".mediakit-")), "unfinished file left");
  await jobs("waiting").nth(1).getByRole("button", { name: "Cancel" }).click(); await btn("Start waiting jobs").click(); await until(async () => (await jobs("completed").count()) === 4, "restored job", 90000); ok(!(await page.getByText("The queue is paused").count()), "still says paused"); ok(existsSync(f("Renamed.mp4")), "renamed file");
});
await step("clearing the list keeps the files", async () => { await btn("Clear all").click(); await btn("Clear list").click(); await seen("Nothing in the queue"); ok(existsSync(f("Renamed.mp4")) && existsSync(f("long.mp4")), "a media file is gone"); });
await step("engine capabilities", async () => {
  await nav("Settings"); await sleep(200); await shot("p15-settings"); await page.getByRole("switch", { name: "Show expert settings" }).check({ force: true }); await btn("Open engine capabilities").click(); await page.locator("[data-counts]").waitFor({ timeout: 30000 }); console.log("     ", await page.locator("[data-counts]").innerText());
  await page.getByLabel("Search capabilities").fill("loudnorm"); await btn(/^loudnorm/).click(); await seen("measured_I"); await shot("p16-engine"); await page.getByText("Encoders", { exact: true }).click(); await page.getByLabel("Search capabilities").fill("libx264"); await btn(/^libx264(?!rgb)/).first().click(); await btn("Test on this computer").click(); await seen("Works. It just"); await page.keyboard.press("Escape"); await page.getByRole("heading", { name: "Settings" }).waitFor();
});
await step("expert: technical filter and encoder options are checked", async () => {
  await nav("Home"); await btn("Open files").click(); await native("dialog", f("film.mkv")); await page.getByRole("heading", { name: "film.mkv" }).waitFor(); await nav("Tools"); await page.getByLabel("Search tools").fill("filters"); await btn(/^Filters and colour/).first().click(); await btn("Add filter").click(); await page.getByLabel("Search filters").fill("huesaturation"); await btn(/^huesaturation/).last().click(); await page.getByLabel("Search settings").waitFor(); await shot("p17-technical");
  await btn("Review export").click(); await choose("Quality", "Balanced"); await btn(/^Advanced/).click(); await btn(/^Expert encoder settings/).click(); await sleep(800); await shot("p18-expert");
});
await finish(`First start ${Math.round(first)} ms.`);
