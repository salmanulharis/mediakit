MediaKit {version}, portable for Windows 10 and 11, 64-bit

START
Unpack the whole ZIP first, then open mediakit.exe. Nothing is installed.
Use a folder you can write to, such as Documents or a USB drive, and not
Program Files. Windows can't start programs from very long paths, so don't put it
too deep.

Windows may say "Windows protected your PC", because this beta isn't signed.
If you got it from someone you trust and its checksum matches, choose More info,
then Run anyway.

THE MEDIA ENGINE
MediaKit needs FFmpeg, which isn't included. At the first start it can download
it for you (about 120 MB, once) or use one that you already have.

YOUR DATA
Settings, presets, history, previews and the downloaded engine are in the "data"
folder here. An installed MediaKit has its own, separate data. Keep portable.txt,
or this copy stops being portable. To move MediaKit, close it and move the whole
folder. To update, unpack the new version and copy your "data" folder into it. To
remove it, delete the folder.

If the folder can't be written to, MediaKit still works, but forgets its settings
when it closes. It tells you so at the top of the window.

OUTSIDE THIS FOLDER
The files you make go where you choose. Windows itself may note that a program was
opened. MediaKit writes nothing to the registry.

It also needs Microsoft Edge WebView2, which is part of Windows 11 and of most
Windows 10 computers. If it's missing, MediaKit says so when it starts. Get it at
https://developer.microsoft.com/microsoft-edge/webview2/

MediaKit's source code is under the MIT licence. The licence, and the terms for the
name and logo, are at https://github.com/salmanulharis/mediakit
THIRD-PARTY-NOTICES.txt lists the software inside it.
