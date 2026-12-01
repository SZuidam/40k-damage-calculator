import { UNKNOWN_KEYWORD, isBuiltinKeyword, keywordNames, sortKeywordRefs } from '../state/keywords';
import { BUILTIN_CONDITIONS, conditionSummary, copyAbility, emptyGrant, hasDefensiveEffect, isCoreAbilityEffect, isDefensiveOnly, newAbility, sortConditions } from '../state/unitAbilities';
import { DEFENDER_KEYWORDS, KEYWORD_NAMES, WEAPON_TYPE_NAMES, type AbilityEffect, type AbilityTarget, type CustomKeyword, type KeywordRef, type UnitAbility, type WeaponType } from '../types';
import { h, select, setFieldError, type Option, type OptionGroup } from './dom';
import { openModal } from './modal';
import { renderMarkup } from './markup';
import { FEEL_NO_PAIN_OPTIONS } from './statFields';
import { MAX_DESCRIPTION, MAX_EFFECTS, MAX_WEAPON_NAME, hasErrors, validateAbility } from './validation';
import { weaponAbilityEditor } from './weaponAbilityEditor';

/** Whose abilities: a unit's, an army's (army rules) or a detachment's (detachment rules). */
export type AbilityScope = 'unit' | 'army' | 'detachment';

/** "ability", "army rule" or "detachment rule". */
export function abilityNoun(scope: AbilityScope): string {
  return scope === 'army' ? 'army rule' : scope === 'detachment' ? 'detachment rule' : 'ability';
}

export interface AbilityModalOptions {
  /**
   * 'unit' asks whom the ability helps (the unit or the unit it leads); army and detachment rules
   * always help the unit. Only army and detachment rules ask which units and which built-in
   * conditions (half range, charged) they need: a unit's ability is its own.
   */
  scope: AbilityScope;
  /** Names the ability may not have (the other abilities of the same unit, army or detachment). */
  takenNames: readonly string[];
  /** The user's own keywords, offered for the Units and Target conditions next to the built-in ones. */
  keywords?: readonly CustomKeyword[];
}

/** The effect choices of the "Effect" dropdown, each a kind with its first field fixed. */
const EFFECT_CHOICES: { value: string; label: string; create: () => AbilityEffect; matches: (e: AbilityEffect) => boolean }[] = [
  { value: 'attacks', label: 'Attacks +X', create: () => ({ kind: 'stat', stat: 'attacks', amount: 1 }), matches: (e) => e.kind === 'stat' && e.stat === 'attacks' },
  { value: 'strength', label: 'Strength +X', create: () => ({ kind: 'stat', stat: 'strength', amount: 1 }), matches: (e) => e.kind === 'stat' && e.stat === 'strength' },
  { value: 'damage', label: 'Damage +X', create: () => ({ kind: 'stat', stat: 'damage', amount: 1 }), matches: (e) => e.kind === 'stat' && e.stat === 'damage' },
  { value: 'ap', label: 'Improve AP by X', create: () => ({ kind: 'ap', amount: 1 }), matches: (e) => e.kind === 'ap' },
  { value: 'hit', label: 'Hit roll modifier', create: () => ({ kind: 'roll', roll: 'hit', amount: 1 }), matches: (e) => e.kind === 'roll' && e.roll === 'hit' },
  { value: 'wound', label: 'Wound roll modifier', create: () => ({ kind: 'roll', roll: 'wound', amount: 1 }), matches: (e) => e.kind === 'roll' && e.roll === 'wound' },
  { value: 'critical-hit', label: 'Critical hits on', create: () => ({ kind: 'critical', roll: 'hit', on: 5 }), matches: (e) => e.kind === 'critical' && e.roll === 'hit' },
  { value: 'critical-wound', label: 'Critical wounds on', create: () => ({ kind: 'critical', roll: 'wound', on: 5 }), matches: (e) => e.kind === 'critical' && e.roll === 'wound' },
  { value: 'reroll-hit', label: 'Re-roll hits', create: () => ({ kind: 'reroll', roll: 'hit', which: 'ones' }), matches: (e) => e.kind === 'reroll' && e.roll === 'hit' },
  { value: 'reroll-wound', label: 'Re-roll wounds', create: () => ({ kind: 'reroll', roll: 'wound', which: 'ones' }), matches: (e) => e.kind === 'reroll' && e.roll === 'wound' },
  { value: 'reroll-damage', label: 'Re-roll damage', create: () => ({ kind: 'rerollDamage' }), matches: (e) => e.kind === 'rerollDamage' },
  { value: 'grant', label: 'Gain weapon abilities', create: emptyGrant, matches: (e) => e.kind === 'grant' },
  { value: 'mortal-wounds', label: 'Inflict mortal wounds', create: () => ({ kind: 'mortalWounds', on: 4, perSuccess: '1' }), matches: (e) => e.kind === 'mortalWounds' },
  { value: 'wound-penalty', label: 'Defensive: enemy -1 to wound', create: () => ({ kind: 'woundPenalty', strongerOnly: true }), matches: (e) => e.kind === 'woundPenalty' },
  { value: 'stealth', label: 'Defensive: Stealth', create: () => ({ kind: 'stealth' }), matches: (e) => e.kind === 'stealth' },
  { value: 'feel-no-pain', label: 'Defensive: Feel No Pain X+', create: () => ({ kind: 'feelNoPain', on: 5 }), matches: (e) => e.kind === 'feelNoPain' },
];

