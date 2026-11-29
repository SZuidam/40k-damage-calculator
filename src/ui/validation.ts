import { maxValue, tryParseDice } from '../engine/dice';
import { activeAbilities, parseAntiValue } from '../state/abilities';
import { builtinKeywordByName, isBuiltinKeyword } from '../state/keywords';
import { ANTI_KEYWORDS, KEYWORD_NAMES, type AbilityEffect, type Army, type CustomKeyword, type DefenderProfile, type Detachment, type Unit, type UnitAbility, type WeaponAbilities, type WeaponStats } from '../types';

export type FieldErrors<T> = Partial<Record<keyof T, string>>;

export const LIMITS = {
  weaponModels: { min: 1, max: 50 },
  strength: { min: 1, max: 30 },
  ap: { min: -6, max: 0 },
  defenderModels: { min: 1, max: 40 },
  /** The attacking unit's models (without an attached leader): the D6 rolled for "per model" abilities. */
  attackerModels: { min: 1, max: 40 },
  toughness: { min: 1, max: 20 },
  wounds: { min: 1, max: 40 },
  /** Highest possible roll of X for Sustained Hits X / Blast X / Cleave X / Rapid Fire X / Melta X (2D6, D6+6). */
  abilityValue: { min: 1, max: 12 },
  iterations: { min: 100, max: 1_000_000 },
} as const;

/** The exact engine tracks models × wounds states; keep it responsive. */
export const MAX_DEFENDER_WOUND_POOL = 400;

function intInRange(value: number, { min, max }: { min: number; max: number }, label: string): string | undefined {
  if (!Number.isFinite(value) || !Number.isInteger(value)) return `${label} must be a whole number`;
  if (value < min || value > max) return `${label} must be between ${min} and ${max}`;
  return undefined;
}

function dice(expr: string, label: string): string | undefined {
  if (expr.trim() === '') return `${label} is required`;
  return tryParseDice(expr) ? undefined : `${label}: use 3, D3, D6, 2D6, D6+1, …`;
}

export const MAX_WEAPON_NAME = 40;

export function validateWeaponStats(w: WeaponStats): FieldErrors<WeaponStats> {
  const name = w.name.trim();
  const errors: FieldErrors<WeaponStats> = {
    name: name === '' ? 'Name is required' : name.length > MAX_WEAPON_NAME ? `Name must be at most ${MAX_WEAPON_NAME} characters` : undefined,
    attacks: dice(w.attacks, 'Attacks'),
    skill: intInRange(w.skill, { min: 2, max: 6 }, 'BS/WS'),
    strength: intInRange(w.strength, LIMITS.strength, 'Strength'),
    ap: intInRange(w.ap, LIMITS.ap, 'AP'),
    damage: dice(w.damage, 'Damage'),
    abilities: abilityError(w.abilities),
  };
  return prune(errors);
}

function abilityError(a: WeaponAbilities): string | undefined {
  return (
    (a.sustainedHits === null ? undefined : abilityValueError(a.sustainedHits, 'Sustained Hits')) ??
    (a.blast === null ? undefined : abilityValueError(a.blast, 'Blast')) ??
    (a.cleave === null ? undefined : abilityValueError(a.cleave, 'Cleave')) ??
    (a.rapidFire === null ? undefined : abilityValueError(a.rapidFire, 'Rapid Fire')) ??
    (a.melta === null ? undefined : abilityValueError(a.melta, 'Melta')) ??
    antiError(a)
  );
}

/** Y of every Anti-X Y+ must be a whole number 2–6 (it can come out of range from storage or an import). */
function antiError(a: WeaponAbilities): string | undefined {
  for (const keyword of ANTI_KEYWORDS) {
    const y = a.anti[keyword];
    if (y !== undefined && !(Number.isInteger(y) && y >= 2 && y <= 6)) return `Anti-${KEYWORD_NAMES[keyword]}: Y must be between 2+ and 6+`;
  }
  return undefined;
}

/** Y of Anti-X Y+ as typed in the pop-up: 2 to 6, with or without "+". */
export function antiValueError(text: string, label: string): string | undefined {
  if (text.trim() === '') return `${label}: Y is required`;
  return parseAntiValue(text) === null ? `${label}: Y must be between 2+ and 6+` : undefined;
}

