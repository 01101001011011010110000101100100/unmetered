// Benchmarks every model on each device against LibriSpeech dev-clean samples (CC BY 4.0).
// Usage: node bench.mjs <folder with ggml-*.bin> [device,device]
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = path.resolve(process.argv[2] ?? ".");
const devices = (process.argv[3] ?? "0,1,cpu").split(",");
const wav = path.join(dir, "bench.wav");
const ref = path.join(dir, "bench.txt");

if (!fs.existsSync(wav)) {
  const api =
    "https://datasets-server.huggingface.co/rows?dataset=hf-internal-testing%2Flibrispeech_asr_dummy&config=clean&split=validation&offset=0&length=73";
  const { rows } = await (await fetch(api)).json();
  const clips = path.join(dir, "clips");
  fs.mkdirSync(clips, { recursive: true });
  const list = [];
  for (const [i, { row }] of rows.entries()) {
    const file = path.join(clips, `${i}.audio`);
    const res = await fetch(row.audio[0].src);
    if (!res.ok) throw new Error(`clip ${i}: HTTP ${res.status}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    list.push(`file '${file.replaceAll("\\", "/")}'`);
  }
  fs.writeFileSync(path.join(clips, "list.txt"), list.join("\n"));
  fs.writeFileSync(ref, rows.map((r) => r.row.text).join(" "));
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    path.join(clips, "list.txt"),
    "-ar",
    "16000",
    "-ac",
    "1",
    "-c:a",
    "pcm_s16le",
    wav,
  ]);
}

const words = (s) =>
  s
    .toLowerCase()
    .replace(/[\u2019]/g, "'")
    .replace(/\bmr\b\.?/g, "mister")
    .replace(/\bmrs\b\.?/g, "missus")
    .replace(/[^a-z0-9' ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);

function wer(expected, actual) {
  let prev = Array.from({ length: actual.length + 1 }, (_, i) => i);
  for (let i = 1; i <= expected.length; i++) {
    const row = [i];
    for (let j = 1; j <= actual.length; j++)
      row[j] = Math.min(
        prev[j] + 1,
        row[j - 1] + 1,
        prev[j - 1] + (expected[i - 1] === actual[j - 1] ? 0 : 1),
      );
    prev = row;
  }
  return prev[actual.length] / expected.length;
}

const run = (exe, args) =>
  new Promise((resolve, reject) => {
    const p = spawn(exe, args);
    let out = "",
      err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) =>
      code === 0
        ? resolve({ out, err })
        : reject(new Error(`exit ${code}: ${err.slice(-500)}`)),
    );
  });

const expected = words(fs.readFileSync(ref, "utf8"));
const results = [];
for (const model of [
  "base",
  "small",
  "large-v3-turbo-q5_0",
  "large-v3-turbo-q8_0",
]) {
  for (const device of devices) {
    const exe = path.join(
      os.homedir(),
      ".trn01",
      device === "cpu" ? "cpu" : "vk",
      "release",
      "trn01-engine.exe",
    );
    try {
      const { out } = await run(exe, [
        "run",
        path.join(dir, `ggml-${model}.bin`),
        wav,
        device,
        "6",
      ]);
      const r = JSON.parse(out.trim().split("\n").at(-1));
      const row = {
        model,
        device,
        audioS: +r.audioS.toFixed(0),
        loadS: +r.loadS.toFixed(2),
        firstS: +r.firstS.toFixed(1),
        secondS: +r.secondS.toFixed(1),
        xRealtime: +r.xRealtime.toFixed(1),
        werPct: +(100 * wer(expected, words(r.text))).toFixed(1),
      };
      results.push(row);
      console.log(JSON.stringify(row));
    } catch (e) {
      results.push({ model, device, error: e.message });
      console.log(JSON.stringify({ model, device, error: e.message }));
    }
  }
}
fs.mkdirSync(".results", { recursive: true });
fs.writeFileSync(".results/bench.json", JSON.stringify(results, null, 2));
