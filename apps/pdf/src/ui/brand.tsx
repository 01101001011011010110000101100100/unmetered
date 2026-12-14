import { ProductMark } from "@unmetered/ui";

/** PDF product mark (vector copy of the toolbar icon). */
export function PdfMark(props: { size?: number; className?: string }) {
  return <ProductMark product="pdf" {...props} />;
}