/**
 * X of Sustained Hits / Blast / Cleave / Rapid Fire / Melta: a dice expression like A and D, whose highest roll
 * is at most LIMITS.abilityValue.max (keeps the exact engine's attack and damage distributions small).
 */
export function abilityValueError(expr: string, label: string): string | undefined {
  const syntax = dice(expr, label);
  if (syntax) return syntax;
  const max = LIMITS.abilityValue.max;
  const parsed = tryParseDice(expr);
  return parsed && maxValue(parsed) > max ? `${label}: X can roll at most ${max}` : undefined;
}

/** The errors of a loadout row: `count` (how many carried) and `weapon` (every weapon error on one line). */
export interface LoadoutRowErrors {
  count?: string;
  weapon?: string;
}

/**
 * A carried weapon of the attacking unit: a count in range and a valid weapon. Every weapon
 * error is joined into `weapon`, so the row shows them on one line (a weapon can only be wrong
 * when it was stored invalid; the weapon modal never saves one).
 */
export function validateLoadoutRow(count: number, weapon: WeaponStats): LoadoutRowErrors {
  const weaponErrors = Object.values(validateWeaponStats(weapon));
  const errors: LoadoutRowErrors = {
    count: intInRange(count, LIMITS.weaponModels, 'Count'),
    weapon: weaponErrors.length > 0 ? weaponErrors.join(' · ') : undefined,
  };
  return prune(errors);
}

/** The Models field of the attacker. */
export function validateAttackerModels(models: number): string | undefined {
  return intInRange(models, LIMITS.attackerModels, 'Models');
}

/** Feel No Pain X+: none, or a whole number 2–6. */
function feelNoPainError(x: number | null): string | undefined {
  return x === null ? undefined : intInRange(x, { min: 2, max: 6 }, 'Feel No Pain');
}

export function validateDefender(d: DefenderProfile): FieldErrors<DefenderProfile> {
  const errors: FieldErrors<DefenderProfile> = {
    models: intInRange(d.models, LIMITS.defenderModels, 'Models'),
    toughness: intInRange(d.toughness, LIMITS.toughness, 'Toughness'),
    save: intInRange(d.save, { min: 2, max: 7 }, 'Save'),
    invuln: d.invuln === null ? undefined : intInRange(d.invuln, { min: 2, max: 6 }, 'Invulnerable save'),
    wounds: intInRange(d.wounds, LIMITS.wounds, 'Wounds'),
    feelNoPain: feelNoPainError(d.feelNoPain),
  };
  // On models: the unit's stats come from the Units tab, its size is what the main page sets.
  if (!errors.models && !errors.wounds && d.models * d.wounds > MAX_DEFENDER_WOUND_POOL) {
    errors.models = `Models × wounds must be at most ${MAX_DEFENDER_WOUND_POOL}`;
  }
  return prune(errors);
}

/**
 * A unit: name (required, at most 40 characters, not in `takenNames`: the names of the other
 * units in the same army), the stat line (same limits as the defender, without models) and its
 * weapons (each valid, no two with the same name). Weapon errors are joined into `weapons`.
 * With `keywordIds` (the ids of the user's keywords) its abilities may only use known keywords.
 */
export function validateUnit(u: Unit, takenNames: readonly string[] = [], keywordIds?: readonly string[]): FieldErrors<Unit> {
  const name = u.name.trim();
  const key = name.toLowerCase();
  const errors: FieldErrors<Unit> = {
    name:
      name === ''
        ? 'Name is required'
        : name.length > MAX_WEAPON_NAME
          ? `Name must be at most ${MAX_WEAPON_NAME} characters`
          : takenNames.some((n) => n.trim().toLowerCase() === key)
            ? 'Another unit in this army already has this name'
            : undefined,
    toughness: intInRange(u.toughness, LIMITS.toughness, 'Toughness'),
    save: intInRange(u.save, { min: 2, max: 7 }, 'Save'),
    invuln: u.invuln === null ? undefined : intInRange(u.invuln, { min: 2, max: 6 }, 'Invulnerable save'),
    wounds: intInRange(u.wounds, LIMITS.wounds, 'Wounds'),
    feelNoPain: feelNoPainError(u.feelNoPain),
    weapons: unitWeaponsError(u.weapons),
    abilities: validateAbilities(u.abilities, keywordIds),
  };
  return prune(errors);
}

