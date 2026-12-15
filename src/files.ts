/**
 * Opening and saving files from the browser.
 *
 * Uses the File System Access API (Edge, Chrome) so Save can write back to
 * the opened file. Other browsers fall back to an upload/download dialog.
 */

const SVG_TYPES = [{ description: "SVG map", accept: { "image/svg+xml": [".svg"] } }];
const PNG_TYPES = [{ description: "PNG picture", accept: { "image/png": [".png"] } }];

/** The kinds of file written: a map (or a picture of one) as SVG, a picture as PNG. */
export type FileType = "svg" | "png";

export interface OpenedFile {
  name: string;
  text: string;
  /** Present when the browser allows writing back to the file. */
  handle: FileSystemFileHandle | null;
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

/** Ask the user for a file and read it. Returns null if cancelled. */
export async function openFile(): Promise<OpenedFile | null> {
  if (window.showOpenFilePicker) {
    try {
      const [handle] = await window.showOpenFilePicker({ types: SVG_TYPES });
      const file = await handle.getFile();
      return { name: file.name, text: await file.text(), handle };
    } catch (err) {
      if (isAbort(err)) return null;
      throw err;
    }
  }
  const file = await pickWithInput();
  return file ? { name: file.name, text: await file.text(), handle: null } : null;
}

function pickWithInput(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".svg,image/svg+xml";
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

/** Ask where to save a file of the type. Returns null if cancelled or the browser cannot ask. */
export async function chooseSaveTarget(suggestedName: string, type: FileType = "svg"): Promise<FileSystemFileHandle | null> {
  if (!window.showSaveFilePicker) return null;
  try {
    return await window.showSaveFilePicker({ suggestedName, types: type === "png" ? PNG_TYPES : SVG_TYPES });
  } catch (err) {
    if (isAbort(err)) return null;
    throw err;
  }
}

export function canChooseSaveTarget(): boolean {
  return Boolean(window.showSaveFilePicker);
}

export async function writeFile(handle: FileSystemFileHandle, content: string | Blob): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
}

/**
 * Ask for a folder to write files into. Returns null if cancelled, undefined
 * if the browser cannot ask (files are then downloaded: see downloadFile).
 */
export async function chooseFolder(): Promise<FileSystemDirectoryHandle | null | undefined> {
  if (!window.showDirectoryPicker) return undefined;
  try {
    return await window.showDirectoryPicker({ mode: "readwrite" });
  } catch (err) {
    if (isAbort(err)) return null;
    throw err;
  }
}

/** Write a file of the name into the folder, replacing one of that name. */
export async function writeFileIn(folder: FileSystemDirectoryHandle, name: string, content: string | Blob): Promise<void> {
  await writeFile(await folder.getFileHandle(name, { create: true }), content);
}

/** Fallback save: the browser downloads the file (text: an SVG map). */
export function downloadFile(name: string, content: string | Blob): void {
  const blob = typeof content === "string" ? new Blob([content], { type: "image/svg+xml" }) : content;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
