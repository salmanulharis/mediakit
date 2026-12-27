# Packaging and distribution

How MediaKit is built for others, what it stores, how it gets FFmpeg and updates, and what is still open before a stable release. Checked in December 2026.

## Building

`package.json` holds the version. Tauri, the installer, the file properties, About and the update check take it from there. Cargo needs its own copy, and every build stops if the two differ.

```
corepack pnpm app:version                check that the version is the same everywhere
corepack pnpm app:version 0.9.0-beta.2   change it
corepack pnpm app:notices                write THIRD-PARTY-NOTICES.txt again, after changing a dependency
corepack pnpm app:build                  only the program
corepack pnpm app:dist                   program, installer, portable ZIP, texts and SHA-256 checksums
```

`app:dist` writes to `src-tauri\target\distribution`, or to the folder after `--to`. Git ignores all of it. Nothing is tagged, uploaded or published. The first installer build downloads NSIS and Microsoft's WebView2 bootstrapper through Tauri.

Windows file properties hold four numbers, so `0.9.0-beta.1` becomes `0.9.0.0` there. The product version, the installer and Installed apps show the full text.

The build replaces the paths of this computer in the program's messages with neutral ones, and stops if the user's folder is still in it.

## Installer

An NSIS installer for 64-bit Windows, made by Tauri. It installs for the current user in `%LOCALAPPDATA%\MediaKit`, without administrator rights. It adds a Start menu shortcut, an entry in Installed apps and, if the box stays ticked, a desktop shortcut. It registers no file types, services, scheduled tasks or start with Windows.

- **Update:** a newer setup replaces the program and keeps the data. An older one doesn't replace a newer version unasked.
- **While MediaKit is open:** setup asks before closing it, and says that a running job would stop. Silent setup (`/S`) closes it without asking, as is usual for silent setups.
- **WebView2:** part of Windows 11. If it's missing, setup runs Microsoft's bootstrapper, which needs the internet. MediaKit also explains it if WebView2 is missing at the start.
- **Switches:** `/S` silent, `/P` progress only, `/D=folder` as the last one. The two quiet ways also make the desktop shortcut, unless `/NS` is given.
- **Removing** keeps the data, and a small registry entry (`HKCU\Software\MediaKit`) that remembers the folder for the next setup. The box "Also delete my settings, presets, history and the media engine" is empty by default. It deletes only MediaKit's own data folder, never media, exports or an FFmpeg that MediaKit didn't install.

`src-tauri/installer/English.nsh` has all texts of setup. After updating Tauri, compare it with Tauri's own file, because every text must be present.

## Portable

The ZIP holds `mediakit.exe`, `portable.txt`, a README and the notices. `portable.txt` beside the program makes it portable: everything, including WebView2's data, goes to a `data` folder there. Engine paths inside the folder are stored relative to it, so the folder can move.

In a folder that can't be changed, MediaKit uses a temporary folder for that session and says so. It never falls back to the data of an installed copy. Windows itself may keep traces outside the folder, such as recently used programs. A portable copy doesn't replace itself when there's an update.

## Where data is

| What | Installed: `%LOCALAPPDATA%\app.mediakit.desktop` | Portable |
| --- | --- | --- |
| Settings | `settings.json` | `data\settings.json` |
| Presets | `presets.json` | `data\presets.json` |
| Waiting jobs and history | `queue.json` | `data\queue.json` |
| Log | `mediakit.log` | `data\mediakit.log` |
| What FFmpeg and the graphics card can do | `engine-cache.json`, `hardware-cache.json`, `capabilities.json` | the same names in `data` |
| Engine installed by MediaKit | `engines\ffmpeg` | `data\engines\ffmpeg` |
| Previews and work files | `.mediakit-*`, removed on closing | the same in `data` |
| Window (WebView2) | `EBWebView` | `data\webview` |

An export in progress is a hidden `.mediakit-*` file beside its result. Files from earlier versions are read as they are, and a file that can't be read is renamed and kept.