/** Highest +X of a characteristic, improvement of AP, or number of effects of one ability. */
export const MAX_EFFECT_AMOUNT = 6;
export const MAX_EFFECTS = 10;
/** Longest ability description (the rule text, with markup). */
export const MAX_DESCRIPTION = 2000;

/**
 * The errors of a unit or army ability: its name, its description, its condition and its effects
 * (first problem). With `keywordIds` (the ids of the user's keywords), a keyword in the condition
 * that is neither built in nor one of them is flagged: it can never match, so the rule would
 * silently never apply. Without them keywords aren't checked (as in a share file, which holds names).
 */
export function validateAbility(a: UnitAbility, takenNames: readonly string[] = [], keywordIds?: readonly string[]): FieldErrors<UnitAbility> {
  const name = a.name.trim();
  const key = name.toLowerCase();
  const errors: FieldErrors<UnitAbility> = {
    name:
      name === ''
        ? 'Name is required'
        : name.length > MAX_WEAPON_NAME
          ? `Name must be at most ${MAX_WEAPON_NAME} characters`
          : takenNames.some((n) => n.trim().toLowerCase() === key)
            ? 'Another ability here already has this name'
            : undefined,
    description: a.description.length > MAX_DESCRIPTION ? `Description must be at most ${MAX_DESCRIPTION} characters` : undefined,
    when: keywordIds && usesUnknownKeyword(a, keywordIds) ? 'Uses a keyword that no longer exists' : undefined,
    effects:
      a.effects.length === 0
        ? 'Add at least one effect'
        : a.effects.length > MAX_EFFECTS
          ? `At most ${MAX_EFFECTS} effects`
          : a.effects.map(effectError).find((e) => e !== undefined),
  };
  return prune(errors);
}

/** Whether `a`'s condition refers to a keyword that is neither built in nor in `keywordIds`. */
function usesUnknownKeyword(a: UnitAbility, keywordIds: readonly string[]): boolean {
  const known = (ref: string) => isBuiltinKeyword(ref) || keywordIds.includes(ref);
  return (a.when.targetKeyword !== null && !known(a.when.targetKeyword)) || a.when.unitKeywords.some((ref) => !known(ref));
}

/**
 * The problem with the name of a keyword of the user's own: required, at most 40 characters, not
 * the name of a built-in keyword and not the name of another keyword in `keywords` (case-insensitive;
 * `exceptId` is the keyword being renamed).
 */
export function keywordNameError(value: string, keywords: readonly CustomKeyword[], exceptId?: string): string | undefined {
  const name = value.trim();
  const key = name.toLowerCase();
  if (name === '') return 'Name is required';
  if (name.length > MAX_WEAPON_NAME) return `Name must be at most ${MAX_WEAPON_NAME} characters`;
  const builtin = builtinKeywordByName(name);
  if (builtin) return `${KEYWORD_NAMES[builtin]} is a built-in keyword`;
  return keywords.some((k) => k.id !== exceptId && k.name.trim().toLowerCase() === key) ? 'Another keyword already has this name' : undefined;
}

/** The problem with one effect, or undefined. */
export function effectError(e: AbilityEffect): string | undefined {
  switch (e.kind) {
    case 'stat':
      return intInRange(e.amount, { min: 1, max: MAX_EFFECT_AMOUNT }, `+X to ${e.stat === 'attacks' ? 'A' : e.stat === 'strength' ? 'S' : 'D'}`);
    case 'ap':
      return intInRange(e.amount, { min: 1, max: MAX_EFFECT_AMOUNT }, 'AP improvement');
    case 'roll':
      return e.amount === 1 || e.amount === -1 ? undefined : `The ${e.roll} roll modifier must be +1 or -1`;
    case 'critical':
      return Number.isInteger(e.on) && e.on >= 2 && e.on <= 6 ? undefined : `Critical ${e.roll}s must be on 2+ to 6+`;
    case 'reroll':
    case 'rerollDamage':
    case 'woundPenalty':
    case 'stealth':
      return undefined;
    case 'feelNoPain':
      return feelNoPainError(e.on);
    case 'grant':
      return activeAbilities(e.abilities).length === 0 ? 'Pick at least one weapon ability to gain' : abilityError(e.abilities);
    case 'mortalWounds':
      return mortalWoundsError(e.on, e.perSuccess);
  }
}

