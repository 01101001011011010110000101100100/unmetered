/** Resource guards. PDFs are untrusted input; these keep memory bounded and
 * turn "the tab crashed" into a clear message. */
export const LIMITS = {
  /** Largest single PDF or image we accept. */
  maxFileBytes: 250 * 1024 * 1024,
  /** Sum of all files open at once. */
  maxTotalBytes: 600 * 1024 * 1024,
  /** Pages in one document or in the organize workspace. */
  maxPages: 5000,
  /** Files that can be open at once. */
  maxFiles: 50,
  /** Images in one Images to PDF job. */
  maxImages: 300,
  /** Largest rendered bitmap (pixels) for previews and exports. */
  maxRenderPixels: 40_000_000,
  /** Largest side of a canvas Chrome renders reliably. */
  maxCanvasSide: 16_384,
  /** Highest DPI offered for PDF to image. */
  maxDpi: 600,
  /** Recent files kept when the user opts in. */
  maxRecent: 10,
  maxRecentBytes: 50 * 1024 * 1024,
} as const;
