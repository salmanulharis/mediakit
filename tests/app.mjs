// Scenario F: drives the compiled desktop app through the audio tools, dialogs, settings and closing.
// Usage: node tests/app.mjs [work folder]
import { mkdirSync, readdirSync } from "node:fs";
import { btn, children, choose, exited, f, ff, finish, more, native, nav, ok, open, page, proc, probe, saved, shot, sleep, step } from "./app-kit.mjs";

ff("-f", "lavfi", "-i", "testsrc2=s=1280x720:r=25:d=20", "-f", "lavfi", "-i", "sine=440:d=20", "-f", "lavfi", "-i", "sine=660:d=20", "-map", "0", "-map", "1", "-map", "2", "-c:v", "libx264", "-preset", "ultrafast", "-c:a:0", "aac", "-c:a:1", "ac3", "-metadata:s:a:0", "language=mal", "-metadata:s:a:0", "title=മലയാളം", "-metadata:s:a:1", "language=eng", "ചിത്രം.mkv");
ff("-f", "lavfi", "-i", "sine=300:d=14", "dub.wav"); ff("-f", "lavfi", "-i", "sine=300:d=9", "-c:a", "flac", "tone.flac");
ff("-f", "lavfi", "-i", "anoisesrc=d=3000:r=48000:a=0.3", "-ac", "2", "long.wav");

const cold = await open();
await step("starts, finds FFmpeg, no prototype content", async () => {
  await btn("Open files").waitFor(); await sleep(1500);
  const t = await page.locator("body").innerText();
  ok(!/prototype|sample|simulat/i.test(t), "prototype text found"); ok(!(await page.getByRole("alert").count()), "engine notice shown"); await shot("01-home");
});
await step("native window controls", async () => {
  await btn("Maximize").click(); await btn("Restore").waitFor(); ok((await native("state")).includes("zoomed=True"), "not maximized");
  await btn("Restore").click(); await btn("Maximize").waitFor();
  await btn("Minimize").click(); await sleep(500); ok((await native("state")).includes("iconic=True"), "not minimized"); await native("restore"); await sleep(300);
});
await step("native file dialog, inspection, thumbnail", async () => {
  await btn("Open files").click(); ok((await native("dialog", f("ചിത്രം.mkv"))) === "ok", "no dialog");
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
  await btn("Back").click(); await more(); await btn(/^Change container/).click();
  await page.getByText("WebM", { exact: true }).click(); await page.getByText("WebM can't hold H.264 video").first().waitFor(); await shot("06-blocked");
  ok((await page.locator("[data-main]").getAttribute("aria-disabled")) === "true", "can start a blocked job");
  await btn("Switch to MKV").click(); await page.getByText("MP4", { exact: true }).first().click(); await page.getByLabel("Result").getByText("Original quality").waitFor();
  await btn("Change container").click(); await saved(); ok(probe(f("ചിത്രം.mp4")).streams.length >= 3, "streams missing");
});
await step("remove audio", async () => { await btn("Back").click(); await btn(/^Remove audio/).click(); await btn("Remove audio").click(); await saved(); ok(probe(f("ചിത്രം (2).mkv")).streams.every((s) => s.codec_type !== "audio"), "audio left"); });
await step("themes and settings", async () => {
  await nav("Settings"); await page.getByText("Dark", { exact: true }).click(); await page.waitForSelector("html[data-theme=dark]"); await page.getByText("Works on this computer", { exact: false }).waitFor(); await shot("07-settings-dark");
  await choose("File names", "Add what was done"); await choose("Save new files to", "Choose a folder"); mkdirSync(f("Out")); ok((await native("dialog", f("Out"))) === "ok", "no folder dialog"); await page.getByText(f("Out")).first().waitFor();
  await nav("Queue"); await page.getByText("All jobs are finished").waitFor(); await shot("08-queue-dark");
});
await step("closes normally when idle", async () => { await btn("Close").click(); ok(await exited(), "still running"); });

const warm = await open(f("tone.flac"), f("dub.wav"), f("ചിത്രം.mkv"));
await step("settings persist, files open from the command line", async () => {
  await page.waitForSelector("html[data-theme=dark]"); await page.getByText("3 files").first().waitFor(); await btn("Convert audio For all 3 files").waitFor(); await shot("09-batch");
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
await finish(`First window ${Math.round(cold)} ms, second start ${Math.round(warm)} ms.`);
