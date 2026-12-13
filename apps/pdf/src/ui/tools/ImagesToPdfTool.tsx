import { Button, cn, Input, Select } from "@unmetered/ui";
import { ArrowLeft, ArrowRight, ImagePlus, X } from "lucide-react";
import { useId, useState } from "react";
import { plural } from "../../core/format";
import {
  MARGINS,
  PAGE_SIZES,
  type MarginId,
  type Orientation,
  type PageSizeId,
} from "../../core/geometry";
import { baseName, sanitizeFileName } from "../../core/naming";
import { PdfError } from "../../pdf/errors";
import { runJob } from "../../worker/client";
import {
  DropZone,
  Field,
  FileButton,
  IMAGE_ACCEPT,
  Panel,
  ToolLayout,
} from "../components";
import { useDocs } from "../docs";
import { MIME } from "../lib/download";
import { normalizeImage } from "../lib/images";
import { useOpen, useOutput } from "./common";

export function ImagesToPdfTool() {
  const { images, setImages, removeImage } = useDocs();
  const open = useOpen();
  const { job, setOutput, footer } = useOutput();
  const [size, setSize] = useState<PageSizeId>("a4");
  const [orientation, setOrientation] = useState<Orientation>("auto");
  const [margin, setMargin] = useState<MarginId>("small");
  const [name, setName] = useState("");
  const ids = {
    size: useId(),
    orientation: useId(),
    margin: useId(),
    name: useId(),
  };

  const move = (index: number, dir: -1 | 1) => {
    setImages((current) => {
      const next = [...current];
      const to = index + dir;
      if (to < 0 || to >= next.length) return current;
      [next[index], next[to]] = [next[to], next[index]];
      return next;
    });
    setOutput(null);
  };

  const run = async () => {
    const bytes = await job.run(
      "Preparing images",
      async ({ signal, progress }) => {
        const prepared = [];
        for (let i = 0; i < images.length; i++) {
          if (signal.aborted) throw new PdfError("cancelled");
          progress({
            done: i,
            total: images.length,
            label: `Reading image ${i + 1} of ${images.length}`,
          });
          try {
            prepared.push({
              bytes: (await normalizeImage(images[i].bytes)).bytes,
            });
          } catch {
            throw new PdfError(
              "unsupported-image",
              `${images[i].name} could not be read as an image.`,
            );
          }
        }
        return runJob(
          "images",
          {
            images: prepared,
            layout: { size, orientation, margin: MARGINS[margin] },
          },
          { signal, onProgress: progress },
        );
      },
    );
    if (bytes)
      setOutput({
        name: `${sanitizeFileName(name.replace(/\.pdf$/i, "")) || (images.length === 1 ? baseName(images[0].name) : "images")}.pdf`,
        bytes,
        type: MIME.pdf,
        detail: plural(images.length, "page"),
      });
  };

  const main =
    images.length === 0 ? (
      <div className="mx-auto w-full max-w-[720px]">
        <DropZone
          title="Drop images to turn into a PDF"
          hint="JPG, PNG, WebP, GIF or BMP. Each image becomes a page."
          accept={IMAGE_ACCEPT}
          onFiles={open}
        />
      </div>
    ) : (
      <ol
        className="grid gap-3"
        style={{ gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}
        aria-label="Images in page order"
      >
        {images.map((image, i) => (
          <li
            key={image.id}
            className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface p-2"
          >
            <div className="grid h-[150px] place-items-center overflow-hidden rounded bg-elevated">
              <img
                src={image.url}
                alt={image.name}
                className="size-full object-contain"
              />
            </div>
            <div className="flex items-center gap-1">
              <span className="tabular text-[12px] font-medium">{i + 1}</span>
              <span
                className="min-w-0 flex-1 truncate text-[11.5px] text-muted"
                title={image.name}
              >
                {image.name}
              </span>
            </div>
            <div className="flex justify-between">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Move ${image.name} earlier`}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <ArrowLeft aria-hidden="true" />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Remove ${image.name}`}
                onClick={() => {
                  removeImage(image.id);
                  setOutput(null);
                }}
              >
                <X aria-hidden="true" />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Move ${image.name} later`}
                disabled={i === images.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowRight aria-hidden="true" />
              </Button>
            </div>
          </li>
        ))}
      </ol>
    );

  const panel = (
    <Panel
      title="Images to PDF"
      description={
        images.length
          ? `${plural(images.length, "image")}, one per page`
          : "Add images to begin."
      }
      footer={
        <>
          {footer()}
          {!job.running && (
            <Button
              variant="primary"
              disabled={images.length === 0}
              onClick={() => void run()}
            >
              Create PDF
            </Button>
          )}
        </>
      }
    >
      <FileButton accept={IMAGE_ACCEPT} onFiles={open} className="w-full">
        <ImagePlus aria-hidden="true" />
        Add images
      </FileButton>
      <Field label="Page size" htmlFor={ids.size}>
        <Select
          id={ids.size}
          value={size}
          onChange={(e) => {
            setSize(e.target.value as PageSizeId);
            setOutput(null);
          }}
        >
          {Object.entries(PAGE_SIZES).map(([id, s]) => (
            <option key={id} value={id}>
              {s.label}
            </option>
          ))}
          <option value="fit">Same as image</option>
        </Select>
      </Field>
      <div className={cn(size === "fit" && "opacity-50")}>
        <Field label="Orientation" htmlFor={ids.orientation}>
          <Select
            id={ids.orientation}
            disabled={size === "fit"}
            value={orientation}
            onChange={(e) => {
              setOrientation(e.target.value as Orientation);
              setOutput(null);
            }}
          >
            <option value="auto">Match each image</option>
            <option value="portrait">Portrait</option>
            <option value="landscape">Landscape</option>
          </Select>
        </Field>
      </div>
      <Field label="Margin" htmlFor={ids.margin}>
        <Select
          id={ids.margin}
          value={margin}
          onChange={(e) => {
            setMargin(e.target.value as MarginId);
            setOutput(null);
          }}
        >
          <option value="none">None</option>
          <option value="small">Small (¼ in)</option>
          <option value="medium">Medium (½ in)</option>
          <option value="large">Large (1 in)</option>
        </Select>
      </Field>
      <Field label="File name" htmlFor={ids.name}>
        <Input
          id={ids.name}
          value={name}
          placeholder="images"
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
    </Panel>
  );
  return <ToolLayout main={main} panel={panel} />;
}
