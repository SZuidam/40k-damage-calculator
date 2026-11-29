import { keywordUsage, newKeyword, removeKeywordFromUnits, sortKeywords, type KeywordUsage } from '../state/keywords';
import { ANTI_KEYWORDS, DEFENDER_KEYWORDS, KEYWORD_NAMES, MONSTER_VEHICLE, type Army, type CustomKeyword, type DefenderKeyword, type Unit } from '../types';
import { h } from './dom';
import { confirmDialog, promptName } from './modal';
import { keywordNameError } from './validation';

export interface KeywordsPanelOptions {
  /** Mutated in place: kept sorted by name. */
  keywords: CustomKeyword[];
  /** Read only: to tell which rules use a keyword. */
  armies: readonly Army[];
  /** Mutated in place: deleting a keyword removes it from the units that have it. */
  units: Unit[];
  /** A keyword was added, renamed or deleted (already applied: there is no draft). */
  onChange: () => void;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Why a built-in keyword is locked, as its chip's tooltip. */
function builtinTitle(k: DefenderKeyword): string {
  const locked = 'so it can’t be renamed or deleted.';
  if (MONSTER_VEHICLE.includes(k)) return `Built in: used by Anti-X and the non-Monster / non-Vehicle limits, ${locked}`;
  if ((ANTI_KEYWORDS as readonly DefenderKeyword[]).includes(k)) return `Built in: used by Anti-X, ${locked}`;
  return `Built in: available in every army, ${locked}`;
}

/** "Used by 3 units · 2 rules", or "Not used yet". */
export function usageText(usage: KeywordUsage): string {
  const parts = [usage.units.length > 0 ? count(usage.units.length, 'unit') : '', usage.abilities.length > 0 ? count(usage.abilities.length, 'rule') : ''].filter(Boolean);
  return parts.length === 0 ? 'Not used yet' : `Used by ${parts.join(' · ')}`;
}

/**
 * The Keywords tab of the configuration drawer: the built-in keywords (locked) and the user's own
 * keywords, one global list for every army. Units can carry them (Units tab) and the conditions of
 * abilities can use them ("Gravis units get +1 to hit", "+1 to wound against Terminators").
 * ✎ renames a keyword everywhere at once (units and rules refer to it by id). ✕ deletes it, also
 * from the units that have it, but is disabled while a rule uses it: dropping it from the rule's
 * condition would silently make the rule apply to every unit. Changes apply straight away.
 */
export class KeywordsPanel {
  readonly element: HTMLDivElement;
  private readonly list: HTMLUListElement;
  private readonly empty: HTMLParagraphElement;

  constructor(private readonly options: KeywordsPanelOptions) {
    this.list = h('ul', { class: 'manage-list', 'aria-label': 'Your keywords' });
    this.empty = h('p', { class: 'list-empty' }, 'No keywords of your own yet.');
    const add = h('button', { type: 'button', class: 'button secondary manage-add' }, '+ New keyword');
    add.addEventListener('click', () => void this.create());

    const builtins = h(
      'ul',
      { class: 'keyword-chips', 'aria-label': 'Built-in keywords' },
      ...DEFENDER_KEYWORDS.map((k) => h('li', { class: 'chip keyword-chip', title: builtinTitle(k) }, h('span', { 'aria-hidden': 'true', class: 'keyword-lock' }, '🔒'), KEYWORD_NAMES[k])),
    );

    this.element = h(
      'div',
      { class: 'manage-panel keywords-panel' },
      h(
        'p',
        { class: 'panel-hint' },
        'Keywords such as Gravis or Terminator, for every army. Give them to units in the Units tab, and use them in the When of an ability: “Gravis units get +1 to hit”, “+1 to wound against Terminators”.',
      ),
      h('section', { class: 'settings-section' }, h('h3', {}, 'Built-in'), builtins, h('p', { class: 'panel-hint' }, `Available in every army. Anti-X works with ${ANTI_KEYWORDS.map((k) => KEYWORD_NAMES[k]).join(', ')}.`)),
      h('section', { class: 'settings-section' }, h('h3', {}, 'Your keywords'), this.list, this.empty, h('div', { class: 'panel-actions-group' }, add)),
    );
    this.render();
  }