/** "Inflict mortal wounds": a D6 threshold of 2+ to 6+ and mortal wounds per success as dice (at most LIMITS.abilityValue.max). */
function mortalWoundsError(on: number, perSuccess: string): string | undefined {
  if (!(Number.isInteger(on) && on >= 2 && on <= 6)) return 'Mortal wounds: the roll must be 2+ to 6+';
  const parsed = tryParseDice(perSuccess);
  if (!parsed) return 'Mortal wounds per success must be a number or dice like D3';
  const max = LIMITS.abilityValue.max;
  return maxValue(parsed) > max ? `Mortal wounds per success can roll at most ${max}` : undefined;
}

/**
 * The first problem with a list of abilities (a unit's or an army's): an invalid ability, or two
 * with the same name. `keywordIds` as for validateAbility.
 */
export function validateAbilities(abilities: readonly UnitAbility[], keywordIds?: readonly string[]): string | undefined {
  const seen = new Set<string>();
  for (const a of abilities) {
    const problems = Object.values(validateAbility(a, [], keywordIds));
    if (problems.length > 0) return `${a.name.trim() || 'Unnamed ability'}: ${problems.join(' · ')}`;
    const key = a.name.trim().toLowerCase();
    if (seen.has(key)) return `Two abilities are named "${a.name.trim()}"`;
    seen.add(key);
  }
  return undefined;
}

/** A required name of at most MAX_WEAPON_NAME characters, not in `takenNames` (case-insensitive); `taken` is the message for that. */
function nameError(value: string, takenNames: readonly string[], taken: string): string | undefined {
  const name = value.trim();
  const key = name.toLowerCase();
  if (name === '') return 'Name is required';
  if (name.length > MAX_WEAPON_NAME) return `Name must be at most ${MAX_WEAPON_NAME} characters`;
  return takenNames.some((n) => n.trim().toLowerCase() === key) ? taken : undefined;
}

/** The problem with a detachment's name: required, at most 40 characters, not one of `takenNames` (the army's other detachments). */
export function detachmentNameError(name: string, takenNames: readonly string[] = []): string | undefined {
  return nameError(name, takenNames, 'Another detachment of this army already has this name');
}

/** The first problem with a detachment: its name (detachmentNameError), then its rules (validateAbilities, with `keywordIds`). */
export function detachmentError(d: Detachment, takenNames: readonly string[] = [], keywordIds?: readonly string[]): string | undefined {
  return detachmentNameError(d.name, takenNames) ?? validateAbilities(d.abilities, keywordIds);
}

/**
 * An army: name (required, at most 40 characters, not in `takenNames`: the names of the other
 * armies), its army rules (validateAbilities) and its detachments (each named, unique within the
 * army and with valid rules; the first problem, prefixed with the detachment's name). `keywordIds`
 * as for validateAbility.
 */
export function validateArmy(army: Army, takenNames: readonly string[] = [], keywordIds?: readonly string[]): FieldErrors<Army> {
  let detachments: string | undefined;
  const seen: string[] = [];
  for (const d of army.detachments) {
    const problem = detachmentError(d, seen, keywordIds);
    if (problem) {
      detachments = `Detachment ${d.name.trim() || 'without a name'}: ${problem}`;
      break;
    }
    seen.push(d.name);
  }
  const rules = validateAbilities(army.abilities, keywordIds);
  return prune<Army>({
    name: nameError(army.name, takenNames, 'Another army already has this name'),
    abilities: rules ? `Army rules: ${rules}` : undefined,
    detachments,
  });
}

/** The first problem with a unit's weapons: an invalid profile, or two weapons with the same name. */
function unitWeaponsError(weapons: readonly WeaponStats[]): string | undefined {
  const seen = new Set<string>();
  for (const w of weapons) {
    const problems = Object.values(validateWeaponStats(w));
    if (problems.length > 0) return `${w.name.trim() || 'Unnamed weapon'}: ${problems.join(' · ')}`;
    const key = w.name.trim().toLowerCase();
    if (seen.has(key)) return `Two weapons are named "${w.name.trim()}"`;
    seen.add(key);
  }
  return undefined;
}

export function validateIterations(n: number): string | undefined {
  return intInRange(n, LIMITS.iterations, 'Iterations');
}

export function hasErrors(errors: object): boolean {
  return Object.keys(errors).length > 0;
}

function prune<T>(errors: FieldErrors<T>): FieldErrors<T> {
  for (const key of Object.keys(errors) as (keyof T)[]) if (errors[key] === undefined) delete errors[key];
  return errors;
}
