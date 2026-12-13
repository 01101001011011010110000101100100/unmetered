import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { LIMITS } from "../core/limits";
import { admitFile, IMAGE_KINDS, sniff } from "../core/sniff";
import {
  closeDocument,
  isEncrypted,
  openDocument,
  PasswordError,
  type PDFDocumentProxy,
} from "../pdfjs";
import { rememberFile } from "../storage/recent";
import { loadPrefs } from "../storage/prefs";

export interface OpenDoc {
  id: string;
  name: string;
  bytes: Uint8Array;
  proxy: PDFDocumentProxy | null;
  pageCount: number;
  /** Encrypted files can be viewed and rendered but not edited. */
  encrypted: boolean;
  status: "loading" | "ready" | "locked" | "error";
  error?: string;
  /** Bumps whenever the bytes are replaced. */
  version: number;
}

export interface ImageEntry {
  id: string;
  name: string;
  bytes: Uint8Array;
  url: string;
}

interface DocsValue {
  docs: OpenDoc[];
  images: ImageEntry[];
  totalBytes: number;
  /** Adds dropped/picked files; returns user-facing problems. */
  addFiles(
    files: File[] | FileList,
  ): Promise<{ added: number; problems: string[] }>;
  addBytes(name: string, bytes: Uint8Array): Promise<string | null>;
  replace(id: string, bytes: Uint8Array, name?: string): Promise<void>;
  remove(id: string): void;
  unlock(id: string, password: string): Promise<boolean>;
  setImages(
    next: ImageEntry[] | ((current: ImageEntry[]) => ImageEntry[]),
  ): void;
  removeImage(id: string): void;
  clearAll(): void;
  /** The document single-file tools work on (last opened by default). */
  selected: OpenDoc | null;
  select(id: string): void;
}

const DocsContext = createContext<DocsValue | null>(null);

export function useDocs(): DocsValue {
  const value = useContext(DocsContext);
  if (!value) throw new Error("useDocs outside DocsProvider");
  return value;
}

let nextId = 0;
const newId = (prefix: string) =>
  `${prefix}${++nextId}${Date.now().toString(36)}`;

