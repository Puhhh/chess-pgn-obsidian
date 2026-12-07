import { describe, expect, it, vi } from 'vitest';
import type { App, TFile, TFolder } from 'obsidian';
import { PositionNoteCreation } from '../src/chess/snapshot-creation';
import type { PositionSnapshot } from '../src/chess/snapshot';

const snapshot: PositionSnapshot = {
  fen: '8/8/8/3p4/8/8/8/8 b - - 0 17', orientation: 'black',
  annotations: [{ kind: 'highlight', color: 'orange', square: 'a1' }],
};

function harness(parentPath = 'Games') {
  const root = { path: '/', name: '', children: [] } as unknown as TFolder;
  const parent = parentPath ? { path: parentPath, name: parentPath, children: [] } as unknown as TFolder : root;
  const source = { path: parentPath ? `${parentPath}/Source.md` : 'Source.md', name: 'Source.md', parent } as TFile;
  parent.children.push(source);
  const entries = new Map<string, unknown>([[source.path, source], [parent.path, parent]]);
  const contents = new Map([[source.path, 'original source bytes']]);
  const openFile = vi.fn().mockResolvedValue(undefined);
  const create = vi.fn(async (path: string, text: string) => {
    if (entries.has(path)) throw new Error('Already exists');
    const file = { path, name: path.split('/').pop(), parent } as TFile;
    entries.set(path, file); contents.set(path, text); parent.children.push(file);
    return file;
  });
  const app = {
    vault: {
      getFileByPath: vi.fn((path: string) => entries.get(path)),
      getAbstractFileByPath: vi.fn((path: string) => entries.get(path)),
      getRoot: () => root, create,
    },
    fileManager: { generateMarkdownLink: vi.fn((file: TFile) => `[[${file.path}]]`) },
    workspace: { getLeaf: vi.fn(() => ({ openFile })) },
  } as unknown as App;
  const creation = new PositionNoteCreation(app, source, snapshot);
  return { root, parent, source, entries, contents, app, create, openFile, creation };
}

describe('position note creation', () => {
  it.each(['', 'Games'])('creates beside %s source, links using destination, and opens a new tab', async folder => {
    const h = harness(folder);
    const originalPath = h.source.path;
    const result = await h.creation.create('Position');
    const destination = folder ? `${folder}/Position.md` : 'Position.md';
    expect(result?.file.path).toBe(destination);
    expect(h.create).toHaveBeenCalledOnce();
    expect(h.app.fileManager.generateMarkdownLink).toHaveBeenCalledWith(h.source, destination);
    expect(h.app.workspace.getLeaf).toHaveBeenCalledWith('tab');
    expect(h.openFile).toHaveBeenCalledWith(result?.file, { active: true });
    expect(h.contents.get(originalPath)).toBe('original source bytes');
    expect(h.contents.get(destination)).toContain(`[[${originalPath}]]`);
    expect(h.contents.get(destination)).toContain('"color":"orange"');
  });
  it('uses the originating source even when the active file changes', async () => {
    const h = harness();
    Object.assign(h.app.workspace, { getActiveFile: () => ({ path: 'Other/Active.md' }) });
    await h.creation.create('Position');
    expect(h.create.mock.calls[0][0]).toBe('Games/Position.md');
  });
  it('follows a renamed/moved originating TFile at submission', async () => {
    const h = harness();
    const newParent = { path: 'Moved', children: [h.source] } as unknown as TFolder;
    h.entries.delete(h.source.path);
    h.source.path = 'Moved/Renamed.md'; h.source.parent = newParent;
    h.entries.set(h.source.path, h.source); h.entries.set('Moved', newParent);
    await h.creation.create('Position');
    expect(h.create.mock.calls[0][0]).toBe('Moved/Position.md');
    expect(h.create.mock.calls[0][1]).toContain('[[Moved/Renamed.md]]');
  });
  it('rejects a deleted source, replacement at same path, or missing folder', async () => {
    for (const kind of ['deleted', 'replaced', 'folder']) {
      const h = harness();
      if (kind === 'deleted') h.entries.delete(h.source.path);
      if (kind === 'replaced') h.entries.set(h.source.path, { ...h.source });
      if (kind === 'folder') h.entries.delete(h.parent.path);
      await expect(h.creation.create('Position')).rejects.toThrow('no longer available');
      expect(h.create).not.toHaveBeenCalled();
    }
  });
  it('copies the snapshot before later caller mutations', async () => {
    const h = harness();
    const mark = snapshot.annotations[0];
    mark.color = 'red';
    await h.creation.create('Position');
    expect(h.create.mock.calls[0][1]).toContain('"color":"orange"');
    mark.color = 'orange';
  });
  it('does not write until submission', () => {
    const h = harness();
    expect(h.create).not.toHaveBeenCalled();
    expect(h.contents.size).toBe(1);
  });
});

describe('creation failure boundaries', () => {
  it('rejects preflight collisions without writing', async () => {
    const h = harness();
    h.parent.children.push({ name: 'POSITION.MD' } as TFile);
    await expect(h.creation.create('Position')).rejects.toThrow('already exists');
    expect(h.create).not.toHaveBeenCalled();
  });
  it('handles a write-time collision without replacing anything and permits retry', async () => {
    const h = harness();
    h.create.mockRejectedValueOnce(new Error('Already exists'));
    await expect(h.creation.create('Position')).rejects.toThrow('Already exists');
    expect(h.openFile).not.toHaveBeenCalled();
    await h.creation.create('Other');
    expect(h.create).toHaveBeenCalledTimes(2);
    expect(h.contents.get(h.source.path)).toBe('original source bytes');
  });
  it('prevents duplicate and case-equivalent concurrent creations', async () => {
    const h = harness();
    let release!: (file: TFile) => void;
    h.create.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const first = h.creation.create('Position');
    expect(await h.creation.create('Position')).toBeUndefined();
    const second = new PositionNoteCreation(h.app, h.source, snapshot);
    await expect(second.create('POSITION')).rejects.toThrow('being created');
    release({ path: 'Games/Position.md' } as TFile);
    await first;
    expect(h.create).toHaveBeenCalledOnce();
  });
  it('never retries creation after an opening failure', async () => {
    const h = harness(); h.openFile.mockRejectedValueOnce(new Error('Cannot open'));
    const result = await h.creation.create('Position');
    expect(result?.openFailed).toBe(true);
    expect(result?.file.path).toBe('Games/Position.md');
    expect(await h.creation.create('Another')).toBe(result);
    expect(h.create).toHaveBeenCalledOnce();
    expect(h.openFile).toHaveBeenCalledOnce();
    expect(h.contents.has('Games/Position.md')).toBe(true);
  });
});
