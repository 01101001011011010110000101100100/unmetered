import { recordSuccessfulUse } from "@unmetered/ui/support-state";
import { sanitizeFileName } from "../../core/naming";

/** Saves bytes through a normal download (no permission needed). */
export function downloadBytes(bytes: Uint8Array, name: string, type: string) {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = sanitizeFileName(name) || "download";
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  // A finished file counts toward the one-time support prompt.
  void recordSuccessfulUse();
}

export const MIME = {
  pdf: "application/pdf",
  zip: "application/zip",
  png: "image/png",
  jpg: "image/jpeg",
} as const;
