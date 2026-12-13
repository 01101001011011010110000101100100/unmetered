export type PdfErrorCode =
  | "not-pdf"
  | "encrypted"
  | "corrupt"
  | "empty"
  | "too-many-pages"
  | "too-large"
  | "unsupported-image"
  | "invalid-input"
  | "cancelled"
  | "internal";

const MESSAGES: Record<PdfErrorCode, string> = {
  "not-pdf": "This file is not a PDF.",
  encrypted:
    "This PDF is password-protected or encrypted. It can be viewed, but Unmetered PDF cannot change encrypted files.",
  corrupt: "This PDF is damaged or uses a structure that could not be read.",
  empty: "This PDF has no pages.",
  "too-many-pages":
    "This PDF has more pages than Unmetered PDF can handle at once.",
  "too-large": "The result would be too large to create in the browser.",
  "unsupported-image": "This image format is not supported.",
  "invalid-input": "Something about these settings is not valid.",
  cancelled: "Cancelled.",
  internal: "Something went wrong while processing the file.",
};

/** Errors with a stable code and a message that is safe to show users. */
export class PdfError extends Error {
  constructor(
    readonly code: PdfErrorCode,
    message: string = MESSAGES[code],
  ) {
    super(message);
    this.name = "PdfError";
  }
}

export function toPdfError(error: unknown): PdfError {
  if (error instanceof PdfError) return error;
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code: unknown }).code;
    const message = (error as { message?: unknown }).message;
    if (typeof code === "string" && code in MESSAGES)
      return new PdfError(
        code as PdfErrorCode,
        typeof message === "string" ? message : undefined,
      );
  }
  if (error instanceof RangeError)
    return new PdfError(
      "too-large",
      "The browser ran out of memory for this file. Try fewer or smaller files.",
    );
  return new PdfError("internal");
}
