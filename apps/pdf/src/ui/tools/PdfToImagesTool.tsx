import { Button, Input, Segmented, Select } from "@unmetered/ui";
import { useId, useMemo, useState } from "react";
import { plural } from "../../core/format";
import { LIMITS } from "../../core/limits";
import { baseName, pageImageName } from "../../core/naming";
import { parsePageRanges, rangesToPageSet } from "../../core/ranges";
import { createZip } from "../../core/zip";
import { PdfError } from "../../pdf/errors";
import { canvasToBytes, renderPage } from "../../pdfjs";
import { loadPrefs, savePrefs } from "../../storage/prefs";
import {
  DocPicker,
  ErrorNote,
  Field,
  Note,
  PageThumb,
  Panel,
  ToolLayout,
} from "../components";
import type { OpenDoc } from "../docs";
import { MIME } from "../lib/download";
import { SingleDoc, useOutput } from "./common";

export function PdfToImagesTool() {
  return (
    <SingleDoc verb="convert to images" editable={false}>
      {(doc) => <ToImages key={`${doc.id}:${doc.version}`} doc={doc} />}
    </SingleDoc>
  );
}

const DPIS = [72, 96, 150, 200, 300, 600];

function ToImages({ doc }: { doc: OpenDoc }) {
  const prefs = loadPrefs();
  const [format, setFormat] = useState<"png" | "jpg">(prefs.imageFormat);
  const [dpi, setDpi] = useState(prefs.imageDpi);
  const [quality, setQuality] = useState(85);
  const [pages, setPages] = useState("all");
  const { job, setOutput, footer } = useOutput();
  const [clamped, setClamped] = useState(0);
  const ids = { dpi: useId(), quality: useId(), pages: useId() };

  const plan = useMemo(
    () => parsePageRanges(pages, doc.pageCount),
    [pages, doc.pageCount],
  );
  const selected = plan.ok ? rangesToPageSet(plan.ranges) : [];

  const run = async () => {
    if (!plan.ok || !doc.proxy) return;
    savePrefs({ ...loadPrefs(), imageFormat: format, imageDpi: dpi });
    const proxy = doc.proxy;
    let reduced = 0;
    const files = await job.run(
      "Rendering pages",
      async ({ signal, progress }) => {
        const out: { name: string; data: Uint8Array }[] = [];
        for (let i = 0; i < selected.length; i++) {
          if (signal.aborted) throw new PdfError("cancelled");
          progress({
            done: i,
            total: selected.length,
            label: `Page ${selected[i] + 1} (${i + 1} of ${selected.length})`,
          });
          const page = await proxy.getPage(selected[i] + 1);
          const rendered = await renderPage(page, dpi, signal);
          if (rendered.clamped) reduced++;
          const data = await canvasToBytes(
            rendered.canvas,
            format === "png" ? "image/png" : "image/jpeg",
            format === "jpg" ? quality / 100 : undefined,
          );
          rendered.canvas.width = rendered.canvas.height = 0;
          page.cleanup();
          out.push({
            name: pageImageName(
              doc.name,
              selected[i] + 1,
              doc.pageCount,
              format,
            ),
            data,
          });
        }
        return out;
      },
    );
    if (!files) return;
    setClamped(reduced);
    if (files.length === 1)
      setOutput({
        name: files[0].name,
        bytes: files[0].data,
        type: format === "png" ? MIME.png : MIME.jpg,
        detail: `${dpi} DPI`,
      });
    else
      setOutput({
        name: `${baseName(doc.name)}-images.zip`,
        bytes: createZip(files),
        type: MIME.zip,
        detail: `ZIP with ${plural(files.length, "image")} at ${dpi} DPI`,
      });
  };

  const main = (
    <div className="space-y-3">
      <p className="text-[12.5px] text-muted">
        {plan.ok
          ? `${plural(selected.length, "page")} will be saved as ${format.toUpperCase()}.`
          : "Fix the page list to continue."}
      </p>
      <ol
        className="grid gap-3"
        style={{ gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))" }}
      >
        {selected.slice(0, 120).map((index) => (
          <li
            key={index}
            className="flex flex-col items-center gap-1 rounded-lg border border-line bg-surface p-2"
          >
            <PageThumb doc={doc} index={index} width={110} />
            <span className="text-[11.5px] text-muted">Page {index + 1}</span>
          </li>
        ))}
      </ol>
      {selected.length > 120 && (
        <p className="text-[12px] text-muted">
          …and {selected.length - 120} more.
        </p>
      )}
    </div>
  );

  const panel = (
    <Panel
      title="PDF to images"
      description={`${doc.name} · ${plural(doc.pageCount, "page")}`}
      footer={
        <>
          {footer()}
          {clamped > 0 && !job.running && (
            <Note>
              {plural(clamped, "page")} were rendered below {dpi} DPI to stay
              under the browser's {Math.round(LIMITS.maxRenderPixels / 1e6)}
              -megapixel image limit.
            </Note>
          )}
          {!job.running && (
            <Button
              variant="primary"
              disabled={!plan.ok || selected.length === 0}
              onClick={() => void run()}
            >
              Convert {plan.ok ? plural(selected.length, "page") : ""}
            </Button>
          )}
        </>
      }
    >
      <DocPicker />
      <Field label="Format">
        <Segmented
          label="Image format"
          value={format}
          onValueChange={(v) => {
            setFormat(v);
            setOutput(null);
          }}
          options={[
            { value: "png", label: "PNG (sharp)" },
            { value: "jpg", label: "JPG (smaller)" },
          ]}
          className="w-full [&>*]:flex-1"
        />
      </Field>
      <Field
        label="Resolution"
        htmlFor={ids.dpi}
        hint="150 DPI suits screens, 300 DPI suits printing."
      >
        <Select
          id={ids.dpi}
          value={dpi}
          onChange={(e) => {
            setDpi(Number(e.target.value));
            setOutput(null);
          }}
        >
          {DPIS.map((d) => (
            <option key={d} value={d}>
              {d} DPI
            </option>
          ))}
        </Select>
      </Field>
      {format === "jpg" && (
        <Field label={`JPG quality: ${quality}%`} htmlFor={ids.quality}>
          <input
            id={ids.quality}
            type="range"
            min={40}
            max={100}
            step={5}
            value={quality}
            onChange={(e) => {
              setQuality(Number(e.target.value));
              setOutput(null);
            }}
            className="w-full"
          />
        </Field>
      )}
      <Field
        label="Pages"
        htmlFor={ids.pages}
        hint="all, or ranges such as 1-3, 7"
      >
        <Input
          id={ids.pages}
          value={pages}
          onChange={(e) => {
            setPages(e.target.value);
            setOutput(null);
          }}
        />
      </Field>
      {!plan.ok && <ErrorNote>{plan.error}</ErrorNote>}
    </Panel>
  );
  return <ToolLayout main={main} panel={panel} />;
}
