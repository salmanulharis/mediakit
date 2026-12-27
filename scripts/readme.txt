MediaKit {version}, beta for Windows 10 and 11, 64-bit

FILES
MediaKit-{version}-Setup-x64.exe      Installs MediaKit for the current user
MediaKit-{version}-Portable-x64.zip   Runs from a folder, without installing
SHA256SUMS.txt                           Checksums of the two files above
THIRD-PARTY-NOTICES.txt                  Software inside MediaKit, with licences

INSTALL
Open the Setup file. It needs no administrator rights, and adds MediaKit to the
Start menu and, if you like, to the desktop. It changes no file associations and
adds nothing that starts with Windows. To remove MediaKit, use Settings > Apps >
Installed apps. Your settings stay unless you tick the box that deletes them.

This beta isn't signed. Windows will probably say "Windows protected your PC" and
name an unknown publisher. If your copy came from someone you trust and its
checksum matches, choose More info, then Run anyway. On computers with Smart App
Control turned on, Windows can refuse unsigned programs completely.

To check a file, open PowerShell in this folder and compare with SHA256SUMS.txt:
  Get-FileHash .\MediaKit-{version}-Setup-x64.exe

PORTABLE
Unpack the whole ZIP to a folder you can write to, then open mediakit.exe. It
keeps its data beside itself, apart from an installed MediaKit.

THE MEDIA ENGINE
MediaKit needs FFmpeg 5.1 or newer, which isn't included. It uses one that it finds
on the computer. Without one, it offers to download FFmpeg {engine} from
{provider} (about {size} MB, once). You can also choose your own ffmpeg.exe.
Everything after that works without the internet.

UPDATES
Not connected yet. MediaKit can look for, check and install updates, but that needs
a signing key and a place to publish them. Until then, install a newer Setup file
over this one. Settings, presets and history stay.

KNOWN LIMITS
- Not signed, see above.
- Setup needs the internet if Windows doesn't have Microsoft Edge WebView2. Windows
  11 has it.
- 64-bit Intel and AMD processors only. Windows on ARM wasn't tested.
- Tested on one Windows 11 computer. Windows 10 and Nvidia or Intel graphics
  weren't tested.
- The texts of setup and MediaKit are in English.

MediaKit's source code is under the MIT licence. The licence, and the terms for the
name and logo, are at https://github.com/salmanulharis/mediakit
