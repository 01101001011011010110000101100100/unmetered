import { Button, Input, Select } from "@unmetered/ui";
import { useId, useMemo, useState } from "react";
import { cornerBox, type Corner } from "../../core/geometry";
import { outputName } from "../../core/naming";
import {
  formatPageNumber,
  NUMBER_FORMATS,
  type NumberFormat,
} from "../../core/pagenumbers";
import { parsePageRanges, rangesToPageSet } from "../../core/ranges";
import { runJob } from "../../worker/client";
import { DocPicker, ErrorNote, Field, Panel, ToolLayout } from "../components";
import type { OpenDoc } from "../docs";
import { MIME } from "../lib/download";
import { CSS_FONTS, measureText, PagePreview } from "../PagePreview";
import { SingleDoc, useOutput } from "./common";

export function PageNumbersTool() {
  return (
    <SingleDoc verb="number">
      {(doc) => <Numbers key={`${doc.id}:${doc.version}`} doc={doc} />}
    </SingleDoc>
  );
}

const POSITIONS: { value: Corner; label: string }[] = [
  { value: "bottom-center", label: "Bottom center" },
  { value: "bottom-right", label: "Bottom right" },
  { value: "bottom-left", label: "Bottom left" },
  { value: "top-center", label: "Top center" },
  { value: "top-right", label: "Top right" },
  { value: "top-left", label: "Top left" },
];

function Numbers({ doc }: { doc: OpenDoc }) {
  const [format, setFormat] = useState<NumberFormat>("page-n-of-total");
  const [position, setPosition] = useState<Corner>("bottom-center");
  const [size, setSize] = useState(10);
  const [margin, setMargin] = useState(28);
  const [start, setStart] = useState(1);
  const [color, setColor] = useState("#333333");
  const [pages, setPages] = useState("all");
  const { job, setOutput, footer } = useOutput();
  const ids = {
    format: useId(),
    position: useId(),
    size: useId(),
    margin: useId(),
    start: useId(),
    color: useId(),
    pages: useId(),
  };
  const plan = useMemo(
    () => parsePageRanges(pages, doc.pageCount),
    [pages, doc.pageCount],
  );
  const targets = plan.ok ? rangesToPageSet(plan.ranges) : [];
  const change =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setOutput(null);
    };

  const run = async () => {
    if (!plan.ok) return;
    const bytes = await job.run("Numbering pages", ({ signal, progress }) =>
      runJob(
        "pageNumbers",
        {
          bytes: doc.bytes,
          options: {
            format,
            position,
            size,
            margin,
            color,
            font: "helvetica",
            start,
            pages: targets,
          },
        },
        { signal, onProgress: progress },
      ),
    );
    if (bytes)
      setOutput({
        name: outputName(doc.name, "numbered", "pdf"),
        bytes,
        type: MIME.pdf,
      });
  };

  const previewIndex = targets[0] ?? 0;
  const label = formatPageNumber(format, start, start + targets.length - 1);
  const main = (
    <div className="space-y-2">
      <p className="text-center text-[12px] text-muted">
        Preview of page {previewIndex + 1}
      </p>
      <PagePreview doc={doc} index={previewIndex} width={420}>
        {(scale, page) => {
          const box = cornerBox(
            page.width,
            page.height,
            position,
            measureText(label, size, "helvetica"),
            size,
            margin,
          );
          return (
            <span
              className="absolute whitespace-nowrap leading-none"
              style={{
                left: box.x * scale,
                top: box.y * scale,
                fontSize: size * scale,
                fontFamily: CSS_FONTS.helvetica.family,
                color,
              }}
            >
              {label}
            </span>
          );
        }}
      </PagePreview>
    </div>
  );

  const panel = (
    <Panel
      title="Page numbers"
      footer={
        <>
          {footer({ continueDocId: doc.id })}
          {!job.running && (
            <Button
              variant="primary"
              disabled={!plan.ok}
              onClick={() => void run()}
            >
              Add page numbers
            </Button>
          )}
        </>
      }
    >
      <DocPicker />
      <Field label="Format" htmlFor={ids.format}>
        <Select
          id={ids.format}
          value={format}
          onChange={(e) => change(setFormat)(e.target.value as NumberFormat)}
        >
          {NUMBER_FORMATS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Position" htmlFor={ids.position}>
        <Select
          id={ids.position}
          value={position}
          onChange={(e) => change(setPosition)(e.target.value as Corner)}
        >
          {POSITIONS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Size (pt)" htmlFor={ids.size}>
          <Input
            id={ids.size}
            type="number"
            min={6}
            max={48}
            value={size}
            onChange={(e) =>
              change(setSize)(
                Math.max(6, Math.min(48, Number(e.target.value) || 6)),
              )
            }
          />
        </Field>
        <Field label="Margin (pt)" htmlFor={ids.margin}>
          <Input
            id={ids.margin}
            type="number"
            min={0}
            max={200}
            value={margin}
            onChange={(e) =>
              change(setMargin)(
                Math.max(0, Math.min(200, Number(e.target.value) || 0)),
              )
            }
          />
        </Field>
        <Field label="First number" htmlFor={ids.start}>
          <Input
            id={ids.start}
            type="number"
            value={start}
            onChange={(e) =>
              change(setStart)(Math.round(Number(e.target.value) || 1))
            }
          />
        </Field>
        <Field label="Color" htmlFor={ids.color}>
          <Input
            id={ids.color}
            type="color"
            value={color}
            onChange={(e) => change(setColor)(e.target.value)}
          />
        </Field>
      </div>
      <Field
        label="Pages to number"
        htmlFor={ids.pages}
        hint="all, or ranges such as 2-"
      >
        <Input
          id={ids.pages}
          value={pages}
          onChange={(e) => change(setPages)(e.target.value)}
        />
      </Field>
      {!plan.ok && <ErrorNote>{plan.error}</ErrorNote>}
    </Panel>
  );
  return <ToolLayout main={main} panel={panel} />;
}
