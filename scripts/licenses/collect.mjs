// Collects the licence texts of everything inside the installer of a desktop app.
import { execFileSync, execSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const LICENCE_FILE = /^(licen[sc]e|copying|notice|copyright|unlicense)/i;

/**
 * Writes `release/THIRD_PARTY_LICENSES.txt`.
 * - `app`: the app's folder, `npm` and `name`: what it is called
 * - `programs`: [manifest, package, Cargo options] of each program inside
 * - `extras`: returns [name, version, licence, files] of code in other languages
 * - `about`: lines about things that are not inside, such as models
 */
export function writeLicences({ app, npm, name, programs, extras, about }) {
  const output = path.join(app, "release", "THIRD_PARTY_LICENSES.txt");

  /** Licence text -> names of the packages that use it. */
  const texts = new Map();
  /** Lines for the overview at the top. */
  const overview = [];

  function add(name, version, licence, files) {
    if (!files.length)
      throw new Error(`no licence text for ${name} ${version} (${licence})`);
    overview.push(`${name} ${version} - ${licence}`);
    for (const file of files) {
      const text = readFileSync(file, "utf8").replaceAll("\r\n", "\n").trim();
      if (!text) continue;
      if (!texts.has(text)) texts.set(text, new Set());
      texts.get(text).add(`${name} ${version}`);
    }
  }

  const licenceFiles = (dir) =>
    readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && LICENCE_FILE.test(e.name))
      .map((e) => path.join(dir, e.name));

  // These packages do not contain their licence text; the named package from the
  // same authors, or with the same standard text, does.
  const SAME_TEXT_AS = {
    selectors: "cssparser",
    "alloc-stdlib": "alloc-no-stdlib",
    "whisper-rs-sys": "whisper-rs",
  };
  const webview2 = path.join(here, "webview2-com.txt");

  const crates = new Map();
  for (const [manifest, start, options = []] of programs) {
    const meta = JSON.parse(
      execFileSync(
        "cargo",
        [
          "metadata",
          "--format-version",
          "1",
          "--locked",
          "--filter-platform",
          "x86_64-pc-windows-msvc",
          "--manifest-path",
          manifest,
          ...options,
        ],
        { cwd: root, maxBuffer: 1e9 },
      ),
    );
    const packages = new Map(meta.packages.map((p) => [p.id, p]));
    const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
    const queue = [meta.packages.find((p) => p.name === start).id];
    const seen = new Set(queue);
    while (queue.length) {
      for (const { pkg, dep_kinds } of nodes.get(queue.pop()).deps) {
        // Build tools and macros run on our PC and are not shipped.
        const shipped = dep_kinds.some((k) => k.kind === null);
        const macro = packages
          .get(pkg)
          .targets.every((t) => t.kind.includes("proc-macro"));
        if (!shipped || macro || seen.has(pkg)) continue;
        seen.add(pkg);
        queue.push(pkg);
      }
    }
    for (const id of seen) {
      const p = packages.get(id);
      if (p.source) crates.set(`${p.name} ${p.version}`, p);
    }
  }
  const crateDir = (name) => {
    const found = [...crates.values()].find((p) => p.name === name);
    if (!found) throw new Error(`${name} is no longer used`);
    return path.dirname(found.manifest_path);
  };
  for (const p of [...crates.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const dir = path.dirname(p.manifest_path);
    let files = licenceFiles(dir);
    if (p.license_file) files.push(path.resolve(dir, p.license_file));
    if (!files.length && p.name.startsWith("webview2-com")) files = [webview2];
    if (!files.length && SAME_TEXT_AS[p.name])
      files = licenceFiles(crateDir(SAME_TEXT_AS[p.name]));
    add(p.name, p.version, p.license ?? "see text", [...new Set(files)]);
  }

  for (const entry of extras({ crateDir, licenceFiles })) add(...entry);

  // Linked into the app by webview2-com-sys
  add("Microsoft WebView2 loader", "(in webview2-com-sys)", "BSD-3-Clause", [
    path.join(here, "webview2-loader.txt"),
  ]);

  // The Rust standard library
  const sysroot = execSync("rustc --print sysroot", { cwd: root })
    .toString()
    .trim();
  const rust = execSync("rustc --version", { cwd: root })
    .toString()
    .split(" ")[1];
  add(
    "Rust standard library",
    rust,
    "MIT OR Apache-2.0",
    ["LICENSE-APACHE", "LICENSE-MIT"].map((f) =>
      path.join(sysroot, "share/doc/cargo", f),
    ),
  );

  // Packages of the pages
  const listed = JSON.parse(
    execSync(
      `pnpm --filter ${npm} --filter @unmetered/ui licenses list --prod --json`,
      { cwd: root, maxBuffer: 1e8 },
    ),
  );
  const radix = Object.values(listed)
    .flat()
    .filter((p) => p.name === "@radix-ui/react-dialog")
    .flatMap((p) => licenceFiles(p.paths[0]));
  const own = new Set();
  for (const group of Object.values(listed).flat()) {
    group.paths.forEach((dir, i) => {
      const key = `${group.name} ${group.versions[i] ?? group.versions[0]}`;
      if (group.name.startsWith("@unmetered/") || own.has(key)) return;
      // pdf.js loads it only in Node, so it is not in the app.
      if (group.name.startsWith("@napi-rs/canvas")) return;
      own.add(key);
      let files = licenceFiles(dir);
      // One Radix package lacks the text that all others have.
      if (!files.length && group.name.startsWith("@radix-ui/")) files = radix;
      add(
        group.name,
        group.versions[i] ?? group.versions[0],
        group.license,
        files,
      );
    });
  }
  const tailwind = path.join(app, "node_modules", "tailwindcss");
  add(
    "tailwindcss (generated styles)",
    JSON.parse(readFileSync(path.join(tailwind, "package.json"), "utf8"))
      .version,
    "MIT",
    licenceFiles(tailwind),
  );

  const rule = "=".repeat(78);
  const body = [
    `${name} contains the software listed here. The licence texts`,
    "follow the list. The source code of each Rust package is at",
    "https://crates.io and of each npm package at https://www.npmjs.com, under",
    "the name and version shown. The app uses them without changes.",
    "",
    ...about,
    "",
    ...overview.sort((a, b) => a.localeCompare(b)),
    ...[...texts].flatMap(([text, names]) => [
      "",
      rule,
      [...names].sort().join(", "),
      rule,
      "",
      text,
    ]),
    "",
  ].join("\n");
  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, body);
  console.log(
    `${overview.length} packages, ${texts.size} texts, ${Math.round(body.length / 1024)} KB`,
  );
}
