import { Button, Segmented, Select } from "@unmetered/ui";
import { useId, useState } from "react";
import { describeSaving, formatBytes, plural } from "../../core/format";
import { outputName } from "../../core/naming";
import { PRESETS, type PresetId } from "../../pdf/compress";
import { PdfError } from "../../pdf/errors";
import { canvasToBytes, renderPage } from "../../pdfjs";
import { runJob } from "../../worker/client";
import {
  DocPicker,
  Field,
  Note,
  Panel,
  ToolLayout,
  PageThumb,
} from "../components";
import type { OpenDoc } from "../docs";
import { MIME } from "../lib/download";
import { SingleDoc, useOutput } from "./common";

export function CompressTool() {
  return (
    <SingleDoc verb="compress" editable={false}>
      {(doc) => <Compress key={`${doc.id}:${doc.version}`} doc={doc} />}
    </SingleDoc>
  );
}

const PRESET_LABELS: Record<PresetId, { title: string; hint: string }> = {
  strong: { title: "Smallest", hint: "Images up to 1200 px, lower quality" },
  balanced: { title: "Balanced", hint: "Images up to 1800 px, good quality" },
  light: { title: "Light", hint: "Images up to 2600 px, high quality" },
};

function Compress({ doc }: { doc: OpenDoc }) {
  const [mode, setMode] = useState<"images" | "raster">(
    doc.encrypted ? "raster" : "images",
  );
  const [preset, setPreset] = useState<PresetId>("balanced");
  const [dpi, setDpi] = useState(110);
  const [quality, setQuality] = useState(70);
  const [summary, setSummary] = useState<{
    text: string;
    smaller: boolean;
    detail?: string;
  } | null>(null);
  const { job, setOutput, footer } = useOutput();
  const ids = { dpi: useId(), quality: useId() };

  const reset = () => {
    setOutput(null);
    setSummary(null);
  };

  const run = async () => {
    reset();
    const result = await job.run(
      "Compressing",
      async ({ signal, progress }) => {
        if (mode === "images") {
          const { bytes, stats } = await runJob(
            "compress",
            { bytes: doc.bytes, preset: PRESETS[preset] },
            { signal, onProgress: progress },
          );
          return {
            bytes,
            detail:
              stats.images === 0
                ? "No embedded images were found."
                : `${stats.recompressed} of ${plural(stats.images, "image")} made smaller`,
          };
        }
        if (!doc.proxy) throw new PdfError("internal");
        const pages = [];
        for (let i = 0; i < doc.pageCount; i++) {
          if (signal.aborted) throw new PdfError("cancelled");
          progress({
            done: i,
            total: doc.pageCount,
            label: `Rendering page ${i + 1} of ${doc.pageCount}`,
          });
          const page = await doc.proxy.getPage(i + 1);
          const view = page.getViewport({ scale: 1 });
          const rendered = await renderPage(page, dpi, signal);
          const jpeg = await canvasToBytes(
            rendered.canvas,
            "image/jpeg",
            quality / 100,
          );
          rendered.canvas.width = rendered.canvas.height = 0;
          page.cleanup();
          pages.push({ jpeg, width: view.width, height: view.height });
        }
        const bytes = await runJob(
          "rasters",
          { pages },
          { signal, onProgress: progress },
        );
        return {
          bytes,
          detail: `${plural(pages.length, "page")} as images at ${dpi} DPI`,
        };
      },
    );
    if (!result) return;
    const saving = describeSaving(doc.bytes.length, result.bytes.length);
    setSummary({
      text: saving.text,
      smaller: saving.smaller,
      detail: result.detail,
    });
    if (saving.smaller)
      setOutput({
        name: outputName(doc.name, "compressed", "pdf"),
        bytes: result.bytes,
        type: MIME.pdf,
        detail: `${saving.percent > 0 ? `${saving.percent}% smaller` : "slightly smaller"}`,
      });
  };

  const main = (
    <div className="mx-auto flex max-w-[560px] flex-col items-center gap-4 py-4 text-center">
      <PageThumb doc={doc} index={0} width={180} />
      <div>
        <p className="text-[13.5px] font-semibold text-fg">{doc.name}</p>
        <p className="text-[12.5px] text-muted">
          {formatBytes(doc.bytes.length)} · {plural(doc.pageCount, "page")}
        </p>
      </div>
      {summary && (
        <div
          role="status"
          data-testid="compress-summary"
          className="w-full rounded-xl border border-line bg-surface px-4 py-3 text-left"
        >
          <p className="text-[13px] font-semibold text-fg">{summary.text}</p>
          {summary.detail && (
            <p className="mt-0.5 text-[12.5px] text-muted">{summary.detail}</p>
          )}
          {!summary.smaller && (
            <p className="mt-2 text-[12.5px] text-muted">
              This file could not be made smaller with these settings. It may
              already be well compressed or contain mostly text. Keep your
              original, or try
              {mode === "images"
                ? " a stronger level or Rasterize."
                : " a lower resolution or quality."}
            </p>
          )}
        </div>
      )}
    </div>
  );

  const panel = (
    <Panel
      title="Compress PDF"
      description="Sizes are measured, not estimated."
      footer={
        <>
          {footer()}
          {!job.running && (
            <Button variant="primary" onClick={() => void run()}>
              Compress
            </Button>
          )}
        </>
      }
    >
      <DocPicker />
      <Field label="Method">
        <Segmented
          label="Compression method"
          value={mode}
          onValueChange={(v) => {
            setMode(v);
            reset();
          }}
          options={[
            { value: "images", label: "Optimize images" },
            { value: "raster", label: "Rasterize pages" },
          ]}
          className="w-full [&>*]:flex-1"
        />
      </Field>
      {mode === "images" ? (
        doc.encrypted ? (
          <Note>
            This file is encrypted, so its images cannot be rewritten. Rasterize
            pages instead.
          </Note>
        ) : (
          <fieldset className="space-y-1.5">
            <legend className="mb-1.5 text-[12.5px] font-medium text-fg">
              Level
            </legend>
            {(Object.keys(PRESETS) as PresetId[]).map((id) => (
              <label
                key={id}
                className="flex cursor-default items-start gap-2.5 rounded-lg border border-line bg-surface px-3 py-2 has-[:checked]:border-[var(--accent)] has-[:checked]:bg-accent-soft"
              >
                <input
                  type="radio"
                  name="preset"
                  value={id}
                  checked={preset === id}
                  onChange={() => {
                    setPreset(id);
                    reset();
                  }}
                  className="mt-0.5 accent-[var(--ring)]"
                />
                <span>
                  <span className="block text-[13px] font-medium text-fg">
                    {PRESET_LABELS[id].title}
                  </span>
                  <span className="block text-[12px] text-muted">
                    {PRESET_LABELS[id].hint}
                  </span>
                </span>
              </label>
            ))}
            <p className="pt-1 text-[12px] text-muted">
              Text, vector graphics and fonts are kept as they are. Only photos
              and scans that can be decoded exactly are re-encoded, and only
              when the result is smaller.
            </p>
          </fieldset>
        )
      ) : (
        <>
          <Field label="Resolution" htmlFor={ids.dpi}>
            <Select
              id={ids.dpi}
              value={dpi}
              onChange={(e) => {
                setDpi(Number(e.target.value));
                reset();
              }}
            >
              <option value={72}>72 DPI (smallest)</option>
              <option value={110}>110 DPI (screen)</option>
              <option value={150}>150 DPI (readable print)</option>
              <option value={200}>200 DPI</option>
            </Select>
          </Field>
          <Field label={`JPG quality: ${quality}%`} htmlFor={ids.quality}>
            <input
              id={ids.quality}
              type="range"
              min={30}
              max={95}
              step={5}
              value={quality}
              onChange={(e) => {
                setQuality(Number(e.target.value));
                reset();
              }}
              className="w-full"
            />
          </Field>
          <Note>
            Rasterizing turns every page into a picture. Text can no longer be
            selected or searched, and links and form fields are removed. Best
            for scans.
          </Note>
        </>
      )}
    </Panel>
  );
  return <ToolLayout main={main} panel={panel} />;
}
