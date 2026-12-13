import { Button, Input, Segmented, Select } from "@unmetered/ui";
import { useId, useMemo, useState } from "react";
import { tileCenters } from "../../core/geometry";
import { outputName } from "../../core/naming";
import { parsePageRanges, rangesToPageSet } from "../../core/ranges";
import { isWinAnsi } from "../../core/winansi";
import type { FontId } from "../../pdf/stamp";
import { runJob } from "../../worker/client";
import { DocPicker, ErrorNote, Field, Panel, ToolLayout } from "../components";
import type { OpenDoc } from "../docs";
import { MIME } from "../lib/download";
import { CSS_FONTS, measureText, PagePreview } from "../PagePreview";
import { SingleDoc, useOutput } from "./common";

export function WatermarkTool() {
  return (
    <SingleDoc verb="watermark">
      {(doc) => <Watermark key={`${doc.id}:${doc.version}`} doc={doc} />}
    </SingleDoc>
  );
}

function Watermark({ doc }: { doc: OpenDoc }) {
  const [text, setText] = useState("CONFIDENTIAL");
  const [size, setSize] = useState(48);
  const [color, setColor] = useState("#dc2626");
  const [opacity, setOpacity] = useState(25);
  const [angle, setAngle] = useState(45);
  const [layout, setLayout] = useState<"center" | "tile">("center");
  const [font, setFont] = useState<FontId>("helvetica-bold");
  const [pages, setPages] = useState("all");
  const { job, setOutput, footer } = useOutput();
  const ids = {
    text: useId(),
    size: useId(),
    color: useId(),
    opacity: useId(),
    angle: useId(),
    font: useId(),
    pages: useId(),
  };
  const plan = useMemo(
    () => parsePageRanges(pages, doc.pageCount),
    [pages, doc.pageCount],
  );
  const clean = text.replace(/\s+/g, " ").trim();
  const textError = !clean
    ? "Enter watermark text."
    : !isWinAnsi(clean)
      ? "Watermarks support Latin characters only (the standard PDF fonts cannot draw these characters)."
      : null;
  const change =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setOutput(null);
    };

  const run = async () => {
    if (!plan.ok || textError) return;
    const bytes = await job.run("Adding watermark", ({ signal, progress }) =>
      runJob(
        "watermark",
        {
          bytes: doc.bytes,
          options: {
            text: clean,
            size,
            color,
            opacity: opacity / 100,
            angle,
            layout,
            font,
            pages: rangesToPageSet(plan.ranges),
          },
        },
        { signal, onProgress: progress },
      ),
    );
    if (bytes)
      setOutput({
        name: outputName(doc.name, "watermarked", "pdf"),
        bytes,
        type: MIME.pdf,
      });
  };

  const previewIndex = plan.ok ? (rangesToPageSet(plan.ranges)[0] ?? 0) : 0;
  const main = (
    <div className="space-y-2">
      <p className="text-center text-[12px] text-muted">
        Preview of page {previewIndex + 1}
      </p>
      <PagePreview doc={doc} index={previewIndex} width={420}>
        {(scale, page) => {
          const width = measureText(clean, size, font);
          const centers =
            layout === "tile"
              ? tileCenters(page.width, page.height, width, size * 0.7)
              : [{ x: page.width / 2, y: page.height / 2 }];
          return centers.map((c, i) => (
            <span
              key={i}
              className="absolute whitespace-nowrap leading-none"
              style={{
                left: c.x * scale,
                top: c.y * scale,
                transform: `translate(-50%, -50%) rotate(${-angle}deg)`,
                fontSize: size * scale,
                fontFamily: CSS_FONTS[font].family,
                fontWeight: CSS_FONTS[font].weight,
                color,
                opacity: opacity / 100,
              }}
            >
              {clean}
            </span>
          ));
        }}
      </PagePreview>
    </div>
  );

  const panel = (
    <Panel
      title="Watermark"
      footer={
        <>
          {footer({ continueDocId: doc.id })}
          {!job.running && (
            <Button
              variant="primary"
              disabled={!plan.ok || !!textError}
              onClick={() => void run()}
            >
              Add watermark
            </Button>
          )}
        </>
      }
    >
      <DocPicker />
      <Field label="Text" htmlFor={ids.text}>
        <Input
          id={ids.text}
          value={text}
          maxLength={200}
          onChange={(e) => change(setText)(e.target.value)}
        />
      </Field>
      {textError && <ErrorNote>{textError}</ErrorNote>}
      <Field label="Layout">
        <Segmented
          label="Watermark layout"
          value={layout}
          onValueChange={change(setLayout)}
          options={[
            { value: "center", label: "Centered" },
            { value: "tile", label: "Tiled" },
          ]}
          className="w-full [&>*]:flex-1"
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Font" htmlFor={ids.font}>
          <Select
            id={ids.font}
            value={font}
            onChange={(e) => change(setFont)(e.target.value as FontId)}
          >
            <option value="helvetica-bold">Sans bold</option>
            <option value="helvetica">Sans</option>
            <option value="times">Serif</option>
            <option value="courier">Mono</option>
          </Select>
        </Field>
        <Field label="Size (pt)" htmlFor={ids.size}>
          <Input
            id={ids.size}
            type="number"
            min={6}
            max={200}
            value={size}
            onChange={(e) =>
              change(setSize)(
                Math.max(6, Math.min(200, Number(e.target.value) || 6)),
              )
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
        <Field label="Angle (°)" htmlFor={ids.angle}>
          <Input
            id={ids.angle}
            type="number"
            min={-180}
            max={180}
            value={angle}
            onChange={(e) =>
              change(setAngle)(
                Math.max(-180, Math.min(180, Number(e.target.value) || 0)),
              )
            }
          />
        </Field>
      </div>
      <Field label={`Opacity: ${opacity}%`} htmlFor={ids.opacity}>
        <input
          id={ids.opacity}
          type="range"
          min={5}
          max={100}
          step={5}
          value={opacity}
          onChange={(e) => change(setOpacity)(Number(e.target.value))}
          className="w-full"
        />
      </Field>
      <Field
        label="Pages"
        htmlFor={ids.pages}
        hint="all, or ranges such as 1-3, 7"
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
