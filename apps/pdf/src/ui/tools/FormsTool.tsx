import {
  Button,
  Checkbox,
  EmptyState,
  Input,
  Select,
  Spinner,
  Switch,
} from "@unmetered/ui";
import { ListChecks } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { plural } from "../../core/format";
import { outputName } from "../../core/naming";
import type { FieldValues, FormField } from "../../pdf/forms";
import { runJob } from "../../worker/client";
import {
  DocPicker,
  ErrorNote,
  Field,
  Note,
  Panel,
  ToolLayout,
} from "../components";
import type { OpenDoc } from "../docs";
import { MIME } from "../lib/download";
import { messageOf } from "../lib/useJob";
import { SingleDoc, useOutput } from "./common";

export function FormsTool() {
  return (
    <SingleDoc verb="fill">
      {(doc) => <Forms key={`${doc.id}:${doc.version}`} doc={doc} />}
    </SingleDoc>
  );
}

const inputClass =
  "w-full min-w-0 rounded-md border border-control bg-surface px-2.5 py-1.5 text-[13px] text-fg focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--ring)]";

function FieldInput({
  field,
  value,
  onChange,
}: {
  field: FormField;
  value: FieldValues[string];
  onChange: (v: FieldValues[string]) => void;
}) {
  const id = useId();
  const label = (
    <span className="flex items-center gap-1.5">
      {field.name}
      {field.readOnly && (
        <span className="text-[11px] font-normal text-subtle">(read-only)</span>
      )}
    </span>
  );
  switch (field.kind) {
    case "text":
      return (
        <Field
          label={field.name}
          htmlFor={id}
          hint={
            field.maxLength ? `Up to ${field.maxLength} characters` : undefined
          }
        >
          {field.multiline ? (
            <textarea
              id={id}
              className={inputClass}
              rows={3}
              disabled={field.readOnly}
              maxLength={field.maxLength}
              value={String(value ?? "")}
              onChange={(e) => onChange(e.target.value)}
            />
          ) : (
            <Input
              id={id}
              disabled={field.readOnly}
              maxLength={field.maxLength}
              value={String(value ?? "")}
              onChange={(e) => onChange(e.target.value)}
            />
          )}
        </Field>
      );
    case "checkbox":
      return (
        <label htmlFor={id} className="flex items-center gap-2 text-[13px]">
          <Checkbox
            id={id}
            disabled={field.readOnly}
            checked={value === true}
            onCheckedChange={(c) => onChange(c === true)}
          />
          {label}
        </label>
      );
    case "dropdown":
    case "radio":
      return (
        <Field label={field.name} htmlFor={id}>
          <Select
            id={id}
            disabled={field.readOnly}
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">—</option>
            {field.options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </Select>
        </Field>
      );
    case "list":
      return (
        <Field
          label={field.name}
          htmlFor={id}
          hint={field.multiple ? "Ctrl or Shift selects several." : undefined}
        >
          <select
            id={id}
            multiple={field.multiple}
            size={Math.min(6, Math.max(2, field.options.length))}
            disabled={field.readOnly}
            className={inputClass}
            value={
              field.multiple
                ? (value as string[])
                : ((value as string[])[0] ?? "")
            }
            onChange={(e) =>
              onChange(Array.from(e.target.selectedOptions).map((o) => o.value))
            }
          >
            {field.options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </Field>
      );
    default:
      return (
        <p className="text-[12.5px] text-muted">
          {field.name}:{" "}
          {field.kind === "signature"
            ? "signature field (use Edit & sign to add a signature)"
            : "button (no value)"}
        </p>
      );
  }
}

function Forms({ doc }: { doc: OpenDoc }) {
  const [fields, setFields] = useState<FormField[] | null>(null);
  const [xfa, setXfa] = useState(false);
  const [values, setValues] = useState<FieldValues>({});
  const [flatten, setFlatten] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const { job, setOutput, footer } = useOutput();
  const flattenId = useId();

  useEffect(() => {
    const abort = new AbortController();
    runJob("readForm", { bytes: doc.bytes }, { signal: abort.signal }).then(
      (result) => {
        setFields(result.fields);
        setXfa(result.xfa);
        setValues(
          Object.fromEntries(result.fields.map((f) => [f.name, f.value])),
        );
      },
      (error) => !abort.signal.aborted && setLoadError(messageOf(error)),
    );
    return () => abort.abort();
  }, [doc.bytes]);

  const save = async (flattenOnly = false) => {
    const result = await job.run(
      flattenOnly ? "Flattening" : "Filling form",
      ({ signal, progress }) =>
        runJob(
          "fillForm",
          {
            bytes: doc.bytes,
            values: flattenOnly ? {} : values,
            flatten: flattenOnly || flatten,
          },
          { signal, onProgress: progress },
        ),
    );
    if (!result) return;
    setWarnings(result.warnings);
    setOutput({
      name: outputName(
        doc.name,
        flattenOnly || flatten ? "flattened" : "filled",
        "pdf",
      ),
      bytes: result.bytes,
      type: MIME.pdf,
    });
  };

  const editable =
    fields?.filter((f) => f.kind !== "button" && f.kind !== "signature") ?? [];
  const main = !fields ? (
    loadError ? (
      <ErrorNote>{loadError}</ErrorNote>
    ) : (
      <EmptyState icon={<Spinner />} title="Reading form fields" />
    )
  ) : editable.length === 0 ? (
    <EmptyState icon={<ListChecks />} title="No fillable fields">
      {xfa
        ? "This PDF uses an XFA form, which browsers cannot fill. Use Edit & sign to type onto the page instead."
        : "This PDF has no form fields. Use Edit & sign to add text anywhere on the page."}
    </EmptyState>
  ) : (
    <form
      className="mx-auto max-w-[560px] space-y-4"
      aria-label="Form fields"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="text-[12.5px] text-muted">
        {plural(editable.length, "field")} found. Values are filled in the order
        the document lists them.
      </p>
      {fields.map((field) => (
        <FieldInput
          key={field.name}
          field={field}
          value={values[field.name]}
          onChange={(v) => {
            setValues((current) => ({ ...current, [field.name]: v }));
            setOutput(null);
          }}
        />
      ))}
    </form>
  );

  const panel = (
    <Panel
      title="Fill forms"
      footer={
        <>
          {footer({ continueDocId: doc.id })}
          {warnings.map((w) => (
            <Note key={w}>{w}</Note>
          ))}
          {!job.running && (
            <div className="flex flex-col gap-2">
              <Button
                variant="primary"
                disabled={editable.length === 0}
                onClick={() => void save()}
              >
                Save filled PDF
              </Button>
              <Button
                disabled={!fields?.length}
                onClick={() => void save(true)}
              >
                Flatten form only
              </Button>
            </div>
          )}
        </>
      }
    >
      <DocPicker />
      <div className="flex items-start justify-between gap-4">
        <label htmlFor={flattenId} className="text-[13px]">
          <span className="block font-medium text-fg">
            Flatten after filling
          </span>
          <span className="block text-[12px] text-muted">
            Makes the answers part of the page so they can no longer be changed.
          </span>
        </label>
        <Switch
          id={flattenId}
          checked={flatten}
          onCheckedChange={(c) => {
            setFlatten(c);
            setOutput(null);
          }}
        />
      </div>
      {xfa && (
        <Note>
          This file also contains an XFA form. It is removed on save; the
          regular form fields are kept.
        </Note>
      )}
    </Panel>
  );
  return <ToolLayout main={main} panel={panel} />;
}
