import { Button, EmptyState, Input, Spinner } from "@unmetered/ui";
import { useEffect, useId, useState } from "react";
import { outputName } from "../../core/naming";
import type { DocumentInfo, Metadata } from "../../pdf/meta";
import { runJob } from "../../worker/client";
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
import { messageOf } from "../lib/useJob";
import { SingleDoc, useOutput } from "./common";

export function MetadataTool() {
  return (
    <SingleDoc verb="edit metadata">
      {(doc) => <Meta key={`${doc.id}:${doc.version}`} doc={doc} />}
    </SingleDoc>
  );
}

const FIELDS: { key: keyof Metadata; label: string; hint?: string }[] = [
  { key: "title", label: "Title" },
  { key: "author", label: "Author" },
  { key: "subject", label: "Subject" },
  { key: "keywords", label: "Keywords", hint: "Separate with commas." },
  { key: "creator", label: "Creator (application)" },
  { key: "producer", label: "Producer" },
];

function MetaField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <Input
        id={id}
        value={value}
        maxLength={2000}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

function Meta({ doc }: { doc: OpenDoc }) {
  const [info, setInfo] = useState<DocumentInfo | null>(null);
  const [meta, setMeta] = useState<Metadata | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { job, setOutput, footer } = useOutput();

  useEffect(() => {
    const abort = new AbortController();
    runJob("readInfo", { bytes: doc.bytes }, { signal: abort.signal }).then(
      (result) => {
        setInfo(result);
        setMeta({
          title: result.title,
          author: result.author,
          subject: result.subject,
          keywords: result.keywords,
          creator: result.creator,
          producer: result.producer,
        });
      },
      (error) => !abort.signal.aborted && setLoadError(messageOf(error)),
    );
    return () => abort.abort();
  }, [doc.bytes]);

  const save = async (clearAll: boolean) => {
    if (!meta) return;
    const bytes = await job.run(
      clearAll ? "Removing metadata" : "Saving metadata",
      ({ signal, progress }) =>
        runJob(
          "writeMeta",
          { bytes: doc.bytes, meta, clearAll },
          { signal, onProgress: progress },
        ),
    );
    if (bytes)
      setOutput({
        name: outputName(doc.name, clearAll ? "clean" : "", "pdf"),
        bytes,
        type: MIME.pdf,
      });
  };

  const date = (iso?: string) => (iso ? new Date(iso).toLocaleString() : "—");
  const main = (
    <div className="mx-auto flex max-w-[520px] flex-col items-center gap-4 py-2">
      <PageThumb doc={doc} index={0} width={180} />
      {info && (
        <dl className="grid w-full grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl border border-line bg-surface px-4 py-3 text-[12.5px]">
          <dt className="text-muted">Pages</dt>
          <dd>{info.pageCount}</dd>
          <dt className="text-muted">Created</dt>
          <dd>{date(info.created)}</dd>
          <dt className="text-muted">Modified</dt>
          <dd>{date(info.modified)}</dd>
          <dt className="text-muted">XMP metadata</dt>
          <dd>{info.hasXmp ? "Present (replaced on save)" : "None"}</dd>
        </dl>
      )}
    </div>
  );

  const panel = (
    <Panel
      title="Edit metadata"
      description="What readers show in document properties."
      footer={
        <>
          {footer({ continueDocId: doc.id })}
          {!job.running && meta && (
            <div className="flex flex-col gap-2">
              <Button variant="primary" onClick={() => void save(false)}>
                Save metadata
              </Button>
              <Button variant="danger" onClick={() => void save(true)}>
                Remove all metadata
              </Button>
            </div>
          )}
        </>
      }
    >
      <DocPicker />
      {loadError && <ErrorNote>{loadError}</ErrorNote>}
      {!meta && !loadError && (
        <EmptyState icon={<Spinner />} title="Reading metadata" />
      )}
      {meta &&
        FIELDS.map((f) => (
          <MetaField
            key={f.key}
            label={f.label}
            hint={f.hint}
            value={meta[f.key]}
            onChange={(v) => {
              setMeta({ ...meta, [f.key]: v });
              setOutput(null);
            }}
          />
        ))}
      {meta && (
        <Note>
          Saving also removes the separate XMP copy of the metadata so every
          reader shows these values.
        </Note>
      )}
    </Panel>
  );
  return <ToolLayout main={main} panel={panel} />;
}
