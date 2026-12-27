// Scenario G: drives the video editor and the join screen in the compiled app.
// Usage: node tests/editor.mjs [work folder]
import { existsSync, readdirSync, statSync } from "node:fs";
import { btn, children, choose, exited, f, ff, finish, nav, ok, open, page, probe, saved, shot, sleep, step } from "./app-kit.mjs";

const lav = (...x) => x.flatMap((i) => ["-f", "lavfi", "-i", i]);
ff(...lav("testsrc2=s=1280x720:r=25:d=20", "sine=440:d=20"), "-c:v", "libx264", "-preset", "veryfast", "-g", "50", "-pix_fmt", "yuv420p", "-c:a", "aac", "film.mp4");
ff(...lav("testsrc2=s=960x540:r=25:d=14", "sine=330:d=14"), "-c:v", "prores_ks", "-c:a", "pcm_s16le", "studio.mov");
ff(...lav("testsrc=s=480x640:r=30:d=4"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "upright.mp4");

const video = (p) => { const r = probe(p), v = r.streams.find((s) => s.codec_type === "video"); return { ...v, length: +r.format.duration, audio: r.streams.filter((s) => s.codec_type === "audio").length }; };
const tab = (n) => page.getByRole("tab", { name: new RegExp("^" + n) }).click();
const now = async () => +(await page.getByRole("slider", { name: "Playhead" }).getAttribute("aria-valuenow"));
const near = (a, b, by, what) => ok(Math.abs(a - b) <= by, `${what}: ${a}, expected ${b}`);
const until = async (test, what, ms = 15000) => { for (const t = Date.now(); !(await test()); await sleep(100)) if (Date.now() - t > ms) throw new Error("timed out: " + what); };
const playing = () => page.locator("video").first().evaluate((v) => ({ paused: v.paused, t: v.currentTime, w: v.videoWidth, src: v.currentSrc }));
const drag = async (from, dx, dy) => { const b = await from.boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await page.mouse.move(x + dx, y + dy, { steps: 4 }); await page.mouse.up(); };
const fill = async (label, v) => { const b = page.getByLabel(label, { exact: true }); await b.fill(v); await b.press("Enter"); };
const files = () => readdirSync(f(".")).filter((n) => !["film.mp4", "studio.mov", "upright.mp4"].includes(n));

await open(f("film.mp4"));
await step("editor opens and plays the file itself", async () => {
  await btn(/^Edit video/).click(); await page.getByRole("heading", { name: "film.mp4" }).waitFor();
  await until(async () => (await playing()).w === 1280, "direct playback"); ok(/asset\.localhost/.test((await playing()).src), "not the asset protocol");
  await page.locator("img[src^='data:image/jpeg']").first().waitFor(); await sleep(300); await shot("20-cut");
  await btn("Play").click(); await until(async () => (await now()) > 1, "playhead moves"); await btn("Pause").click();
});
await step("seeking, frame steps and keys", async () => {
  await page.keyboard.press("Home"); near(await now(), 0, 0.001, "Home"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); near(await now(), 0.08, 0.005, "two frames");
  await page.keyboard.press("Shift+ArrowRight"); near(await now(), 1.08, 0.005, "one second"); await page.keyboard.press("ArrowLeft"); near(await now(), 1.04, 0.005, "back one frame");
  await page.keyboard.press("Space"); await until(async () => !(await playing()).paused, "space plays"); await page.keyboard.press("Space"); ok((await playing()).paused, "space pauses");
  await btn("Mute").click(); await btn("Unmute").click();
});
await step("cut points by key, by dragging and by typing", async () => {
  await page.keyboard.press("Home"); for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("i"); near(await page.getByRole("slider", { name: "Start of the part" }).getAttribute("aria-valuenow").then(Number), 4, 0.01, "start");
  const end = page.getByRole("slider", { name: "End of the part" }), a = +(await end.getAttribute("aria-valuenow")); await drag(end, -200, 0); const b = +(await end.getAttribute("aria-valuenow")); ok(b < a - 1, `the handle didn't move: ${a} to ${b}`);
  await fill("End of part 1", "9"); near(+(await end.getAttribute("aria-valuenow")), 9, 0.001, "typed end"); await page.getByText("long", { exact: false }).first().waitFor();
  await btn("Add another part").click(); await fill("Start of part 2", "0:12"); await fill("End of part 2", "0:14.5"); await page.getByText("7.50 in total").or(page.getByText("in total")).first().waitFor(); await shot("21-parts");
});
await step("crop by ratio and by dragging", async () => {
  await tab("Crop"); await choose("Shape", "1:1"); ok((await page.getByLabel("Crop width").inputValue()) === "720", "square width"); await sleep(200); await shot("22-crop");
  await drag(btn("Move bottom right of the crop"), -60, -60); const w = +(await page.getByLabel("Crop width").inputValue()), h = +(await page.getByLabel("Crop height").inputValue()); ok(w < 700 && Math.abs(w - h) <= 2, `ratio lost: ${w} x ${h}`);
  await choose("Shape", "1:1");
});
await step("size, turn and speed", async () => {
  await tab("Size"); await choose("Picture size", "480p"); await tab("Turn"); await btn("Right").click(); await page.getByText("Turned 90°").waitFor(); await sleep(200); await shot("23-turn");
  await tab("Speed"); await page.getByText("2×", { exact: true }).click(); await page.getByText(/The new video is/).waitFor(); await shot("24-speed"); await tab("Export"); await page.getByRole("note").filter({ hasText: "can't be kept as it is" }).waitFor(); await tab("Speed");
});
await step("review shows the whole plan before starting", async () => {
  await btn("Review export").click(); await page.getByRole("heading", { name: "What happens" }).waitFor(); await choose("Quality", "Balanced"); await sleep(500); await shot("25-review");
});
await step("sample compares original and new", async () => {
  await btn("Try a sample").click(); await page.getByAltText("New version").waitFor({ timeout: 40000 }); await sleep(300); await shot("26-sample"); await page.getByText("Whole export: about", { exact: false }).waitFor();
  await btn("Play sample").click(); await until(async () => page.locator("section[aria-label=Sample] video").evaluate((v) => v.currentTime > 0.2), "sample plays"); await btn("Close sample").click();
});
await step("combined export is right", async () => {
  await btn("Export").click(); await saved(); const v = video(f("film (1).mp4")); ok(v.width === 480 && v.height === 480, `${v.width} x ${v.height}`); near(v.length, 3.75, 0.15, "length"); ok(v.audio === 1, "no audio"); await shot("27-exported");
});
await step("compress to a size", async () => {
  await btn("Back").click(); await btn(/^Compress video/).click(); await page.getByRole("tab", { name: "Export", selected: true }).waitFor();
  for (const t of ["Crop", "Size", "Turn", "Speed", "Cut"]) { await tab(t); const r = btn("Reset"); if (await r.count()) await r.click(); }
  await tab("Export"); await choose("Quality", "Fit a file size"); await fill("Target size", "2"); await sleep(400); await shot("28-size"); await btn("Export").click();
  const out = f("film (2).mp4"); await until(async () => existsSync(out), "compressed file", 90000); ok(statSync(out).size <= 2 * 1048576 * 1.03, `${statSync(out).size} bytes`); near(video(out).length, 20, 0.1, "length");
});
await step("GIF and pictures", async () => {
  await tab("Cut"); await btn("Add a part").click(); await fill("End of part 1", "2"); await tab("Export"); await page.getByText("GIF", { exact: true }).click(); await sleep(500); await shot("29-gif"); await btn("Export").click();
  const g = f("film.gif"); await until(async () => existsSync(g), "GIF"); ok(video(g).width === 480, "GIF width");
  await page.getByText("Pictures", { exact: true }).first().click(); await sleep(500); await shot("30-pictures"); await btn("Save pictures").click();
  await until(async () => files().some((n) => /^film.*\.png$/.test(n)), "one picture"); ok(video(f(files().find((n) => n.endsWith(".png")))).width === 1280, "picture size");
  await choose("Which frames", "One every few seconds"); await fill("Seconds apart", "0.5"); await sleep(300); await btn("Save pictures").click(); await until(async () => files().some((n) => !/\./.test(n)), "picture folder"); const n = readdirSync(f(files().find((x) => !/\./.test(x)))).length; ok(n === 4, `${n} pictures`);
});
await step("cancel a running export", async () => {
  await tab("Cut"); await btn("Reset").click(); await tab("Export"); await page.getByRole("radio", { name: "Video", exact: true }).check({ force: true }); await choose("Quality", "Best quality"); await choose("Video format", "AV1"); await sleep(400); const before = files().join();
  await btn("Export").click(); await page.getByRole("progressbar").first().waitFor(); await sleep(700); await shot("31-running"); await btn(/^Cancel/).first().click(); await sleep(1500); ok(children() === 0, "FFmpeg left running"); ok(files().join() === before, "partial output left: " + files().join());
});
await step("closes with the preview open", async () => { await btn("Close").click(); ok(await exited(), "still running"); ok(children() === 0, "FFmpeg left"); });

await open(f("studio.mov"));
await step("a file the window can't play falls back to short clips", async () => {
  await btn(/^Edit video/).click(); await page.locator("img[src^='data:image/'], img[src*='asset.localhost']").first().waitFor(); await btn("Play").click(); await until(async () => { const v = await playing(); return v.w > 0 && !v.paused && v.t > 0.3; }, "clip plays");
  await page.keyboard.press("Space"); await page.keyboard.press("End"); for (let i = 0; i < 5; i++) await page.keyboard.press("Shift+ArrowLeft"); await sleep(600); await shot("32-fallback"); near(await now(), 9, 0.1, "position");
  await btn("Play").click(); await until(async () => (await now()) > 10.4, "crosses into the next clip"); await btn("Pause").click();
  await tab("Export"); await choose("File type", "MP4"); await choose("Quality", "Fast"); await sleep(800); await btn("Export").click(); await saved(); const v = video(f("studio.mp4")); ok(v.width === 960, "exported the preview, not the source"); near(v.length, 14, 0.1, "length");
});
await step("closes", async () => { await btn("Close").click(); ok(await exited(), "still running"); });

await open(f("film.mp4"), f("upright.mp4"), f("studio.mov"));
await step("join: reorder by dragging, explain, save", async () => {
  await btn(/^Join videos/).click(); const rows = page.getByRole("list", { name: "Order" }).getByRole("listitem"), names = async () => (await rows.first().waitFor(), (await rows.allInnerTexts()).map((t) => /\S+\.(mp4|mov)/.exec(t)[0]).join());
  ok((await names()) === "film.mp4,upright.mp4,studio.mov", await names()); const h = (await rows.nth(0).boundingBox()).height; await drag(rows.nth(2).locator("[data-tip='Drag to reorder']"), 0, -h * 2); ok((await names()) === "studio.mov,film.mp4,upright.mp4", await names());
  await btn("Move upright.mp4 up").click(); await page.getByRole("heading", { name: "What happens" }).waitFor(); await sleep(600); await shot("33-join"); await btn("Join videos").click(); await saved(90000);
  const v = video(f(files().find((n) => /^studio.*\.mp4$/.test(n) && n !== "studio.mp4"))); ok(v.width === 960 && v.height === 540 && v.audio === 1, `${v.width} x ${v.height}, ${v.audio} audio`); near(v.length, 38, 0.3, "length");
});
await step("several files share settings", async () => { await btn("Back").click(); await btn(/^Compress video/).click(); await sleep(800); await shot("34-batch"); });
await step("dark and narrow layouts", async () => {
  await nav("Settings"); await page.getByText("Dark", { exact: true }).click(); await page.waitForSelector("html[data-theme=dark]"); await nav("Home"); await btn("Close all").click(); await shot("35-home-dark"); await nav("Tools"); await shot("36-tools-dark");
});
await step("closes", async () => { await btn("Close").click(); ok(await exited(), "still running"); });
await open(f("film.mp4"));
await step("narrow window", async () => {
  await btn(/^Edit video/).click(); await sleep(800); await tab("Crop"); await choose("Shape", "9:16"); await sleep(300); await shot("37-dark-crop");
  const c = await page.context().newCDPSession(page); await c.send("Emulation.setDeviceMetricsOverride", { width: 720, height: 560, deviceScaleFactor: 0, mobile: false }); await sleep(400); await shot("38-narrow-crop"); await tab("Cut"); await sleep(300); await shot("40-narrow-cut"); await tab("Export"); await sleep(400); await shot("39-narrow-export");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "sideways scrolling"); await c.send("Emulation.clearDeviceMetricsOverride");
});
await finish();
