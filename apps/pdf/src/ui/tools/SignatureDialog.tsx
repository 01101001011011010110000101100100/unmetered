import {
  Button,
  DialogContent,
  Dialog,
  DialogBody,
  DialogFooter,
  Input,
  Segmented,
  Select,
} from "@unmetered/ui";
import { Eraser } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { canvasToBytes } from "../../pdfjs";
import { FileButton, IMAGE_ACCEPT, ErrorNote } from "../components";
import { normalizeImage } from "../lib/images";

export interface SignatureImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

const SCRIPTS = [
  {
    label: "Script",
    family: '"Segoe Script", "Brush Script MT", "Lucida Handwriting", cursive',
  },
  {
    label: "Handwriting",
    family: '"Lucida Handwriting", "Segoe Print", "Bradley Hand", cursive',
  },
  { label: "Classic", family: '"Brush Script MT", "Snell Roundhand", cursive' },
  { label: "Plain", family: 'Georgia, "Times New Roman", serif' },
];
const INKS = [
  { label: "Black", value: "#111827" },
  { label: "Blue", value: "#1d4ed8" },
];

/** Crops a transparent canvas to its ink, with a little padding. */
async function trimmed(
  canvas: HTMLCanvasElement,
): Promise<SignatureImage | null> {
  const context = canvas.getContext("2d");
  if (!context) return null;
  const { width, height } = canvas;
  const data = context.getImageData(0, 0, width, height).data;
  let minX = width,
    minY = height,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
  if (maxX < 0) return null;
  const pad = 6;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad);
  maxY = Math.min(height - 1, maxY + pad);
  const out = document.createElement("canvas");
  out.width = maxX - minX + 1;
  out.height = maxY - minY + 1;
  out
    .getContext("2d")
    ?.drawImage(
      canvas,
      minX,
      minY,
      out.width,
      out.height,
      0,
      0,
      out.width,
      out.height,
    );
  return {
    bytes: await canvasToBytes(out, "image/png"),
    width: out.width,
    height: out.height,
  };
}

function DrawPad({
  ink,
  onChange,
}: {
  ink: string;
  onChange: (canvas: HTMLCanvasElement | null) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  };
  const clear = () => {
    const c = canvas.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    setEmpty(true);
    onChange(null);
  };
  return (
    <div className="space-y-2">
      <canvas
        ref={canvas}
        width={1000}
        height={340}
        aria-label="Signature drawing area. Draw with a mouse, pen or finger."
        role="img"
        className="h-[170px] w-full touch-none rounded-lg border border-line-strong bg-white"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          last.current = point(e);
        }}
        onPointerMove={(e) => {
          if (!last.current) return;
          const context = e.currentTarget.getContext("2d");
          if (!context) return;
          const p = point(e);
          context.strokeStyle = ink;
          context.lineWidth = 5;
          context.lineCap = "round";
          context.lineJoin = "round";
          context.beginPath();
          context.moveTo(last.current.x, last.current.y);
          context.lineTo(p.x, p.y);
          context.stroke();
          last.current = p;
          if (empty) setEmpty(false);
        }}
        onPointerUp={() => {
          last.current = null;
          onChange(canvas.current);
        }}
      />
      <div className="flex items-center justify-between text-[12px] text-muted">
        <span>
          {empty ? "Sign above" : "Looks good? Choose Use signature."}
        </span>
        <Button size="xs" variant="ghost" onClick={clear}>
          <Eraser aria-hidden="true" />
          Clear
        </Button>
      </div>
    </div>
  );
}

