import { keywordNames, type KeywordNames } from '../state/keywords';
import { abilitySummary } from '../state/unitAbilities';
import type { CustomKeyword, UnitAbility } from '../types';
import { abilityNoun, openAbilityModal, type AbilityScope } from './abilityModal';
import { h } from './dom';
import { renderMarkup } from './markup';
import { confirmDialog } from './modal';

export interface AbilityListOptions {
  /** Mutated in place. */
  abilities: UnitAbility[];
  /** 'unit' for a unit's abilities, 'army' for army rules, 'detachment' for detachment rules. */
  scope: AbilityScope;
  /** Accessible name of the list, e.g. "Abilities of this unit". */
  label: string;
  /** Text of the add button. */
  addLabel: string;
  /** An ability was added, edited or removed. */
  onChange: () => void;
  /** The user's own keywords (read only), for conditions and summaries. */
  keywords: readonly CustomKeyword[];
}

/** "For the unit it leads · Charged · Melee: +1 A". */
export function abilityDetail(a: UnitAbility, scope: AbilityScope, names?: KeywordNames): string {
  return `${scope === 'unit' && a.appliesTo === 'ledUnit' ? 'For the unit it leads · ' : ''}${abilitySummary(a, names)}`;
}

/**
 * A list of abilities with ✎ / ✕ per ability and a "+ New ability" button below, editing them
 * with the ability modal. Used by the unit editor (a unit's abilities), the army editor (army
 * rules) and the detachment modal (detachment rules).
 */
export function abilityList(options: AbilityListOptions): HTMLDivElement {
  const { abilities } = options;
  const list = h('ul', { class: 'manage-list', 'aria-label': options.label });
  const empty = h('p', { class: 'list-empty' }, options.scope === 'unit' ? 'No abilities yet.' : `No ${abilityNoun(options.scope)}s yet.`);
  const add = h('button', { type: 'button', class: 'button secondary ability-list-add' }, options.addLabel);
  const element = h('div', { class: 'ability-manager' }, list, empty, h('div', { class: 'panel-actions-group' }, add));

  const takenNames = (except?: UnitAbility) => abilities.filter((a) => a !== except).map((a) => a.name);
  const modalOptions = (except?: UnitAbility) => ({ scope: options.scope, takenNames: takenNames(except), keywords: options.keywords });
  const names = keywordNames(options.keywords);

  const render = (focusSelector?: string) => {
    list.replaceChildren(
      ...abilities.map((a) => {
        const edit = h('button', { type: 'button', class: 'icon-button', 'data-id': a.id, 'data-action': 'edit', 'aria-label': `Edit ${a.name}`, title: 'Edit' }, '✎');
        const remove = h('button', { type: 'button', class: 'icon-button remove', 'aria-label': `Delete ${a.name}`, title: 'Delete' }, '✕');
        edit.addEventListener('click', async () => {
          const saved = await openAbilityModal(a, modalOptions(a));
          if (saved) {
            Object.assign(a, saved);
            options.onChange();
          }
          render(`[data-id="${a.id}"][data-action="edit"]`);
        });
        remove.addEventListener('click', async () => {
          const noun = abilityNoun(options.scope);
          const ok = await confirmDialog(`Delete the ${noun} "${a.name}"?`, { confirmLabel: 'Delete', danger: true, title: `Delete ${noun}` });
          if (!ok) return;
          abilities.splice(abilities.indexOf(a), 1);
          options.onChange();
          render('.ability-list-add');
        });
        return h(
          'li',
          { class: 'manage-item' },
          h(
            'div',
            { class: 'manage-text' },
            h('span', { class: 'manage-name' }, a.name),
            h('span', { class: 'manage-detail' }, abilityDetail(a, options.scope, names)),
            a.description ? h('details', { class: 'ability-description' }, h('summary', {}, 'Rule text'), h('div', { class: 'markup' }, ...renderMarkup(a.description))) : null,
          ),
          h('div', { class: 'row-actions' }, edit, remove),
        );
      }),
    );
    empty.hidden = abilities.length > 0;
    if (focusSelector) element.querySelector<HTMLElement>(focusSelector)?.focus();
  };

  add.addEventListener('click', async () => {
    const saved = await openAbilityModal(undefined, modalOptions());
    if (!saved) return;
    abilities.push(saved);
    options.onChange();
    render(`[data-id="${saved.id}"][data-action="edit"]`);
  });

  render();
  return element;
}