const AMOUNT_OPTIONS = [1, 2, 3, 4, 5, 6].map((v) => ({ value: v, label: `+${v}` }));
const AP_AMOUNT_OPTIONS = [1, 2, 3, 4, 5, 6].map((v) => ({ value: v, label: String(v) }));
const MODIFIER_OPTIONS = [
  { value: 1, label: '+1' },
  { value: -1, label: '-1' },
];
const THRESHOLD_OPTIONS = [5, 4, 3, 2].map((v) => ({ value: v, label: `${v}+` }));
const D6_OPTIONS = [6, 5, 4, 3, 2].map((v) => ({ value: v, label: `${v}+` }));
const REROLL_OPTIONS = [
  { value: 'ones', label: 'of 1' },
  { value: 'failed', label: 'that failed' },
];
const PENALTY_OPTIONS = [
  { value: 'stronger', label: 'if S > T' },
  { value: 'always', label: 'always' },
];

let modalCounter = 0;

/** A group of radio pills joined into one segmented control. */
function segmented<T extends string>(name: string, legend: string, choices: { value: T; label: string }[], value: T, onChange: (value: T) => void): HTMLFieldSetElement {
  const pills = choices.map((c) => {
    const radio = h('input', { id: `${name}-${c.value}`, type: 'radio', name, value: c.value, class: 'toggle-input', checked: c.value === value });
    radio.addEventListener('change', () => radio.checked && onChange(c.value));
    return h('label', { class: 'toggle-pill' }, radio, h('span', {}, c.label));
  });
  return h('fieldset', { class: 'toggle-group segmented' }, h('legend', {}, legend), h('div', { class: 'toggle-pills' }, ...pills));
}

/**
 * Create (no `initial`) or edit a unit ability, army rule or detachment rule in a modal: its name, an optional
 * description (with markup and a live preview), whom it helps (units only), when it applies
 * (weapon type and target keyword; for army and detachment rules also unit keywords and built-in
 * conditions) and its effects. Every ability is also a toggle on the main page. Resolves the
 * saved ability, or null when cancelled. A keyword the condition uses that no longer exists
 * shows as "Unknown keyword" (flagged by validation) so it can be removed.
 */
