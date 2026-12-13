/**
 * Orchestrates the inspector on one page: picker, overlay, scans, selection,
 * locate, settings, clipboard and downloads. All state lives in `store`.
 */
import { browser } from "wxt/browser";
import { SETTINGS_KEY, parseSettings, type Settings } from "../core/settings";
import { safeFileName } from "../core/format";
import { createZip, type ZipFile } from "../core/zip";
import {
  copyText,
  downloadBlob,
  downloadUrl,
  fetchBytes,
  MAX_ZIP_BYTES,
} from "./io";
import { createOverlay } from "./overlay";
import { createPicker } from "./picker";
import { elementOf } from "./registry";
import { invalidateRules, rulesFor } from "./rules";
import { scanPage, type Asset } from "./scan";
import { inspectElement } from "./snapshot";
import { createStore, initialState, type Tab, type Toast } from "./store";

export interface Mount {
  host: HTMLElement;
  shadow: ShadowRoot;
  layer: HTMLElement;
  glass: HTMLElement;
}

type EyeDropperCtor = new () => {
  open(options?: { signal?: AbortSignal }): Promise<{ sRGBHex: string }>;
};

export function createController(mount: Mount, onDestroy: () => void) {
  const store = createStore(initialState());
  const overlay = createOverlay(mount.layer);
  let selected: Element | null = null;
  let scanAbort: AbortController | null = null;
  let jobAbort: AbortController | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let toastId = 0;
  let destroyed = false;

  const isOwn = (event: Event) => event.composedPath().includes(mount.host);

  // ---- Theme & settings --------------------------------------------------
  const media = matchMedia("(prefers-color-scheme: dark)");
  const resolveTheme = (settings: Settings) =>
    settings.theme === "system"
      ? media.matches
        ? "dark"
        : "light"
      : settings.theme;
  const applySettings = (settings: Settings) => {
    store.set({ settings, theme: resolveTheme(settings) });
    overlay.setBoxModel(settings.boxModel);
  };
  const onMedia = () => applySettings(store.get().settings);
  media.addEventListener("change", onMedia);
  applySettings(store.get().settings);

  browser.storage.local
    .get(SETTINGS_KEY)
    .then(
      (stored) =>
        !destroyed && applySettings(parseSettings(stored[SETTINGS_KEY])),
    )
    .catch(() => undefined);
  const onStorage = (
    changes: Record<string, { newValue?: unknown }>,
    area: string,
  ) => {
    if (area === "local" && changes[SETTINGS_KEY])
      applySettings(parseSettings(changes[SETTINGS_KEY].newValue));
  };
  browser.storage.onChanged.addListener(onStorage);

  // ---- Feedback ------------------------------------------------------------
  const toast = (message: string, tone: Toast["tone"] = "success") => {
    clearTimeout(toastTimer);
    store.set({ toast: { id: ++toastId, message, tone } });
    toastTimer = setTimeout(
      () => store.set({ toast: null }),
      tone === "error" ? 5000 : 2200,
    );
  };

  // ---- Selection -----------------------------------------------------------
  const select = (element: Element | null, switchTab = true) => {
    selected = element;
    overlay.select(element);
    overlay.measure(null);
    if (!element) {
      store.set({ selection: null, rules: null });
      return;
    }
    try {
      const info = inspectElement(element);
      store.set((s) => ({
        selection: info,
        rules: null,
        tab: switchTab && s.tab !== "element" ? "element" : s.tab,
        minimized: false,
      }));
    } catch {
      toast("This element could not be read.", "error");
    }
  };

  const navigate = (direction: "parent" | "child" | "prev" | "next") => {
    if (!selected) return;
    const next =
      direction === "parent"
        ? selected.parentElement
        : direction === "child"
          ? selected.firstElementChild
          : direction === "prev"
            ? selected.previousElementSibling
            : selected.nextElementSibling;
    if (!next || next === document.documentElement || next === mount.host)
      return;
    select(next, false);
    next.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const picker = createPicker({
    host: mount.host,
    glass: mount.glass,
    isOwn,
    hover: (element) => overlay.hover(element),
    pick: (element) => select(element),
    measure: (element) => overlay.measure(selected ? element : null),
    exit: () => setInspecting(false),
    navigate,
  });

  function setInspecting(on: boolean) {
    if (on) picker.start();
    else picker.stop();
    store.set({ inspecting: on });
  }

  // ---- Scan ----------------------------------------------------------------
  const scan = async () => {
    scanAbort?.abort();
    const controller = new AbortController();
    scanAbort = controller;
    invalidateRules();
    store.set((s) => ({
      scan: { ...s.scan, status: "running", progress: 0, error: undefined },
    }));
    try {
      const report = await scanPage(mount.host, controller.signal, (progress) =>
        store.set((s) => ({ scan: { ...s.scan, progress } })),
      );
      if (scanAbort === controller)
        store.set({ scan: { status: "done", progress: 1, report } });
    } catch (error) {
      if (controller.signal.aborted) return;
      store.set((s) => ({
        scan: {
          ...s.scan,
          status: "error",
          error:
            error instanceof Error
              ? error.message
              : "The page could not be scanned.",
        },
      }));
    }
  };

  // ---- Locate --------------------------------------------------------------
  const showLocated = () => {
    const locate = store.get().locate;
    if (!locate) {
      overlay.locate(null);
      return;
    }
    const element = elementOf(locate.ids[locate.index]);
    store.set({ locate: { ...locate, missing: !element } });
    overlay.locate(element, `${locate.index + 1} / ${locate.ids.length}`);
    if (element) {
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      element.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: reduce ? "auto" : "smooth",
      });
    }
  };

  // ---- Jobs (bulk downloads) ------------------------------------------------
  const runJob = async (
    label: string,
    total: number,
    work: (signal: AbortSignal, tick: () => void) => Promise<void>,
  ) => {
    jobAbort?.abort();
    const controller = new AbortController();
    jobAbort = controller;
    let done = 0;
    store.set({ job: { label, done, total } });
    try {
      await work(controller.signal, () =>
        store.set({ job: { label, done: ++done, total } }),
      );
    } finally {
      if (jobAbort === controller) {
        jobAbort = null;
        store.set({ job: null });
      }
    }
  };

  const assetFileName = (asset: Asset) => {
    const name = safeFileName(asset.name, "asset");
    const ext = asset.format.toLowerCase();
    return ext &&
      !name.toLowerCase().endsWith(`.${ext}`) &&
      !/\.\w{2,5}$/.test(name)
      ? `${name}.${ext}`
      : name;
  };

  const actions = {
    store,
    setTab(tab: Tab) {
      store.set({ tab });
    },
    setInspecting,
    toggleInspecting() {
      setInspecting(!store.get().inspecting);
    },
    selectById(id: number) {
      const element = elementOf(id);
      if (element) {
        select(element, false);
        element.scrollIntoView({ block: "nearest" });
      } else toast("That element is no longer on the page.", "error");
    },
    inspectLocated() {
      const locate = store.get().locate;
      const element = locate ? elementOf(locate.ids[locate.index]) : null;
      if (element) select(element);
    },
    clearSelection() {
      select(null);
    },
    refreshSelection() {
      if (selected?.isConnected) select(selected, false);
      else select(null);
    },
    navigate,
    loadRules() {
      if (!selected) return;
      try {
        store.set({ rules: rulesFor(selected) });
      } catch {
        toast("Styles could not be read for this element.", "error");
      }
    },
    scan,
    locate(ids: number[], title: string, index = 0) {
      if (ids.length === 0) return;
      store.set({
        locate: {
          ids,
          index: Math.min(index, ids.length - 1),
          title,
          missing: false,
        },
      });
      showLocated();
    },
    stepLocate(delta: number) {
      const locate = store.get().locate;
      if (!locate) return;
      const index =
        (locate.index + delta + locate.ids.length) % locate.ids.length;
      store.set({ locate: { ...locate, index } });
      showLocated();
    },
    clearLocate() {
      store.set({ locate: null });
      overlay.locate(null);
    },
    async copy(text: string, label = "Copied") {
      const ok = await copyText(text, mount.shadow);
      toast(
        ok ? label : "Copy was blocked by this page.",
        ok ? "success" : "error",
      );
    },
    saveFile(data: string | Uint8Array, filename: string, mime: string) {
      const part: BlobPart =
        typeof data === "string" ? data : (data.slice().buffer as ArrayBuffer);
      downloadBlob(new Blob([part], { type: mime }), filename);
      toast(`Saved ${filename}`);
    },
    async downloadAsset(asset: Asset) {
      if (asset.svg) {
        downloadBlob(
          new Blob([asset.svg], { type: "image/svg+xml" }),
          assetFileName(asset),
        );
        toast(`Saved ${assetFileName(asset)}`);
        return;
      }
      if (!asset.url) return;
      const ok = await downloadUrl(asset.url, assetFileName(asset));
      toast(
        ok
          ? `Downloading ${assetFileName(asset)}`
          : "The download could not start.",
        ok ? "success" : "error",
      );
    },
    async downloadAll(assets: Asset[]) {
      let failed = 0;
      await runJob("Downloading", assets.length, async (signal, tick) => {
        for (const asset of assets) {
          if (signal.aborted) break;
          if (asset.svg)
            downloadBlob(
              new Blob([asset.svg], { type: "image/svg+xml" }),
              assetFileName(asset),
            );
          else if (
            asset.url &&
            !(await downloadUrl(asset.url, assetFileName(asset)))
          )
            failed++;
          tick();
        }
      });
      toast(
        failed
          ? `${failed} downloads could not start.`
          : `Started ${assets.length} downloads`,
        failed ? "error" : "success",
      );
    },
    async zipAssets(assets: Asset[]) {
      const files: ZipFile[] = [];
      const skipped: string[] = [];
      let bytes = 0;
      let cancelled = false;
      await runJob("Packing ZIP", assets.length, async (signal, tick) => {
        const queue = [...assets];
        const worker = async () => {
          for (
            let asset = queue.shift();
            asset && !signal.aborted;
            asset = queue.shift()
          ) {
            try {
              const data = asset.svg
                ? new TextEncoder().encode(asset.svg)
                : asset.url
                  ? await fetchBytes(asset.url, signal)
                  : null;
              if (data && bytes + data.length <= MAX_ZIP_BYTES) {
                bytes += data.length;
                files.push({
                  name: `${asset.kind}/${assetFileName(asset)}`,
                  data,
                });
              } else skipped.push(asset.name);
            } catch {
              skipped.push(asset.name);
            }
            tick();
          }
        };
        await Promise.all([worker(), worker(), worker(), worker()]);
        cancelled = signal.aborted;
      });
      if (cancelled || destroyed) {
        toast("ZIP cancelled.", "info");
        return;
      }
      if (files.length === 0) {
        toast(
          "No files could be packed. The site does not allow fetching them; use Download all instead.",
          "error",
        );
        return;
      }
      {
        const zip = createZip(files);
        downloadBlob(
          new Blob([zip.slice().buffer as ArrayBuffer], {
            type: "application/zip",
          }),
          `${safeFileName(location.hostname, "page")}-assets.zip`,
        );
        toast(
          skipped.length
            ? `ZIP saved with ${files.length} files. ${skipped.length} blocked by the site; download those individually.`
            : `ZIP saved with ${files.length} files`,
          skipped.length ? "info" : "success",
        );
      }
    },
    cancelJob() {
      jobAbort?.abort();
    },
    async pickColor() {
      const Ctor = (window as unknown as { EyeDropper?: EyeDropperCtor })
        .EyeDropper;
      if (!Ctor) {
        toast("The eyedropper is not available in this browser.", "error");
        return;
      }
      const wasInspecting = store.get().inspecting;
      if (wasInspecting) setInspecting(false);
      try {
        const { sRGBHex } = await new Ctor().open();
        store.set((s) => ({
          picked: [sRGBHex, ...s.picked.filter((c) => c !== sRGBHex)].slice(
            0,
            12,
          ),
          tab: "colors",
        }));
        await actions.copy(sRGBHex, `Copied ${sRGBHex}`);
      } catch {
        // Cancelled with Escape.
      } finally {
        if (wasInspecting && !destroyed) setInspecting(true);
      }
    },
    updateSettings(patch: Partial<Settings>) {
      const settings = parseSettings({ ...store.get().settings, ...patch });
      applySettings(settings);
      browser.storage.local
        .set({ [SETTINGS_KEY]: settings })
        .catch(() => undefined);
    },
    setMinimized(minimized: boolean) {
      store.set({ minimized });
    },
    toast,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      picker.stop();
      scanAbort?.abort();
      jobAbort?.abort();
      clearTimeout(toastTimer);
      media.removeEventListener("change", onMedia);
      browser.storage.onChanged.removeListener(onStorage);
      overlay.destroy();
      onDestroy();
    },
  };

  setInspecting(true);
  void scan();
  return actions;
}

export type Controller = ReturnType<typeof createController>;
