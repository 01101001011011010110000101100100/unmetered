export type NumberFormat = "n" | "page-n" | "n-of-total" | "page-n-of-total";

export const NUMBER_FORMATS: { value: NumberFormat; label: string }[] = [
  { value: "n", label: "1" },
  { value: "page-n", label: "Page 1" },
  { value: "n-of-total", label: "1 / 12" },
  { value: "page-n-of-total", label: "Page 1 of 12" },
];

export function formatPageNumber(
  format: NumberFormat,
  n: number,
  total: number,
): string {
  switch (format) {
    case "page-n":
      return `Page ${n}`;
    case "n-of-total":
      return `${n} / ${total}`;
    case "page-n-of-total":
      return `Page ${n} of ${total}`;
    default:
      return `${n}`;
  }
}
