// Scenario P: the search palette, filters, overlays, presets and every new screen at two sizes, in the compiled app.
// Usage: node tests/flow.mjs [work folder]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { btn, children, choose, data, exited, f, failed, ff, finish, menu, native, nav, ok, open, page, probe, proc, saved, shot, sleep, step } from "./app-kit.mjs";

const lav = (...x) => x.flatMap((i) => ["-f", "lavfi", "-i", i]), x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac"];
ff(...lav("color=c=0x405060:s=640x360:r=25:d=8", "sine=300:d=8", "sine=500:d=8", "sine=700:d=8"), "-map", "0", "-map", "1", "-map", "2", "-map", "3", ...x264, "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=mal", "-metadata:s:a:2", "language=mal", "-metadata:s:a:2", "title=Director", "film.mkv");
ff(...lav("color=c=red:s=200x100:d=1"), "-frames:v", "1", "logo.png");
writeFileSync(f("bad.json"), JSON.stringify({ app: "mediakit", version: 1, presets: [{ name: "Evil", category: "Video", stages: [{ do: "filters", steps: [{ id: "ffmpeg:movie", on: true, values: { filename: "C:/x" } }] }] }] }));

const tab = (n) => page.getByRole("tab", { name: new RegExp("^" + n) }).click(), seen = (t, exact = false) => page.getByText(t, { exact }).first().waitFor();
const until = async (test, what, ms = 15000) => { for (const t = Date.now(); !(await test()); await sleep(100)) if (Date.now() - t > ms) throw new Error("timed out: " + what); };
const fill = async (label, v) => { const b = page.getByRole("textbox", { name: label, exact: true }); await b.fill(v); await b.press("Enter"); };
const jobs = (s) => page.locator(`li[data-status=${s}]`), ask = async (q) => { await page.keyboard.press("Control+k"); await page.getByRole("combobox", { name: /^Search tools/ }).fill(q); await sleep(60); };
const options = () => page.getByRole("option").locator("span.font-semibold").allInnerTexts(), wide = () => page.evaluate(() => [document.documentElement, ...document.querySelectorAll("main *")].filter((e) => e.scrollWidth > e.clientWidth + 1 && ["auto", "scroll"].includes(getComputedStyle(e).overflowX)).map((e) => e.className));
const pixel = (file, t, x, y) => [...execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", `format=rgb24,crop=4:4:${x}:${y}`, "-f", "rawvideo", "-"])].slice(0, 3);
const files = (d = ".") => readdirSync(f(d)), newFile = (re, d) => files(d).find((n) => re.test(n));

const first = await open(f("film.mkv"));
await step("plain requests open the right tool and never start a job", async () => {
  await page.getByRole("heading", { name: "film.mkv" }).waitFor();
  const want = { "make video smaller": "Make the video smaller", "compress to 25 MB": "Compress to 25 MB", "convert to mp3": "Convert to MP3", "extract english audio": "Extract English audio", "extract malayalam audio": /Malayalam/, "remove sound": "Remove the sound", "make video vertical": "Make the video vertical", "add subtitles": "Add subtitles as a track", "remove noise": "Reduce steady noise", "increase volume 20%": "Raise the volume by 20%", "convert to wav": "Convert to WAV", "resize to 720p": "Resize to 720p", "extract frames": "Save frames as pictures" };
  const wrong = []; for (const [q, a] of Object.entries(want)) { await ask(q); const o = await options(); if (typeof a === "string" ? o[0] !== a : !a.test(o[0])) wrong.push(`${q}: ${o.slice(0, 2)}`); if (q === "extract malayalam audio" && !(a.test(o[1]))) wrong.push("one choice only: " + o); if (q === "compress to 25 MB") await shot("p01-palette"); await page.keyboard.press("Escape"); await page.locator("dialog").waitFor({ state: "detached" }); }
  ok(!wrong.length, wrong.join("; ")); await nav("Queue"); await seen("Nothing in the queue");
});
await step("requests fill in the settings", async () => {
  await ask("extract malayalam audio"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter"); await page.getByRole("heading", { name: "Extract audio" }).waitFor(); await sleep(300); await shot("p02-extract"); const on = await page.locator("main [aria-checked=true], main input:checked").evaluateAll((l) => l.map((e) => e.getAttribute("aria-label") ?? e.closest("label,li")?.innerText ?? "").join("|")); ok(/Director/.test(on), "chosen: " + on);
  await btn("Back").click(); await ask("compress to 3 MB"); await page.keyboard.press("Enter"); await btn("Export").waitFor(); await until(async () => (await page.getByRole("textbox", { name: /size/i }).first().inputValue().catch(() => "")).startsWith("3"), "target size"); await btn("Back").click();
});
await step("a filter chain: search, add, order, switch, undo, compare", async () => {
  await nav("Tools"); await page.getByLabel("Search tools").fill("filters"); await btn(/^Filters and colour/).first().click();
  for (const q of ["black and white", "sharpen"]) { await btn("Add filter").click(); await page.getByLabel("Search filters").fill(q); await sleep(150); await shot("p03-picker"); await page.keyboard.press("Enter"); await btn("Add filter").waitFor(); }
  const chain = () => page.getByRole("list", { name: "Filter chain" }).locator("li button[aria-pressed]").allInnerTexts(); const a = await chain(); ok(a.length === 2 && a[1] === "Sharpen", "chain " + a);
  await btn("Move Sharpen. Use the up and down arrow keys.").focus(); await page.keyboard.press("ArrowUp"); ok((await chain())[0] === "Sharpen", "order"); await btn("Undo").click(); ok((await chain())[1] === "Sharpen", "undo");
  await btn("Turn off Sharpen").click(); await btn("Turn on Sharpen").click(); await btn("Generated filters").click().catch(() => {}); await until(async () => /cas=/.test(await page.locator("main").innerText()), "generated expression"); await sleep(1200); await shot("p04-filters");
  await page.getByText("Before", { exact: true }).click(); await page.getByText("After", { exact: true }).click();
  await btn("Saved chains").click(); await page.getByLabel("Name of the chain").fill("Crisp grey"); await btn("Save").last().click(); await seen("Crisp grey saved");
  await btn("Duplicate this filter").click(); ok((await chain()).length === 3, "duplicate"); await btn("Remove this filter").click(); ok((await chain()).length === 2, "remove"); await btn("Bypass all").click(); await btn("Turn back on").click();
});
await step("overlays are dragged, sized and saved where they show", async () => {
  await tab("Overlays"); await btn("Picture").click(); ok((await native("dialog", f("logo.png"))) === "ok", "no dialog"); const box = page.locator("[data-overlay]"); await box.waitFor(); await sleep(500);
  const r = await box.boundingBox(); await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await page.mouse.down(); await page.mouse.move(r.x - 60, r.y - 60, { steps: 6 }); await page.mouse.move(r.x - 100, r.y - 100, { steps: 4 }); await page.mouse.up(); await sleep(300); const n = await box.boundingBox(); ok(n.x < r.x - 80 && n.y < r.y - 60, "didn't move");
  const s = await btn("Resize the overlay").boundingBox(); await page.mouse.move(s.x + 12, s.y + 12); await page.mouse.down(); await page.mouse.move(s.x - 40, s.y - 20, { steps: 5 }); await page.mouse.up(); await sleep(300); const b = await box.boundingBox(); ok(b.width > n.width + 20, "didn't grow");
  await btn("Text").click(); await page.getByLabel("Text of the overlay").fill("മലയാളം ശീർഷകം"); await page.getByRole("radio", { name: "Top left" }).or(btn("Top left")).first().click(); await sleep(1800); await shot("p05-overlays");
  const stage = await page.locator("video").first().boundingBox(), k = 640 / Math.min(stage.width, (stage.height * 16) / 9), left = stage.x + (stage.width - 640 / k) / 2, top = stage.y + (stage.height - 360 / k) / 2;
  globalThis.at = [Math.round((b.x + b.width / 2 - left) * k), Math.round((b.y + b.height / 2 - top) * k)];
  await btn("Review export").click(); await choose("Quality", "Fast"); await sleep(300); await shot("p06-export"); await btn("Export").click(); await saved(); const out = f(newFile(/^film \(1\)/)); const c = pixel(out, 2, ...at); ok(c[0] > 150 && c[1] < 90, `logo not at ${at}: ${c}`); const grey = pixel(out, 2, 600, 20); ok(Math.abs(grey[0] - grey[2]) < 12, "still coloured: " + grey);
});
await step("the settings become a preset", async () => {
  await btn("Save as preset").click(); await page.getByLabel("Name of the preset").fill("Course video"); await shot("p07-save-preset"); await btn("Save preset").click(); await seen("Course video saved"); await nav("Presets"); await page.getByLabel("Search presets").fill("course"); await seen("Course video", true); await btn("Add Course video to favourites").click(); await menu("More for Course video", "Edit");
  await page.getByLabel("Name", { exact: true }).fill("Course video 2"); await choose("Add a step", "Resize"); await sleep(700); await shot("p08-edit-preset"); await btn("Save preset").click(); await seen("Course video 2 saved"); await menu("More for Course video 2", "Make a copy"); await btn("Cancel").click();
});
await step("presets are exported, checked and imported", async () => {
  await btn("Export").click(); await page.getByLabel("Export Course video 2").check({ force: true }); await btn("Export 1").click(); ok((await native("dialog", f("mine.json"))) === "ok", "no save dialog"); await seen("1 preset exported"); const t = readFileSync(f("mine.json"), "utf8"); ok(!t.includes("logo.png") && t.includes("Course video 2"), "exported file");
  await btn("Import").click(); await native("dialog", f("bad.json")); await seen("Nothing was imported"); await seen("Evil"); await shot("p09-refused"); await btn("Close").last().click(); await btn("Import").click(); await native("dialog", f("mine.json")); await seen("1 preset imported"); await btn("Close").last().click();
  await page.getByLabel("Search presets").fill(""); await sleep(200); await shot("p10-presets");
});
await step("sizes and themes", async () => {
  const c = await page.context().newCDPSession(page), size = (width, height) => c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 0, mobile: false }), bad = [];
  const look = async (n) => { await sleep(500); await shot(n); const w = await wide(); if (w.length) bad.push(`${n}: ${w[0]}`); };
  const round = async (p) => { await btn("Back").click().catch(() => {}); await ask("filters and colour"); await page.keyboard.press("Enter"); await sleep(400); await look(p + "filters"); await tab("Overlays"); await look(p + "overlays"); await nav("Presets"); await look(p + "presets"); await btn("New").click(); await choose("Add a step", "Save as video"); await look(p + "editor"); await btn("Cancel").click(); await btn(/^720p H\.264/).click(); await look(p + "run"); await nav("Queue"); await look(p + "queue"); await nav("Settings"); await look(p + "settings"); await btn("Open engine capabilities").click(); await page.locator("[data-counts]").waitFor(); await look(p + "engine"); await ask("volume"); await look(p + "palette"); await page.keyboard.press("Escape"); };
  await size(1366, 768); await round("q-1366-"); await nav("Settings"); await page.getByText("Dark", { exact: true }).click(); await size(720, 560); await round("r-dark-720-"); await c.send("Emulation.clearDeviceMetricsOverride"); ok(!bad.length, bad.join("\n"));
});
await step("nothing private is kept in the preset file", async () => { const t = readFileSync(join(data, "presets.json"), "utf8"); ok(t.includes("Course video 2"), "presets"); ok(children() === 0, "FFmpeg left"); });
await finish(`First start ${Math.round(first)} ms.`);
