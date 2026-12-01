import { keywordName, keywordRefs, sortKeywordRefs } from '../state/keywords';
import { defenderOf } from '../state/loadout';
import type { CoreAbilityGrant, SourcedAbility } from '../state/unitAbilities';
import type { CustomKeyword, DefenderSelection, Unit } from '../types';
import { field, h, numberValue, setFieldError } from './dom';
import { validateDefender } from './validation';

export interface DefenderPanel {
  /** Redraw the stat line and validation after another unit was picked or the unit changed. */
  render(): void;
}

/** "Shadowmark Talon" / "Shadowmark Talon and Stealthy": the names of the rules a granted core ability comes from. */
const sourceNames = (sources: readonly SourcedAbility[]) => [...new Set(sources.map((s) => (s.origin === 'defender' ? s.ability.name : s.from)))].join(' and ');

/**
 * The defender below its unit picker: the number of models (the only thing set here) and the
 * picked unit's stat line (with its core abilities FNP and Stealth) as read-only chips plus its
 * keywords (built-in, then the user's own from `keywords`). The stats are edited in the Units tab. Edits mutate `selection.models` in place
 * and call `onChange`. `granted` gives the core abilities the defender's active rules grant
 * (see grantedCoreAbilities): the FNP and Stealth chips show the effective ones, naming the rule
 * they come from when it beats the unit's own.
 */
export function renderDefenderPanel(
  container: HTMLElement,
  selection: DefenderSelection,
  unit: () => Unit | undefined,
  onChange: () => void,
  keywords: readonly CustomKeyword[] = [],
  granted: () => CoreAbilityGrant<SourcedAbility> = () => ({ stealth: [], feelNoPain: null }),
): DefenderPanel {
  const models = h('input', { id: 'def-models', type: 'number', inputmode: 'numeric', min: 1, max: 40, value: selection.models });
  const stats = h('div', { class: 'stat-chips defender-stats', 'aria-label': 'Stats of the defending unit' });
  const errors = h('p', { class: 'row-errors', id: 'def-errors', 'aria-live': 'polite' });

  const render = () => {
    // A pick sets the size: show it, but never overwrite what the user is typing.
    if (document.activeElement !== models && !Object.is(numberValue(models), selection.models)) models.value = String(selection.models);
    const u = unit();
    if (!u) {
      stats.replaceChildren(h('span', { class: 'chips-empty' }, 'Pick a unit to see its stats.'));
      setFieldError(models, undefined);
      models.removeAttribute('aria-describedby');
      errors.textContent = '';
      return;
    }
    const keywordText = sortKeywordRefs(keywordRefs(u), keywords)
      .map((ref) => keywordName(ref, keywords))
      .join(', ');
    const chip = (label: string, value: string, title: string) =>
      h('span', { class: 'chip', title }, h('span', { class: 'chip-label' }, label), ' ', value);
    const rules = granted();
    const effective = defenderOf(u, selection.models, rules);
    const fnp = effective.feelNoPain;
    // The unit's own Feel No Pain wins a tie: a rule is only named when it is better.
    const fnpFrom = rules.feelNoPain !== null && fnp === rules.feelNoPain.on && fnp !== u.feelNoPain ? `, from ${sourceNames([rules.feelNoPain.from])}` : '';
    const stealthFrom = !u.stealth && rules.stealth.length > 0 ? `, from ${sourceNames(rules.stealth)}` : '';
    stats.replaceChildren(
      chip('T', String(u.toughness), 'Toughness'),
      chip('Sv', `${u.save}+`, u.save >= 7 ? "Armour save 7+: can't be rolled on a D6, so it never passes" : 'Armour save'),
      ...(u.invuln === null ? [] : [chip('Inv', `${u.invuln}++`, 'Invulnerable save')]),
      chip('W', String(u.wounds), 'Wounds per model'),
      ...(fnp === null ? [] : [chip('FNP', `${fnp}+`, `Feel No Pain ${fnp}+${fnpFrom}: each wound this unit would lose is not lost on a roll of ${fnp}+`)]),
      ...(effective.stealth ? [h('span', { class: 'chip', title: `Stealth${stealthFrom}: always has the benefit of cover, so ranged attacks against this unit get -1 to hit` }, 'Stealth')] : []),
      ...(keywordText === '' ? [] : [h('span', { class: 'row-abilities' }, h('span', { class: 'visually-hidden' }, 'Keywords: '), keywordText)]),
    );
    const result = validateDefender(defenderOf(u, selection.models));
    setFieldError(models, result.models);
    if (result.models) models.setAttribute('aria-describedby', errors.id);
    else models.removeAttribute('aria-describedby');
    errors.textContent = Object.values(result).join(' · ');
  };

  models.addEventListener('input', () => {
    selection.models = numberValue(models);
    render();
    onChange();
  });

  container.append(h('div', { class: 'defender-body' }, field('Models', models, 'field--count'), stats), errors);
  render();
  return { render };
}
