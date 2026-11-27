import { zipSync } from "fflate";

export interface TaggedFile {
  file: File;
  relativePath: string;
}

export interface CollectedFiles {
  files: TaggedFile[];
  skippedCount: number;
  fromDirectory: boolean;
}

const IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "avif",
  "gif",
]);

export function isSupportedImageFile(file: File): boolean {
  if (file.type && file.type.startsWith("image/")) {
    const sub = file.type.slice("image/".length).toLowerCase();
    if (["jpeg", "jpg", "png", "webp", "avif", "gif"].includes(sub)) {
      return true;
    }
  }
  const dotIdx = file.name.lastIndexOf(".");
  if (dotIdx === -1) return false;
  const ext = file.name.slice(dotIdx + 1).toLowerCase();
  return IMAGE_EXTENSIONS.has(ext);
}

function normalizeRelPath(rawPath: string): string {
  return rawPath.replace(/^\/+/, "").replace(/\\/g, "/");
}

export function collectFilesFromInput(
  fileList: FileList | File[] | null | undefined,
  fromDirectory: boolean
): CollectedFiles {
  const raw = Array.from(fileList || []);
  const files: TaggedFile[] = [];
  let skippedCount = 0;

  for (const file of raw) {
    if (fromDirectory && !isSupportedImageFile(file)) {
      skippedCount++;
      continue;
    }
    const rel = normalizeRelPath(
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
    );
    files.push({ file, relativePath: rel || file.name });
  }

  return { files, skippedCount, fromDirectory };
}

export function collectFilesFromPaste(clipboardData: DataTransfer | null | undefined): TaggedFile[] {
  if (!clipboardData) return [];
  const result: TaggedFile[] = [];
  const items = Array.from(clipboardData.items || []);

  let idx = 1;
  for (const item of items) {
    if (item.kind === "file") {
      const file = item.getAsFile();
      if (file && isSupportedImageFile(file)) {
        const ext = file.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
        const name = file.name && file.name !== "image.png" ? file.name : `pasted-image-${idx}.${ext}`;
        result.push({ file, relativePath: name });
        idx++;
      }
    }
  }

  if (result.length === 0 && clipboardData.files.length > 0) {
    for (const file of Array.from(clipboardData.files)) {
      if (isSupportedImageFile(file)) {
        result.push({ file, relativePath: file.name || `pasted-image-${idx}.png` });
        idx++;
      }
    }
  }

  return result;
}

interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (success: (f: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: FileSystemEntryLike[]) => void,
      error?: (err: unknown) => void
    ) => void;
  };
}

function readEntryFile(entry: FileSystemEntryLike): Promise<File> {
  return new Promise((resolve, reject) => {
    if (!entry.file) {
      reject(new Error(`Entry '${entry.name}' does not support file()`));
      return;
    }
    entry.file(resolve, reject);
  });
}

async function readAllDirectoryEntries(entry: FileSystemEntryLike): Promise<FileSystemEntryLike[]> {
  if (!entry.createReader) return [];
  const reader = entry.createReader();
  const all: FileSystemEntryLike[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntryLike[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

async function traverseEntry(
  entry: FileSystemEntryLike,
  prefix: string,
  out: TaggedFile[],
  state: { skippedCount: number; hasDirectory: boolean }
): Promise<void> {
  if (entry.isFile) {
    const file = await readEntryFile(entry);
    const rel = normalizeRelPath(prefix ? `${prefix}/${entry.name}` : entry.name);
    if (state.hasDirectory && !isSupportedImageFile(file)) {
      state.skippedCount++;
      return;
    }
    out.push({ file, relativePath: rel });
    return;
  }

  if (entry.isDirectory) {
    state.hasDirectory = true;
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const children = await readAllDirectoryEntries(entry);
    for (const child of children) {
      await traverseEntry(child, nextPrefix, out, state);
    }
  }
}

export async function collectFilesFromDrop(
  dataTransfer: DataTransfer | null | undefined
): Promise<CollectedFiles> {
  if (!dataTransfer) {
    return { files: [], skippedCount: 0, fromDirectory: false };
  }

  const items = Array.from(dataTransfer.items || []);
  const entries: FileSystemEntryLike[] = [];
  for (const item of items) {
    const getEntry = (item as DataTransferItem & {
      webkitGetAsEntry?: () => FileSystemEntryLike | null;
    }).webkitGetAsEntry;
    if (typeof getEntry === "function") {
      const entry = getEntry.call(item);
      if (entry) entries.push(entry);
    }
  }

  if (entries.length === 0) {
    return collectFilesFromInput(dataTransfer.files, false);
  }

  const hasDirectory = entries.some((e) => e.isDirectory);
  const files: TaggedFile[] = [];
  const state = { skippedCount: 0, hasDirectory };

  for (const entry of entries) {
    await traverseEntry(entry, "", files, state);
  }

  return {
    files,
    skippedCount: state.skippedCount,
    fromDirectory: state.hasDirectory,
  };
}

export interface ZipSourceItem {
  relativePath: string;
  extension: string;
  bytes: Uint8Array;
  folderPrefix?: string;
  suffix?: string;
}

function replaceExtension(
  relPath: string,
  newExt: string,
  folderPrefix = "",
  suffix = ""
): string {
  const clean = normalizeRelPath(relPath) || "image";
  const slashIdx = clean.lastIndexOf("/");
  const dir = slashIdx >= 0 ? clean.slice(0, slashIdx + 1) : "";
  const base = slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean;
  const dotIdx = base.lastIndexOf(".");
  const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
  const prefix = folderPrefix ? `${normalizeRelPath(folderPrefix).replace(/\/+$/, "")}/` : "";
  return `${prefix}${dir}${stem}${suffix}.${newExt}`;
}

function makeUniquePath(desiredPath: string, used: Set<string>): string {
  if (!used.has(desiredPath)) {
    used.add(desiredPath);
    return desiredPath;
  }
  const dotIdx = desiredPath.lastIndexOf(".");
  const stem = dotIdx > 0 ? desiredPath.slice(0, dotIdx) : desiredPath;
  const ext = dotIdx > 0 ? desiredPath.slice(dotIdx) : "";
  let counter = 2;
  while (true) {
    const candidate = `${stem} (${counter})${ext}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
    counter++;
  }
}

export function buildZipArchive(items: ZipSourceItem[]): Blob {
  const usedPaths = new Set<string>();
  const zipMap: Record<string, Uint8Array> = {};

  for (const item of items) {
    const targetPath = replaceExtension(
      item.relativePath,
      item.extension,
      item.folderPrefix,
      item.suffix
    );
    const uniquePath = makeUniquePath(targetPath, usedPaths);
    zipMap[uniquePath] = item.bytes;
  }

  // Use STORE (level 0) because JPEG/PNG/WebP/AVIF/GIF payloads are already compressed
  const zipped = zipSync(zipMap, { level: 0 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  return new Blob([copy], { type: "application/zip" });
}
