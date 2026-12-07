// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { App, TFile } from 'obsidian';



import { PositionNoteModal } from '../src/chess/snapshot-modal';

function modalHarness() {
  const parent = { path: 'Games', children: [] as unknown[] };
  const source = { path: 'Games/Source.md', name: 'Source.md', parent } as unknown as TFile;
  parent.children.push(source);
  const openFile = vi.fn().mockResolvedValue(undefined);
  const create = vi.fn(async (path: string) => ({ path } as TFile));
  const app = {
    vault: {
      getFileByPath: (path: string) => path === source.path ? source : undefined,
      getAbstractFileByPath: (path: string) => path === parent.path ? parent : undefined,
      getRoot: () => ({}), create,
    },
    fileManager: { generateMarkdownLink: () => '[[Source]]' },
    workspace: { getLeaf: vi.fn(() => ({ openFile })) },
  } as unknown as App;
  const modal = new PositionNoteModal(app, source, {
    fen: '8/8/8/3p4/8/8/8/8 b - - 0 17', orientation: 'black', annotations: [],
  });
  modal.open();
  const input = modal.contentEl.querySelector('input')!;
  const buttons = Array.from(modal.contentEl.querySelectorAll('button'));
  const submit = buttons.find(button => button.textContent === 'Create')!;
  const cancel = buttons.find(button => button.textContent === 'Cancel')!;
  return { modal, input, submit, cancel, create, openFile };
}

const settle = async () => { await new Promise(resolve => setTimeout(resolve, 0)); };

describe('position note naming modal', () => {
  it('cancels without writing', () => {
    const h = modalHarness(); h.input.value = 'Position'; h.cancel.click();
    expect(h.create).not.toHaveBeenCalled();
    expect(h.modal.contentEl.childElementCount).toBe(0);
  });
  it('creates on Enter and opens the saved note', async () => {
    const h = modalHarness(); h.input.value = 'Position';
    h.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(h.create).toHaveBeenCalledWith('Games/Position.md', expect.stringContaining('Source: [[Source]]'));
    expect(h.openFile).toHaveBeenCalledOnce();
    expect(h.modal.contentEl.childElementCount).toBe(0);
  });
  it('retains the title and enables correction after validation failure', async () => {
    const h = modalHarness(); h.input.value = '../Escape'; h.submit.click();
    await settle();
    expect(h.input.value).toBe('../Escape');
    expect(h.input.disabled).toBe(false); expect(h.submit.disabled).toBe(false);
    expect(h.modal.contentEl.querySelector('[role="alert"]')!.textContent).toContain('valid note name');
    expect(h.create).not.toHaveBeenCalled(); h.cancel.click();
  });
});

describe('modal error recovery', () => {
  it('keeps title editable after a write failure and allows retry', async () => {
    const h = modalHarness(); h.create.mockRejectedValueOnce(new Error('Disk unavailable'));
    h.input.value = 'Position'; h.submit.click(); await settle();
    expect(h.input.value).toBe('Position'); expect(h.input.disabled).toBe(false);
    expect(h.modal.contentEl.querySelector('[role="alert"]')!.textContent).toBe('Disk unavailable');
    h.submit.click(); await settle();
    expect(h.create).toHaveBeenCalledTimes(2); expect(h.openFile).toHaveBeenCalledOnce();
  });
  it('blocks duplicate submission while writing', async () => {
    const h = modalHarness();
    let release!: (file: TFile) => void;
    h.create.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    h.input.value = 'Position'; h.submit.click();
    expect(h.submit.disabled).toBe(true); expect(h.input.disabled).toBe(true);
    h.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    h.submit.click();
    expect(h.create).toHaveBeenCalledOnce();
    release({ path: 'Games/Position.md' } as TFile); await settle();
    expect(h.openFile).toHaveBeenCalledOnce();
  });
  it('offers the created note after opening fails without submitting creation again', async () => {
    const h = modalHarness(); h.openFile.mockRejectedValueOnce(new Error('Cannot open'));
    h.input.value = 'Position'; h.submit.click(); await settle();
    const link = h.modal.contentEl.querySelector('a')!;
    expect(link.textContent).toBe('Games/Position.md');
    expect(h.submit.disabled).toBe(true);
    h.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    link.click(); await settle();
    expect(h.create).toHaveBeenCalledOnce(); expect(h.openFile).toHaveBeenCalledTimes(2);
    expect(h.modal.contentEl.childElementCount).toBe(0);
  });
  it('does not turn a close during writing into a second creation', async () => {
    const h = modalHarness();
    let release!: (file: TFile) => void;
    h.create.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    h.input.value = 'Position'; h.submit.click(); h.cancel.click();
    release({ path: 'Games/Position.md' } as TFile); await settle();
    expect(h.create).toHaveBeenCalledOnce(); expect(h.openFile).toHaveBeenCalledOnce();
  });
});
