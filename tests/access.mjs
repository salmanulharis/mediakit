// Scenario F: names, keyboard use, high contrast, display scaling and long paths in the compiled app.
// High contrast and scaling are simulated by the web view. They don't change Windows and don't replace a look at a real display.
// Usage: node tests/access.mjs [work folder]
import { mkdirSync, copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { btn, exited, f, ff, finish, more, nav, ok, open, page, shot, sleep, step } from "./app-kit.mjs";

const lav = (...x) => x.flatMap((i) => ["-f", "lavfi", "-i", i]);
writeFileSync(f("lines.srt"), "1\n00:00:01,000 --> 00:00:03,000\nആദ്യത്തെ വരി\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond line\n");
ff(...lav("testsrc2=s=1280x720:r=25:d=8"), ...lav("sine=440:d=8"), "-i", "lines.srt", "-map", "0", "-map", "1", "-map", "2", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-c:s", "srt", "film.mkv");
let far = f("."); for (let i = 0; i < 4; i++) far = join(far, "ഒരു വളരെ നീണ്ട പേരുള്ള ഫോൾഡർ with a rather long name to go past the old limit"); far = join(far, "ദൂരെ far away.mkv");
mkdirSync("\\\\?\\" + join(far, ".."), { recursive: true }); copyFileSync(f("film.mkv"), "\\\\?\\" + far);

const tab = (n) => page.getByRole("tab", { name: new RegExp("^" + n) }).click();
let cdp; const roles = new Set(["button", "textbox", "searchbox", "checkbox", "switch", "slider", "combobox", "tab", "radio", "spinbutton", "link", "menuitem", "option", "dialog"]), checked = {};
/** Every control a screen reader can reach needs a name. */
const named = async (where) => { const { nodes } = await cdp.send("Accessibility.getFullAXTree"), l = nodes.filter((n) => !n.ignored && roles.has(n.role?.value)), bad = l.filter((n) => !n.name?.value?.trim()); checked[where] = l.length; ok(!bad.length, `${where}: ${bad.length} controls without a name: ${bad.slice(0, 5).map((n) => n.role.value)}`); };
const wide = () => page.evaluate(() => { const w = document.documentElement.clientWidth; return [...document.querySelectorAll("main button, main input, nav button, [role=group] button")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && getComputedStyle(e).visibility !== "hidden" && (r.right > w + 1 || r.left < -1); }).map((e) => e.getAttribute("aria-label") || e.innerText); });
const at = () => page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const s = getComputedStyle(e), p = getComputedStyle(e.parentElement); return { name: (e.getAttribute("aria-label") || e.innerText || e.id || e.tagName).slice(0, 40), ring: (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || (p.outlineStyle !== "none" && parseFloat(p.outlineWidth) > 0) || /rgb/.test(s.boxShadow), seen: e.getBoundingClientRect().width > 0 }; });

