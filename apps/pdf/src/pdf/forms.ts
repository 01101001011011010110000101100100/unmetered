import {
  PDFButton,
  PDFCheckBox,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFSignature,
  PDFTextField,
  PDFBool,
  type PDFField,
  type PDFForm,
} from "pdf-lib";
import { isWinAnsi } from "../core/winansi";
import { openPdf } from "./load";
import { finalize } from "./sanitize";

export type FieldKind =
  | "text"
  | "checkbox"
  | "dropdown"
  | "radio"
  | "list"
  | "button"
  | "signature";

export interface FormField {
  name: string;
  kind: FieldKind;
  value: string | boolean | string[];
  options: string[];
  multiline: boolean;
  multiple: boolean;
  readOnly: boolean;
  maxLength?: number;
}

const MAX_FIELDS = 2000;

function describe(field: PDFField): FormField | null {
  const base = {
    name: field.getName(),
    options: [] as string[],
    multiline: false,
    multiple: false,
    readOnly: field.isReadOnly(),
  };
  if (field instanceof PDFTextField)
    return {
      ...base,
      kind: "text",
      value: field.getText() ?? "",
      multiline: field.isMultiline(),
      maxLength: field.getMaxLength(),
    };
  if (field instanceof PDFCheckBox)
    return { ...base, kind: "checkbox", value: field.isChecked() };
  if (field instanceof PDFDropdown)
    return {
      ...base,
      kind: "dropdown",
      value: field.getSelected()[0] ?? "",
      options: field.getOptions(),
    };
  if (field instanceof PDFOptionList)
    return {
      ...base,
      kind: "list",
      value: field.getSelected(),
      options: field.getOptions(),
      multiple: field.isMultiselect(),
    };
  if (field instanceof PDFRadioGroup)
    return {
      ...base,
      kind: "radio",
      value: field.getSelected() ?? "",
      options: field.getOptions(),
    };
  if (field instanceof PDFButton) return { ...base, kind: "button", value: "" };
  if (field instanceof PDFSignature)
    return { ...base, kind: "signature", value: "" };
  return null;
}

function fieldsOf(form: PDFForm): PDFField[] {
  try {
    return form.getFields().slice(0, MAX_FIELDS);
  } catch {
    return [];
  }
}

export async function readForm(
  bytes: Uint8Array,
): Promise<{ fields: FormField[]; xfa: boolean }> {
  const doc = await openPdf(bytes);
  const form = doc.getForm();
  const xfa = form.hasXFA();
  const fields: FormField[] = [];
  for (const field of fieldsOf(form)) {
    try {
      const info = describe(field);
      if (info) fields.push(info);
    } catch {
      // A malformed field is skipped rather than failing the whole form.
    }
  }
  return { fields, xfa };
}

export type FieldValues = Record<string, string | boolean | string[]>;

/**
 * Sets field values. Text the standard font cannot draw is stored as the
 * field value and the document asks viewers to redraw it (NeedAppearances).
 */
export async function fillForm(
  bytes: Uint8Array,
  values: FieldValues,
  options: { flatten: boolean },
): Promise<{ bytes: Uint8Array; warnings: string[] }> {
  const doc = await openPdf(bytes);
  const form = doc.getForm();
  const warnings: string[] = [];
  let needAppearances = false;
  for (const field of fieldsOf(form)) {
    const name = field.getName();
    if (!(name in values) || field.isReadOnly()) continue;
    const value = values[name];
    try {
      if (field instanceof PDFTextField && typeof value === "string") {
        const max = field.getMaxLength();
        const text = max !== undefined ? value.slice(0, max) : value;
        if (isWinAnsi(text)) field.setText(text);
        else {
          field.acroField.setValue(PDFHexString.fromText(text));
          needAppearances = true;
          warnings.push(
            `"${name}" contains characters the form's font cannot draw; other PDF readers will draw them${options.flatten ? ", so it was not flattened" : ""}.`,
          );
        }
      } else if (field instanceof PDFCheckBox && typeof value === "boolean") {
        if (value) field.check();
        else field.uncheck();
      } else if (field instanceof PDFDropdown && typeof value === "string") {
        if (value) field.select(value);
        else field.clear();
      } else if (field instanceof PDFRadioGroup && typeof value === "string") {
        if (value) field.select(value);
        else field.clear();
      } else if (field instanceof PDFOptionList && Array.isArray(value)) {
        if (value.length) field.select(value);
        else field.clear();
      }
    } catch {
      warnings.push(`"${name}" could not be set.`);
    }
  }
  try {
    form.updateFieldAppearances();
  } catch {
    needAppearances = true;
    warnings.push(
      "Some fields could not be redrawn; other PDF readers will redraw them.",
    );
  }
  if (needAppearances)
    form.acroForm.dict.set(PDFName.of("NeedAppearances"), PDFBool.True);
  if (options.flatten && !needAppearances) {
    try {
      form.flatten();
    } catch {
      warnings.push("The form could not be flattened; fields stay editable.");
    }
  }
  return { bytes: await finalize(doc), warnings };
}

/** Turns all fields into plain page content. */
export async function flattenForm(bytes: Uint8Array) {
  return fillForm(bytes, {}, { flatten: true });
}
