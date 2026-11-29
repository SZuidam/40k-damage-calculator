import { byName } from '../state/presets';
import { armySummary, copyArmy, copyDetachment, deleteArmy, detachmentSummary, newArmy, newDetachment, sameArmy, unitsInArmy } from '../state/units';
import type { Army, CustomKeyword, Detachment, Unit } from '../types';
import { abilityList } from './abilityList';
import { field, h, setFieldError } from './dom';
import { MAX_PRESET_NAME, confirmDialog, openModal } from './modal';
import { detachmentNameError, hasErrors, validateAbilities, validateArmy } from './validation';

export interface ArmiesPanelOptions {
  /** Mutated in place. */
  armies: Army[];
  /** Mutated in place: deleting an army moves its units to "No army". */
  units: Unit[];
  /** Armies changed (added, edited, deleted). */
  onChange: () => void;
  /** Read only: the user's own keywords, for the conditions of army and detachment rules. */
  keywords: readonly CustomKeyword[];
}

/**
 * The Armies tab of the configuration drawer: the armies by name with ✎ / ✕, and "+ New army".
 * ✎ and "+ New army" replace the list with an editor that works on a draft copy (name, army
 * rules and detachments): Save writes it back, Back discards it. A detachment is edited in a
 * modal on its own copy; OK writes it into the draft.
 */
export class ArmiesPanel {
  readonly element: HTMLDivElement;
  private readonly listView: HTMLDivElement;
  private readonly editorView: HTMLDivElement;
  private readonly list: HTMLUListElement;
  private readonly empty: HTMLParagraphElement;
  private editing = false;

  constructor(private readonly options: ArmiesPanelOptions) {
    this.list = h('ul', { class: 'manage-list', 'aria-label': 'Armies' });
    this.empty = h('p', { class: 'list-empty' }, 'No armies yet.');
    const addArmy = h('button', { type: 'button', class: 'button secondary manage-add' }, '+ New army');
    addArmy.addEventListener('click', () => this.openEditor(newArmy(), true));

    this.listView = h(
      'div',
      { class: 'manage-panel' },
      h(
        'p',
        { class: 'panel-hint' },
        'Define your armies: their army rules, which every unit of the army has, and their detachments, each with its own rules. Tick the detachments you field on the main page. Units are assigned to an army in the Units tab.',
      ),
      this.list,
      this.empty,
      h('div', { class: 'panel-actions-group' }, addArmy),
    );
    this.editorView = h('div', { class: 'unit-editor', hidden: true });
    this.element = h('div', { class: 'units-panel armies-panel' }, this.listView, this.editorView);
    this.render();
  }

  /** Redraw the list view (not the editor), then focus the element matching `focusSelector` if given. */
  render(focusSelector?: string): void {
    const { armies } = this.options;
    this.list.replaceChildren(...byName(armies).map((a) => this.item(a)));
    this.empty.hidden = armies.length > 0;
    if (focusSelector && !this.editing) this.element.querySelector<HTMLElement>(focusSelector)?.focus();
  }

  private item(army: Army): HTMLLIElement {
    const edit = h('button', { type: 'button', class: 'icon-button', 'data-id': army.id, 'data-action': 'edit', 'aria-label': `Edit ${army.name}`, title: 'Edit' }, '✎');
    const remove = h('button', { type: 'button', class: 'icon-button remove', 'aria-label': `Delete ${army.name}`, title: 'Delete' }, '✕');
    edit.addEventListener('click', () => this.openEditor(copyArmy(army), false));
    remove.addEventListener('click', async () => {
      const count = unitsInArmy(this.options.units, army.id);
      const note = count === 0 ? '' : ` Its ${count === 1 ? 'unit stays' : `${count} units stay`}, without an army.`;
      const ok = await confirmDialog(`Delete the army "${army.name}" with its rules and detachments?${note}`, { confirmLabel: 'Delete', danger: true, title: 'Delete army' });
      if (!ok) return;
      deleteArmy(this.options.armies, this.options.units, army.id);
      this.options.onChange();
      this.render('.manage-add');
    });
    return h(
      'li',
      { class: 'manage-item' },
      h('div', { class: 'manage-text' }, h('span', { class: 'manage-name' }, army.name), h('span', { class: 'manage-detail' }, armySummary(army, this.options.units))),
      h('div', { class: 'row-actions' }, edit, remove),
    );
  }

  // ---------- army editor ----------

