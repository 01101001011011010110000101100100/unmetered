import { Input, Segmented, Button } from "@unmetered/ui";
import { useId, useMemo, useState } from "react";
import { plural } from "../../core/format";
import { baseName, partName } from "../../core/naming";
import {
  formatRange,
  parsePageRanges,
  rangesToIndexes,
  splitEvery,
  type PageRange,
} from "../../core/ranges";
import { createZip } from "../../core/zip";
import { runJob } from "../../worker/client";
import {
  DocPicker,
  ErrorNote,
  Field,
  PageThumb,
  Panel,
  ToolLayout,
} from "../components";
import type { OpenDoc } from "../docs";
import { MIME } from "../lib/download";
import { SingleDoc, useOutput } from "./common";

type Mode = "ranges" | "every" | "each";

export function SplitTool() {
  return (
    <SingleDoc verb="split">
      {(doc) => <Split key={`${doc.id}:${doc.version}`} doc={doc} />}
    </SingleDoc>
  );
}

function Split({ doc }: { doc: OpenDoc }) {
  const [mode, setMode] = useState<Mode>("ranges");
  const [ranges, setRanges] = useState(
    doc.pageCount > 1
      ? `1-${Math.ceil(doc.pageCount / 2)}, ${Math.ceil(doc.pageCount / 2) + 1}-${doc.pageCount}`
      : "1",
  );
  const [every, setEvery] = useState("2");
  const { job, setOutput, footer } = useOutput();
  const rangesId = useId();
  const everyId = useId();

  const plan = useMemo(():
    | { ok: true; ranges: PageRange[] }
    | { ok: false; error: string } => {
    if (mode === "each")
      return { ok: true, ranges: splitEvery(1, doc.pageCount) };
    if (mode === "every") {
      const n = Number(every);
      if (!Number.isInteger(n) || n < 1)
        return {
          ok: false,
          error: "Enter a whole number of pages, 1 or more.",
        };
      return { ok: true, ranges: splitEvery(n, doc.pageCount) };
    }
    return parsePageRanges(ranges, doc.pageCount);
  }, [mode, ranges, every, doc.pageCount]);

  const run = async () => {
    if (!plan.ok) return;
    const parts = await job.run("Splitting", ({ signal, progress }) =>
      runJob(
        "split",
        { bytes: doc.bytes, ranges: plan.ranges },
        { signal, onProgress: progress },
      ),
    );
    if (!parts) return;
    if (parts.length === 1)
      setOutput({
        name: partName(doc.name, parts[0].start, parts[0].end),
        bytes: parts[0].bytes,
        type: MIME.pdf,
        detail: "1 file",
      });
    else
      setOutput({
        name: `${baseName(doc.name)}-split.zip`,
        bytes: createZip(
          parts.map((p) => ({
            name: partName(doc.name, p.start, p.end),
            data: p.bytes,
          })),
        ),
        type: MIME.zip,
        detail: `ZIP with ${plural(parts.length, "PDF")}`,
      });
  };

  const main = (
    <div className="space-y-3">
      <p className="text-[12.5px] text-muted">
        {plan.ok
          ? `${plural(plan.ranges.length, "file")} will be created.`
          : "Fix the ranges to see the result."}
      </p>
      {plan.ok && (
        <ol
          className="grid gap-3"
          style={{
            gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
          }}
        >
          {plan.ranges.slice(0, 200).map((range, i) => {
            const pages = rangesToIndexes([range]);
            return (
              <li
                key={i}
                className="flex flex-col items-center gap-1.5 rounded-lg border border-line bg-surface p-2"
              >
                <PageThumb doc={doc} index={pages[0]} width={110} />
                <span className="text-[12px] font-medium text-fg">
                  Part {i + 1}
                </span>
                <span className="text-[11.5px] text-muted">
                  {range.start === range.end
                    ? `Page ${range.start}`
                    : `Pages ${formatRange(range)}`}{" "}
                  · {plural(pages.length, "page")}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {plan.ok && plan.ranges.length > 200 && (
        <p className="text-[12px] text-muted">
          …and {plan.ranges.length - 200} more parts.
        </p>
      )}
    </div>
  );

  const panel = (
    <Panel
      title="Split PDF"
      description={`${doc.name} · ${plural(doc.pageCount, "page")}`}
      footer={
        <>
          {footer()}
          {!job.running && (
            <Button
              variant="primary"
              disabled={!plan.ok}
              onClick={() => void run()}
            >
              Split PDF
            </Button>
          )}
        </>
      }
    >
      <DocPicker />
      <Segmented
        label="Split mode"
        value={mode}
        onValueChange={(v) => {
          setMode(v);
          setOutput(null);
        }}
        options={[
          { value: "ranges", label: "By ranges" },
          { value: "every", label: "Every N pages" },
          { value: "each", label: "Every page" },
        ]}
        className="w-full [&>*]:flex-1"
      />
      {mode === "ranges" && (
        <Field
          label="Page ranges"
          htmlFor={rangesId}
          hint="One file per range. Example: 1-3, 4, 8-. Also: odd, even, last."
        >
          <Input
            id={rangesId}
            value={ranges}
            onChange={(e) => {
              setRanges(e.target.value);
              setOutput(null);
            }}
          />
        </Field>
      )}
      {mode === "every" && (
        <Field label="Pages per file" htmlFor={everyId}>
          <Input
            id={everyId}
            type="number"
            min={1}
            max={doc.pageCount}
            value={every}
            onChange={(e) => {
              setEvery(e.target.value);
              setOutput(null);
            }}
          />
        </Field>
      )}
      {!plan.ok && <ErrorNote>{plan.error}</ErrorNote>}
    </Panel>
  );
  return <ToolLayout main={main} panel={panel} />;
}
