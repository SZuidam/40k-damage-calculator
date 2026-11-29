import { sortKeywordRefs } from '../state/keywords';
import { DEFENDER_KEYWORDS, KEYWORD_NAMES, type CustomKeyword, type DefenderKeyword } from '../types';
import { h, type Option } from './dom';

/** Armour save: 2+ to 6+, or None (stored as 7). */
export const SAVE_OPTIONS: Option[] = [
  ...[2, 3, 4, 5, 6].map((v) => ({ value: v, label: `${v}+` })),
  { value: 7, label: 'None' },
];

/** Invulnerable save: None (stored as null, the option value '') or 2++ to 6++. */
export const INVULN_OPTIONS: Option[] = [{ value: '', label: 'None' }, ...[2, 3, 4, 5, 6].map((v) => ({ value: v, label: `${v}++` }))];

/** The keywords a unit has: built-in ones and the ids of the user's own. */
export interface KeywordValues {
  keywords: DefenderKeyword[];
  customKeywords: string[];
}

export interface KeywordToggles {
  element: HTMLFieldSetElement;
  /** Check exactly the toggles of `values` (after loading other values). */
  setValues(values: { keywords: readonly DefenderKeyword[]; customKeywords: readonly string[] }): void;
  /**
   * Redraw the pills of the user's own keywords after the keyword list changed (a keyword was
   * added, renamed or deleted), keeping what is checked. Checked ids that are gone are dropped.
   */
  refresh(): void;
}

/**
 * The "Keywords" group: one pill-shaped checkbox per built-in keyword (ids `<idPrefix>-<keyword>`),
 * then one per keyword of `list` (the user's own, ids `<idPrefix>-<keyword id>`), with a hint
 * while there are none. `onChange` gets the checked keywords: built-in ones in DEFENDER_KEYWORDS
 * order, custom ones in the list's order.
 */
export function keywordToggles(idPrefix: string, list: readonly CustomKeyword[], initial: KeywordValues, onChange: (values: KeywordValues) => void): KeywordToggles {
  let customChecked = [...initial.customKeywords];
  const builtinBoxes = DEFENDER_KEYWORDS.map((keyword) => h('input', { id: `${idPrefix}-${keyword}`, type: 'checkbox', class: 'toggle-input', checked: initial.keywords.includes(keyword) }));
  const pills = h('div', { class: 'toggle-pills' });
  const hint = h('p', { class: 'panel-hint keyword-toggles-hint' }, 'Add keywords of your own, like Gravis or Terminator, in the Keywords tab.');
  const element = h('fieldset', { class: 'toggle-group keyword-toggles' }, h('legend', {}, 'Keywords'), pills, hint);

  const values = (): KeywordValues => ({
    keywords: DEFENDER_KEYWORDS.filter((_, i) => builtinBoxes[i].checked),
    customKeywords: sortKeywordRefs(customChecked, list),
  });
  const notify = () => onChange(values());
  builtinBoxes.forEach((box) => box.addEventListener('change', notify));

  const render = () => {
    customChecked = sortKeywordRefs(customChecked, list).filter((id) => list.some((k) => k.id === id));
    const custom = list.map((keyword) => {
      const box = h('input', { id: `${idPrefix}-${keyword.id}`, type: 'checkbox', class: 'toggle-input', checked: customChecked.includes(keyword.id) });
      box.addEventListener('change', () => {
        customChecked = box.checked ? [...customChecked, keyword.id] : customChecked.filter((id) => id !== keyword.id);
        notify();
      });
      return h('label', { class: 'toggle-pill toggle-pill--custom', title: 'A keyword of your own' }, box, h('span', {}, keyword.name));
    });
    pills.replaceChildren(...DEFENDER_KEYWORDS.map((keyword, i) => h('label', { class: 'toggle-pill' }, builtinBoxes[i], h('span', {}, KEYWORD_NAMES[keyword]))), ...custom);
    hint.hidden = list.length > 0;
  };
  render();

  return {
    element,
    setValues(next) {
      builtinBoxes.forEach((box, i) => (box.checked = next.keywords.includes(DEFENDER_KEYWORDS[i])));
      customChecked = [...next.customKeywords];
      render();
    },
    refresh() {
      const before = customChecked.length;
      render();
      if (customChecked.length !== before) notify();
    },
  };
}