`MEDIAKIT_DATA_DIR` sets another folder. The tests use it.

## Media engine

MediaKit doesn't contain FFmpeg. It uses, in this order: a file that you chose, the engine that it installed, or an installation in a usual place. Anything it didn't install is never changed.

An engine has to be a matching pair of FFmpeg and FFprobe with the encoders and filters that MediaKit needs, and pass a short trial. That takes FFmpeg 5.1 or newer.

Setting up happens only after a click. MediaKit downloads one fixed build:

| | |
| --- | --- |
| Build | FFmpeg 9.1 essentials, 64-bit, by gyan.dev |
| Size | 119,467,219 bytes |
| SHA-256 | `b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd` |
| Licence | GPL version 3 |
| From | GitHub (`GyanD/codexffmpeg`), then gyan.dev |

The size and checksum are compiled into MediaKit. The checksum was compared with the one on gyan.dev and with GitHub's digest of the file. Only HTTPS and four known servers are accepted, also after a redirect. The archive is unpacked by fixed file names with a size limit, tried out in a staging folder, and then moved into place. Until that last step, the earlier engine stays in use. Leftovers of an interrupted setup are removed at the next start.

Why this build: ffmpeg.org links to it, its addresses contain the version, and its checksum is published in two places. The builds by BtbN, which ffmpeg.org also links to, are deleted after 14 days (monthly ones after two years), and the LGPL ones have no x264 or x265.

To offer another build, add it as the first `Package` in `src-tauri/src/engine/manage.rs`, then run all Rust suites with that build on `PATH`. Installed engines then show "Update available". The check itself needs no network.

> FFmpeg 9.1 has a new default method for AAC that never finishes with some sounds, for example mono at 192 kbps that starts suddenly. MediaKit always asks for the earlier default (`-aac_coder twoloop`). The studio suite covers this.

## App updates

The code is complete and was tested with a local service and disposable keys. **It isn't connected to anything**: the repository has no public key and no address, and About says so. MediaKit looks for updates only when asked, never installs while a job runs, and accepts only an installer that is signed with the right key and for the announced version.

To turn it on, the owner has to:

1. Run `corepack pnpm tauri signer generate -w <file outside the repository>` with a password, and keep the key and password in two safe places. Whoever loses the key can't update installed copies any more.
2. Put the public key and the address into `plugins.updater` in `src-tauri/tauri.conf.json`, and set `bundle.createUpdaterArtifacts` to `true`.
3. Build with `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` set. Tauri then writes a `.sig` file beside the installer.
4. Publish the installer and a `latest.json`:

```json
{ "version": "0.9.0-beta.2", "notes": "Plain text", "pub_date": "2027-01-15T10:00:00Z",
  "platforms": { "windows-x86_64": { "url": "https://…/MediaKit-0.9.0-beta.2-Setup-x64.exe", "signature": "contents of the .sig file" } } }
```

On GitHub, `releases/latest/download/latest.json` skips prereleases. A beta channel therefore needs a fixed release that holds the file, or another address. Copies built without a key can't update themselves, so users of 0.9.0-beta.1 install the next version by hand.

## Three kinds of signatures

| | Protects | State |
| --- | --- | --- |
| Checksums | Against damaged downloads. Not against someone who can replace both files | Done, `SHA256SUMS.txt` |
| Update signature | Against false updates in the app | Ready, needs the owner's key |
| Code signing | Tells Windows who made the program | Not done, needs a certificate |

**Without code signing**, Windows shows "Windows protected your PC" with an unknown publisher, and the user has to choose More info and Run anyway. Browsers may warn as well. Smart App Control, where it's on, can block the program with no way around it. A new certificate doesn't end the warnings at once: reputation grows with downloads, and since 2024 the expensive EV certificates have no advantage here.

Choices: Azure Artifact Signing (about 10 dollars a month, for organisations in the USA, Canada, the EU and the UK, and for individuals in the USA and Canada), a certificate from a certificate authority (about 150 to 300 dollars a year), or the Microsoft Store, which signs the package.

