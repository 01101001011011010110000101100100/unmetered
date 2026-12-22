// Run "pnpm --filter @unmetered/speak licenses:write" after changing dependencies.
// Needs the source code that build-engine.cmd downloads.
import { homedir } from "node:os";
import path from "node:path";
import { writeLicences } from "../../../scripts/licenses/collect.mjs";

const app = path.resolve(import.meta.dirname, "..");
const engine = path.join(homedir(), ".unmetered-engine", "speak", "src");
const inside = (...parts) => path.join(engine, "external", ...parts);
const sentencepiece = inside("sentencepiece", "third_party");

writeLicences({
  app,
  npm: "@unmetered/speak",
  name: "Unmetered Speak",
  programs: [
    ["Cargo.toml", "unmetered-speak"],
    ["crates/speak-engine/Cargo.toml", "speak-engine"],
  ],
  extras: ({ crateDir }) => [
    ["audio.cpp", "0.9.8", "Apache-2.0", [path.join(engine, "LICENSE")]],
    [
      "Misaki (pronunciations, converted)",
      "(in unmetered-pronounce)",
      "Apache-2.0",
      [path.join(crateDir("http"), "LICENSE-APACHE")], // the standard text
    ],
    [
      "Adobe character maps",
      "(in pdfjs-dist)",
      "BSD-3-Clause",
      [path.join(app, "node_modules/pdfjs-dist/cmaps/LICENSE")],
    ],
    // Inside audio.cpp. llama_tokenizer has the licence of ggml.
    ["ggml and llama.cpp", "(in audio.cpp)", "MIT", [inside("ggml/LICENSE")]],
    ["cJSON", "(in audio.cpp)", "MIT", [inside("cJSON/LICENSE")]],
    ["libyaml", "(in audio.cpp)", "MIT", [inside("libyaml/License")]],
    ["utf8proc", "(in audio.cpp)", "MIT", [inside("utf8proc/LICENSE.md")]],
    [
      "SentencePiece",
      "(in audio.cpp)",
      "Apache-2.0",
      [inside("sentencepiece/LICENSE")],
    ],
    ...[
      ["Abseil", "Apache-2.0", "absl"],
      ["Darts-clone", "BSD-3-Clause", "darts_clone"],
      ["esaxx", "MIT", "esaxx"],
      ["Protocol Buffers", "BSD-3-Clause", "protobuf-lite"],
    ].map(([name, licence, folder]) => [
      name,
      "(in SentencePiece)",
      licence,
      [path.join(sentencepiece, folder, "LICENSE")],
    ]),
    ...["earshot_vad", "earshot2_vad"].map((name) => [
      name,
      "(in audio.cpp)",
      "MIT",
      [path.join(engine, "assets/framework/models", name, "LICENSE-MIT")],
    ]),
  ],
  about: [
    "The voice models are not part of the installer. They are Kokoro 82M by hexgrad",
    "and Qwen3-TTS by the Qwen team (Apache-2.0) and Chatterbox by Resemble AI",
    "(MIT), converted by the audio.cpp project.",
  ],
});
