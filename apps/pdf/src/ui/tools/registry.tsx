import {
  Combine,
  Eye,
  FileImage,
  FileInput,
  FileText,
  Hash,
  Images,
  LayoutGrid,
  ListChecks,
  PenLine,
  Scissors,
  Shrink,
  Stamp,
} from "lucide-react";
import type { ComponentType } from "react";

export type ToolId =
  | "merge"
  | "organize"
  | "split"
  | "images-to-pdf"
  | "pdf-to-images"
  | "compress"
  | "edit"
  | "forms"
  | "watermark"
  | "page-numbers"
  | "metadata"
  | "view";

export interface ToolInfo {
  id: ToolId;
  title: string;
  description: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
  group: "Organize" | "Convert" | "Optimize" | "Edit" | "View";
}

export const TOOLS: ToolInfo[] = [
  {
    id: "merge",
    title: "Merge PDFs",
    description: "Combine several PDFs into one, in the order you choose.",
    icon: Combine,
    group: "Organize",
  },
  {
    id: "organize",
    title: "Organize pages",
    description: "Reorder, rotate, delete, duplicate or extract pages.",
    icon: LayoutGrid,
    group: "Organize",
  },
  {
    id: "split",
    title: "Split PDF",
    description: "Split by page ranges or every few pages.",
    icon: Scissors,
    group: "Organize",
  },
  {
    id: "compress",
    title: "Compress PDF",
    description: "Make files smaller by re-encoding images.",
    icon: Shrink,
    group: "Optimize",
  },
  {
    id: "images-to-pdf",
    title: "Images to PDF",
    description: "Turn JPG, PNG or WebP images into a PDF.",
    icon: Images,
    group: "Convert",
  },
  {
    id: "pdf-to-images",
    title: "PDF to images",
    description: "Save pages as PNG or JPG at the resolution you need.",
    icon: FileImage,
    group: "Convert",
  },
  {
    id: "edit",
    title: "Edit & sign",
    description: "Add text, signatures, images, highlights and shapes.",
    icon: PenLine,
    group: "Edit",
  },
  {
    id: "forms",
    title: "Fill forms",
    description: "Fill in form fields and optionally flatten them.",
    icon: ListChecks,
    group: "Edit",
  },
  {
    id: "watermark",
    title: "Watermark",
    description: "Stamp text across pages, centred or tiled.",
    icon: Stamp,
    group: "Edit",
  },
  {
    id: "page-numbers",
    title: "Page numbers",
    description: "Number pages in any corner, in your format.",
    icon: Hash,
    group: "Edit",
  },
  {
    id: "metadata",
    title: "Edit metadata",
    description: "Change or remove title, author and keywords.",
    icon: FileText,
    group: "Edit",
  },
  {
    id: "view",
    title: "View & search",
    description: "Read a PDF, zoom and search its text.",
    icon: Eye,
    group: "View",
  },
];

export const TOOL_IDS = new Set<string>(TOOLS.map((t) => t.id));
export const toolInfo = (id: ToolId) => TOOLS.find((t) => t.id === id)!;
export { FileInput };
