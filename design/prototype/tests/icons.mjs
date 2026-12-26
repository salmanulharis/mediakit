// Renders the icon experiments to PNG at exact sizes, then captures the comparison sheet.
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
const dir = fileURLToPath(new URL("../../icon-experiments/", import.meta.url));
const b = await chromium.launch({ channel: "msedge" }), p = await b.newPage();
const sets = { "dark/": () => "dark/icon-dark.svg", "small/light-": () => "small/icon-small-light.svg", "small/dark-": () => "small/icon-small-dark.svg", "tile/": (s) => (s <= 24 ? "tile/icon-tile-small.svg" : "tile/icon-tile.svg") };
for (const [out, src] of Object.entries(sets)) for (const s of [16, 20, 24, 32, 40, 48, 64, 256]) {
  await p.setViewportSize({ width: s, height: s });
  await p.setContent(`<style>*{margin:0}svg{display:block;width:${s}px;height:${s}px}</style>` + readFileSync(dir + src(s), "utf8"));
  await p.screenshot({ path: `${dir}${out}${s}.png`, omitBackground: true });
}
await p.setViewportSize({ width: 1180, height: 580 }); await p.goto(pathToFileURL(dir + "comparison.html").href); await p.waitForLoadState("networkidle");
await p.screenshot({ path: fileURLToPath(new URL("../../screenshots/16-icon-comparison.png", import.meta.url)) });
await b.close();
