import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sample, start, tool } from "./server.mjs";
const out = fileURLToPath(new URL("../../screenshots/", import.meta.url));
mkdirSync(out, { recursive: true });
const { url, browser, stop } = await start();
const page = async (w, h, theme = "light") => { const c = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, reducedMotion: "reduce" }); const p = await c.newPage(); await p.goto(url); return p; };
const shot = (p, n) => p.screenshot({ path: out + n + ".png" });
const jobs = {
  async light() {
    const p = await page(1280, 800);
    await shot(p, "01-home");
    await p.getByRole("button", { name: /^Tools/ }).click(); await shot(p, "02-tools");
    await sample(p, /^Movie/); await shot(p, "03-media-inspector");
    await p.getByRole("main").getByRole("button", { name: /^Extract audio/ }).click(); await shot(p, "04-extract-audio");
    await p.locator("[data-main]").click(); await p.waitForTimeout(4000); await shot(p, "04-extract-audio-progress");
    await tool(p, /^Remove audio/); await shot(p, "07-remove-audio");
    await tool(p, /^Remux/); await shot(p, "08-remux");
    await p.getByText("WebM", { exact: true }).click(); await shot(p, "08-remux-incompatible");
  },
  async more() {
    const p = await page(1280, 800);
    await sample(p, /^WAV/); await p.getByRole("main").getByRole("button", { name: /^Convert audio/ }).click();
    await p.getByRole("button", { name: /^Advanced/ }).click(); await shot(p, "05-convert-audio-advanced");
    await sample(p, /^MP4/); await tool(p, /^Replace audio/); await p.getByRole("button", { name: "Narration" }).click();
    await p.getByRole("button", { name: /^Advanced/ }).click(); for (let i = 0; i < 9; i++) await p.getByRole("button", { name: "100 ms later" }).click();
    await shot(p, "06-replace-audio");
    await sample(p, "Load example queue"); await p.waitForTimeout(3500); await shot(p, "09-queue");
    await p.getByRole("button", { name: "Settings" }).click(); await shot(p, "10-settings");
    await sample(p, /^Four lessons/); await p.getByRole("button", { name: "Home", exact: false }).first().click(); await shot(p, "11-batch-files");
    await p.getByRole("main").getByRole("button", { name: /^Extract audio/ }).click(); await shot(p, "11-batch-extract");
    await sample(p, /^Damaged/); await p.getByRole("button", { name: /^Home/ }).click(); await shot(p, "12-damaged-file");
  },
  async dark() {
    const p = await page(1440, 900, "dark");
    await shot(p, "13-dark-home");
    await sample(p, /^Movie/); await shot(p, "13-dark-inspector");
    await tool(p, /^Extract audio/); await p.getByRole("combobox", { name: "Format" }).click(); await shot(p, "13-dark-extract");
    await sample(p, "Load example queue"); await p.waitForTimeout(3000); await shot(p, "13-dark-queue");
  },
  async sizes() {
    const s = await page(960, 640); await shot(s, "14-960x640-home"); await sample(s, /^Movie/); await tool(s, /^Extract audio/); await shot(s, "14-960x640-extract");
    const l = await page(1920, 1080); await shot(l, "15-1920x1080-home"); await sample(l, /^Movie/); await shot(l, "15-1920x1080-inspector");
  },
};
const res = await Promise.allSettled(Object.values(jobs).map((f) => f()));
res.forEach((r, i) => r.status === "rejected" && console.log(Object.keys(jobs)[i], String(r.reason).slice(0, 600)));
await stop();
console.log(res.every((r) => r.status === "fulfilled") ? "all screenshots saved" : "some screenshots failed");
process.exit(res.every((r) => r.status === "fulfilled") ? 0 : 1);
