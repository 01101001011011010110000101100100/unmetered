import { useToast } from "@unmetered/ui";
import { useState, type ReactNode } from "react";
import { PdfError } from "../../pdf/errors";
import {
  DocPicker,
  DocStatus,
  DropZone,
  ErrorNote,
  JobBar,
  PDF_ACCEPT,
  ResultCard,
  type Output,
} from "../components";
import { useDocs, type OpenDoc } from "../docs";
import { downloadBytes, MIME } from "../lib/download";
import { useJob } from "../lib/useJob";

export function useOpen() {
  const { addFiles } = useDocs();
  const toast = useToast();
  return async (files: File[]) => {
    const { problems } = await addFiles(files);
    problems.forEach((p) => toast({ title: p, tone: "error" }));
  };
}

/**
 * Gate for tools that work on one PDF: shows a drop zone, loading, password
 * and encryption states, then renders the tool for a ready document.
 */
export function SingleDoc({
  verb,
  editable = true,
  children,
}: {
  verb: string;
  editable?: boolean;
  children: (doc: OpenDoc) => ReactNode;
}) {
  const { selected } = useDocs();
  const open = useOpen();
  if (!selected)
    return (
      <div className="mx-auto w-full max-w-[720px] p-4 sm:p-6">
        <DropZone
          title={`Drop a PDF to ${verb}`}
          hint="Or choose a file. It stays on this device."
          accept={PDF_ACCEPT}
          onFiles={open}
        />
      </div>
    );
  const gate =
    selected.status !== "ready" || (editable && selected.encrypted) ? (
      <DocStatus doc={selected} needsEditable={editable} />
    ) : null;
  if (gate)
    return (
      <div className="mx-auto w-full max-w-[720px] space-y-4 p-4 sm:p-6">
        <DocPicker />
        {gate}
      </div>
    );
  return <>{children(selected)}</>;
}

/** Job + output state shared by tools that produce one file. */
export function useOutput() {
  const job = useJob();
  const [output, setOutput] = useState<Output | null>(null);
  const { replace } = useDocs();
  const download = () =>
    output && downloadBytes(output.bytes, output.name, output.type);
  const footer = (
    options: {
      continueDocId?: string;
      onReset?: () => void;
    } = {},
  ) => (
    <>
      {job.error && (
        <ErrorNote onDismiss={job.clearError}>{job.error}</ErrorNote>
      )}
      {job.running && (
        <JobBar
          label={job.label}
          progress={job.progress}
          onCancel={job.cancel}
        />
      )}
      {output && !job.running && (
        <ResultCard
          output={output}
          onDownload={download}
          onContinue={
            options.continueDocId && output.type === MIME.pdf
              ? () => {
                  void replace(
                    options.continueDocId!,
                    output.bytes,
                    output.name,
                  );
                  setOutput(null);
                }
              : undefined
          }
          onReset={options.onReset}
        />
      )}
    </>
  );
  return { job, output, setOutput, download, footer };
}

export function isCancelled(error: unknown) {
  return error instanceof PdfError && error.code === "cancelled";
}