export function SignatureDialog({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (image: SignatureImage) => void;
}) {
  const [mode, setMode] = useState<"draw" | "type" | "upload">("draw");
  const [ink, setInk] = useState(INKS[0].value);
  const [drawn, setDrawn] = useState<HTMLCanvasElement | null>(null);
  const [name, setName] = useState("");
  const [script, setScript] = useState(0);
  const [upload, setUpload] = useState<SignatureImage | null>(null);
  const [uploadUrl, setUploadUrl] = useState<string | null>(null);
  useEffect(
    () => () => void (uploadUrl && URL.revokeObjectURL(uploadUrl)),
    [uploadUrl],
  );
  const [error, setError] = useState<string | null>(null);
  const ids = { name: useId(), script: useId(), ink: useId() };
  useEffect(() => {
    if (!open) {
      setDrawn(null);
      setUpload(null);
      setError(null);
    }
  }, [open]);

  const typed = async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1400;
    canvas.height = 300;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.fillStyle = ink;
    context.font = `110px ${SCRIPTS[script].family}`;
    context.textBaseline = "middle";
    context.fillText(name.trim(), 20, 150, 1360);
    return trimmed(canvas);
  };

  const finish = async () => {
    setError(null);
    const image =
      mode === "draw"
        ? drawn
          ? await trimmed(drawn)
          : null
        : mode === "type"
          ? name.trim()
            ? await typed()
            : null
          : upload;
    if (!image) {
      setError(
        mode === "draw"
          ? "Draw your signature first."
          : mode === "type"
            ? "Type your name first."
            : "Choose an image first.",
      );
      return;
    }
    onDone(image);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Add a signature"
        description="Created on this device; nothing is uploaded or saved."
        className="w-[min(560px,calc(100vw-32px))]"
      >
        <DialogBody className="space-y-3">
          <Segmented
            label="Signature type"
            value={mode}
            onValueChange={setMode}
            options={[
              { value: "draw", label: "Draw" },
              { value: "type", label: "Type" },
              { value: "upload", label: "Upload" },
            ]}
            className="w-full [&>*]:flex-1"
          />
          {mode !== "upload" && (
            <div className="flex items-center gap-2 text-[12.5px]">
              <span id={ids.ink} className="text-muted">
                Ink
              </span>
              {INKS.map((i) => (
                <button
                  key={i.value}
                  type="button"
                  aria-label={`${i.label} ink`}
                  aria-pressed={ink === i.value}
                  onClick={() => setInk(i.value)}
                  className="size-6 rounded-full border-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] aria-pressed:border-[var(--ring)]"
                  style={{
                    background: i.value,
                    borderColor: ink === i.value ? undefined : "transparent",
                  }}
                />
              ))}
            </div>
          )}
          {mode === "draw" && <DrawPad ink={ink} onChange={setDrawn} />}
          {mode === "type" && (
            <div className="space-y-2">
              <label
                htmlFor={ids.name}
                className="block text-[12.5px] font-medium"
              >
                Your name
              </label>
              <Input
                id={ids.name}
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
                autoFocus
              />
              <label
                htmlFor={ids.script}
                className="block text-[12.5px] font-medium"
              >
                Style
              </label>
              <Select
                id={ids.script}
                value={script}
                onChange={(e) => setScript(Number(e.target.value))}
              >
                {SCRIPTS.map((s, i) => (
                  <option key={s.label} value={i}>
                    {s.label}
                  </option>
                ))}
              </Select>
              <div
                className="grid h-[110px] place-items-center overflow-hidden rounded-lg border border-line-strong bg-white px-4 text-[44px]"
                style={{ fontFamily: SCRIPTS[script].family, color: ink }}
              >
                {name || (
                  <span className="text-[13px] text-neutral-500">Preview</span>
                )}
              </div>
            </div>
          )}
          {mode === "upload" && (
            <div className="space-y-2">
              <FileButton
                accept={IMAGE_ACCEPT}
                multiple={false}
                onFiles={async ([file]) => {
                  try {
                    const image = await normalizeImage(
                      new Uint8Array(await file.arrayBuffer()),
                    );
                    setUpload({
                      bytes: image.bytes,
                      width: image.width,
                      height: image.height,
                    });
                    setUploadUrl(
                      URL.createObjectURL(new Blob([image.bytes as BlobPart])),
                    );
                    setError(null);
                  } catch {
                    setError("That image could not be read.");
                  }
                }}
              >
                Choose image
              </FileButton>
              <p className="text-[12px] text-muted">
                A PNG with a transparent background looks best.
              </p>
              {upload && (
                <div className="grid h-[110px] place-items-center rounded-lg border border-line bg-white">
                  <img
                    alt="Uploaded signature"
                    className="max-h-[100px] max-w-full"
                    src={uploadUrl ?? undefined}
                  />
                </div>
              )}
            </div>
          )}
          {error && <ErrorNote>{error}</ErrorNote>}
        </DialogBody>
        <DialogFooter>
          <Button size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" onClick={() => void finish()}>
            Use signature
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
