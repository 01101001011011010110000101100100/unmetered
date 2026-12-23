// Run "pnpm --filter @unmetered/upscaler licenses:write" after changing dependencies.
// Needs the source code that build-engine.cmd downloads.
import { homedir } from "node:os";
import path from "node:path";
import { writeLicences } from "../../../scripts/licenses/collect.mjs";

const app = path.resolve(import.meta.dirname, "..");
const ncnn = path.join(homedir(), ".unmetered-engine/upscaler/ncnn-src");

writeLicences({
  app,
  npm: "@unmetered/upscaler",
  name: "Unmetered Upscaler",
  programs: [
    ["Cargo.toml", "unmetered-upscaler"],
    ["crates/upscale-engine/Cargo.toml", "upscale-engine"],
  ],
  extras: () => [
    ["ncnn", "20261020", "BSD-3-Clause", [path.join(ncnn, "LICENSE.txt")]],
    [
      "glslang",
      "(in ncnn)",
      "see text",
      [path.join(ncnn, "glslang/LICENSE.txt")],
    ],
    [
      "Real-ESRGAN (model realesr-general-x4v3)",
      "0.2.5.0",
      "BSD-3-Clause",
      [path.join(app, "models/LICENSE.txt")],
    ],
  ],
  about: [
    "vcomp140.dll is the OpenMP runtime of Microsoft Visual C++, distributed under",
    "Microsoft's terms for Visual Studio.",
    "",
    "The other models are not part of the installer. They are Real-ESRGAN x4plus",
    "and x4plus anime 6B by Xintao Wang and others (BSD-3-Clause).",
  ],
});
