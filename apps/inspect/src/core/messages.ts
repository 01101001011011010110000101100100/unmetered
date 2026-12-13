/** Messages from the page inspector to the background, with validation. */
import { safeFileName } from "./format";

export interface DownloadRequest {
  type: "inspect/download";
  url: string;
  filename: string;
}

export const MAX_URL_LENGTH = 8 * 1024 * 1024; // data: URLs of small assets

/** Only web and data URLs may be downloaded; never extension or file URLs. */
export function isDownloadableUrl(url: string): boolean {
  if (
    typeof url !== "string" ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH
  )
    return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:")
      return true;
    return (
      parsed.protocol === "data:" &&
      /^data:(image|font|application\/(font|x-font|octet-stream))\//i.test(
        url.slice(0, 64),
      )
    );
  } catch {
    return false;
  }
}

export function parseDownloadRequest(message: unknown): DownloadRequest | null {
  if (!message || typeof message !== "object") return null;
  const value = message as Record<string, unknown>;
  if (value.type !== "inspect/download") return null;
  if (typeof value.url !== "string" || !isDownloadableUrl(value.url))
    return null;
  const filename =
    typeof value.filename === "string" ? value.filename.slice(0, 200) : "";
  return { type: "inspect/download", url: value.url, filename };
}

/** Downloads land in "Unmetered Inspect/<host>/<file>"; every segment sanitized. */
export function downloadPath(host: string, filename: string): string {
  const folder = safeFileName(host.replace(/^www\./, ""), "page");
  return `Unmetered Inspect/${folder}/${safeFileName(filename, "asset")}`;
}

/** Best guess of a file name for an asset URL. */
export function fileNameFromUrl(url: string, fallbackExt = ""): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "data:") {
      const mime = /^data:([\w/+.-]+)/.exec(url)?.[1] ?? "";
      return `image.${extensionForMime(mime) || fallbackExt || "bin"}`;
    }
    const last = decodeURIComponent(
      parsed.pathname.split("/").filter(Boolean).pop() ?? "",
    );
    const name = safeFileName(last, "");
    if (!name)
      return `${safeFileName(parsed.hostname, "asset")}${fallbackExt ? `.${fallbackExt}` : ""}`;
    return /\.\w{2,5}$/.test(name) || !fallbackExt
      ? name
      : `${name}.${fallbackExt}`;
  } catch {
    return `asset${fallbackExt ? `.${fallbackExt}` : ""}`;
  }
}

export function extensionForMime(mime: string): string {
  const map: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/avif": "avif",
    "image/svg+xml": "svg",
    "image/x-icon": "ico",
    "image/vnd.microsoft.icon": "ico",
    "image/bmp": "bmp",
    "font/woff2": "woff2",
    "font/woff": "woff",
    "font/ttf": "ttf",
    "font/otf": "otf",
  };
  return map[mime.toLowerCase().split(";")[0]] ?? "";
}

/** Format label from URL extension or data: MIME ("PNG", "SVG", …). */
export function formatFromUrl(url: string): string {
  const mime = /^data:([\w/+.-]+)/i.exec(url)?.[1];
  if (mime)
    return (
      extensionForMime(mime) ||
      mime.split("/")[1] ||
      "data"
    ).toUpperCase();
  try {
    const path = new URL(url).pathname.toLowerCase();
    const ext = /\.([a-z0-9]{2,5})$/.exec(path)?.[1];
    if (!ext) return "";
    return (ext === "jpeg" ? "jpg" : ext).toUpperCase();
  } catch {
    return "";
  }
}
