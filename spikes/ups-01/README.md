# UPS-01: Unmetered Upscaler

Throwaway work before the app is built. Not shipped. Models, engine choice and tasks are in `docs/products/upscaler.md`.

**Status: PARTIAL.** Works on the graphics card and the processor, and the tile grid is solved. Not yet compared with Upscayl, and the owner has not judged the processor's speed.

Run on 2026-12-23: Ryzen 5 5600G, Radeon RX 7600 (gpu0), its integrated graphics (gpu1). Program: `realesrgan-ncnn-vulkan` 20220424 from the Real-ESRGAN releases, which contains an older ncnn. All runs enlarge 4x and include loading, reading and writing PNG.

1. `python -I convert.py <realesr-general-x4v3.pth> <output name>` converts the fast model; the others come converted.
2. `bench.ps1 <program> <in> <out> <model> <gpu> <tile>` measures one run.

| Model | Input | Device | Seconds | Memory (MB) | Graphics memory (MB) |
|---|---|---|---|---|---|
| general-x4v3 (fast) | 1 megapixel | gpu0 | 2.8 | 240 | 231 |
| general-x4v3 (fast) | 12 megapixels | gpu0 | 13.0 | 1283 | 270 |
| general-x4v3 (fast) | 0.25 megapixels | gpu1 | 2.8 | 151 | 86 |
| x4plus (photo) | 1 megapixel | gpu0 | 10.7 | 1126 | 1380 |
| x4plus (photo) | 12 megapixels | gpu0 | 91.0 | 2009 | 1418 |
| x4plus anime | 1 megapixel | gpu0 | 5.0 | 439 | 1220 |

The 1-megapixel runs were repeated three times with the same result; the others ran once. The very first runs were much slower (4.5, 55.8 and 12.0 s), cause not found. Memory is sampled, so short peaks can be missed.

- **Pictures:** compared by eye on one small photo. Both are much cleaner than ordinary enlarging. The fast model smooths fine texture such as sand; x4plus keeps more of it.
- **Seams:** the same photo in tiles of 64 and in one piece. No seam visible. The difference is 54.7 dB (fast) and 39.4 dB (x4plus); amplified 12 times, faint tile edges show with x4plus. Use large tiles and enough overlap.
- **Seams at 12 megapixels: FAILED with x4plus.** In smooth areas a faint grid is visible in the whole picture and clear when amplified 14 times (`samples/seams.png`: original, fast, x4plus). The fast model shows only a trace. The lines are 200 pixels of the original apart, the size of the program's tiles. Our own engine needs a wider overlap and blended edges, then this check again.
- **Speed test images** are computed patterns, not photos.

## Own engine (`engine/main.cpp`)

ncnn 20261020 (`7e36d25c`) built from source with `build.cmd ncnn` (2.5 minutes), then `build.cmd` for the engine: one 8.6 MB program for the graphics card and the processor. OpenMP needs Microsoft's `vcomp140.dll`; the real app should avoid that.

**Tile grid solved.** Tiles now see 32 more pixels on each side and fade into each other over 32 pixels. No grid is left, also when amplified 14 times (`samples/seams-fixed.png`; top left is the old way). Checked with x4plus on 1200 x 900 pixels of the smooth pattern:

| Tile / extra / fade on each side | Seconds | Grid |
|---|---|---|
| 200 / 10 / 0 (old way) | 7.7 | Yes |
| **200 / 32 / 16** | 12.6 | No |
| 200 / 64 / 32 | 20.3 | No |
| 400 / 64 / 32 | 13.1 | No |

**Processor (Ryzen 5 5600G, 6 threads; 12 are not faster):**

| Model | Measured | 1 megapixel | 12 megapixels |
|---|---|---|---|
| general-x4v3 (fast) | 1 megapixel, twice | 19 s | about 4 minutes (estimate) |
| x4plus anime | 0.066 megapixels: 9 s | about 2 minutes (estimate) | about 25 minutes (estimate) |
| x4plus (photo) | 0.066 megapixels: 25.5 s | about 6 minutes (estimate) | over an hour (estimate) |

Processor and graphics card give nearly the same picture (56.7 dB, fast model). Fast model, 12 megapixels on the RX 7600 with this engine: 11 s without PNG. A cut-off and an empty image are refused with an error.

## Windows Defender

It blocked the ready-made `ncnn-20261020-windows-vs2022-shared.zip` from ncnn's GitHub release as `Trojan:Win32/Suschil!rfn`. The file was never unpacked or run, and was deleted. The build from source of the same version, and our engine, were not flagged, also in a separate scan. This suggests a false alarm but does not prove it. Do not use the ready-made package. Other virus scanners are not checked.

## NOT RUN

Photo model on the processor above 0.066 megapixels, NVIDIA, Intel, comparison with Upscayl, transparent images, real 12-megapixel photos, stopping in the middle.
