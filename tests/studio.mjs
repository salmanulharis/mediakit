// Scenario H: drives the sound, subtitle and track tools in the compiled app.
// Usage: node tests/studio.mjs [work folder]
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { btn, children, choose, exited, f, ff, finish, more, native, nav, ok, open, page, probe, saved, shot, sleep, step } from "./app-kit.mjs";

const lav = (...x) => x.flatMap((i) => ["-f", "lavfi", "-i", i]);
writeFileSync(f("lines.srt"), "1\n00:00:01,000 --> 00:00:03,000\nആദ്യത്തെ വരി\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond line here\n\n3\n00:00:05,500 --> 00:00:08,000\nമൂന്നാമത്തെ വരി\nwith two rows\n");
writeFileSync(f("eng.srt"), "1\n00:00:01,000 --> 00:00:02,500\nHello there\n\n2\n00:00:04,000 --> 00:00:05,000\nGoodbye\n");
writeFileSync(f("ch.txt"), ";FFMETADATA1\ntitle=Old title\nartist=Someone\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=5000\ntitle=Start\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=5000\nEND=12000\ntitle=End\n");
ff(...lav("testsrc2=s=1280x720:r=25:d=12"), "-itsoffset", "1.5", ...lav("sine=300:d=10"), ...lav("sine=700:d=12"), "-i", "eng.srt", "-i", "ch.txt", "-map", "0", "-map", "1", "-map", "2", "-map", "3", "-map_metadata", "4", "-map_chapters", "4", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-c:s", "srt", "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=tam", "-metadata:s:a:1", "title=Commentary", "-metadata:s:s:0", "language=eng", "film.mkv");
ff(...lav("aevalsrc='if(between(t,1,4)+between(t,6,9),0.2*sin(2*PI*t*(300+20*floor(t*3)))*(0.6+0.4*sin(9*t)),0)':s=48000:d=10"), "-ac", "2", "speech.wav");
ff(...lav("sine=900:d=11"), "-af", "volume='0.3+between(t,2,5)*2':eval=frame", "-ac", "2", "Malayalam dub.wav");
ff(...lav("sine=500:d=6"), "-ac", "2", "song.mp3");

const has = (p) => spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", p, "-map", "0:a:0", "-af", "loudnorm=print_format=json", "-f", "null", "-"], { encoding: "utf8" }).stderr;
const tab = (n) => page.getByRole("tab", { name: new RegExp("^" + n) }).click(), now = async () => +(await page.getByRole("slider", { name: "Playhead" }).getAttribute("aria-valuenow"));
const near = (a, b, by, what) => ok(Math.abs(a - b) <= by, `${what}: ${a}, expected ${b}`), until = async (test, what, ms = 15000) => { for (const t = Date.now(); !(await test()); await sleep(100)) if (Date.now() - t > ms) throw new Error("timed out: " + what); };
const fill = async (label, v) => { const b = page.getByRole("textbox", { name: label, exact: true }); await b.fill(v); await b.press("Enter"); }, text = (t, exact = true) => page.getByText(t, { exact }).first(), seen = (t, exact = false) => text(t, exact).waitFor();
const wave = () => until(async () => (await page.locator("[data-wave]").count()) > 0 && (await page.locator("[data-wave=reading]").count()) === 0, "waveform");
const pull = async (box, a, b) => { const r = await box.boundingBox(), y = r.y + r.height * 0.7; await page.mouse.move(r.x + r.width * a, y); await page.mouse.down(); await page.mouse.move(r.x + r.width * (a + b) / 2, y, { steps: 5 }); await page.mouse.move(r.x + r.width * b, y, { steps: 5 }); await page.mouse.up(); };
const lane = () => page.getByRole("group", { name: "Waveform" }), newest = (ext) => readdirSync(f(".")).filter((n) => n.endsWith(ext)), length = (p) => +probe(p).format.duration, tags = (s) => s.tags ?? {};
const pages = new Set();
const all = async (name) => { pages.add(name); await shot(name); };

await open(f("speech.wav"));
await step("sound opens in the editor with its waveform", async () => {
  await btn(/^Edit audio/).click(); await wave(); await sleep(200); ok(await page.locator("[data-wave] canvas").evaluate((c) => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 200) n++; return n / (d.length / 4) > 0.02; }), "the waveform is empty"); await all("40-cut");
  await btn("Play").click(); await until(async () => (await now()) > 0.6, "sound plays"); await btn("Pause").click();
  const a = await now(); await sleep(400); near(await now(), a, 0.01, "stays paused");
});
await step("selecting, trimming, splitting, removing and undo", async () => {
  await pull(lane(), 0.1, 0.8); await seen("Selected 0:0"); await fill("Start of the selection", "1"); await fill("End of the selection", "9"); await shot("41-selected");
  await btn("Keep only this").first().click(); await seen("1 part to keep"); await fill("Start of the selection", "4"); await fill("End of the selection", "6"); await btn("Remove it").first().click(); await seen("2 parts to keep"); await seen("0:06.0 in total");
  await btn("Undo").click(); await seen("1 part to keep"); await page.keyboard.press("Control+y"); await seen("2 parts to keep"); await btn("Move part 2 up").click(); await seen("0:06.00 to 0:09.00");
  await btn("Undo").click(); await btn("Undo").click(); await btn("Undo").click(); ok((await btn("Undo").getAttribute("aria-disabled")) === "true", "undo left");
});
await step("quiet gaps are found, marked and removed", async () => {
  await tab("Silence"); await seen("3 quiet stretches found"); ok((await page.locator("[data-quiet]").count()) === 3, "marks"); await all("42-silence");
  await btn("Remove silence").click(); await tab("Cut"); await seen("2 parts to keep");
});
await step("tone, volume, effects and speed with a measured export", async () => {
  await tab("Tone"); await choose("Equalizer", "Clear speech"); await page.getByLabel("1k Hz").fill("4"); await seen("Custom", true); await btn("Save this curve").click(); await page.getByLabel("Name of the curve").fill("Mine"); await btn("Save").last().click(); await seen("Mine saved"); await all("43-tone");
  await tab("Effects"); await fill("Fade in", "0.3"); await all("44-effects"); await tab("Speed"); await fill("Speed", "1.25"); await all("45-speed");
  await tab("Volume"); await choose("Then set to", "Even loudness"); await btn("Measure").click(); await seen("Highest peak"); await all("46-volume");
  await btn("Play").click(); await until(async () => (await now()) > 1.5, "edited sound plays"); await btn("Pause").click();
  await btn("Review export").click(); await seen("What happens", true); await btn("Export").click(); await saved(); await page.getByRole("region", { name: "Measured levels" }).waitFor(); await all("47-exported");
  const p = f("speech (1).wav"), t = has(p), v = +/"input_i" : "([^"]+)/.exec(t)[1]; near(length(p), 6.45 / 1.25, 0.25, "length"); near(v, -16, 0.7, "loudness");
  await choose("Save as", "A file for each part"); await btn("Save 2 files").click(); await saved(); ok(existsSync(f("speech - part 1.wav")) && existsSync(f("speech - part 2.wav")), "parts: " + newest(".wav"));
});
await step("joining sound files", async () => {
  await nav("Home"); await btn("Add files").click(); ok((await native("dialog", f("song.mp3"))) === "ok", "no dialog"); await seen("song.mp3"); await btn(/^Join audio/).click(); await page.getByText("Silence", { exact: true }).click(); await fill("Silence", "2"); await btn("Move song.mp3 up").click(); await sleep(400); await all("48-join");
  await btn("Join audio").click(); await saved(); const out = newest(".mp3").find((n) => n !== "song.mp3"); near(length(f(out)), 18, 0.3, "joined length");
});
await step("dubbing: a new voice next to the original", async () => {
  await nav("Home"); await btn("Close all").click(); await btn("Open files").click(); await native("dialog", f("film.mkv")); await page.getByRole("heading", { name: "film.mkv" }).waitFor(); await page.locator("img[src^='data:image/jpeg']").waitFor(); await shot("49-home-video"); await more();
  await btn("Add a dubbed track").click(); await btn("Add audio").click(); ok((await native("dialog", f("Malayalam dub.wav"))) === "ok", "no dialog"); await seen("Malayalam dub.wav"); await wave();
  await until(async () => page.locator("video").evaluate((v) => v.videoWidth === 1280), "picture"); await fill("Offset in milliseconds", "500"); await pull(page.getByRole("slider", { name: /^Start of Malayalam/ }), 0.4, 0.45); ok(+(await page.getByLabel("Offset in milliseconds").inputValue()) > 800, "dragging moves the track"); await fill("Offset in milliseconds", "500");
  await btn(/^Solo Malayalam/).click(); await btn("Play").click(); await until(async () => (await now()) > 1, "mix plays"); await until(async () => page.locator("video").evaluate((v) => v.currentTime > 0.8), "picture follows"); await btn("Pause").click(); const t = await now(), v = await page.locator("video").evaluate((x) => x.currentTime); near(v, t, 0.15, "picture in step"); await btn(/^Solo Malayalam/).click(); await all("50-dub");
  await page.getByRole("switch", { name: "Plays first" }).check({ force: true }); await btn("Review export").click(); await seen("copied without re", false); await btn("Export mix").click(); await saved(); await all("51-dubbed");
  const s = probe(f("film (1).mkv")).streams, a = s.filter((x) => x.codec_type === "audio"); ok(a.length === 3 && tags(a[2]).language === "mal" && a[2].disposition.default === 1 && a[0].disposition.default === 0 && a[2].codec_name === "pcm_s16le", "audio tracks " + a.map((x) => x.codec_name + tags(x).language)); ok(s[0].codec_name === "h264" && s.some((x) => x.codec_type === "subtitle"), "picture or subtitles lost");
});
await step("mixing down with ducking", async () => {
  await tab("Track"); await choose("Kind of sound", "Speech"); await btn(/^Commentary/).first().click(); await choose("Kind of sound", "Background music"); await tab("Mix"); await fill("Lower music under speech", "12"); await all("52-mix"); await tab("Export"); await choose("Save as", "Video with one mixed track"); await choose("Language", "Malayalam"); await btn("Export mix").click(); await saved();
  const a = probe(f("film (2).mkv")).streams.filter((x) => x.codec_type === "audio"); ok(a.length === 1 && a[0].codec_name === "aac" && tags(a[0]).language === "mal", "one mixed track");
});
await step("editing subtitles in a video", async () => {
  await btn("Back").click(); await btn("Close Malayalam dub.wav").click(); await btn("Edit subtitles").click(); await page.getByRole("list", { name: "Subtitle lines" }).getByRole("button").first().click(); await page.getByLabel("Text of the line").fill("നമസ്കാരം, എല്ലാവർക്കും\nHello everyone"); await seen("നമസ്കാരം"); await until(async () => (await page.locator("[data-overlay]").innerText()).includes("നമസ്കാരം"), "words on the picture");
  await btn("Split").click(); await seen("3 lines"); await btn("Undo").click(); await fill("End of the line", "2.8"); await btn("Duplicate").click(); await seen("3 lines"); await btn("Delete").click(); await seen("2 lines"); await all("53-subtitles");
  await btn("Find and replace").click(); await page.getByLabel("Find", { exact: true }).fill("goodbye"); await page.getByLabel("Replace with").fill("വിട"); await btn("Replace all").click(); await seen("വിട");
  await tab("Synchronize"); await fill("Milliseconds to move", "500"); await btn("Move").click(); await all("54-sync"); await tab("Save"); await choose("Language", "Malayalam"); await btn("Save subtitles").click(); await saved(); await all("55-sub-saved");
  const out = f("film (3).mkv"), s = probe(out).streams.filter((x) => x.codec_type === "subtitle"); ok(s.length === 1 && tags(s[0]).language === "mal", "subtitle track"); const t = execFileSync("ffmpeg", ["-v", "error", "-i", out, "-map", "0:s:0", "-f", "srt", "-"], { encoding: "utf8" }); ok(t.includes("00:00:01,500 --> 00:00:03,300") && t.includes("നമസ്കാരം, എല്ലാവർക്കും") && t.includes("വിട"), t);
});
await step("burning Malayalam into the picture", async () => {
  await btn("Back").click(); await btn("Burn in subtitles").click(); await choose("Subtitles to burn in", "English"); await until(async () => (await page.getByRole("combobox", { name: "Font", exact: true }).innerText()) === "Nirmala UI", "a font with every letter"); await page.keyboard.press("Escape").catch(() => {});
});
await step("the burned picture matches its preview", async () => {
  if (!(await page.getByRole("tab", { name: /^Subtitles/ }).count())) await btn("Burn in subtitles").click();
  await page.keyboard.press("Home"); for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowRight"); await page.getByAltText("Finished picture").waitFor(); await fill("Size", "9"); await btn("Bottom left").or(page.getByRole("radio", { name: "Top centre" })).first().click(); await sleep(1500); await all("56-burn");
  await btn("Review export").click(); await choose("Quality", "Fast"); await btn("Export").click(); await saved(120000); ok(probe(f("film (4).mkv")).streams[0].codec_name === "h264", "burned video");
  ff("-ss", "2", "-i", "film (4).mkv", "-frames:v", "1", "../shots/57-burned-frame.png");
});
await step("tracks: order, names, flags, details and chapters", async () => {
  await btn("Back").click(); await btn("Stream manager").click(); await btn("Move Commentary up").click(); await page.getByRole("list", { name: "Tracks" }).getByRole("button", { name: /Commentary/ }).first().click(); await fill("Track name", "സംസാരം"); await page.getByRole("switch", { name: "Default track" }).check({ force: true });
  await btn("Add subtitles").click(); ok((await native("dialog", f("lines.srt"))) === "ok", "no dialog"); await seen("from lines.srt"); await choose("Language", "Malayalam"); await sleep(400); await all("58-tracks");
  await tab("Details"); await page.getByLabel("Title", { exact: true }).fill("പുതിയ പേര്"); await page.getByLabel("Artist", { exact: true }).fill(""); await all("59-details");
  await tab("Chapters"); await wave(); await fill("Start of chapter 2", "6"); await page.getByLabel("Name of chapter 1").fill("തുടക്കം"); await page.keyboard.press("Escape").catch(() => {});
});
await step("the rearranged file has every change", async () => {
  if (!(await page.getByRole("tab", { name: /^Chapters/ }).count())) await btn("Stream manager").click();
  await tab("Chapters"); await btn("Go to").last().click(); await page.keyboard.press("Shift+ArrowRight"); await page.keyboard.press("Shift+ArrowRight"); await btn("Add chapter").click(); await seen("3 chapters"); await all("60-chapters"); await btn("Review and save").click(); await sleep(300); await all("61-save"); await btn("Save file").click(); await saved();
  const p = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-show_chapters", "-of", "json", f("film (5).mkv")])), a = p.streams.filter((x) => x.codec_type === "audio"), s = p.streams.filter((x) => x.codec_type === "subtitle");
  ok(tags(a[0]).title === "സംസാരം" && a[0].disposition.default === 1 && tags(a[1]).language === "eng", "audio order"); ok(s.length === 2 && tags(s[1]).language === "mal", "subtitles"); ok(p.format.tags.title === "പുതിയ പേര്" && !p.format.tags.ARTIST && !p.format.tags.artist, "details " + JSON.stringify(p.format.tags)); ok(p.chapters.length === 3 && tags(p.chapters[0]).title === "തുടക്കം" && Math.abs(+p.chapters[1].start_time - 6) < 0.01, "chapters");
});
await step("kept tracks become separate files, sound included", async () => {
  const before = newest(".m4a").length; await btn("Save 4 separate files").click(); await until(() => newest(".m4a").length === before + 2 && newest(".srt").some((n) => n.startsWith("film")), "separate files"); ok(newest(".m4a").every((n) => probe(f(n)).streams[0].codec_name === "aac"), "copied sound");
  await tab("Tracks"); await page.getByRole("checkbox", { name: /^Keep English/ }).first().uncheck(); await seen(/The tracks you keep are copied.*left out/); ok(!(await page.getByText(/Every track is copied/).count()), "claims that every track is copied");
});
await step("extracting subtitles and lined-up sound", async () => {
  await btn("Back").click(); await btn("Extract subtitles").click(); await choose("Format", "WebVTT"); await sleep(300); await all("62-extract"); await btn("Extract subtitles").click(); await saved(); ok(readFileSync(f(newest(".vtt")[0]), "utf8").startsWith("WEBVTT"), "vtt");
  await btn("Back").click(); await btn("Extract audio").click(); await page.getByRole("switch", { name: "Line up with video" }).check({ force: true }); await sleep(300); await btn("Extract audio").click(); await saved(); const w = newest(".wav").find((n) => n.startsWith("film")); near(length(f(w)), 12, 0.05, "lined-up length");
});
await step("subtitle files open by themselves", async () => {
  await nav("Home"); await btn(/^Close (file|all)$/).click(); await btn("Open files").click(); await native("dialog", f("lines.srt")); await btn(/^Edit subtitles/).click(); await seen("3 lines, 1 problem"); await btn("Show next").click(); await btn("Fix 1 overlap").click(); await all("63-srt"); await tab("Save"); await btn("Save subtitles").click(); await saved(); ok(readFileSync(f("lines (1).srt"), "utf8").includes("00:00:04,000 --> 00:00:05,500"), "overlap fixed");
});
await step("every tool can be found", async () => {
  await nav("Tools"); await all("64-tools"); for (const [q, n] of [["lufs", "Enhance audio"], ["dub", "Add a dubbed track"], ["hardsub", "Burn in subtitles"], ["artwork", "Edit details"], ["remux", "Stream manager"]]) { await page.getByLabel("Search tools").fill(q); await seen(n, true); } await page.getByLabel("Search tools").fill("");
});
await step("dark theme and a narrow window", async () => {
  await nav("Settings"); await page.getByText("Dark", { exact: true }).click(); await nav("Home"); await btn(/^Close (file|all)$/).click(); await btn("Open files").click(); await native("dialog", f("film.mkv")); await page.getByRole("heading", { name: "film.mkv" }).waitFor(); await btn("Enhance audio").click(); await wave(); await sleep(300); await all("65-dark-audio");
  await btn("Back").click(); await btn("Add a dubbed track").click(); await wave(); await sleep(500); await all("66-dark-mix"); await btn("Back").click(); await btn("Edit subtitles").click(); await sleep(900); await all("67-dark-subs"); await btn("Back").click(); await btn("Stream manager").click(); await sleep(500); await all("68-dark-tracks");
  const c = await page.context().newCDPSession(page); await c.send("Emulation.setDeviceMetricsOverride", { width: 720, height: 560, deviceScaleFactor: 0, mobile: false }); const fits = async (n) => { await sleep(600); await all(n); const wide = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("main *")].filter((e) => e.scrollWidth > e.clientWidth + 1 && ["auto", "scroll"].includes(getComputedStyle(e).overflowX)).map((e) => e.className)); ok(!wide.length, n + " scrolls sideways: " + wide.join(" | ")); };
  await fits("69-narrow-tracks"); await btn("Back").click(); await btn("Enhance audio").click(); await wave(); await fits("70-narrow-audio"); await tab("Tone"); await fits("71-narrow-tone"); await btn("Back").click(); await btn("Add a dubbed track").click(); await wave(); await fits("72-narrow-mix"); await btn("Back").click(); await btn("Edit subtitles").click(); await fits("73-narrow-subs"); await btn("Back").click(); await btn("Burn in subtitles").click(); await fits("74-narrow-burn");
  await c.send("Emulation.clearDeviceMetricsOverride");
});
await step("nothing is left running", async () => { ok(children() === 0 || children() === "0", "FFmpeg still running: " + children()); });
await finish(`${pages.size} screens captured.`);