  /** Replace the list with an editor on `draft` (a copy; `isNew` when it isn't in the list yet). */
  private openEditor(draft: Army, isNew: boolean): void {
    const { armies } = this.options;
    const original = copyArmy(draft);
    const id = (name: string) => `army-editor-${name}`;
    // Only flag the name once the user has touched it, so a new army doesn't open red.
    let nameTouched = !isNew;

    const name = h('input', { id: id('name'), type: 'text', value: draft.name, autocomplete: 'off', maxlength: MAX_PRESET_NAME, placeholder: 'e.g. Space Marines' });
    const errors = h('p', { class: 'row-errors', id: id('errors'), 'aria-live': 'polite' });
    const detachmentList = h('ul', { class: 'manage-list', 'aria-label': 'Detachments of this army' });
    const noDetachments = h('p', { class: 'list-empty' }, 'No detachments yet.');
    const addDetachment = h('button', { type: 'button', class: 'button secondary army-add-detachment' }, '+ New detachment');
    const back = h('button', { type: 'button', class: 'button secondary' }, '‹ Back');
    const saveButton = h('button', { type: 'submit', class: 'button primary' }, isNew ? 'Create' : 'Save');

    /** Names of the other armies. */
    const takenArmyNames = () => armies.filter((a) => a.id !== draft.id).map((a) => a.name);

    const keywords = this.options.keywords;
    const keywordIds = () => keywords.map((k) => k.id);
    const validate = () => {
      const result = validateArmy(draft, takenArmyNames(), keywordIds());
      const nameError = nameTouched ? result.name : undefined;
      setFieldError(name, nameError);
      if (nameError) name.setAttribute('aria-describedby', errors.id);
      else name.removeAttribute('aria-describedby');
      errors.textContent = Object.entries(result)
        .filter(([key]) => key !== 'name' || nameTouched)
        .map(([, message]) => message)
        .join(' · ');
      saveButton.disabled = hasErrors(result);
      return result;
    };
    name.addEventListener('input', () => {
      nameTouched = true;
      draft.name = name.value;
      validate();
    });

    /** Names of the draft's detachments other than `except`. */
    const takenDetachmentNames = (except?: Detachment) => draft.detachments.filter((d) => d !== except).map((d) => d.name);

    const renderDetachments = (focusSelector?: string) => {
      detachmentList.replaceChildren(
        ...draft.detachments.map((d) => {
          const edit = h('button', { type: 'button', class: 'icon-button', 'data-id': d.id, 'data-action': 'edit', 'aria-label': `Edit ${d.name}`, title: 'Edit' }, '✎');
          const remove = h('button', { type: 'button', class: 'icon-button remove', 'aria-label': `Delete ${d.name}`, title: 'Delete' }, '✕');
          edit.addEventListener('click', async () => {
            const saved = await openDetachmentModal(copyDetachment(d), false, takenDetachmentNames(d), keywords);
            if (saved) Object.assign(d, saved);
            renderDetachments(`[data-id="${d.id}"][data-action="edit"]`);
            validate();
          });
          remove.addEventListener('click', async () => {
            const ok = await confirmDialog(`Delete the detachment "${d.name}" and its rules?`, { confirmLabel: 'Delete', danger: true, title: 'Delete detachment' });
            if (!ok) return;
            draft.detachments.splice(draft.detachments.indexOf(d), 1);
            renderDetachments('.army-add-detachment');
            validate();
          });
          return h(
            'li',
            { class: 'manage-item' },
            h('div', { class: 'manage-text' }, h('span', { class: 'manage-name' }, d.name), h('span', { class: 'manage-detail' }, detachmentSummary(d))),
            h('div', { class: 'row-actions' }, edit, remove),
          );
        }),
      );
      noDetachments.hidden = draft.detachments.length > 0;
      if (focusSelector) this.editorView.querySelector<HTMLElement>(focusSelector)?.focus();
    };

    addDetachment.addEventListener('click', async () => {
      const saved = await openDetachmentModal(newDetachment(), true, takenDetachmentNames(), keywords);
      if (!saved) return;
      draft.detachments.push(saved);
      renderDetachments(`[data-id="${saved.id}"][data-action="edit"]`);
      validate();
    });

    const closeEditor = (focusSelector: string) => {
      this.editing = false;
      this.editorView.hidden = true;
      this.editorView.replaceChildren();
      this.listView.hidden = false;
      this.render(focusSelector);
    };
    const focusAfter = isNew ? '.manage-add' : `[data-id="${draft.id}"][data-action="edit"]`;

    back.addEventListener('click', async () => {
      if (!sameArmy(draft, original)) {
        const ok = await confirmDialog(isNew ? 'Discard this new army?' : `Discard the changes to "${original.name}"?`, { confirmLabel: 'Discard', danger: true, title: 'Unsaved changes' });
        if (!ok) return;
      }
      closeEditor(focusAfter);
    });

    const form = h(
      'form',
      { class: 'unit-editor-form', novalidate: true, 'aria-labelledby': id('title') },
      h('div', { class: 'unit-editor-head' }, back, h('h3', { id: id('title') }, isNew ? 'New army' : 'Edit army'), saveButton),
      h('div', { class: 'unit-editor-names' }, field('Name', name, 'field--name')),
      errors,
      h(
        'section',
        { class: 'settings-section unit-weapons unit-abilities' },
        h('h3', {}, 'Army rules'),
        h('p', { class: 'panel-hint' }, 'Rules every unit of this army has when it attacks (or, for defensive effects, defends).'),
        abilityList({
          abilities: draft.abilities,
          scope: 'army',
          label: 'Army rules of this army',
          addLabel: '+ New army rule',
          onChange: () => validate(),
          keywords,
        }),
      ),
      h(
        'section',
        { class: 'settings-section unit-weapons army-detachments' },
        h('h3', {}, 'Detachments'),
        h(
          'p',
          { class: 'panel-hint' },
          'Each detachment has its own rules. On the main page you tick the detachments you field: their rules apply on top of the army rules. Names must be unique within the army.',
        ),
        detachmentList,
        noDetachments,
        h('div', { class: 'panel-actions-group' }, addDetachment),
      ),
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      nameTouched = true;
      if (hasErrors(validate())) return;
      const saved = copyArmy({ ...draft, name: draft.name.trim(), detachments: draft.detachments.map((d) => ({ ...d, name: d.name.trim() })) });
      const existing = armies.find((a) => a.id === draft.id);
      if (existing) Object.assign(existing, saved);
      else armies.push(saved);
      this.options.onChange();
      closeEditor(`[data-id="${saved.id}"][data-action="edit"]`);
    });

