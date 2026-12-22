// Run "pnpm --filter @unmetered/transcribe licenses:write" after changing dependencies.
import path from "node:path";
import { writeLicences } from "../../../scripts/licenses/collect.mjs";

writeLicences({
  app: path.resolve(import.meta.dirname, ".."),
  npm: "@unmetered/transcribe",
  name: "Unmetered Transcribe",
  programs: [
    ["Cargo.toml", "unmetered-transcribe"],
    [
      "crates/transcribe-engine/Cargo.toml",
      "transcribe-engine",
      ["--features", "vulkan"],
    ],
  ],
  // C and C++ code inside the Rust packages
  extras: ({ crateDir, licenceFiles }) => [
    [
      "whisper.cpp and ggml",
      "(in whisper-rs-sys)",
      "MIT",
      licenceFiles(path.join(crateDir("whisper-rs-sys"), "whisper.cpp")),
    ],
    [
      "libopus",
      "(in opusic-sys)",
      "BSD-3-Clause",
      [path.join(crateDir("opusic-sys"), "opus", "COPYING")],
    ],
  ],
  about: [
    "The speech models are not part of the installer. They are the Whisper models",
    "by OpenAI (MIT), converted by the whisper.cpp project (MIT). The models for",
    "speaker labels are pyannote segmentation 3.0 by the pyannote project (MIT)",
    "and CAM++ by the WeSpeaker project (Apache-2.0).",
  ],
});
