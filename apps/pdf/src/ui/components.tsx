import { Button, cn, EmptyState, Progress, Spinner } from "@unmetered/ui";
import {
  CircleAlert,
  Download,
  FileUp,
  Lock,
  RotateCcw,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { formatBytes } from "../core/format";
import type { OpenDoc } from "./docs";
import { useDocs } from "./docs";
import { cachedThumb, renderThumb, thumbKey } from "./lib/thumbs";

/** Hidden file input with a visible button. */
export function FileButton({
  accept,
  multiple = true,
  onFiles,
  children,
  variant = "secondary",
  size = "md",
  className,
}: {
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  children: ReactNode;
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md";
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        variant={variant}
        size={size}
        className={className}
        onClick={() => input.current?.click()}
      >
        {children}
      </Button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        data-testid="file-input"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

export const PDF_ACCEPT = "application/pdf,.pdf";
export const IMAGE_ACCEPT =
  "image/jpeg,image/png,image/webp,image/gif,image/bmp";

/** Large drop target with a picker button; also accepts keyboard activation. */
export function DropZone({
  title,
  hint,
  accept,
  onFiles,
  compact = false,
}: {
  title: string;
  hint: string;
  accept: string;
  onFiles: (files: File[]) => void;
  compact?: boolean;
}) {
  const [over, setOver] = useState(false);
  const id = useId();
  return (
    <div
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        setOver(false);
        onFiles(Array.from(event.dataTransfer.files));
      }}
      aria-labelledby={id}
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 text-center transition-colors",
        compact ? "py-6" : "py-12",
        over
          ? "border-[var(--accent)] bg-accent-soft"
          : "border-line-strong bg-surface",
      )}
    >
      <div className="grid size-11 place-items-center rounded-xl bg-elevated text-muted [&_svg]:size-5">
        <Upload aria-hidden="true" />
      </div>
      <div>
        <p id={id} className="text-[14px] font-semibold text-fg">
          {title}
        </p>
        <p className="mt-1 text-[12.5px] text-muted">{hint}</p>
      </div>
      <FileButton accept={accept} onFiles={onFiles} variant="primary">
        <FileUp aria-hidden="true" />
        Choose files
      </FileButton>
    </div>
  );
}

/** Two-column tool layout: work area + options panel (stacks when narrow). */
export function ToolLayout({
  main,
  panel,
}: {
  main: ReactNode;
  panel: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <section
        aria-label="Workspace"
        className="min-h-[320px] min-w-0 flex-1 scroll-pt-16 scroll-pb-4 overflow-auto p-4 lg:p-5"
      >
        {main}
      </section>
      <aside
        aria-label="Options"
        className="flex w-full shrink-0 flex-col border-t border-line bg-panel lg:w-[340px] lg:border-l lg:border-t-0"
      >
        {panel}
      </aside>
    </div>
  );
}