    this.editing = true;
    this.listView.hidden = true;
    this.editorView.replaceChildren(form);
    this.editorView.hidden = false;
    renderDetachments();
    validate();
    name.focus();
  }
}

let detachmentCounter = 0;

/**
 * Create (`isNew`) or edit a detachment in a modal: its name (not one of `takenNames`) and its
 * rules, edited on `draft` (a copy), whose conditions can use `keywords`. Resolves the draft on OK,
 * or null on Cancel (nothing changes).
 */
function openDetachmentModal(draft: Detachment, isNew: boolean, takenNames: readonly string[], keywords: readonly CustomKeyword[]): Promise<Detachment | null> {
  detachmentCounter += 1;
  const inputId = `detachment-modal-${detachmentCounter}-name`;
  let nameInput: HTMLInputElement | undefined;
  return openModal<Detachment | null>({
    title: isNew ? 'New detachment' : 'Edit detachment',
    cancelValue: null,
    className: 'modal--wide',
    initialFocus: () => nameInput,
    content: (close) => {
      // Only flag the name once the user has touched it, so a new detachment doesn't open red.
      let nameTouched = !isNew;
      const name = h('input', { id: inputId, type: 'text', value: draft.name, autocomplete: 'off', maxlength: MAX_PRESET_NAME, placeholder: 'e.g. Gladius Task Force' });
      nameInput = name;
      const errors = h('p', { class: 'row-errors', id: `${inputId}-errors`, 'aria-live': 'polite' });
      const cancel = h('button', { type: 'button', class: 'button secondary' }, 'Cancel');
      const ok = h('button', { type: 'submit', class: 'button primary' }, isNew ? 'Add' : 'OK');
      cancel.addEventListener('click', () => close(null));

      /** Whether the detachment can be confirmed; shows the problems (the name's only once touched). */
      const validate = (): boolean => {
        const nameProblem = detachmentNameError(draft.name, takenNames);
        const rulesProblem = validateAbilities(draft.abilities, keywords.map((k) => k.id));
        const shownName = nameTouched ? nameProblem : undefined;
        errors.textContent = [shownName, rulesProblem].filter(Boolean).join(' · ');
        setFieldError(name, shownName);
        if (shownName) name.setAttribute('aria-describedby', errors.id);
        else name.removeAttribute('aria-describedby');
        ok.disabled = nameProblem !== undefined || rulesProblem !== undefined;
        return !ok.disabled;
      };
      name.addEventListener('input', () => {
        nameTouched = true;
        draft.name = name.value;
        validate();
      });

      const form = h(
        'form',
        { class: 'modal-body', novalidate: true },
        field('Name', name, 'field--name'),
        errors,
        h('h3', { class: 'detachment-rules-title' }, 'Detachment rules'),
        h('p', { class: 'modal-hint' }, 'Rules every unit of the army has while this detachment is ticked on the main page.'),
        abilityList({
          abilities: draft.abilities,
          scope: 'detachment',
          label: 'Rules of this detachment',
          addLabel: '+ New detachment rule',
          onChange: () => validate(),
          keywords,
        }),
        h('div', { class: 'modal-actions' }, cancel, ok),
      );
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        nameTouched = true;
        if (validate()) close({ ...draft, name: draft.name.trim() });
      });
      validate();
      return form;
    },
  });
}
