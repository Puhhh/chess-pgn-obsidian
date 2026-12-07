import { vi } from 'vitest';
import type { App } from 'obsidian';
function decorate(el: HTMLElement): HTMLElement {
  Object.assign(el, {
    empty: () => el.replaceChildren(), setText: (text: string) => { el.textContent = text; },
    createEl: (tag: string, opts: { text?: string; cls?: string; attr?: Record<string, string> } = {}) => {
      const child = decorate(document.createElement(tag));
      child.textContent = opts.text ?? ''; child.className = opts.cls ?? '';
      for (const [k, v] of Object.entries(opts.attr ?? {})) child.setAttribute(k, v);
      el.appendChild(child); return child;
    },
    createDiv: (opts: unknown) => el.createEl('div', opts as never),
    createSpan: (opts: unknown) => el.createEl('span', opts as never),
  });
  return el;
}
export class Modal {
  contentEl = decorate(document.createElement('div'));
  titleEl = decorate(document.createElement('h2'));
  constructor(public app: App) {}
  onOpen() {}
  onClose() {}
  open() { document.body.appendChild(this.contentEl); this.onOpen(); }
  close() { this.onClose(); this.contentEl.remove(); }
}
export class Setting {
  constructor(private el: HTMLElement) {}
  setName(_text: string) { return this; }
  addText(cb: (input: unknown) => void) {
    const inputEl = this.el.createEl('input');
    cb({ inputEl, getValue: () => inputEl.value,
      setPlaceholder(value: string) { inputEl.placeholder = value; return this; },
      setDisabled(value: boolean) { inputEl.disabled = value; return this; },
    }); return this;
  }
  addButton(cb: (button: unknown) => void) {
    const buttonEl = this.el.createEl('button');
    cb({ buttonEl,
      setButtonText(value: string) { buttonEl.textContent = value; return this; },
      setCta() { return this; },
      setDisabled(value: boolean) { buttonEl.disabled = value; return this; },
      onClick(fn: () => void) { buttonEl.addEventListener('click', fn); return this; },
    }); return this;
  }
}

export const Notice = vi.fn();