export function openAbilityModal(initial: UnitAbility | undefined, options: AbilityModalOptions): Promise<UnitAbility | null> {
  const draft = initial ? copyAbility(initial) : newAbility();
  const isRule = options.scope !== 'unit';
  if (isRule) draft.appliesTo = 'unit';
  // A unit's ability has no unit keyword or built-in condition filters (see toUnit).
  else draft.when = { ...draft.when, conditions: [], unitKeywords: [] };
  modalCounter += 1;
  const id = (name: string) => `ability-modal-${modalCounter}-${name}`;
  let nameInput: HTMLInputElement | undefined;
  const noun = abilityNoun(options.scope);
  const keywords = options.keywords ?? [];
  const keywordIds = keywords.map((k) => k.id);
  const names = keywordNames(keywords);
  const isKnown = (ref: KeywordRef) => isBuiltinKeyword(ref) || keywordIds.includes(ref);

  return openModal<UnitAbility | null>({
    title: initial ? `Edit ${noun}` : `New ${noun}`,
    cancelValue: null,
    className: 'modal--wide',
    initialFocus: () => nameInput,
    content: (close) => {
      const name = h('input', { id: id('name'), type: 'text', value: draft.name, autocomplete: 'off', maxlength: MAX_WEAPON_NAME, placeholder: 'e.g. Shock Assault' });
      nameInput = name;
      const description = h('textarea', { id: id('description'), class: 'ability-description-input', rows: 5, maxlength: MAX_DESCRIPTION, placeholder: 'Optional: the rule text, for your own reference' });
      description.value = draft.description;
      const descriptionCount = h('span', { class: 'field-count', id: id('description-count') });
      const descriptionPreview = h('div', { class: 'markup ability-description-preview', 'aria-label': 'Preview of the description' });
      description.setAttribute('aria-describedby', `${id('description-hint')} ${descriptionCount.id}`);
      const renderDescription = () => {
        descriptionCount.textContent = `${draft.description.length} / ${MAX_DESCRIPTION}`;
        descriptionPreview.replaceChildren(...renderMarkup(draft.description));
        descriptionPreview.hidden = draft.description.trim() === '';
      };
      const errors = h('p', { class: 'row-errors', id: id('errors'), 'aria-live': 'polite' });
      const cancel = h('button', { type: 'button', class: 'button secondary' }, 'Cancel');
      const save = h('button', { type: 'submit', class: 'button primary' }, initial ? 'Save' : 'Create');
      cancel.addEventListener('click', () => close(null));

      // ---------- when ----------
      const summary = h('p', { class: 'modal-hint ability-when-summary', 'aria-live': 'polite' });
      const togglePill = (inputId: string, label: string, title: string, checked: boolean, onChange: (checked: boolean) => void) => {
        const box = h('input', { id: inputId, type: 'checkbox', class: 'toggle-input', checked });
        box.addEventListener('change', () => {
          onChange(box.checked);
          validate();
        });
        return h('label', { class: 'toggle-pill', title }, box, h('span', {}, label));
      };
      const builtins = BUILTIN_CONDITIONS.map(({ key, toggle: label }) =>
        togglePill(id(`condition-${key}`), label, `Only while “${label}” is on on the main page.`, draft.when.conditions.includes(key), (on) => {
          draft.when.conditions = sortConditions(on ? [...draft.when.conditions, key] : draft.when.conditions.filter((k) => k !== key));
        }),
      );
      const needs = isRule ? h('fieldset', { class: 'toggle-group ability-needs' }, h('legend', {}, 'Needs (all must be on)'), h('div', { class: 'toggle-pills' }, ...builtins)) : null;

      // "Unit has keyword": any of the ticked keywords; none ticked is every unit.
      const unitChoices: KeywordRef[] = [...DEFENDER_KEYWORDS, ...keywordIds, ...draft.when.unitKeywords.filter((ref) => !isKnown(ref))];
      const unitPills = unitChoices.map((ref, i) => {
        const pill = togglePill(id(`unit-keyword-${i}`), names(ref), isKnown(ref) ? `Only for units with the ${names(ref)} keyword.` : 'This keyword no longer exists: untick it.', draft.when.unitKeywords.includes(ref), (on) => {
          draft.when.unitKeywords = sortKeywordRefs(on ? [...draft.when.unitKeywords, ref] : draft.when.unitKeywords.filter((k) => k !== ref), keywords);
        });
        if (!isKnown(ref)) pill.classList.add('toggle-pill--unknown');
        return pill;
      });
      const unitKeywords = isRule
        ? h(
            'fieldset',
            { class: 'toggle-group ability-unit-keywords' },
            h('legend', {}, 'Units (with any of these keywords)'),
            h('div', { class: 'toggle-pills' }, ...unitPills),
            h(
              'p',
              { class: 'modal-hint' },
              `None ticked: every unit. An attached leader’s keywords count for its unit.${keywords.length === 0 ? ' Add keywords of your own, like Gravis, in the Keywords tab.' : ''}`,
            ),
          )
        : null;

      const weaponType = segmented<WeaponType | 'any'>(
        id('weapon-type'),
        'Weapons',
        [{ value: 'any', label: 'Any' }, ...(['ranged', 'melee'] as const).map((t) => ({ value: t, label: WEAPON_TYPE_NAMES[t] }))],
        draft.when.weaponType,
        (value) => {
          draft.when.weaponType = value;
          validate();
        },
      );
      const builtinOptions: Option[] = DEFENDER_KEYWORDS.map((k) => ({ value: k, label: KEYWORD_NAMES[k] }));
      const targetOptions: (Option | OptionGroup)[] = [
        { value: '', label: 'Any target' },
        ...(keywords.length === 0
          ? builtinOptions
          : [
              { group: 'Built-in', options: builtinOptions },
              { group: 'Your keywords', options: keywords.map((k) => ({ value: k.id, label: k.name })) },
            ]),
        ...(draft.when.targetKeyword !== null && !isKnown(draft.when.targetKeyword) ? [{ value: draft.when.targetKeyword, label: UNKNOWN_KEYWORD }] : []),
      ];
      const target = select({ id: id('target') }, targetOptions, draft.when.targetKeyword ?? '');
      target.addEventListener('input', () => {
        draft.when.targetKeyword = target.value === '' ? null : target.value;
        validate();
      });

      const appliesTo =
        options.scope === 'unit'
          ? segmented<AbilityTarget>(
              id('applies-to'),
              'Applies to',
              [
                { value: 'unit', label: 'This unit' },
                { value: 'ledUnit', label: 'The unit it leads' },
              ],
              draft.appliesTo,
              (value) => {
                draft.appliesTo = value;
                validate();
              },
            )
          : null;

      // ---------- effects ----------
      const effectList = h('ol', { class: 'effect-list', 'aria-label': 'Effects' });
      const addEffect = h('button', { type: 'button', class: 'button secondary effect-add' }, '+ Add effect');
      addEffect.addEventListener('click', () => {
        draft.effects.push(EFFECT_CHOICES[0].create());
        renderEffects();
        validate();
        effectList.querySelector<HTMLSelectElement>('.effect-row:last-child .effect-kind')?.focus();
      });

      const numberSelect = (label: string, opts: { value: number | string; label: string }[], value: number | string, apply: (v: string) => void, i: number) => {
        const el = select({ id: id(`effect-${i}-value`), class: 'effect-value', 'aria-label': label }, opts, value);
        el.addEventListener('input', () => {
          apply(el.value);
          validate();
        });
        return el;
      };

      const effectFields = (e: AbilityEffect, i: number): HTMLElement[] => {
        switch (e.kind) {
          case 'stat':
            return [numberSelect('Amount', AMOUNT_OPTIONS, e.amount, (v) => (e.amount = Number(v)), i)];
          case 'ap':
            return [numberSelect('Improve AP by', AP_AMOUNT_OPTIONS, e.amount, (v) => (e.amount = Number(v)), i)];
          case 'roll':
            return [numberSelect('Modifier', MODIFIER_OPTIONS, e.amount, (v) => (e.amount = Number(v)), i)];
          case 'critical':
            return [numberSelect('Unmodified roll', THRESHOLD_OPTIONS, e.on, (v) => (e.on = Number(v)), i)];
          case 'reroll':
            return [numberSelect('Which rolls', REROLL_OPTIONS, e.which, (v) => (e.which = v === 'failed' ? 'failed' : 'ones'), i)];
          case 'rerollDamage':
            // Which rolls is a setting: below the D3 / D6 threshold under ☰ → Settings.
            return [h('span', { class: 'effect-note', title: 'A D3 or D6 damage roll below its threshold under ☰ → Settings is re-rolled once.' }, 'below the Settings threshold')];
          case 'grant':
            return [];
          case 'woundPenalty':
            return [numberSelect('When', PENALTY_OPTIONS, e.strongerOnly ? 'stronger' : 'always', (v) => (e.strongerOnly = v === 'stronger'), i)];
          case 'stealth':
            return [h('span', { class: 'effect-note effect-note--nowrap', title: 'Ranged attacks against this unit get -1 to hit (the benefit of cover).' }, '-1 to hit (ranged)')];
          case 'feelNoPain':
            return [numberSelect('Feel No Pain', FEEL_NO_PAIN_OPTIONS, e.on, (v) => (e.on = Number(v)), i)];
          case 'mortalWounds': {
            const perSuccess = h('input', {
              id: id(`effect-${i}-per-success`),
              type: 'text',
              class: 'effect-dice',
              value: e.perSuccess,
              autocomplete: 'off',
              spellcheck: false,
              'aria-label': 'Mortal wounds per success',
              title: 'Mortal wounds per success: a number or dice like D3',
            });
            perSuccess.addEventListener('input', () => {
              e.perSuccess = perSuccess.value.trim();
              validate();
            });
            const on = numberSelect('Each D6 of', D6_OPTIONS, e.on, (v) => (e.on = Number(v)), i);
            on.classList.add('effect-value--short');
            return [
              h('span', { class: 'effect-note effect-note--nowrap' }, 'D6 per model, each'),
              on,
              perSuccess,
              h('span', { class: 'effect-note' }, 'MW'),
            ];
          }
        }
      };

      const renderEffects = () => {
        effectList.replaceChildren(
          ...draft.effects.map((effect, i) => {
            const kind = select(
              { id: id(`effect-${i}-kind`), class: 'effect-kind', 'aria-label': `Effect ${i + 1}` },
              EFFECT_CHOICES.map((c) => ({ value: c.value, label: c.label })),
              EFFECT_CHOICES.find((c) => c.matches(effect))?.value ?? '',
            );
            kind.addEventListener('input', () => {
              draft.effects[i] = EFFECT_CHOICES.find((c) => c.value === kind.value)!.create();
              renderEffects();
              validate();
              effectList.querySelector<HTMLSelectElement>(`#${CSS.escape(kind.id)}`)?.focus();
            });
            const remove = h('button', { type: 'button', class: 'icon-button remove', 'aria-label': `Remove effect ${i + 1}`, title: 'Remove' }, '✕');
            remove.addEventListener('click', () => {
              draft.effects.splice(i, 1);
              renderEffects();
              validate();
              (effectList.querySelector<HTMLSelectElement>('.effect-kind') ?? addEffect).focus();
            });
            const line = h('div', { class: `effect-line${effect.kind === 'mortalWounds' ? ' effect-line--wrap' : ''}` }, kind, ...effectFields(effect, i), remove);
            const row = h('li', { class: 'effect-row' }, line);
            if (effect.kind === 'grant') {
              const editor = weaponAbilityEditor({
                id: id(`effect-${i}-grant`),
                label: 'Weapon abilities to gain',
                listLabel: 'Weapon abilities gained',
                get: () => effect.abilities,
                set: (abilities) => (effect.abilities = abilities),
                onChange: () => validate(),
              });
              row.append(editor.element);
            }
            return row;
          }),
        );
        addEffect.disabled = draft.effects.length >= MAX_EFFECTS;
      };

      // Mortal wounds are unit-level: say so when the ability also filters by weapon type.
      const mortalNote = h('p', { class: 'modal-hint effect-mortal-note', hidden: true }, 'Mortal wounds ignore the Weapons filter: they are rolled for the unit, before any weapon.');
      // Stealth and Feel No Pain are the unit's: likewise when the ability filters by weapon type.
      const coreNote = h('p', { class: 'modal-hint effect-core-note', hidden: true }, 'Stealth and Feel No Pain ignore the Weapons filter: the unit has them against every attack.');
      // Defensive effects work while the unit is the defender, where When reads from the attack's side.
      const defenseNote = h('p', { class: 'modal-hint effect-defense-note', hidden: true });

      // ---------- validation ----------
      let nameTouched = initial !== undefined;
      const validate = () => {
        mortalNote.hidden = draft.when.weaponType === 'any' || !draft.effects.some((e) => e.kind === 'mortalWounds');
        coreNote.hidden = draft.when.weaponType === 'any' || !draft.effects.some(isCoreAbilityEffect);
        defenseNote.hidden = !hasDefensiveEffect(draft);
        defenseNote.textContent = draft.appliesTo === 'ledUnit'
          ? 'Defensive effects only work for this unit itself: the defender on the main page has no leader, so they don’t apply to the unit it leads.'
          : `Defensive effects work on attacks against this unit while it is the defender${isDefensiveOnly(draft) ? '' : ' (and do nothing while it attacks)'}. Weapons then means the attacking weapon${isRule ? ', Target the attacking unit, and Units this unit' : ' and Target the attacking unit'}.`;
        const result = validateAbility(draft, options.takenNames, keywordIds);
        const nameError = nameTouched ? result.name : undefined;
        setFieldError(name, nameError);
        if (nameError) name.setAttribute('aria-describedby', errors.id);
        else name.removeAttribute('aria-describedby');
        errors.textContent = Object.entries(result)
          .filter(([key]) => key !== 'name' || nameTouched)
          .map(([, message]) => message)
          .join(' · ');
        const when = conditionSummary(draft.when, names);
        summary.textContent = when === '' ? 'Applies to every attack while its toggle on the main page is on.' : `Applies while its toggle on the main page is on, when: ${when}.`;
        save.disabled = hasErrors(result);
        return result;
      };
      name.addEventListener('input', () => {
        nameTouched = true;
        draft.name = name.value;
        validate();
      });
      description.addEventListener('input', () => {
        draft.description = description.value;
        renderDescription();
        validate();
      });

      const form = h(
        'form',
        { class: 'modal-body ability-form', novalidate: true },
        h('div', { class: 'field field--name' }, h('label', { for: name.id }, 'Name'), name),
        h(
          'div',
          { class: 'field ability-description-field' },
          h('div', { class: 'field-label-row' }, h('label', { for: description.id }, 'Description'), descriptionCount),
          description,
          h('p', { class: 'modal-hint', id: id('description-hint') }, 'Markup: **bold**, *italic*, lines starting with "- " or "1. " for lists, a blank line for a new paragraph.'),
          descriptionPreview,
        ),
        appliesTo,
        h(
          'section',
          { class: 'ability-section', 'aria-labelledby': id('when-title') },
          h('h3', { id: id('when-title') }, 'When'),
          unitKeywords,
          needs,
          h('div', { class: 'ability-when-grid' }, weaponType, h('div', { class: 'field' }, h('label', { for: target.id }, 'Target'), target)),
          summary,
        ),
        h(
          'section',
          { class: 'ability-section', 'aria-labelledby': id('effects-title') },
          h('h3', { id: id('effects-title') }, 'Effects'),
          effectList,
          mortalNote,
          coreNote,
          defenseNote,
          h('div', { class: 'panel-actions-group' }, addEffect),
        ),
        errors,
        h('div', { class: 'modal-actions' }, cancel, save),
      );
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        nameTouched = true;
        if (hasErrors(validate())) return;
        close({
          ...draft,
          name: draft.name.trim(),
          description: draft.description.trim(),
        });
      });
      // A new ability starts with one effect to fill in.
      if (!initial && draft.effects.length === 0) draft.effects.push(EFFECT_CHOICES[0].create());
      renderDescription();
      renderEffects();
      validate();
      return form;
    },
  });
}
