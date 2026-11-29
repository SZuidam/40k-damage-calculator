import type { Army } from '../types';
import { h } from './dom';

export interface DetachmentPickerOptions {
  /** Prefix of the element ids, e.g. "attacker" gives "attacker-detachments". */
  idPrefix: string;
  /** The side's army (undefined for "No army"); read on every render. */
  army: () => Army | undefined;
  /** The ids of the ticked detachments. */
  selected: () => readonly string[];
  /** A detachment was ticked or unticked: the new ids, in the army's order. */
  onChange: (ids: string[]) => void;
}

/** "No detachment", the one name, or "2 detachments". */
export function detachmentLabel(names: readonly string[]): string {
  if (names.length === 0) return 'No detachment';
  return names.length === 1 ? names[0] : `${names.length} detachments`;
}

/**
 * The "Detachments" field on the main page: a dropdown-style button that opens a popover with a
 * checkbox per detachment of the side's army, so several can be ticked. Arrow keys, Home and End
 * move between the boxes, Space ticks one, Esc, Enter and Tab close the popover (Esc without
 * closing a dialog around it), and so does a click outside. The field is hidden while the army
 * has no detachments.
 */
export class DetachmentPicker {
  readonly element: HTMLDivElement;
  private readonly button: HTMLButtonElement;
  private readonly value: HTMLSpanElement;
  private readonly popover: HTMLDivElement;
  private boxes: HTMLInputElement[] = [];

  constructor(private readonly options: DetachmentPickerOptions) {
    const id = `${options.idPrefix}-detachments`;
    const labelId = `${id}-label`;
    this.value = h('span', { class: 'detachment-value', id: `${id}-value` });
    this.button = h(
      'button',
      { type: 'button', id, class: 'detachment-button', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-controls': `${id}-popover`, 'aria-labelledby': `${labelId} ${this.value.id}` },
      this.value,
      h('span', { class: 'detachment-caret', 'aria-hidden': 'true' }, '▾'),
    );
    this.popover = h('div', { class: 'menu detachment-menu', id: `${id}-popover`, role: 'group', 'aria-labelledby': labelId, hidden: true });
    this.element = h(
      'div',
      { class: 'field picker-field picker-field--detachments', hidden: true },
      h('label', { id: labelId, for: id }, 'Detachments'),
      h('div', { class: 'detachment-host' }, this.button, this.popover),
    );

    this.button.addEventListener('click', () => (this.isOpen ? this.close(true) : this.open(0)));
    this.button.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        this.open(event.key === 'ArrowDown' ? 0 : -1);
      }
    });
    this.popover.addEventListener('keydown', (event) => this.onKeydown(event));
    this.popover.addEventListener('focusout', (event) => {
      // Tab (or a click elsewhere) moved focus out of the popover.
      if (this.isOpen && !this.element.contains(event.relatedTarget as Node | null)) this.close(false);
    });
    this.render();
  }

  get isOpen(): boolean {
    return !this.popover.hidden;
  }

  /** Update the button and (while open) the boxes from the army and the ticked ids; hide the field without detachments. */
  render(): void {
    const detachments = this.options.army()?.detachments ?? [];
    const selected = this.options.selected();
    const ticked = detachments.filter((d) => selected.includes(d.id));
    this.value.textContent = detachmentLabel(ticked.map((d) => d.name));
    this.button.title = ticked.length > 1 ? ticked.map((d) => d.name).join(', ') : '';
    this.element.hidden = detachments.length === 0;
    if (detachments.length === 0) this.close(false);
    else if (this.isOpen) this.syncBoxes();
  }

  /** Open with focus on box `index` (-1 = last). */
  open(index: number): void {
    if ((this.options.army()?.detachments.length ?? 0) === 0) return;
    this.syncBoxes();
    this.popover.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', this.onPointerDown, true);
    this.focusBox(index < 0 ? this.boxes.length - 1 : index);
  }

  close(focusButton: boolean): void {
    if (!this.isOpen) return;
    this.popover.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', this.onPointerDown, true);
    if (focusButton) this.button.focus();
  }

  /** Rebuild the boxes when the detachments changed, else only their ticks (so focus stays). */
  private syncBoxes(): void {
    const detachments = this.options.army()?.detachments ?? [];
    const selected = this.options.selected();
    const same = this.boxes.length === detachments.length && this.boxes.every((b, i) => b.value === detachments[i].id && b.dataset.name === detachments[i].name);
    if (!same) {
      this.boxes = detachments.map((d) => {
        const box = h('input', { id: `${this.button.id}-${d.id}`, type: 'checkbox', class: 'share-check', value: d.id, 'data-name': d.name });
        box.addEventListener('change', () => {
          this.options.onChange(this.boxes.filter((b) => b.checked).map((b) => b.value));
          this.render();
        });
        return box;
      });
      this.popover.replaceChildren(...this.boxes.map((box, i) => h('label', { class: 'detachment-option', for: box.id }, box, h('span', {}, detachments[i].name))));
    }
    for (const box of this.boxes) box.checked = selected.includes(box.value);
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.element.contains(event.target as Node)) this.close(false);
  };

  private focusBox(index: number): void {
    const count = this.boxes.length;
    this.boxes[((index % count) + count) % count]?.focus();
  }

  private onKeydown(event: KeyboardEvent): void {
    const current = this.boxes.indexOf(document.activeElement as HTMLInputElement);
    switch (event.key) {
      case 'ArrowDown':
        this.focusBox(current + 1);
        break;
      case 'ArrowUp':
        this.focusBox(current - 1);
        break;
      case 'Home':
        this.focusBox(0);
        break;
      case 'End':
        this.focusBox(-1);
        break;
      case 'Escape':
      case 'Enter':
        // Close only the popover, not a dialog it sits in; Enter must not submit the page's form.
        event.stopPropagation();
        this.close(true);
        break;
      case 'Tab':
        this.close(false);
        return;
      default:
        return;
    }
    event.preventDefault();
  }
}
