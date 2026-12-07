import type { App, TFile, Vault } from 'obsidian';

import { filenameKey, snapshotDestination } from './snapshot-path';
import { type PositionSnapshot, serializePositionNote } from './snapshot';

export interface CreatedPositionNote {
  file: TFile;
  openFailed?: boolean;
}

const pendingPaths = new WeakMap<Vault, Set<string>>();

/** Creation is distinct from opening: an opening error must never repeat a write. */
export class PositionNoteCreation {
  private busy = false;
  private result?: CreatedPositionNote;
  private readonly snapshot: PositionSnapshot;

  constructor(private readonly app: App, private readonly source: TFile, snapshot: PositionSnapshot) {
    this.snapshot = { ...snapshot, annotations: snapshot.annotations.map(mark => ({ ...mark })) };
  }

  async create(title: string): Promise<CreatedPositionNote | undefined> {
    if (this.busy) return undefined;
    if (this.result) return this.result;
    this.busy = true;
    let reservedKey: string | undefined;
    const reservations = pendingPaths.get(this.app.vault) ?? new Set<string>();
    pendingPaths.set(this.app.vault, reservations);
    try {
      const { vault } = this.app;
      const folder = this.source.parent;
      if (!folder || vault.getFileByPath(this.source.path) !== this.source
        || (folder !== vault.getRoot() && vault.getAbstractFileByPath(folder.path) !== folder)) {
        throw new Error('The source note or folder is no longer available.');
      }
      const path = snapshotDestination(title, folder.path, folder.children.map(child => child.name));
      const key = filenameKey(path);
      if (reservations.has(key)) {
        throw new Error('A position note with that name is being created. Choose another name.');
      }
      reservations.add(key);
      reservedKey = key;
      const sourceLink = this.app.fileManager.generateMarkdownLink(this.source, path);
      const name = path.slice(path.lastIndexOf('/') + 1, -3);
      const content = serializePositionNote(this.snapshot, name, sourceLink);
      if (vault.getFileByPath(this.source.path) !== this.source || this.source.parent !== folder) {
        throw new Error('The source note changed location. Please try again.');
      }
      const file = await vault.create(path, content);
      this.result = { file };
      try {
        await this.app.workspace.getLeaf('tab').openFile(file, { active: true });
      } catch {
        this.result.openFailed = true;
      }
      return this.result;
    } finally {
      if (reservedKey !== undefined) reservations.delete(reservedKey);
      this.busy = false;
    }
  }
}
