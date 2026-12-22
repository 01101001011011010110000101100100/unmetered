// Speaks the same texts with every model and device, then measures speed, peak
// memory and wrong words (heard by Whisper large-v3-turbo, as in Transcribe).
// Usage: node bench.mjs <work folder> [gpu,igpu,cpu] [model,model]
// The work folder holds models/ (or set SPEAK_MODELS) and src/build/vk/bin (see build-engine.cmd).
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const work = path.resolve(process.argv[2] ?? ".");
const devices = (process.argv[3] ?? "gpu").split(",");
const only = process.argv[4]?.split(",");
const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(work, "src/build/vk/bin/audiocpp_cli.exe");
const whisper = {
  exe: path.join(
    here,
    "../../apps/transcribe/src-tauri/binaries/transcribe-engine-vulkan-x86_64-pc-windows-msvc.exe",
  ),
  model: path.join(
    process.env.LOCALAPPDATA,
    "com.unmeteredlabs.transcribe/models/ggml-large-v3-turbo-q8_0.bin",
  ),
};
const TIMEOUT_MS = 15 * 60_000;

const TEXTS = {
  short: "Yes, I am ready.",
  normal:
    "The morning train was late again, so we walked along the river and talked about the summer. Nobody minded the cold.",
  numbers:
    "On March 3rd, 2027, Dr. Nguyen paid $1,250.50 for 14 tickets to Reykjavik, and the flight left at 6:45 p.m.",
  long: "A lighthouse keeper once told me that the sea is never the same twice. In winter the waves arrive like heavy doors, one after another, and the whole tower hums. In spring the water turns green and calm, and the birds come back to the rocks. He kept a small notebook on the kitchen table, where he wrote down the weather, the passing ships, and anything else that seemed worth remembering. Most pages were short. Some said only that the fog was thick, or that the soup was good. When I asked him why he still did it, now that machines record everything, he smiled and closed the book. Machines remember what happened, he said. I write down what it was like. Then he put on his coat, climbed the long stairs, and switched on the light.",
};

const model = (name) =>
  path.join(process.env.SPEAK_MODELS ?? path.join(work, "models"), name);
const reference = await referenceVoice();
const clone = {
  voice_ref: reference.wav,
  reference_text: reference.text,
};
const described = path.join(work, "out/design-gpu/normal.wav");
const MODELS = {
  kokoro: [
    "kokoro_tts",
    "kokoro-82m-q8_0.gguf",
    "tts",
    { voice_id: "af_heart", language: "en-us" },
  ],
  "turbo-default": [
    "chatterbox_turbo",
    "chatterbox-turbo-q8_0.gguf",
    "tts",
    {},
  ],
  custom: [
    "qwen3_tts",
    "qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf",
    "tts",
    { speaker: "Ryan", language: "english" },
  ],
  whisper: [
    "qwen3_tts",
    "qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf",
    "tts",
    {
      speaker: "Ryan",
      language: "english",
      instruct: "Whispering, very quiet and secretive.",
    },
  ],
  "clone-small": [
    "qwen3_tts",
    "qwen3-tts-12hz-0.6b-base-q8_0.gguf",
    "clon",
    { ...clone, language: "english" },
  ],
  clone: [
    "qwen3_tts",
    "qwen3-tts-12hz-1.7b-base-q8_0_v2.gguf",
    "clon",
    { ...clone, language: "english" },
  ],
  design: [
    "qwen3_tts",
    "qwen3-tts-12hz-1.7b-voicedesign-q8_0.gguf",
    "vdes",
    {
      language: "english",
      instruct: "A warm, gravelly older man who takes his time.",
    },
  ],
  "design-then-clone": [
    "qwen3_tts",
    "qwen3-tts-12hz-1.7b-base-q8_0_v2.gguf",
    "clon",
    { voice_ref: described, reference_text: TEXTS.normal, language: "english" },
  ],
  languages: [
    "chatterbox",
    "chatterbox-q8_0.gguf",
    "clon",
    { voice_ref: reference.wav, language: "en" },
  ],
};

/** A LibriVox reader (public domain) from LibriSpeech (CC BY 4.0). */
async function referenceVoice() {
  const wav = path.join(work, "reference.wav");
  const json = path.join(work, "reference.json");
  if (!fs.existsSync(json)) {
    const api =
      "https://datasets-server.huggingface.co/rows?dataset=hf-internal-testing%2Flibrispeech_asr_dummy&config=clean&split=validation&offset=0&length=20";
    const { rows } = await (await fetch(api)).json();
    for (const { row } of rows) {
      const source = path.join(work, "reference.audio");
      const sound = await fetch(row.audio[0].src);
      fs.writeFileSync(source, Buffer.from(await sound.arrayBuffer()));
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-y",
        "-i",
        source,
        "-ar",
        "24000",
        "-ac",
        "1",
        wav,
      ]);
      const seconds = (fs.statSync(wav).size - 44) / 48000;
      if (seconds < 8 || seconds > 14) continue;
      const text = row.text.toLowerCase();
      fs.writeFileSync(json, JSON.stringify({ id: row.id, seconds, text }));
      break;
    }
  }
  return { wav, ...JSON.parse(fs.readFileSync(json, "utf8")) };
}

