import { Button, cn, Input, Segmented } from "@unmetered/ui";
import {
  Archive,
  Copy,
  Download,
  FileType2,
  Grid2x2,
  ImageOff,
  Images,
  List,
  Search,
} from "lucide-react";
import { useMemo, useState } from "react";
import { formatBytes } from "../../core/format";
import type { Asset, AssetKind } from "../../page/scan";
import { svgDataUrl } from "../../page/svg";
import { useController, useInspector } from "../context";
import { Chip, Empty, IconButton, LocateButton } from "../parts";
import { ScanGate } from "./OverviewTab";

const KIND_LABEL: Record<AssetKind, string> = {
  image: "Images",
  svg: "SVG",
  background: "Backgrounds",
  icon: "Icons",
  video: "Posters",
  meta: "Social",
  font: "Fonts",
};
const KIND_ORDER: AssetKind[] = [
  "image",
  "svg",
  "background",
  "icon",
  "font",
  "meta",
  "video",
];

type View = "grid" | "list";

export function AssetsTab() {
  return (
    <ScanGate>
      <AssetsContent />
    </ScanGate>
  );
}

function AssetsContent() {
  const controller = useController();
  const report = useInspector((s) => s.scan.report)!;
  const job = useInspector((s) => s.job);
  const [kind, setKind] = useState<AssetKind | "all">("all");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>("grid");
  const [sizes, setSizes] = useState<Record<string, [number, number]>>({});

  const counts = useMemo(() => {
    const result: Partial<Record<AssetKind, number>> = {};
    for (const a of report.assets) result[a.kind] = (result[a.kind] ?? 0) + 1;
    return result;
  }, [report]);

  const assets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return report.assets.filter(
      (a) =>
        (kind === "all" || a.kind === kind) &&
        (!q ||
          a.name.toLowerCase().includes(q) ||
          (a.url ?? "").toLowerCase().includes(q) ||
          (a.alt ?? "").toLowerCase().includes(q)),
    );
  }, [report, kind, query]);

  if (report.assets.length === 0)
    return (
      <Empty icon={<Images />} title="No assets found">
        No images, SVGs, backgrounds, icons or web fonts were found on this
        page.
      </Empty>
    );

  const measured = (asset: Asset) =>
    sizes[asset.key] ??
    (asset.width && asset.height ? [asset.width, asset.height] : undefined);

  return (
    <div>
      <div className="sticky top-0 z-10 border-b border-line bg-panel px-4 py-2.5">
        <div className="mb-2 flex flex-wrap gap-1">
          <Chip
            active={kind === "all"}
            onClick={() => setKind("all")}
            count={report.assets.length}
          >
            All
          </Chip>
          {KIND_ORDER.filter((k) => counts[k]).map((k) => (
            <Chip
              key={k}
              active={kind === k}
              onClick={() => setKind(k)}
              count={counts[k]}
            >
              {KIND_LABEL[k]}
            </Chip>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-subtle"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by name or URL"
              aria-label="Filter assets"
              className="h-7 pl-7 text-[12px]"
            />
          </div>
          <Segmented<View>
            size="sm"
            label="View"
            value={view}
            onValueChange={setView}
            options={[
              {
                value: "grid",
                label: <Grid2x2 aria-label="Grid" />,
                title: "Grid",
              },
              {
                value: "list",
                label: <List aria-label="List" />,
                title: "List",
              },
            ]}
          />
        </div>
        <div className="mt-2 flex items-center gap-1.5">
          <span className="text-[11.5px] text-muted tabular">
            {assets.length} shown
          </span>
          <Button
            size="xs"
            variant="secondary"
            className="ml-auto"
            disabled={!!job || assets.length === 0}
            onClick={() => controller.zipAssets(assets)}
          >
            <Archive aria-hidden="true" /> ZIP
          </Button>
          <Button
            size="xs"
            variant="primary"
            disabled={!!job || assets.length === 0}
            onClick={() => controller.downloadAll(assets)}
          >
            <Download aria-hidden="true" /> Download all
          </Button>
        </div>
      </div>

      {assets.length === 0 ? (
        <p className="px-4 py-6 text-center text-[12.5px] text-muted">
          No assets match this filter.
        </p>
      ) : view === "grid" ? (
        <ul className="grid grid-cols-3 gap-2 px-4 py-3 @[560px]:grid-cols-4 @[720px]:grid-cols-5">
          {assets.map((asset) => (
            <li
              key={asset.key}
              className="group relative overflow-hidden rounded-lg border border-line bg-surface"
            >
              <Thumb
                asset={asset}
                className="aspect-square"
                onSize={(w, h) =>
                  setSizes((s) =>
                    s[asset.key] ? s : { ...s, [asset.key]: [w, h] },
                  )
                }
              />
              <div className="px-1.5 py-1">
                <p
                  className="truncate text-[11px] text-fg"
                  title={asset.url ?? asset.name}
                >
                  {asset.name}
                </p>
                <p className="truncate text-[10.5px] text-subtle tabular">
                  {[
                    asset.format,
                    measured(asset)?.join("×"),
                    formatBytes(asset.bytes ?? 0),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <AssetActions
                asset={asset}
                className="absolute top-1 right-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
              />
            </li>
          ))}
        </ul>
      ) : (
        <ul className="flex flex-col px-2 py-2">
          {assets.map((asset) => (
            <li
              key={asset.key}
              className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-hover"
            >
              <Thumb
                asset={asset}
                className="size-10 shrink-0 rounded-md border border-line"
                onSize={(w, h) =>
                  setSizes((s) =>
                    s[asset.key] ? s : { ...s, [asset.key]: [w, h] },
                  )
                }
              />
              <div className="min-w-0 flex-1">
                <p
                  className="truncate text-[12px] text-fg"
                  title={asset.url ?? asset.name}
                >
                  {asset.name}
                </p>
                <p className="truncate text-[11px] text-subtle tabular">
                  {[
                    KIND_LABEL[asset.kind],
                    asset.format,
                    measured(asset)?.join(" × "),
                    formatBytes(asset.bytes ?? 0),
                    asset.count > 1 ? `${asset.count} uses` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <AssetActions asset={asset} />
            </li>
          ))}
        </ul>
      )}
      <p className="px-4 pb-4 text-[11px] text-subtle">
        Downloads go to your Downloads folder under “Unmetered Inspect”. ZIP
        includes only files this site allows the page to read; use Download all
        for the rest.
      </p>
    </div>
  );
}

function Thumb({
  asset,
  className,
  onSize,
}: {
  asset: Asset;
  className?: string;
  onSize: (w: number, h: number) => void;
}) {
  const [failed, setFailed] = useState(false);
  if (asset.kind === "font")
    return (
      <div
        className={cn(
          "grid place-items-center bg-elevated text-muted",
          className,
        )}
      >
        <FileType2 className="size-5" aria-hidden="true" />
      </div>
    );
  const src = asset.svg ? svgDataUrl(asset.svg) : asset.url;
  return (
    <div
      className={cn(
        "checker grid place-items-center overflow-hidden",
        className,
      )}
    >
      {failed || !src ? (
        <ImageOff
          className="size-5 text-subtle"
          aria-label="Preview unavailable"
        />
      ) : (
        <img
          src={src}
          alt={asset.alt ?? ""}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="max-h-full max-w-full object-contain p-1"
          onLoad={(e) =>
            onSize(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
          }
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

function AssetActions({
  asset,
  className,
}: {
  asset: Asset;
  className?: string;
}) {
  const controller = useController();
  return (
    <div
      className={cn(
        "flex items-center rounded-md bg-surface/95 shadow-xs",
        className,
      )}
    >
      {asset.ids.length > 0 && (
        <LocateButton ids={asset.ids} title={asset.name} />
      )}
      <IconButton
        label={asset.svg ? "Copy SVG markup" : "Copy URL"}
        onClick={() =>
          controller.copy(
            asset.svg ?? asset.url ?? "",
            asset.svg ? "Copied SVG markup" : "Copied URL",
          )
        }
      >
        <Copy aria-hidden="true" />
      </IconButton>
      <IconButton
        label={`Download ${asset.name}`}
        onClick={() => controller.downloadAsset(asset)}
      >
        <Download aria-hidden="true" />
      </IconButton>
    </div>
  );
}
