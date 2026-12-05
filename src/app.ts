/** Application shell: toolbar, file commands, keyboard shortcuts, title and status. */

import { Editor, type Tool } from "./editor";
import { canChooseSaveTarget, chooseSaveTarget, downloadFile, openFile, writeFile } from "./files";
import { CityMap } from "./model";
import { parseMap, serializeMap } from "./svgio";

const APP_NAME = "CityPlanner";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

export class App {
  readonly editor: Editor;
  private fileName: string | null = null;
  private fileHandle: FileSystemFileHandle | null = null;
  private readonly status = byId("status");
  private readonly undoButton = byId<HTMLButtonElement>("btn-undo");
  private readonly redoButton = byId<HTMLButtonElement>("btn-redo");
  private readonly toolInputs = Array.from(
    document.querySelectorAll<HTMLInputElement>("input[name=tool]"));

  constructor() {
    this.editor = new Editor(byId("workspace"));
    this.editor.onChange = () => this.refresh();

    byId("btn-new").addEventListener("click", () => this.newMap());
    byId("btn-open").addEventListener("click", () => void this.open());
    byId("btn-save").addEventListener("click", () => void this.save());
    byId("btn-save-as").addEventListener("click", () => void this.saveAs());
    this.undoButton.addEventListener("click", () => this.editor.undo());
    this.redoButton.addEventListener("click", () => this.editor.redo());
    for (const input of this.toolInputs) {
      input.addEventListener("change", () => { this.editor.tool = input.value as Tool; });
    }
    document.addEventListener("keydown", (e) => this.onKeyDown(e));
    window.addEventListener("beforeunload", (e) => {
      if (this.editor.dirty) e.preventDefault();
    });
    this.refresh();
  }

  private refresh(): void {
    const name = this.fileName ?? "Untitled";
    document.title = `${this.editor.dirty ? "*" : ""}${name} - ${APP_NAME}`;
    for (const input of this.toolInputs) input.checked = input.value === this.editor.tool;
    this.undoButton.disabled = !this.editor.canUndo;
    this.redoButton.disabled = !this.editor.canRedo;
    let msg = "Select: click a street (Del deletes it) or junction; "
      + "drag a street name to move it, click it to rename";
    if (this.editor.tool === "street") {
      msg = this.editor.pendingStart
        ? "Street: click the end point (Esc to cancel)"
        : "Street: click the start point";
    }
    this.status.textContent = `${msg}    |    Right-click a street or junction to edit it`;
  }

  private onKeyDown(e: KeyboardEvent): void {
    // Keys typed into a text box (the street name editor) are its own.
    const typing = e.target instanceof HTMLInputElement;
    if (e.key === "Escape") {
      this.editor.cancel();
    } else if (typing) {
      return;
    } else if (e.key === "Delete") {
      this.editor.deleteSelected();
    } else if (e.ctrlKey && (e.code === "KeyY" || (e.shiftKey && e.code === "KeyZ"))) {
      e.preventDefault();
      this.editor.redo();
    } else if (e.ctrlKey && e.code === "KeyZ") {
      e.preventDefault();
      this.editor.undo();
    } else if (e.ctrlKey && e.code === "KeyO") {
      e.preventDefault();
      void this.open();
    } else if (e.ctrlKey && e.code === "KeyS") {
      e.preventDefault();
      void (e.shiftKey ? this.saveAs() : this.save());
    }
  }

  private confirmDiscard(): boolean {
    return !this.editor.dirty || window.confirm("The map has unsaved changes. Discard them?");
  }

  newMap(): void {
    if (!this.confirmDiscard()) return;
    this.fileName = null;
    this.fileHandle = null;
    this.editor.setMap(new CityMap());
  }

  async open(): Promise<void> {
    if (!this.confirmDiscard()) return;
    try {
      const file = await openFile();
      if (!file) return;
      const map = parseMap(file.text);
      this.fileName = file.name;
      this.fileHandle = file.handle;
      this.editor.setMap(map);
    } catch (err) {
      window.alert(`Cannot open the file:\n${(err as Error).message}`);
    }
  }

  async save(): Promise<void> {
    if (!this.fileHandle) return this.saveAs();
    await this.write(this.fileHandle);
  }

  async saveAs(): Promise<void> {
    const suggested = this.fileName ?? "map.svg";
    if (!canChooseSaveTarget()) {
      downloadFile(suggested, serializeMap(this.editor.map));
      this.fileName = suggested;
      this.markSaved();
      return;
    }
    try {
      const handle = await chooseSaveTarget(suggested);
      if (!handle) return;
      await this.write(handle);
    } catch (err) {
      window.alert(`Cannot save the file:\n${(err as Error).message}`);
    }
  }

  private async write(handle: FileSystemFileHandle): Promise<void> {
    try {
      await writeFile(handle, serializeMap(this.editor.map));
    } catch (err) {
      window.alert(`Cannot save the file:\n${(err as Error).message}`);
      return;
    }
    this.fileHandle = handle;
    this.fileName = handle.name;
    this.markSaved();
  }

  private markSaved(): void {
    this.editor.dirty = false;
    this.refresh();
  }
}