  /** Redraw the list (usage counts follow the units and rules), then focus `focusSelector` if given. */
  render(focusSelector?: string): void {
    const { keywords } = this.options;
    this.list.replaceChildren(...keywords.map((k) => this.item(k)));
    this.empty.hidden = keywords.length > 0;
    if (focusSelector) this.element.querySelector<HTMLElement>(focusSelector)?.focus();
  }

  private item(keyword: CustomKeyword): HTMLLIElement {
    const { armies, units } = this.options;
    const usage = keywordUsage(keyword.id, armies, units);
    const edit = h('button', { type: 'button', class: 'icon-button', 'data-id': keyword.id, 'data-action': 'edit', 'aria-label': `Rename ${keyword.name}`, title: 'Rename' }, '✎');
    edit.addEventListener('click', () => void this.rename(keyword));

    const blocked = usage.abilities.length > 0;
    const reason = blocked
      ? `Used by ${usage.abilities.map((a) => `${a.ability.name} (${a.from})`).join(', ')}. Remove it from ${usage.abilities.length === 1 ? 'that rule' : 'those rules'} first.`
      : 'Delete';
    const remove = h('button', { type: 'button', class: 'icon-button remove', 'aria-label': `Delete ${keyword.name}`, title: reason, disabled: blocked });
    remove.textContent = '✕';
    if (blocked) remove.setAttribute('aria-describedby', `keyword-blocked-${keyword.id}`);
    remove.addEventListener('click', () => void this.remove(keyword));

    return h(
      'li',
      { class: 'manage-item' },
      h(
        'div',
        { class: 'manage-text' },
        h('span', { class: 'manage-name' }, keyword.name),
        h('span', { class: 'manage-detail' }, usageText(usage)),
        blocked ? h('span', { class: 'visually-hidden', id: `keyword-blocked-${keyword.id}` }, reason) : null,
      ),
      // A disabled button shows no tooltip in every browser: the wrapper carries it too.
      h('div', { class: 'row-actions' }, edit, h('span', { class: 'keyword-remove', title: blocked ? reason : undefined }, remove)),
    );
  }

  private async create(): Promise<void> {
    const { keywords } = this.options;
    const name = await promptName('New keyword', '', { confirmLabel: 'Create', validate: (n) => keywordNameError(n, keywords) });
    if (name === null) return;
    const keyword = newKeyword(name);
    keywords.push(keyword);
    sortKeywords(keywords);
    this.options.onChange();
    this.render(`[data-id="${keyword.id}"][data-action="edit"]`);
  }

  private async rename(keyword: CustomKeyword): Promise<void> {
    const { keywords } = this.options;
    const name = await promptName('Rename keyword', keyword.name, { validate: (n) => keywordNameError(n, keywords, keyword.id) });
    if (name !== null && name !== keyword.name) {
      keyword.name = name;
      sortKeywords(keywords);
      this.options.onChange();
    }
    this.render(`[data-id="${keyword.id}"][data-action="edit"]`);
  }

  private async remove(keyword: CustomKeyword): Promise<void> {
    const { keywords, armies, units } = this.options;
    const usage = keywordUsage(keyword.id, armies, units);
    if (usage.abilities.length > 0) return;
    const n = usage.units.length;
    const note = n === 0 ? '' : ` It is removed from ${n === 1 ? `the unit ${usage.units[0].name}` : `${n} units`}.`;
    const ok = await confirmDialog(`Delete the keyword "${keyword.name}"?${note}`, { confirmLabel: 'Delete', danger: true, title: 'Delete keyword' });
    if (!ok) return;
    removeKeywordFromUnits(keyword.id, units);
    const index = keywords.indexOf(keyword);
    if (index >= 0) keywords.splice(index, 1);
    this.options.onChange();
    this.render('.manage-add');
  }
}
