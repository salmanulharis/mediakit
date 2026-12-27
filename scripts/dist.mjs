// Builds MediaKit from the version in package.json.
//   node scripts/dist.mjs --exe            only src-tauri/target/release/mediakit.exe
//   node scripts/dist.mjs [--to <folder>]  also the installer, the portable ZIP, checksums and texts
//   --config <file>                        extra Tauri settings, for test builds
// Without --to, the files go to src-tauri/target/distribution, which Git ignores. Nothing is published.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, numeric } from "./version.mjs";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, ""), target = join(root, "src-tauri/target");
const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; };
const version = check(), only = process.argv.includes("--exe"), config = arg("--config"), made = config ? JSON.parse(readFileSync(resolve(config), "utf8")).version ?? version : version, to = resolve(arg("--to") ?? join(target, "distribution"));
const crlf = (s) => s.replace(/\r?\n/g, "\r\n");

// Rust puts the paths of source files into its messages. Neither they nor the user name belong in a program for others.
const cargo = process.env.CARGO_HOME ?? join(homedir(), ".cargo");
const flags = [["/cargo", cargo], ["/mediakit", root]].map(([a, b]) => `--remap-path-prefix=${b}=${a}`);
const extra = only ? ["--no-bundle"] : [];
if (config) extra.push("--config", resolve(config));
execFileSync(process.execPath, [join(root, "node_modules/@tauri-apps/cli/tauri.js"), "build", ...extra], { cwd: root, stdio: "inherit", env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f") } });

const exe = join(target, "release/mediakit.exe"), bytes = readFileSync(exe);
for (const t of [homedir(), root]) for (const e of ["latin1", "utf16le"]) if (bytes.includes(Buffer.from(t, e))) throw new Error("The program contains a folder name of this computer");
const props = execFileSync("powershell", ["-NoProfile", "-Command", `$v=(Get-Item -LiteralPath '${exe.replace(/'/g, "''")}').VersionInfo; "$($v.ProductVersion)|$($v.FileMajorPart).$($v.FileMinorPart).$($v.FileBuildPart).$($v.FilePrivatePart)"`]).toString().trim();
if (props !== `${made}|${numeric(made)}`) throw new Error(`File properties say ${props}, not ${made}|${numeric(made)}`);
console.log(`${exe}\n${bytes.length} bytes, version ${made}, file version ${numeric(made)}`);

// A test build stays where Tauri puts it, under its own name.
if (!only && !config) {
  const nsis = join(target, "release/bundle/nsis"), built = readdirSync(nsis).filter((n) => n.includes(`_${version}_`) && n.endsWith("-setup.exe")).map((n) => join(nsis, n)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  if (!built) throw new Error("No installer was built");
  const source = readFileSync(join(root, "src-tauri/src/engine/manage.rs"), "utf8"), got = (k) => source.match(new RegExp(`\\b${k}: "([^"]+)"`))[1];
  const fill = (n) => crlf(readFileSync(join(root, "scripts", n), "utf8").replaceAll("{version}", version).replaceAll("{engine}", got("version")).replaceAll("{provider}", got("provider")).replaceAll("{size}", String(Math.round(+source.match(/\bsize: ([\d_]+)/)[1].replaceAll("_", "") / 1e6))));
  const notices = join(root, "src-tauri/THIRD-PARTY-NOTICES.txt"), name = (x) => `MediaKit-${version}-${x}`;
  mkdirSync(to, { recursive: true });
  const setup = join(to, name("Setup-x64.exe")), zip = join(to, name("Portable-x64.zip"));
  copyFileSync(built, setup);

  const stage = join(target, "portable"), folder = join(stage, "MediaKit");
  rmSync(stage, { recursive: true, force: true }); mkdirSync(folder, { recursive: true });
  copyFileSync(exe, join(folder, "mediakit.exe")); copyFileSync(notices, join(folder, "THIRD-PARTY-NOTICES.txt"));
  writeFileSync(join(folder, "portable.txt"), fill("portable.txt")); writeFileSync(join(folder, "README.txt"), fill("portable-readme.txt"));
  rmSync(zip, { force: true });
  execFileSync(join(process.env.SystemRoot, "System32/tar.exe"), ["-a", "-c", "-f", zip, "-C", stage, "MediaKit"]);
  rmSync(stage, { recursive: true, force: true });

  copyFileSync(notices, join(to, "THIRD-PARTY-NOTICES.txt")); writeFileSync(join(to, "README.txt"), fill("readme.txt"));
  const sums = [setup, zip].map((p) => `${createHash("sha256").update(readFileSync(p)).digest("hex")}  ${p.slice(to.length + 1)}`);
  writeFileSync(join(to, "SHA256SUMS.txt"), sums.join("\n") + "\n");
  console.log(sums.join("\n"), `\n${to}`);
}
