// Draws the picture beside the first and last page of setup: the approved mark on the colour of MediaKit's sidebar.
// The master in design/brand is only read. Twice the size that NSIS shows, so it stays sharp on scaled displays.
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
const mark = readFileSync(new URL("../design/brand/mark-light.svg", import.meta.url), "utf8"), W = 328, H = 628;
const b = await chromium.launch({ channel: "msedge" }), p = await b.newPage();
const px = Buffer.from(await p.evaluate(async ([svg, w, h]) => {
  const i = new Image(); i.src = "data:image/svg+xml," + encodeURIComponent(svg); await i.decode();
  const c = Object.assign(document.createElement("canvas"), { width: w, height: h }), g = c.getContext("2d"), s = 176, t = (s * i.height) / i.width;
  g.fillStyle = "#f3f3f8"; g.fillRect(0, 0, w, h); g.drawImage(i, (w - s) / 2, (h - t) / 2, s, t); return [...g.getImageData(0, 0, w, h).data];
}, [mark, W, H]));
await b.close();
// A 24-bit BMP, with its rows from bottom to top.
const row = Math.ceil((W * 3) / 4) * 4, out = Buffer.alloc(54 + row * H);
out.write("BM"); out.writeUInt32LE(out.length, 2); out.writeUInt32LE(54, 10); out.writeUInt32LE(40, 14); out.writeInt32LE(W, 18); out.writeInt32LE(H, 22); out.writeUInt16LE(1, 26); out.writeUInt16LE(24, 28); out.writeUInt32LE(row * H, 34);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = 4 * (y * W + x), d = 54 + (H - 1 - y) * row + 3 * x; out[d] = px[s + 2]; out[d + 1] = px[s + 1]; out[d + 2] = px[s]; }
writeFileSync(new URL("../src-tauri/installer/sidebar.bmp", import.meta.url), out);
