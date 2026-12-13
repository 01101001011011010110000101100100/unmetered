/** Clipboard and download helpers that run in the page's isolated world. */
import { browser } from "wxt/browser";
import { extensionForMime, fileNameFromUrl } from "../core/messages";
import { safeFileName } from "../core/format";

export async function copyText(
  text: string,
  fallbackRoot: ShadowRoot | HTMLElement,
): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API can be blocked by the page's permissions policy.
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
    fallbackRoot.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

/** Saves locally generated content. The anchor is never attached to the page. */
export function downloadBlob(data: Blob, filename: string): void {
  const url = URL.createObjectURL(data);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = safeFileName(filename, "download");
  anchor.rel = "noopener";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function downloadText(
  text: string,
  filename: string,
  mime = "text/plain",
): void {
  downloadBlob(new Blob([text], { type: `${mime};charset=utf-8` }), filename);
}

function dataUrlToBlob(url: string): Blob | null {
  const match = /^data:([^,;]*)(;base64)?,(.*)$/s.exec(url);
  if (!match) return null;
  try {
    const mime = match[1] || "application/octet-stream";
    if (match[2]) {
      const binary = atob(match[3]);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(match[3])], { type: mime });
  } catch {
    return null;
  }
}

/**
 * Downloads an asset by URL. Web URLs go through the background's
 * chrome.downloads (a page link cannot download cross-origin files);
 * data: URLs are decoded locally.
 */
export async function downloadUrl(
  url: string,
  filename?: string,
): Promise<boolean> {
  const name = filename || fileNameFromUrl(url);
  if (url.startsWith("data:")) {
    const blob = dataUrlToBlob(url);
    if (!blob) return false;
    const ext = extensionForMime(blob.type);
    downloadBlob(blob, ext && !/\.\w+$/.test(name) ? `${name}.${ext}` : name);
    return true;
  }
  try {
    const reply = (await browser.runtime.sendMessage({
      type: "inspect/download",
      url,
      filename: name,
    })) as { ok?: boolean } | undefined;
    return reply?.ok === true;
  } catch {
    return false;
  }
}

export const MAX_ZIP_BYTES = 200 * 1024 * 1024;
const MAX_ASSET_BYTES = 40 * 1024 * 1024;

/**
 * Fetches an asset for packing into a ZIP. Subject to the page's CORS rules:
 * cross-origin files without CORS headers fail and are reported, not hidden.
 */
export async function fetchBytes(
  url: string,
  signal: AbortSignal,
): Promise<Uint8Array> {
  if (url.startsWith("data:")) {
    const blob = dataUrlToBlob(url);
    if (!blob) throw new Error("Invalid data URL");
    return new Uint8Array(await blob.arrayBuffer());
  }
  const response = await fetch(url, {
    signal,
    mode: "cors",
    credentials: "same-origin",
    cache: "force-cache",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_ASSET_BYTES) throw new Error("File too large");
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_ASSET_BYTES) throw new Error("File too large");
  return new Uint8Array(buffer);
}