export function Panel({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <>
      <div className="border-b border-line px-4 py-3">
        <h2 className="text-[14px] font-semibold text-fg">{title}</h2>
        {description && (
          <p className="mt-0.5 text-[12.5px] text-muted">{description}</p>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {children}
      </div>
      <div className="space-y-3 border-t border-line px-4 py-3">{footer}</div>
    </>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={htmlFor}
        className="block text-[12.5px] font-medium text-fg"
      >
        {label}
      </label>
      {children}
      {hint && <p className="text-[12px] text-muted">{hint}</p>}
    </div>
  );
}

export function ErrorNote({
  children,
  onDismiss,
}: {
  children: ReactNode;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-danger-soft px-3 py-2 text-[12.5px] text-danger"
    >
      <CircleAlert className="mt-px size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
      {onDismiss && (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="grid size-5 place-items-center rounded hover:bg-hover focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg bg-elevated px-3 py-2 text-[12px] text-muted">
      {children}
    </p>
  );
}

/** Progress with a real Cancel button while a job runs. */
export function JobBar({
  label,
  progress,
  onCancel,
}: {
  label: string;
  progress?: number;
  onCancel: () => void;
}) {
  return (
    <div className="space-y-2" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-[12.5px]">
        <Spinner className="size-3.5" label="Working" />
        <span className="min-w-0 flex-1 truncate text-fg">{label}</span>
        {progress !== undefined && (
          <span className="tabular text-muted">
            {Math.round(progress * 100)}%
          </span>
        )}
      </div>
      <Progress value={progress} label={label} />
      <Button
        size="sm"
        variant="secondary"
        className="w-full"
        onClick={onCancel}
      >
        Cancel
      </Button>
    </div>
  );
}

export interface Output {
  name: string;
  bytes: Uint8Array;
  type: string;
  detail?: ReactNode;
}

/** Finished file: name, size, Download, and optionally "keep working". */
export function ResultCard({
  output,
  onDownload,
  onContinue,
  onReset,
}: {
  output: Output;
  onDownload: () => void;
  onContinue?: () => void;
  onReset?: () => void;
}) {
  return (
    <div
      className="space-y-3 rounded-lg border border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-accent-soft p-3"
      role="status"
      data-testid="result"
    >
      <div className="min-w-0">
        <p className="text-[12px] font-medium text-accent-fg">Ready</p>
        <p
          className="truncate text-[13px] font-semibold text-fg"
          title={output.name}
        >
          {output.name}
        </p>
        <p className="text-[12px] text-muted">
          {formatBytes(output.bytes.length)}
          {output.detail ? <> · {output.detail}</> : null}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" onClick={onDownload}>
          <Download aria-hidden="true" />
          Download
        </Button>
        {onContinue && (
          <Button size="sm" onClick={onContinue}>
            Keep editing result
          </Button>
        )}
        {onReset && (
          <Button size="sm" variant="ghost" onClick={onReset}>
            <RotateCcw aria-hidden="true" />
            Start over
          </Button>
        )}
      </div>
    </div>
  );
}

/** Lazily rendered page image (IntersectionObserver + render queue). */
export function PageThumb({
  doc,
  index,
  width,
  rotate = 0,
  className,
  alt,
}: {
  doc: OpenDoc;
  index: number;
  width: number;
  rotate?: number;
  className?: string;
  alt?: string;
}) {
  const key = thumbKey(doc.id, doc.version, index, width);
  const [url, setUrl] = useState<string | undefined>(() => cachedThumb(key));
  const [failed, setFailed] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const cached = cachedThumb(key);
    setUrl(cached);
    setFailed(false);
    if (cached || !doc.proxy) return;
    const proxy = doc.proxy;
    let live = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        renderThumb(proxy, key, index, width).then(
          (u) => live && setUrl(u),
          () => live && setFailed(true),
        );
      },
      { rootMargin: "400px" },
    );
    if (holder.current) observer.observe(holder.current);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [doc.proxy, key, index, width]);
  const sideways = rotate % 180 !== 0;
  return (
    <div
      ref={holder}
      className={cn(
        "relative grid place-items-center overflow-hidden",
        className,
      )}
      style={{ width, height: width * 1.3 }}
    >
      {url ? (
        <img
          src={url}
          alt={alt ?? `Page ${index + 1}`}
          draggable={false}
          className="max-h-full max-w-full border border-line bg-white object-contain shadow-xs transition-transform"
          style={{
            transform: rotate ? `rotate(${rotate}deg)` : undefined,
            maxWidth: sideways ? width * 1.25 : undefined,
            maxHeight: sideways ? width : undefined,
          }}
        />
      ) : failed ? (
        <span className="text-[11px] text-muted">Preview unavailable</span>
      ) : (
        <div className="size-full animate-pulse rounded bg-elevated motion-reduce:animate-none" />
      )}
    </div>
  );
}

/** Chooses the document a single-file tool works on. */
export function DocPicker() {
  const { docs, selected, select, remove } = useDocs();
  const id = useId();
  if (docs.length === 0) return null;
  return (
    <Field label="Document" htmlFor={id}>
      <div className="flex gap-2">
        <select
          id={id}
          className="h-8 w-full min-w-0 rounded-md border border-control bg-surface px-2.5 text-[13px] text-fg focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--ring)]"
          value={selected?.id ?? ""}
          onChange={(event) => select(event.target.value)}
        >
          {docs.map((doc) => (
            <option key={doc.id} value={doc.id}>
              {doc.name}
              {doc.status === "ready"
                ? ` · ${doc.pageCount} ${doc.pageCount === 1 ? "page" : "pages"}`
                : ""}
            </option>
          ))}
        </select>
        {selected && (
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Close ${selected.name}`}
            title="Close file"
            onClick={() => remove(selected.id)}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>
    </Field>
  );
}

/** Status for a document that is loading, locked, damaged or encrypted. */
export function DocStatus({
  doc,
  needsEditable = true,
}: {
  doc: OpenDoc;
  needsEditable?: boolean;
}) {
  const { unlock, remove } = useDocs();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  if (doc.status === "loading")
    return (
      <EmptyState icon={<Spinner />} title={`Opening ${doc.name}`}>
        Reading the file on this device.
      </EmptyState>
    );
  if (doc.status === "error")
    return (
      <EmptyState
        tone="error"
        icon={<CircleAlert />}
        title="This PDF could not be opened"
        action={
          <Button size="sm" onClick={() => remove(doc.id)}>
            Close file
          </Button>
        }
      >
        {doc.error ?? "It may be damaged."}
      </EmptyState>
    );
  if (doc.status === "locked")
    return (
      <EmptyState icon={<Lock />} title={`${doc.name} is password-protected`}>
        <form
          className="mt-2 flex gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            await unlock(doc.id, password);
            setBusy(false);
          }}
        >
          <label htmlFor={id} className="sr-only">
            Password
          </label>
          <input
            id={id}
            type="password"
            autoComplete="off"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="h-8 min-w-0 flex-1 rounded-md border border-control bg-surface px-2.5 text-[13px] text-fg focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
            placeholder="Password"
          />
          <Button
            size="md"
            variant="primary"
            type="submit"
            disabled={busy || !password}
          >
            Open
          </Button>
        </form>
        {doc.error && <p className="mt-2 text-danger">{doc.error}</p>}
        <p className="mt-2">
          The password is used only to open the file here and is not saved.
        </p>
      </EmptyState>
    );
  if (needsEditable && doc.encrypted)
    return (
      <EmptyState icon={<Lock />} title="Encrypted PDFs cannot be changed">
        {doc.name} is encrypted. You can view it, search it and save its pages
        as images, but this tool needs an unencrypted file.
      </EmptyState>
    );
  return null;
}
