// Builds the Windows app icon: the approved mark on a neutral tile, with a simplified mark at 16 to 24 px.
// The masters in design/brand are only read. Output goes to src-tauri/icons.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
const out = fileURLToPath(new URL("../src-tauri/icons/", import.meta.url));
const mark = readFileSync(new URL("../design/brand/mark-light.svg", import.meta.url), "utf8").match(/ d=['"](M[^'"]+)['"]/)[1];
const TILE = "#F4F4F8", INK = "#3600F5", EDGE = "#8A8A99";
// Edges are drawn on whole pixels at each size, so they stay crisp on light and dark taskbars.
function svg(s) {
  const small = s <= 24, r = s * 0.2, tile = `<rect x=".5" y=".5" width="${s - 1}" height="${s - 1}" rx="${r}" fill="${TILE}" stroke="${EDGE}" stroke-opacity="${small ? 0.75 : 0.55}"/>`;
  const art = small ? `<g transform="scale(${s / 16}) translate(1.25 1.25) scale(.845)"><path fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M2.1 11.6L7.1 5.2V10.9L13.4 5.2V11.6"/></g>`
    : `<g transform="scale(${s / 256}) translate(30.5 82) scale(.685)"><path fill="${INK}" d="${mark}"/></g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">${tile}${art}</svg>`;
}
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: "msedge" }), p = await b.newPage(), png = {};
for (const s of [16, 20, 24, 32, 40, 48, 64, 128, 256, 512]) {
  await p.setViewportSize({ width: s, height: s });
  await p.setContent(`<style>*{margin:0}svg{display:block}</style>${svg(s)}`);
  png[s] = await p.screenshot({ omitBackground: true });
}
// Tauri reads the first layer for the window, so 32 px comes first.
const order = [32, 16, 20, 24, 40, 48, 64, 256], head = Buffer.alloc(6 + 16 * order.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(order.length, 4);
let at = head.length;
order.forEach((s, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(png[s].length, o + 8); head.writeUInt32LE(at, o + 12); at += png[s].length; });
writeFileSync(out + "icon.ico", Buffer.concat([head, ...order.map((s) => png[s])]));
writeFileSync(out + "icon.png", png[512]);
if (process.argv[2]) { // optional contact sheet for review
  const row = (bg) => `<div style="background:${bg};padding:16px;display:flex;gap:16px;align-items:center">${[16, 20, 24, 32, 40, 48, 64, 128].map((s) => `<img src="data:image/png;base64,${png[s].toString("base64")}">`).join("")}</div>`;
  await p.setViewportSize({ width: 560, height: 480 }); await p.setContent(`<style>*{margin:0}</style>${row("#f3f3f3") + row("#1c1c1c") + row("#5a7fa8")}`); await p.screenshot({ path: process.argv[2] });
}
await b.close();
