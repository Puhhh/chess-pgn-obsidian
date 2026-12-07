import { App, Modal, Notice, Setting, type ButtonComponent, type TFile, type TextComponent } from 'obsidian';

import type { PositionSnapshot } from './snapshot';
import { PositionNoteCreation } from './snapshot-creation';

let nextErrorId = 0;

export class PositionNoteModal extends Modal {
  private readonly creation: PositionNoteCreation;
  private closed = false;
  private submitting = false;
  private complete = false;

  constructor(app: App, source: TFile, snapshot: PositionSnapshot) {
    super(app);
    this.creation = new PositionNoteCreation(app, source, snapshot);
  }

  onOpen(): void {
    this.titleEl.setText('Create position note');
    let title: TextComponent;
    let submit: ButtonComponent;
    let cancel: ButtonComponent;
    const errorId = `chess-position-note-error-${++nextErrorId}`;
    new Setting(this.contentEl).setName('Note name').addText(input => {
      title = input;
      input.setPlaceholder('Position name');
      input.inputEl.setAttribute('aria-label', 'Note name');
      input.inputEl.setAttribute('aria-describedby', errorId);
    });
    const errorEl = this.contentEl.createDiv({ cls: 'chess-position-note-error', attr: { role: 'alert' } });
    errorEl.id = errorId;
    const performSubmit = async (): Promise<void> => {
      if (this.closed || this.submitting || this.complete) return;
      this.submitting = true;
      title.setDisabled(true);
      submit.setDisabled(true);
      errorEl.empty();
      try {
        const result = await this.creation.create(title.getValue());
        if (!result) return;
        this.complete = true;
        if (result.openFailed) {
          if (this.closed) {
            new Notice(`Position note created at ${result.file.path}, but could not be opened.`, 0);
            return;
          }
          errorEl.createSpan({ text: 'Note created, but could not be opened: ' });
          const link = errorEl.createEl('a', { text: result.file.path, attr: { href: '#' } });
          link.addEventListener('click', event => {
            event.preventDefault();
            void this.app.workspace.getLeaf('tab').openFile(result.file, { active: true }).then(
              () => this.close(),
              () => new Notice(`Could not open ${result.file.path}.`),
            );
          });
          cancel.setButtonText('Close');
        } else {
          this.close();
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Could not create the position note.';
        if (this.closed) new Notice(message);
        else errorEl.setText(message);
      } finally {
        this.submitting = false;
        if (!this.closed && !this.complete) {
          title.setDisabled(false);
          submit.setDisabled(false);
          title.inputEl.focus();
        }
      }
    };
    new Setting(this.contentEl)
      .addButton(button => {
        submit = button.setButtonText('Create').setCta().onClick(() => { void performSubmit(); });
      })
      .addButton(button => {
        cancel = button.setButtonText('Cancel').onClick(() => this.close());
      });
    title!.inputEl.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        void performSubmit();
      }
    });
    title!.inputEl.focus();
  }

  onClose(): void {
    this.closed = true;
    this.contentEl.empty();
  }
}
