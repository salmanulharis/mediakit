// package.json holds the version. The window, the installer, the file properties, About and the update check read it from
// there. Cargo needs its own copy, which this script writes and checks.
//   node scripts/version.mjs              checks
//   node scripts/version.mjs 0.9.0-beta.2  sets
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(join(root, p), "utf8");
const PLACES = [
  ["package.json", /^(  "version": ")([^"]+)(",)/m],
  ["src-tauri/Cargo.toml", /^(\[package\][^[]*?\nversion = ")([^"]+)(")/m],
  ["src-tauri/Cargo.lock", /(\[\[package\]\]\r?\nname = "mediakit"\r?\nversion = ")([^"]+)(")/],
];
export const version = () => JSON.parse(read("package.json")).version;
/** Windows file properties hold four numbers and no words, so 0.9.0-beta.1 becomes 0.9.0.0. */
export const numeric = (v) => v.split("-")[0] + ".0";
export function check() {
  const v = version(), wrong = PLACES.filter(([p, r]) => read(p).match(r)?.[2] !== v).map(([p]) => p);
  if (JSON.parse(read("src-tauri/tauri.conf.json")).version !== "../package.json") wrong.push("src-tauri/tauri.conf.json");
  if (wrong.length) throw new Error(`The version isn't ${v} in ${wrong.join(", ")}. Run: node scripts/version.mjs ${v}`);
  return v;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const next = process.argv[2];
  if (next) {
    if (!/^\d+\.\d+\.\d+(-(alpha|beta|rc)\.\d+)?$/.test(next)) throw new Error("Use a version such as 1.0.0 or 1.0.0-beta.1");
    for (const [p, r] of PLACES) { const s = read(p); if (!r.test(s)) throw new Error(`No version found in ${p}`); writeFileSync(join(root, p), s.replace(r, `$1${next}$3`)); }
  }
  console.log(`${check()} everywhere. Windows file properties: ${numeric(version())}`);
}