export function DocsProvider({ children }: { children: ReactNode }) {
  const [docs, setDocs] = useState<OpenDoc[]>([]);
  const [images, setImagesState] = useState<ImageEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const docsRef = useRef<OpenDoc[]>([]);
  docsRef.current = docs;
  const imagesRef = useRef<ImageEntry[]>([]);
  imagesRef.current = images;

  const update = useCallback((id: string, patch: Partial<OpenDoc>) => {
    setDocs((current) =>
      current.map((doc) => (doc.id === id ? { ...doc, ...patch } : doc)),
    );
  }, []);

  const load = useCallback(
    async (id: string, bytes: Uint8Array, password?: string) => {
      try {
        const proxy = await openDocument(bytes, password);
        if (proxy.numPages > LIMITS.maxPages) {
          closeDocument(proxy);
          update(id, {
            status: "error",
            error: `This PDF has ${proxy.numPages.toLocaleString("en-US")} pages; the limit is ${LIMITS.maxPages.toLocaleString("en-US")}.`,
          });
          return false;
        }
        const encrypted = await isEncrypted(proxy);
        const stillOpen = docsRef.current.some((d) => d.id === id);
        if (!stillOpen) {
          closeDocument(proxy);
          return false;
        }
        update(id, {
          proxy,
          pageCount: proxy.numPages,
          encrypted,
          status: proxy.numPages === 0 ? "error" : "ready",
          error: proxy.numPages === 0 ? "This PDF has no pages." : undefined,
        });
        return true;
      } catch (error) {
        if (error instanceof PasswordError) {
          update(id, {
            status: "locked",
            error: error.incorrect ? "Incorrect password." : undefined,
          });
          return false;
        }
        update(id, {
          status: "error",
          error: "This PDF is damaged or could not be read.",
        });
        return false;
      }
    },
    [update],
  );

  const totalBytes = useMemo(
    () =>
      docs.reduce((sum, d) => sum + d.bytes.length, 0) +
      images.reduce((sum, i) => sum + i.bytes.length, 0),
    [docs, images],
  );

  const addBytes = useCallback(
    async (name: string, bytes: Uint8Array) => {
      const id = newId("d");
      const doc: OpenDoc = {
        id,
        name,
        bytes,
        proxy: null,
        pageCount: 0,
        encrypted: false,
        status: "loading",
        version: 1,
      };
      docsRef.current = [...docsRef.current, doc];
      setDocs((current) => [...current, doc]);
      setSelectedId(id);
      const ok = await load(id, bytes);
      if (ok && loadPrefs().recentFiles)
        void rememberFile({ name, bytes }).catch(() => undefined);
      return id;
    },
    [load],
  );

  const addFiles = useCallback(
    async (list: File[] | FileList) => {
      const problems: string[] = [];
      let added = 0;
      let openBytes =
        docsRef.current.reduce((sum, d) => sum + d.bytes.length, 0) +
        imagesRef.current.reduce((sum, i) => sum + i.bytes.length, 0);
      let openFiles = docsRef.current.length + imagesRef.current.length;
      const newImages: ImageEntry[] = [];
      for (const file of Array.from(list)) {
        const admission = admitFile(file.name, file.size, openBytes, openFiles);
        if (!admission.ok) {
          problems.push(admission.reason);
          continue;
        }
        let bytes: Uint8Array;
        try {
          bytes = new Uint8Array(await file.arrayBuffer());
        } catch {
          problems.push(`${file.name} could not be read.`);
          continue;
        }
        const kind = sniff(bytes);
        if (kind === "pdf") {
          void addBytes(file.name, bytes);
        } else if (IMAGE_KINDS.includes(kind)) {
          if (imagesRef.current.length + newImages.length >= LIMITS.maxImages) {
            problems.push(`Up to ${LIMITS.maxImages} images can be added.`);
            continue;
          }
          newImages.push({
            id: newId("i"),
            name: file.name,
            bytes,
            url: URL.createObjectURL(new Blob([bytes as BlobPart])),
          });
        } else {
          problems.push(`${file.name} is not a PDF or a supported image.`);
          continue;
        }
        openBytes += bytes.length;
        openFiles++;
        added++;
      }
      if (newImages.length)
        setImagesState((current) => [...current, ...newImages]);
      return { added, problems };
    },
    [addBytes],
  );

  const replace = useCallback(
    async (id: string, bytes: Uint8Array, name?: string) => {
      const old = docsRef.current.find((d) => d.id === id);
      if (!old) return;
      closeDocument(old.proxy);
      update(id, {
        bytes,
        name: name ?? old.name,
        proxy: null,
        status: "loading",
        version: old.version + 1,
      });
      await load(id, bytes);
    },
    [load, update],
  );

  const remove = useCallback((id: string) => {
    const doc = docsRef.current.find((d) => d.id === id);
    closeDocument(doc?.proxy);
    setDocs((current) => current.filter((d) => d.id !== id));
  }, []);

  const unlock = useCallback(
    async (id: string, password: string) => {
      const doc = docsRef.current.find((d) => d.id === id);
      if (!doc) return false;
      update(id, { status: "loading", error: undefined });
      return load(id, doc.bytes, password);
    },
    [load, update],
  );

  const setImages = useCallback(
    (next: ImageEntry[] | ((current: ImageEntry[]) => ImageEntry[])) =>
      setImagesState(next),
    [],
  );

  const removeImage = useCallback((id: string) => {
    setImagesState((current) => {
      const gone = current.find((i) => i.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return current.filter((i) => i.id !== id);
    });
  }, []);

  const clearAll = useCallback(() => {
    for (const doc of docsRef.current) closeDocument(doc.proxy);
    for (const image of imagesRef.current) URL.revokeObjectURL(image.url);
    setDocs([]);
    setImagesState([]);
  }, []);

  const selected =
    docs.find((d) => d.id === selectedId) ?? docs[docs.length - 1] ?? null;

  const value = useMemo<DocsValue>(
    () => ({
      selected,
      select: setSelectedId,
      docs,
      images,
      totalBytes,
      addFiles,
      addBytes,
      replace,
      remove,
      unlock,
      setImages,
      removeImage,
      clearAll,
    }),
    [
      selected,
      docs,
      images,
      totalBytes,
      addFiles,
      addBytes,
      replace,
      remove,
      unlock,
      setImages,
      removeImage,
      clearAll,
    ],
  );
  return <DocsContext.Provider value={value}>{children}</DocsContext.Provider>;
}