const words = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z' ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);

/** Wrong words per 100. */
function errors(expected, heard) {
  const [a, b] = [words(expected), words(heard)];
  let row = b.map((_, i) => i + 1);
  row.unshift(0);
  a.forEach((word, i) => {
    const next = [i + 1];
    b.forEach((other, j) =>
      next.push(
        Math.min(row[j + 1] + 1, next[j] + 1, row[j] + (word !== other)),
      ),
    );
    row = next;
  });
  return (100 * row.at(-1)) / a.length;
}

const run = (exe, args, { input, timeout = TIMEOUT_MS, onStart } = {}) =>
  new Promise((resolve) => {
    const child = spawn(exe, args, { windowsHide: true });
    let out = "";
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
    if (input) child.stdin.write(input);
    onStart?.(child.pid);
  });

async function hear(media) {
  const request = {
    model: whisper.model,
    media,
    language: "en",
    threads: 6,
    live: false,
    preview: false,
  };
  const { out } = await run(whisper.exe, [], {
    input: `${JSON.stringify(request)}\n`,
  });
  return out
    .split("\n")
    .filter((l) => l.startsWith("{"))
    .map((l) => JSON.parse(l))
    .filter((e) => e.event === "segment")
    .map((e) => e.text)
    .join("");
}

/** Samples the graphics memory of one process, one line each, until it ends. */
const watch = (pid) => {
  const script = `while(Get-Process -Id ${pid} -ErrorAction SilentlyContinue){$c=(Get-Counter '\\GPU Process Memory(pid_${pid}_*)\\Dedicated Usage' -ErrorAction SilentlyContinue).CounterSamples;foreach($s in $c){"vram $($s.RawValue)"};Start-Sleep -Milliseconds 100}`;
  return run("powershell.exe", ["-NoProfile", "-Command", script]);
};

const listed = await run(cli, ["--list-devices"]);
console.log(listed.out.trim());

const results = path.join(work, "results.json");
const all = fs.existsSync(results)
  ? JSON.parse(fs.readFileSync(results, "utf8"))
  : {};
for (const device of devices)
  for (const [name, [family, file, task, options]] of Object.entries(MODELS)) {
    if (only && !only.includes(name)) continue;
    if (!fs.existsSync(model(file))) {
      console.log(`${name}: ${file} is missing`);
      continue;
    }
    const id = `${name}-${device}`;
    const dir = path.join(work, "out", id);
    fs.mkdirSync(dir, { recursive: true });
    const requests = path.join(dir, "requests.json");
    fs.writeFileSync(
      requests,
      JSON.stringify({
        requests: Object.entries(TEXTS).map(([id, text]) => ({
          id,
          text,
          seed: 1234,
          ...options,
        })),
      }),
    );
    const backend =
      device === "cpu"
        ? ["--backend", "cpu", "--threads", "6"]
        : [
            "--backend",
            "vulkan",
            "--device-name",
            device === "gpu" ? "RX 7600" : "Radeon(TM)",
          ];
    let memory;
    const started = Date.now();
    const { code, out } = await run(
      cli,
      [
        "--task",
        task,
        "--family",
        family,
        "--model",
        model(file),
        ...backend,
        "--request-sequence",
        requests,
        "--out-dir",
        dir,
        "--metrics",
      ],
      { onStart: (pid) => (memory = watch(pid)) },
    );
    const seconds = (Date.now() - started) / 1000;
    fs.writeFileSync(path.join(dir, "log.txt"), out);
    const samples = [...(await memory).out.matchAll(/^vram (\d+)/gm)].map(
      (m) => Number(m[1]) / 1e6,
    );
    const vram = samples.length ? Math.round(Math.max(...samples)) : undefined;
    // The engine reports its own peak.
    const rss = [...out.matchAll(/peak_rss_mb=(\d+)/g)].map((m) =>
      Number(m[1]),
    );
    const ram = rss.length ? Math.max(...rss) : undefined;
    const result = {
      code,
      seconds,
      ram,
      vram,
      samples: samples.length,
      texts: {},
    };
    for (const [key, text] of Object.entries(TEXTS)) {
      const speed = Number(
        out.match(
          new RegExp(`metrics\\[${key}\\]\\.x_realtime[=: ]+([\\d.]+)`),
        )?.[1],
      );
      const sound = path.join(dir, `${key}.wav`);
      if (!fs.existsSync(sound)) continue;
      const heard = await hear(sound);
      result.texts[key] = {
        speed,
        heard,
        errors: key === "numbers" ? undefined : errors(text, heard),
      };
    }
    all[id] = result;
    fs.writeFileSync(results, JSON.stringify(all, null, 2));
    console.log(
      id,
      `exit ${code}, ${seconds.toFixed(0)} s in all, RAM ${ram} MB, graphics ${vram} MB (${samples.length} samples)`,
      Object.entries(result.texts)
        .map(
          ([k, t]) =>
            `${k}: ${t.speed}x${t.errors === undefined ? "" : ` ${t.errors.toFixed(1)} %`}`,
        )
        .join(" | "),
    );
    if (code !== 0) console.log(out.slice(-800));
  }
