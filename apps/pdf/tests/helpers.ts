import {
  PDFDocument,
  PDFName,
  PDFString,
  StandardFonts,
  degrees,
  rgb,
} from "pdf-lib";

/** Generated fixtures: no real documents are committed. */
export async function makePdf(
  pages: number,
  options: {
    label?: string;
    size?: [number, number];
    rotate?: number;
    title?: string;
  } = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  if (options.title) doc.setTitle(options.title);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage(options.size ?? [300, 400]);
    page.drawText(`${options.label ?? "Page"} ${i + 1}`, {
      x: 30,
      y: 350,
      size: 18,
      font,
      color: rgb(0, 0, 0),
    });
    if (options.rotate) page.setRotation(degrees(options.rotate));
  }
  return doc.save();
}

/** A PDF with document JavaScript, an open action and page/link actions. */
export async function makeHostilePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 300]);
  const js = doc.context.obj({
    Type: "Action",
    S: "JavaScript",
    JS: PDFString.of("app.alert('x')"),
  });
  doc.catalog.set(PDFName.of("OpenAction"), doc.context.register(js));
  doc.catalog.set(PDFName.of("AA"), doc.context.obj({ WC: js }));
  const names = doc.context.obj({
    JavaScript: doc.context.obj({ Names: [PDFString.of("x"), js] }),
  });
  doc.catalog.set(PDFName.of("Names"), names);
  page.node.set(PDFName.of("AA"), doc.context.obj({ O: js }));
  const link = doc.context.obj({
    Type: "Annot",
    Subtype: "Link",
    Rect: [0, 0, 100, 100],
    A: doc.context.obj({
      S: "Launch",
      F: PDFString.of("cmd.exe"),
    }),
  });
  page.node.set(
    PDFName.of("Annots"),
    doc.context.obj([doc.context.register(link)]),
  );
  return doc.save();
}

/** A minimal file whose trailer says it is encrypted. */
export function makeEncryptedPdf(): Uint8Array {
  const body = [
    "%PDF-1.7",
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >> endobj",
    "4 0 obj << /Filter /Standard /V 2 /R 3 /Length 128 /P -4 /O <00> /U <00> >> endobj",
    "trailer << /Root 1 0 R /Size 5 /Encrypt 4 0 R /ID [<01><01>] >>",
    "%%EOF",
  ].join("\n");
  return new TextEncoder().encode(body);
}

export async function makeFormPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 400]);
  const form = doc.getForm();
  form
    .createTextField("name")
    .addToPage(page, { x: 20, y: 340, width: 200, height: 24 });
  form
    .createCheckBox("agree")
    .addToPage(page, { x: 20, y: 300, width: 16, height: 16 });
  const dd = form.createDropdown("color");
  dd.addOptions(["Red", "Green"]);
  dd.addToPage(page, { x: 20, y: 260, width: 120, height: 24 });
  const radio = form.createRadioGroup("size");
  radio.addOptionToPage("S", page, { x: 20, y: 220, width: 14, height: 14 });
  radio.addOptionToPage("L", page, { x: 50, y: 220, width: 14, height: 14 });
  const list = form.createOptionList("tags");
  list.addOptions(["a", "b", "c"]);
  list.enableMultiselect();
  list.addToPage(page, { x: 20, y: 120, width: 120, height: 80 });
  const ro = form.createTextField("locked");
  ro.setText("fixed");
  ro.enableReadOnly();
  ro.addToPage(page, { x: 200, y: 260, width: 100, height: 24 });
  return doc.save();
}

/** Extracts text with pdf.js (legacy build, Node). */
export async function pdfText(bytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    isEvalSupported: false,
    useSystemFonts: false,
    verbosity: 0,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  const doc = await task.promise;
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    out.push(
      content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .trim(),
    );
  }
  await task.destroy();
  return out;
}
