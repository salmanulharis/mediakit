// Writes src-tauri/THIRD-PARTY-NOTICES.txt: everything that ends up inside MediaKit and its installer, with the licence texts.
// The list comes from Cargo and from the installed packages. Run it again after changing a dependency.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const OUT = join(root, "src-tauri/THIRD-PARTY-NOTICES.txt");
const LICENCE = /^(licen[cs]e|copying|copyright|notice|unlicense)/i;
const tidy = (s) => s.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();
function texts(dir) {
  return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && LICENCE.test(e.name) && !/\.(rs|spdx|html)$/i.test(e.name)).map((e) => e.name).sort().map((n) => tidy(readFileSync(join(dir, n), "utf8"))).filter((t) => t.length > 40);
}

function rust() {
  const m = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--filter-platform", "x86_64-pc-windows-msvc", "--locked"], { cwd: join(root, "src-tauri"), maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] }));
  const packages = new Map(m.packages.map((p) => [p.id, p])), nodes = new Map(m.resolve.nodes.map((n) => [n.id, n]));
  // Only what is compiled in, not what is needed just to build or test.
  const seen = new Set(), todo = [m.resolve.root];
  while (todo.length) { const id = todo.pop(); if (seen.has(id)) continue; seen.add(id); for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) todo.push(d.pkg); }
  seen.delete(m.resolve.root);
  return [...seen].map((id) => packages.get(id)).map((p) => ({ name: p.name, version: p.version, licence: p.license ?? "see the text below", from: p.repository ?? `https://crates.io/crates/${p.name}`, by: p.authors.map((a) => a.replace(/\s*<.*>/, "")).join(", "), texts: texts(dirname(p.manifest_path)) }));
}
function npm() {
  // scheduler belongs to react-dom. Tailwind CSS puts its base styles into the interface, and Vite a small loader.
  return ["react", "react-dom", "scheduler", "@tauri-apps/api", "lucide-react", "tailwindcss", "vite"].map((n) => {
    const at = [join(root, "node_modules", n), join(root, "node_modules/.pnpm/node_modules", n)].find(existsSync), p = JSON.parse(readFileSync(join(at, "package.json"), "utf8"));
    const repo = typeof p.repository === "string" ? p.repository : p.repository?.url ?? "";
    // Vite's file goes on with the licences of its own tools, and none of those reach the interface.
    return { name: n, version: p.version, licence: p.license, from: repo.replace(/^git\+/, "").replace(/\.git$/, ""), by: "", texts: texts(at).map((t) => (n === "vite" ? tidy(t.split(/\n#+ Licenses of bundled/i)[0]) : t)) };
  });
}
const NSIS = `Copyright (C) 1999-2026 Contributors

This license applies to everything in the NSIS package, except where otherwise noted.

This software is provided 'as-is', without any express or implied warranty. In no event will the authors be held liable for any damages arising from the use of this software.

Permission is granted to anyone to use this software for any purpose, including commercial applications, and to alter it and redistribute it freely, subject to the following restrictions:

1. The origin of this software must not be misrepresented; you must not claim that you wrote the original software. If you use this software in a product, an acknowledgment in the product documentation would be appreciated but is not required.
2. Altered source versions must be plainly marked as such, and must not be misrepresented as being the original software.
3. This notice may not be removed or altered from any source distribution.`;

const app = rust(), web = npm(), all = [...web, ...app].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
const groups = new Map();
for (const p of all) for (const t of p.texts) { const k = t.replace(/\s+/g, " "); if (!groups.has(k)) groups.set(k, { text: t, of: [] }); const g = groups.get(k), n = `${p.name} ${p.version}`; if (!g.of.includes(n)) g.of.push(n); }
const bare = all.filter((p) => !p.texts.length), line = "=".repeat(80);
const out = `Third-party notices for MediaKit

MediaKit contains the software listed here. Each part belongs to its authors and
keeps its own licence. This file is about those parts only. It gives no licence
for MediaKit itself.

FFmpeg isn't part of MediaKit, its installer or its portable package. If you let
MediaKit set it up, it's downloaded from its provider, and its licence is stored
beside it. FFmpeg is a trademark of Fabrice Bellard, and MediaKit isn't connected
with the FFmpeg project.


${line}
What is inside
${line}

${all.map((p) => `${p.name} ${p.version}\n    ${p.licence}\n    ${p.from}${p.by ? `\n    ${p.by}` : ""}`).join("\n")}

The Rust standard library
    MIT OR Apache-2.0
    https://github.com/rust-lang/rust
    The Rust Project Developers
Microsoft Visual C++ runtime and the WebView2 loader
    Microsoft licence terms
    https://visualstudio.microsoft.com/license-terms/
    https://www.nuget.org/packages/Microsoft.Web.WebView2
    Microsoft Corporation


${line}
Only in the installer
${line}

NSIS (Nullsoft Scriptable Install System), with LZMA compression
    Zlib, and CPL-1.0 with an exception for installers made with NSIS
    https://nsis.sourceforge.io/License
nsis-tauri-utils
    MIT OR Apache-2.0
    https://github.com/tauri-apps/nsis-tauri-utils
Microsoft Edge WebView2 setup, which installs WebView2 if Windows doesn't have it
    Microsoft licence terms
    https://developer.microsoft.com/microsoft-edge/webview2/


${line}
Packages under the Mozilla Public License 2.0
${line}

These are used without changes. Their source code is at the addresses above, and
at https://crates.io/crates/ under the same name and version:

${app.filter((p) => /MPL/.test(p.licence)).map((p) => `    ${p.name} ${p.version}`).sort().join("\n")}


${line}
Packages that come without a licence file
${line}

Their authors name these licences in the package description. The texts are below,
under other packages that use the same licence:

${bare.map((p) => `    ${p.name} ${p.version}: ${p.licence}`).join("\n")}


${line}
Licence texts
${line}

--- NSIS

${NSIS}

${[...groups.values()].sort((a, b) => b.of.length - a.of.length || a.of[0].localeCompare(b.of[0])).map((g) => `--- ${g.of.join(", ")}\n\n${g.text}`).join("\n\n\n")}
`;
if (/[A-Z]:\\Users\\/i.test(out)) throw new Error("A folder of this computer got into the notices");
writeFileSync(OUT, "\uFEFF" + out.replace(/\n/g, "\r\n"));
console.log(`${all.length} parts, ${groups.size} licence texts, ${bare.length} without a file (${bare.map((p) => p.name).join(", ")})`);
