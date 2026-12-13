/// <reference lib="webworker" />
// Runs every pdf-lib operation off the main thread. One worker per job: the
// app cancels by terminating it, which stops the work immediately.
import { compressImages } from "../pdf/compress";
import { toPdfError } from "../pdf/errors";
import { fillForm, readForm } from "../pdf/forms";
import { imagesToPdf, pdfFromRasters } from "../pdf/images";
import { readInfo, writeMetadata } from "../pdf/meta";
import { assemble, split, type Progress } from "../pdf/organize";
import { addPageNumbers, addWatermark, applyEdits } from "../pdf/stamp";
import { canvasEncoder } from "./encoder";
import {
  isJobRequest,
  transferables,
  type JobRequest,
  type Ops,
  type WorkerMessage,
} from "./protocol";

declare const self: DedicatedWorkerGlobalScope;

function post(message: WorkerMessage, transfer: Transferable[] = []) {
  self.postMessage(message, transfer);
}

let last = 0;
const progress: Progress = (done, total, label) => {
  const now = Date.now();
  if (now - last < 60 && done < total) return;
  last = now;
  post({ type: "progress", done, total, label });
};

async function run(request: JobRequest): Promise<unknown> {
  switch (request.op) {
    case "assemble": {
      const { sources, picks } = request.input as Ops["assemble"]["in"];
      return assemble(sources, picks, progress);
    }
    case "split": {
      const { bytes, ranges } = request.input as Ops["split"]["in"];
      return split(bytes, ranges, progress);
    }
    case "images": {
      const { images, layout } = request.input as Ops["images"]["in"];
      return imagesToPdf(images, layout, progress);
    }
    case "rasters": {
      const { pages, title } = request.input as Ops["rasters"]["in"];
      return pdfFromRasters(pages, title, progress);
    }
    case "edits": {
      const { bytes, edits } = request.input as Ops["edits"]["in"];
      return applyEdits(bytes, edits, progress);
    }
    case "watermark": {
      const { bytes, options } = request.input as Ops["watermark"]["in"];
      return addWatermark(bytes, options, progress);
    }
    case "pageNumbers": {
      const { bytes, options } = request.input as Ops["pageNumbers"]["in"];
      return addPageNumbers(bytes, options, progress);
    }
    case "readForm":
      return readForm((request.input as Ops["readForm"]["in"]).bytes);
    case "fillForm": {
      const { bytes, values, flatten } = request.input as Ops["fillForm"]["in"];
      return fillForm(bytes, values, { flatten });
    }
    case "readInfo":
      return readInfo((request.input as Ops["readInfo"]["in"]).bytes);
    case "writeMeta": {
      const { bytes, meta, clearAll } = request.input as Ops["writeMeta"]["in"];
      return writeMetadata(bytes, meta, { clearAll });
    }
    case "compress": {
      const { bytes, preset } = request.input as Ops["compress"]["in"];
      return compressImages(bytes, preset, canvasEncoder, progress);
    }
  }
}

self.onmessage = (event: MessageEvent) => {
  if (!isJobRequest(event.data)) {
    post({ type: "error", code: "invalid-input", message: "Unknown request." });
    return;
  }
  run(event.data).then(
    (result) => post({ type: "done", result }, transferables(result)),
    (error) => {
      const pdfError = toPdfError(error);
      post({ type: "error", code: pdfError.code, message: pdfError.message });
    },
  );
};