const SCREENS = {
  tools: () => nav("Tools"), presets: () => nav("Presets"), queue: () => nav("Queue"), settings: () => nav("Settings"), home: () => nav("Home"),
  video: async () => { await nav("Home"); await btn(/^Edit video/).click(); await sleep(900); }, crop: () => tab("Crop"), filters: () => tab("Filters"), overlays: () => tab("Overlays"), export: async () => { await tab("Export"); await sleep(500); },
  audio: async () => { await nav("Home"); await more(); await btn(/^Edit audio/).click(); await sleep(900); }, effects: () => tab("Effects"),
  subtitles: async () => { await nav("Home"); await btn(/^Edit subtitles/).click(); await page.locator("[data-cue]").first().waitFor(); }, tracks: async () => { await nav("Home"); await more(); await btn("Stream manager").click(); await sleep(400); },
};
await open(f("film.mkv")); cdp = await page.context().newCDPSession(page); await btn(/^Edit video/).waitFor();
await step("every control has a name", async () => { for (const [n, go] of Object.entries(SCREENS)) { await go(); await sleep(250); await named(n); } console.log("controls checked: " + Object.entries(checked).map((x) => x.join(" ")).join(", ")); });
await step("the keyboard alone reaches the tools and shows where it is", async () => {
  await nav("Home"); await page.evaluate("document.activeElement.blur()"); const seen = []; for (let i = 0; i < 40; i++) { await page.keyboard.press("Tab"); const a = await at(); if (!a) continue; ok(a.ring && a.seen, `no visible focus on ${a.name}`); seen.push(a.name); }
  ok(new Set(seen).size > 12, "focus is stuck: " + [...new Set(seen)]); ok(seen.some((n) => /^Edit video/.test(n)), "Edit video can't be reached");
  for (let i = 0; i < 60 && !/^Edit video/.test((await at())?.name ?? ""); i++) await page.keyboard.press("Tab"); await page.keyboard.press("Enter"); await page.getByRole("tab", { name: /^Cut/ }).waitFor(); await sleep(800);
  await page.keyboard.press("Space"); await sleep(400); await page.keyboard.press("Space"); ok(await btn("Play").isVisible(), "Space doesn't play and pause");
});
await step("dialogs and menus hold the focus and give it back", async () => {
  await nav("Tools"); const b = page.getByRole("navigation").getByRole("button", { name: /^Tools/ }); await b.focus(); await page.keyboard.press("Control+k"); await page.getByRole("combobox", { name: /^Search tools/ }).waitFor(); for (let i = 0; i < 12; i++) { await page.keyboard.press("Tab"); const w = await page.evaluate(() => { const e = document.activeElement; return e === document.body || e.closest("dialog, [role=dialog]") ? "" : e.outerHTML.slice(0, 160); }); ok(!w, "focus left the dialog: " + w); }
  await page.keyboard.press("Escape"); await sleep(200); ok(/^Tools/.test((await at())?.name ?? ""), "focus isn't given back: " + (await at())?.name);
});
await step("simulated high contrast keeps controls and choices visible", async () => {
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }, { name: "prefers-color-scheme", value: "dark" }] });
  for (const n of ["home", "video", "export", "settings"]) { await SCREENS[n](); await sleep(300); await shot("contrast-" + n); }
  await SCREENS.settings(); const flat = await page.evaluate(() => [...document.querySelectorAll("main input[type=checkbox], main input[type=radio], main button")].filter((e) => { const p = e.matches("[role=switch]") ? e.parentElement : e, s = getComputedStyle(p); return p.getBoundingClientRect().width > 0 && e.matches("input") && !(parseFloat(s.borderTopWidth) > 0 || s.appearance !== "none"); }).length); ok(flat === 0, `${flat} controls without an edge`);
  await cdp.send("Emulation.setEmulatedMedia", { features: [] });
});
await step("simulated display scaling keeps everything in the window", async () => {
  // The smallest window, 720 × 540 at 100 %, and a full screen of 1366 × 768 at higher scales.
  for (const [w, h, k] of [[720, 540, 1], [1093, 614, 1.25], [911, 540, 1.5], [1280, 672, 1.5], [960, 540, 2]]) { await cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: k, mobile: false }); for (const n of ["home", "video", "export", "subtitles", "tracks", "presets"]) { await SCREENS[n](); await sleep(150); const l = await wide(); ok(!l.length, `${n} at ${w} × ${h}, ${k}: outside the window: ${l.slice(0, 4)}`); } await shot(`scale-${w}-${k}`); }
  await cdp.send("Emulation.clearDeviceMetricsOverride");
});
await step("a path of more than 260 characters", async () => {
  await nav("Home"); await btn(/^Close (file|all)$/).click(); ok(far.length > 300, "not long enough"); await page.evaluate((paths) => window.__TAURI_INTERNALS__.invoke("plugin:event|emit_to", { target: { kind: "Webview", label: "main" }, event: "tauri://drag-drop", payload: { paths, position: { x: 1, y: 1 } } }), [far]);
  await page.getByRole("heading", { name: "ദൂരെ far away.mkv" }).waitFor(); await btn(/^Edit video/).click(); await page.waitForFunction(() => { const v = document.querySelector("video"); return (v && v.videoWidth > 0) || !!document.querySelector("[data-strip] ~ *, img[src^='blob:'], img[src^='data:']"); }); await sleep(600); await shot("long-path");
});
await step("closes", async () => { await page.getByRole("button", { name: "Close", exact: true }).click(); ok(await exited(), "still open"); });
await finish();
