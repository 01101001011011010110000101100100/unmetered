# TTS-01: Unmetered Speak

Throwaway work before the app is built. Not shipped. Models, engine choice and tasks are in the product spec, `docs/products/speak.md`.

## Design preview

Clickable screens with sample data and the shared components. They make no sound. Needs the packages of `apps/transcribe`.

```powershell
node apps/transcribe/node_modules/vite/bin/vite.js --config spikes/tts-01/design/vite.config.mjs
```

Then open http://localhost:1430.

## Model test (SPK-01)

Run on 2026-12-19: Ryzen 5 5600G, Radeon RX 7600 (gpu), its integrated graphics (igpu), processor with 6 threads (cpu). Engine: audio.cpp v0.9.8, Vulkan.

1. `build-engine.cmd <audio.cpp source folder>` builds the engine. It contains eSpeak NG (GPL-3.0): for this test only, do not hand it out.
2. `node bench.mjs <work folder> gpu,igpu,cpu [models]` speaks four texts and lets Whisper large-v3-turbo write down what it hears.

Speed is seconds of speech per second of work, so below 1 is slower than listening. One run each. Wrong words show clarity, not how natural a voice sounds.

| Model and device | Speed, normal | Speed, long | Wrong words, long (%) | Memory (MB) | Graphics memory (MB) |
|---|---|---|---|---|---|
| kokoro-gpu | 11.1 | 11.9 | 0.7 | 452 | 2267 |
| turbo-default-gpu | 2.3 | 1.9 | 0.0 | 2341 | 2431 |
| custom-gpu | 2.7 | 2.0 | 0.0 | 4257 | 5852 |
| whisper-gpu | 2.9 | 1.7 | 0.0 | 4396 | 5262 |
| clone-small-gpu | 2.8 | 3.1 | 0.0 | 3720 | 5051 |
| clone-gpu | 2.3 | 1.7 | 0.0 | 4725 | 5797 |
| design-gpu | 3.0 | 1.6 | 0.0 | 4860 | 4392 |
| design-then-clone-gpu | 2.5 | 1.5 | 0.7 | 5014 | 4987 |
| languages-gpu | 2.1 | 2.0 | 0.0 | 1126 | 3270 |
| kokoro-cpu | 1.8 | 2.2 | 0.7 | 1969 | – |
| turbo-default-cpu | 0.4 | 0.4 | 2.2 | 4858 | – |
| custom-cpu | 0.5 | 0.4 | 1.5 | 5101 | – |
| clone-small-cpu | 0.4 | 0.6 | 0.7 | 5199 | – |
| kokoro-igpu | 3.8 | 3.9 | 0.7 | 469 | 2320 |
| clone-small-igpu | 0.7 | 0.9 | 0.0 | 4727 | 3943 |

- The first text after loading is often much slower. Keep the model loaded.
- 10 minutes of speech with Kokoro on the RX 7600: 52 seconds. The result was not checked for wrong words.
- A cut-off model file stops with a clear error, exit code 1.
- "$1,250.50" and "6:45 p.m." were heard wrongly with several models. The listening model may be part of the cause; write numbers out as words before speaking.
- NOT RUN: NVIDIA, time to first sound, stopping during generation, voice likeness, languages other than English, large cloning model and Chatterbox Multilingual on the processor.

`samples/voices.html` plays the results. It is not committed.
