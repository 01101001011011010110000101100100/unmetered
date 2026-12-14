import { ProductMark } from "@unmetered/ui";

/** Inspect product mark (vector copy of the toolbar icon). */
export function InspectLogo(props: { size?: number; className?: string }) {
  return <ProductMark product="inspect" {...props} />;
}