To add it, set `bundle.windows.signCommand`, or `certificateThumbprint` with `digestAlgorithm` and `timestampUrl`, in `tauri.conf.json`. Tauri then signs the program, the uninstaller and the installer. The portable ZIP takes the same program. Sign before making checksums and update signatures, which `app:dist` and Tauri already do in that order.

## What is inside, and what isn't

| Part | How it reaches the user | Licence |
| --- | --- | --- |
| Rust packages (about 260) | In the program | Mostly MIT or Apache 2.0, also Unicode, BSD, Zlib, and five under MPL 2.0 |
| React, Tauri API, Lucide icons, parts of Tailwind CSS and Vite | In the program | MIT, ISC, Apache 2.0 |
| Rust standard library, Microsoft C++ runtime, WebView2 loader | In the program | MIT or Apache 2.0, Microsoft terms |
| MediaKit's own code | In the program | MIT, see [LICENSE](../LICENSE) |
| MediaKit logo | In the program | The project's own, not under MIT, see [BRANDING.md](../BRANDING.md). Its lettering started from Inter (SIL OFL 1.1), as outlines |
| Fonts | None. The interface uses those of Windows | |
| NSIS, nsis-tauri-utils | In the installer | Zlib and CPL 1.0 with an exception for installers, MIT or Apache 2.0 |
| WebView2 bootstrapper | In the installer | Microsoft terms |
| WebView2 Runtime | From Microsoft, usually already in Windows | Microsoft terms |
| FFmpeg | Downloaded by the user's click from its provider, or already there | GPL 3 for the offered build |

`THIRD-PARTY-NOTICES.txt` has the names, addresses and licence texts, and comes with every package. Five packages have no licence file of their own. The notices name them.

## Open questions

These are technical findings, not legal advice. Nobody has cleared MediaKit legally.

**For the owner to decide**

1. **Whether offering FFmpeg this way is acceptable.** MediaKit doesn't ship FFmpeg, but it starts the download of a GPL build and depends on FFmpeg to work. A separate program and a later download don't settle the obligations by themselves. Ask someone qualified whether this counts as distributing FFmpeg, whether MediaKit should offer its source code, and whether the two count as one work.
2. **Patents.** H.264, H.265 and AAC are covered by patents in some countries. FFmpeg's legal page gives no assurance.
3. **Visual Studio.** The Build Tools 2026 terms ask for a valid licence of Visual Studio Community, Professional or Enterprise when building your own program. Community is free for individuals and, within limits, for small organisations. Check that it fits the owner, also because the C++ runtime is linked in.
4. **Publisher name.** Setup says "MediaKit". A certificate will show the legal name of a person or company.
5. **Code signing and the update key**, as described above, and the address for beta updates.

**To check by hand:** the Microsoft terms for the WebView2 loader and bootstrapper, the CPL exception of NSIS, and the wording "FFmpeg" in the interface, which is a trademark of Fabrice Bellard.

## Sources

- Tauri: [Windows installer](https://v2.tauri.app/distribute/windows-installer/), [signing](https://v2.tauri.app/distribute/sign/windows/), [updater](https://v2.tauri.app/plugin/updater/)
- [NSIS licence](https://nsis.sourceforge.io/License)
- Microsoft: [WebView2 distribution](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution), [SmartScreen reputation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation), [code signing options](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options), [Build Tools 2026 terms](https://visualstudio.microsoft.com/vs2026-ga-diagnostic-buildtools/), [redistributable files](https://learn.microsoft.com/en-us/visualstudio/releases/2022/redistribution)
- FFmpeg: [licence and legal page](https://ffmpeg.org/legal.html), [downloads](https://ffmpeg.org/download.html)
- Builds: [gyan.dev](https://www.gyan.dev/ffmpeg/builds/), [its files on GitHub](https://github.com/GyanD/codexffmpeg/releases), [BtbN](https://github.com/BtbN/FFmpeg-Builds)
