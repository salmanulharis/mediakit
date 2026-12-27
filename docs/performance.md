# Performance

Measured on 27 December 2026 with the release build, before and after the same round of changes.

**Computer:** AMD Ryzen 5 7530U (6 cores, 12 threads), Radeon graphics, 16 GB of memory, Windows 11, mains power, Balanced power plan. FFmpeg 9.0.

**Method:** `tests/perf.mjs`, both executables in alternating order, only while other programs used less than 15% of the processor. Where two values are given, they are two separate runs. Exports ran once with each build. All media is generated: `full1080` is 60 s of 1080p30 H.264 (39 MB), `4K` is 15 s of 2160p30 H.264 (103 MB), `4K HDR` is 5 s of 2160p24 HEVC 10-bit, `hour` is 65 minutes of 720p25 (469 MB), and the folder holds 500 clips of 2 s.

| | Before | After |
| --- | --- | --- |
| First start with an empty profile, first picture | 1.19 / 1.20 s | 0.92 / 1.05 s |
| Warm start, first picture (median of 5) | 0.79 / 0.79 s | 0.77 / 0.86 s |
| Idle, private memory with WebView2 | 182 / 190 MB | 181 / 179 MB |
| Idle, working set | 361 / 365 MB | 360 / 363 MB |
| Idle, share of one core | 0.2 / 0.1% | 0.4 / 0.3% |
| 1080p, details read | 95 / 85 ms | 82 / 74 ms |
| 1080p, picture in the editor | 644 / 578 ms | 520 / 560 ms |
| 1080p, timeline pictures after that | 267 / 315 ms | 361 / 330 ms |
| 4K, picture in the editor | 106 / 88 ms | 80 / 87 ms |
| 4K, timeline pictures after that | 767 / 665 ms | 606 / 627 ms |
| 4K, seeking (median of 12) | 236 / 207 ms | 232 / 230 ms |
| 1080p, paused frame with a filter | 263 / 193 ms | 190 / 217 ms |
| 4K HDR, single frame | 1.47 / 1.19 s | 1.06 / 1.04 s |
| **4K HDR, clip for playing** | 11.8 / 10.6 s | 2.1 / 2.1 s |
| One hour of sound, whole waveform | 4.2 / 4.0 s | 4.0 / 3.9 s |
| **500 files, all details read** | 29.5 / 28.5 s | 11.6 / 11.4 s |
| **500 files, pictures of the visible rows** | 1.9 / 1.7 s | 1.3 / 1.2 s |
| **500 files, private memory** | 563 / 541 MB | 301 / 302 MB |
| 120 container changes | 21.3 / 21.5 s | 19.7 / 20.1 s |
| 30 short encodes | 8.2 / 8.3 s | 7.5 / 7.3 s |
| 1080p to H.264 on the CPU, medium | 21.4 s | 21.8 s |
| 1080p to H.264 on AMD graphics | 9.0 s | 9.0 s |
| One hour, MP4 to MKV | 1.8 s | 1.5 s |
| Peak private memory, opening and previewing | 1059 / 1080 MB | 1060 / 1081 MB |
| Most FFmpeg processes at once | 1 | 1 |
| App data left after closing the files | 0 MB | 0 MB |
| Executable | 15.98 MB | 16.00 MB |

Differences of a few percent are within what two runs of the same build differ by. Start, seeking, waveforms and exports did not change in a way that can be measured. An export needs free space of about its own size, and twice that when it is made in parts by copying. The start of a computer that has just been switched on was not measured.

## Encoders

The same 60 s of 1080p, compared with its source:

| | Time | Size | PSNR | SSIM |
| --- | --- | --- | --- | --- |
| H.264, CPU, medium | 21.8 s | 47.7 MB | 46.4 dB | 0.9947 |
| H.265, CPU, fast | 36.0 s | 29.2 MB | 41.2 dB | 0.9819 |
| H.264, AMD | 9.0 s | 77.2 MB | 48.8 dB | 0.9936 |
| H.265, AMD | 8.3 s | 74.2 MB | 46.2 dB | 0.9884 |

The same quality setting means something different to each encoder, so these rows don't have equal quality. AMD is about 2.4 times as fast for H.264 and makes a file 60% larger. The source is a generated test pattern, and these numbers don't say how real footage looks.

## Hardware decoding

Not used. D3D11VA gave identical frames in 8 and 10 bits, but took longer in every test: 7.5 s instead of 2.0 s to decode the 4K file, 4.3 s instead of 1.7 s for 4K HDR, and 9.1 s instead of 5.3 s for 4K to 1080p on AMD graphics.

## Long use

`tests/endurance.mjs` ran 14 rounds of opening, editing, seeking, filtering, cancelling and exporting. After the first rounds, the app's own process grew by 0.5 MB in each round of 14 jobs, most likely the job history, which is limited to 500 jobs. Script memory grew by 0.07 MB a round, and page elements and listeners not at all. WebView2 settled between 570 and 650 MB of private memory, with a peak of 867 MB, and doesn't give this cache back when files are closed. No temporary file and no FFmpeg process was left.
