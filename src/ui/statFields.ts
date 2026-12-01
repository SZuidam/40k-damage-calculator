import { sortKeywordRefs } from '../state/keywords';
import { DEFENDER_KEYWORDS, FEEL_NO_PAIN_VALUES, KEYWORD_NAMES, type CustomKeyword, type DefenderKeyword } from '../types';
import { openAbilityValuePopover } from './abilityValuePopover';
import { h, type Option } from './dom';

/** Armour save: 2+ to 7+. A 7+ save can't be rolled on a D6, so the model never passes an armour save (an invulnerable save still can). */
export const SAVE_OPTIONS: Option[] = [
  ...[2, 3, 4, 5, 6].map((v) => ({ value: v, label: `${v}+` })),
  { value: 7, label: '7+' },
];

/** Invulnerable save: None (stored as null, the option value '') or 2++ to 6++. */
export const INVULN_OPTIONS: Option[] = [{ value: '', label: 'None' }, ...[2, 3, 4, 5, 6].map((v) => ({ value: v, label: `${v}++` }))];

/** Feel No Pain X+: 2+ to 6+. */
export const FEEL_NO_PAIN_OPTIONS: Option[] = FEEL_NO_PAIN_VALUES.map((v) => ({ value: v, label: `${v}+` }));

/** The X picked first when Feel No Pain is switched on. */
const DEFAULT_FEEL_NO_PAIN = 5;

/** The core abilities a unit has. */
export interface CoreAbilityValues {
  stealth: boolean;
  feelNoPain: number | null;
}

/**
 * The "Core abilities" pills: Stealth and Feel No Pain X+, pill-shaped checkboxes like the keyword
 * pills (ids `<idPrefix>-stealth` and `<idPrefix>-feel-no-pain`). Ticking Feel No Pain asks for X
 * in a pop-up with a dropdown (2+ … 6+) and only ticks it once X is picked; its pill then reads
 * "Feel No Pain 5+", and clicking it again switches it off. `onChange` gets both values after
 * every change. The pop-up is placed inside `element`, which is positioned for it (see CSS).
 */
export function coreAbilityToggles(idPrefix: string, initial: CoreAbilityValues, onChange: (values: CoreAbilityValues) => void): { element: HTMLDivElement } {
  let feelNoPain = initial.feelNoPain;
  const stealth = h('input', { id: `${idPrefix}-stealth`, type: 'checkbox', class: 'toggle-input', checked: initial.stealth });
  const fnpBox = h('input', { id: `${idPrefix}-feel-no-pain`, type: 'checkbox', class: 'toggle-input', checked: feelNoPain !== null, 'aria-haspopup': 'dialog' });
  const fnpText = h('span', {});
  const fnpPill = h('label', { class: 'toggle-pill', title: 'Each wound this unit would lose is not lost on a roll of X+' }, fnpBox, fnpText);
  const element = h(
    'div',
    { class: 'toggle-pills core-abilities', role: 'group', 'aria-label': 'Core abilities' },
    h('label', { class: 'toggle-pill', title: 'Always has the benefit of cover: ranged attacks against this unit get -1 to hit' }, stealth, h('span', {}, 'Stealth')),
    fnpPill,
  );

  const render = () => {
    fnpBox.checked = feelNoPain !== null;
    fnpText.textContent = feelNoPain === null ? 'Feel No Pain X+' : `Feel No Pain ${feelNoPain}+`;
  };
  const notify = () => onChange({ stealth: stealth.checked, feelNoPain });

  stealth.addEventListener('change', notify);
  fnpBox.addEventListener('click', async (event) => {
    if (feelNoPain !== null) {
      // On: the click unticks it.
      feelNoPain = null;
      render();
      notify();
      return;
    }
    // Off: stay unticked until X is picked.
    event.preventDefault();
    const value = await openAbilityValuePopover({
      container: element,
      anchor: fnpBox,
      placeBy: fnpPill,
      title: 'Feel No Pain X+',
      initial: String(DEFAULT_FEEL_NO_PAIN),
      choices: FEEL_NO_PAIN_OPTIONS,
    });
    if (value === null) return;
    feelNoPain = Number(value);
    render();
    notify();
  });
  render();
  return { element };
}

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
