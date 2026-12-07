import { ANTI_KEYWORDS, KEYWORD_NAMES, RESTRICTABLE_ABILITIES, type AttackConditions, type AntiKeyword, type RestrictableAbility, type WeaponAbilities } from '../types';

export type AbilityKey = keyof WeaponAbilities;

/** The abilities that take an X (a dice expression) typed in by the user. */
export type ValueAbilityKey = 'sustainedHits' | 'blast' | 'cleave' | 'rapidFire' | 'melta';

/** An ability a weapon has, as shown in the UI. */
export interface ActiveAbility {
  key: AbilityKey;
  label: string;
  description: string;
  /** Set for abilities with an X, whose chip can be clicked to change X. */
  valueKey?: ValueAbilityKey;
  /** Set for Anti-X Y+: the keywords that share this Y (one chip), in display order. */
  anti?: { keywords: AntiKeyword[]; value: number };
  /** Set for abilities that only work under an attack condition (Rapid Fire, Melta, Lance). */
  condition?: keyof AttackConditions;
  /** Set for abilities that don't apply against Monster or Vehicle targets (`notVsMonsterVehicle`). */
  limited?: true;
}

interface BaseChoice {
  value: string;
  label: string;
  description: string;
  /** Whether the weapon already has this ability (then it leaves the dropdown). */
  isActive: (a: WeaponAbilities) => boolean;
}

/** An ability without a value: picking it adds it straight away. */
export interface FlagAbilityChoice extends BaseChoice {
  /** The abilities with this one added. */
  apply: (a: WeaponAbilities) => WeaponAbilities;
}

/** An ability with an X: picking it asks for X first, then stores it with `withAbilityValue`. */
export interface ValueAbilityChoice extends BaseChoice {
  valueKey: ValueAbilityKey;
  /** The ability's name without X, e.g. "Blast". */
  name: string;
  /**
   * Whether the ability is added limited to non-Monster / non-Vehicle targets (true) or not
   * (false); store it with `withLimit` after X. Unset for abilities that can't be limited.
   */
  limited?: boolean;
}

/** Anti-X Y+ for one keyword: picking it asks for Y first, then stores it with `withAntiValue`. */
export interface AntiAbilityChoice extends BaseChoice {
  keyword: AntiKeyword;
}

/** An entry in the "Add ability…" dropdown. */
export type AbilityChoice = FlagAbilityChoice | ValueAbilityChoice | AntiAbilityChoice;

export function isValueChoice(choice: AbilityChoice): choice is ValueAbilityChoice {
  return 'valueKey' in choice;
}

export function isAntiChoice(choice: AbilityChoice): choice is AntiAbilityChoice {
  return 'keyword' in choice;
}

/** Ability names without X, as shown before the value: "Blast D6+2". */
export const VALUE_ABILITY_NAMES: Record<ValueAbilityKey, string> = {
  sustainedHits: 'Sustained Hits',
  blast: 'Blast',
  cleave: 'Cleave',
  rapidFire: 'Rapid Fire',
  melta: 'Melta',
};

/** The suffix of an ability limited to non-Monster / non-Vehicle targets: "Sustained Hits 1 (non-Monster/Vehicle)". */
export const NON_MONSTER_VEHICLE = '(non-Monster/Vehicle)';
const NOT_VS_MONSTER_VEHICLE = ' It does not apply against a Monster or Vehicle target.';

const attacksPerFive = (x: string) => `Adds ${x} attack${x === '1' ? '' : 's'} per model for every 5 models in the target unit`;

const DESCRIPTIONS = {
  lethalHits: 'An unmodified hit roll of 6 wounds automatically.',
  sustainedHits: (x: string) => `An unmodified hit roll of 6 scores ${x} extra hit${x === '1' ? '' : 's'}.`,
  devastatingWounds: 'An unmodified wound roll of 6 cannot be saved.',
  blast: (x: string) => `${attacksPerFive(x)}.`,
  cleave: (x: string) => `${attacksPerFive(x)} (melee only; works the same as Blast here).`,
  anti: (keywords: string, y: string) => `An unmodified wound roll of ${y} against a ${keywords} target is a critical wound (it always wounds).`,
  rapidFire: (x: string) => `Adds ${x} attack${x === '1' ? '' : 's'} per model when the target is within half range.`,
  melta: (x: string) => `Adds ${x} to the Damage characteristic when the target is within half range.`,
  lance: 'Adds 1 to the wound roll if the bearer charged this turn.',
  twinLinked: 'A failed wound roll is re-rolled once.',
  torrent: 'Every attack hits automatically: no hit roll is made, so the weapon has no BS / WS and scores no critical hits.',
  ignoresCover: 'The target does not get the benefit of cover against these attacks. The benefit of cover from Stealth can’t be ignored, so Stealth still gives -1 to hit.',
  ignoresHitModifiers: 'Ignores any or all modifiers to the hit roll: penalties (like Stealth or -1 to hit) are ignored, bonuses still count.',
  psychic: 'A psychic attack: it ignores any and all modifiers to the hit roll, so penalties (like Stealth or -1 to hit) are ignored, bonuses still count.',
};

/** The attack condition each conditional ability needs. */
const CONDITIONS: Partial<Record<keyof WeaponAbilities, keyof AttackConditions>> = { rapidFire: 'halfRange', melta: 'halfRange', lance: 'charged' };

/** "Vehicle", "Vehicle or Monster", "Vehicle, Monster or Fly". */
function keywordList(keywords: AntiKeyword[]): string {
  const names = keywords.map((k) => KEYWORD_NAMES[k]);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

/** "Anti-Vehicle/Monster": the name of an Anti chip, without Y. */
export function antiName(keywords: AntiKeyword[]): string {
  return `Anti-${keywords.map((k) => KEYWORD_NAMES[k]).join('/')}`;
}

const antiChoice = (keyword: AntiKeyword): AntiAbilityChoice => ({
  value: `anti-${keyword}`,
  label: `${antiName([keyword])} Y+…`,
  description: DESCRIPTIONS.anti(KEYWORD_NAMES[keyword], 'Y+'),
  keyword,
  isActive: (a) => a.anti[keyword] !== undefined,
});

const valueChoice = (valueKey: ValueAbilityKey, value: string, description: string): ValueAbilityChoice => ({
  value,
  label: `${VALUE_ABILITY_NAMES[valueKey]} X…`,
  name: VALUE_ABILITY_NAMES[valueKey],
  description,
  valueKey,
  isActive: (a) => a[valueKey] !== null,
});

/** Sustained Hits X, with or without the non-Monster / non-Vehicle limit (both leave the dropdown once it is set). */
const sustainedChoice = (limited: boolean): ValueAbilityChoice => ({
  ...valueChoice('sustainedHits', limited ? 'sustained-hits-limited' : 'sustained-hits', `${DESCRIPTIONS.sustainedHits('X')}${limited ? NOT_VS_MONSTER_VEHICLE : ''}`),
  ...(limited && { label: `Sustained Hits X ${NON_MONSTER_VEHICLE}…` }),
  limited,
});

export const ABILITY_CHOICES: AbilityChoice[] = [
  {
    value: 'lethal-hits',
    label: 'Lethal Hits',
    description: DESCRIPTIONS.lethalHits,
    isActive: (a) => a.lethalHits,
    apply: (a) => ({ ...a, lethalHits: true }),
  },
  sustainedChoice(false),
  sustainedChoice(true),
  {
    value: 'devastating-wounds',
    label: 'Devastating Wounds',
    description: DESCRIPTIONS.devastatingWounds,
    isActive: (a) => a.devastatingWounds,
    apply: (a) => withLimit({ ...a, devastatingWounds: true }, 'devastatingWounds', false),
  },
  {
    value: 'devastating-wounds-limited',
    label: `Devastating Wounds ${NON_MONSTER_VEHICLE}`,
    description: `${DESCRIPTIONS.devastatingWounds}${NOT_VS_MONSTER_VEHICLE}`,
    isActive: (a) => a.devastatingWounds,
    apply: (a) => withLimit({ ...a, devastatingWounds: true }, 'devastatingWounds', true),
  },
  ...ANTI_KEYWORDS.map(antiChoice),
  valueChoice('blast', 'blast', DESCRIPTIONS.blast('X')),
  valueChoice('cleave', 'cleave', DESCRIPTIONS.cleave('X')),
  valueChoice('rapidFire', 'rapid-fire', DESCRIPTIONS.rapidFire('X')),
  valueChoice('melta', 'melta', DESCRIPTIONS.melta('X')),
  {
    value: 'lance',
    label: 'Lance',
    description: DESCRIPTIONS.lance,
    isActive: (a) => a.lance,
    apply: (a) => ({ ...a, lance: true }),
  },
  {
    value: 'twin-linked',
    label: 'Twin-linked',
    description: DESCRIPTIONS.twinLinked,
    isActive: (a) => a.twinLinked,
    apply: (a) => ({ ...a, twinLinked: true }),
  },
  {
    value: 'torrent',
    label: 'Torrent',
    description: DESCRIPTIONS.torrent,
    isActive: (a) => a.torrent,
    apply: (a) => ({ ...a, torrent: true }),
  },
  {
    value: 'ignores-cover',
    label: 'Ignores Cover',
    description: DESCRIPTIONS.ignoresCover,
    isActive: (a) => a.ignoresCover,
    apply: (a) => ({ ...a, ignoresCover: true }),
  },
  {
    value: 'ignores-hit-modifiers',
    label: 'Ignores hit modifiers',
    description: DESCRIPTIONS.ignoresHitModifiers,
    isActive: (a) => a.ignoresHitModifiers,
    apply: (a) => ({ ...a, ignoresHitModifiers: true }),
  },
  {
    value: 'psychic',
    label: 'Psychic',
    description: DESCRIPTIONS.psychic,
    isActive: (a) => a.psychic,
    apply: (a) => ({ ...a, psychic: true }),
  },
];

/** The abilities with X of `key` set (or replaced), stored normalised: " d6 + 2 " → "D6+2". */
export function withAbilityValue(a: WeaponAbilities, key: ValueAbilityKey, expr: string): WeaponAbilities {
  return { ...a, [key]: normaliseDice(expr) };
}

/**
 * The abilities with `key` limited to non-Monster / non-Vehicle targets (`on`) or not. The
 * limit is kept in RESTRICTABLE_ABILITIES order; it only counts while the weapon has the ability.
 */
export function withLimit(a: WeaponAbilities, key: RestrictableAbility, on: boolean): WeaponAbilities {
  const others = a.notVsMonsterVehicle.filter((k) => k !== key);
  return { ...a, notVsMonsterVehicle: RESTRICTABLE_ABILITIES.filter((k) => others.includes(k) || (on && k === key)) };
}

/** Whether `key` is limited to non-Monster / non-Vehicle targets. */
export function isLimited(a: WeaponAbilities, key: RestrictableAbility): boolean {
  return a.notVsMonsterVehicle.includes(key);
}

/** The abilities a weapon has, in a fixed order. */
export function activeAbilities(a: WeaponAbilities): ActiveAbility[] {
  const out: ActiveAbility[] = [];
  const withValue = (key: ValueAbilityKey, value: string) => {
    const x = normaliseDice(value);
    const condition = CONDITIONS[key];
    out.push({ key, label: `${VALUE_ABILITY_NAMES[key]} ${x}`, description: DESCRIPTIONS[key](x), valueKey: key, ...(condition && { condition }) });
  };
  /** Mark the last ability added as limited to non-Monster / non-Vehicle targets. */
  const limit = () => {
    const last = out[out.length - 1];
    out[out.length - 1] = { ...last, label: `${last.label} ${NON_MONSTER_VEHICLE}`, description: `${last.description}${NOT_VS_MONSTER_VEHICLE}`, limited: true };
  };
  if (a.lethalHits) out.push({ key: 'lethalHits', label: 'Lethal Hits', description: DESCRIPTIONS.lethalHits });
  if (a.sustainedHits !== null) {
    withValue('sustainedHits', a.sustainedHits);
    if (isLimited(a, 'sustainedHits')) limit();
  }
  if (a.devastatingWounds) {
    out.push({ key: 'devastatingWounds', label: 'Devastating Wounds', description: DESCRIPTIONS.devastatingWounds });
    if (isLimited(a, 'devastatingWounds')) limit();
  }
  for (const { keywords, value } of antiGroups(a)) {
    out.push({ key: 'anti', label: `${antiName(keywords)} ${value}+`, description: DESCRIPTIONS.anti(keywordList(keywords), `${value}+`), anti: { keywords, value } });
  }
  if (a.blast !== null) withValue('blast', a.blast);
  if (a.cleave !== null) withValue('cleave', a.cleave);
  if (a.rapidFire !== null) withValue('rapidFire', a.rapidFire);
  if (a.melta !== null) withValue('melta', a.melta);
  if (a.lance) out.push({ key: 'lance', label: 'Lance', description: DESCRIPTIONS.lance, condition: 'charged' });
  if (a.twinLinked) out.push({ key: 'twinLinked', label: 'Twin-linked', description: DESCRIPTIONS.twinLinked });
  if (a.torrent) out.push({ key: 'torrent', label: 'Torrent', description: DESCRIPTIONS.torrent });
  if (a.ignoresCover) out.push({ key: 'ignoresCover', label: 'Ignores Cover', description: DESCRIPTIONS.ignoresCover });
  if (a.ignoresHitModifiers) out.push({ key: 'ignoresHitModifiers', label: 'Ignores hit modifiers', description: DESCRIPTIONS.ignoresHitModifiers });
  if (a.psychic) out.push({ key: 'psychic', label: 'Psychic', description: DESCRIPTIONS.psychic });
  return out;
}

/**
 * The Anti abilities grouped by Y: keywords with the same Y share one entry. Keywords keep
 * their display order, and groups are ordered by their first keyword.
 */
function antiGroups(a: WeaponAbilities): { keywords: AntiKeyword[]; value: number }[] {
  const groups = new Map<number, AntiKeyword[]>();
  for (const keyword of ANTI_KEYWORDS) {
    const y = a.anti[keyword];
    if (y === undefined) continue;
    const group = groups.get(y);
    if (group) group.push(keyword);
    else groups.set(y, [keyword]);
  }
  return [...groups].map(([value, keywords]) => ({ keywords, value }));
}

/** The abilities without `key` (and without its non-Monster / non-Vehicle limit). */
export function withoutAbility(a: WeaponAbilities, key: AbilityKey): WeaponAbilities {
  if (key === 'anti') return { ...a, anti: {} };
  if (key === 'notVsMonsterVehicle') return { ...a, notVsMonsterVehicle: [] };
  const out = { ...a, [key]: typeof a[key] === 'boolean' ? false : null };
  return key === 'sustainedHits' || key === 'devastatingWounds' ? withLimit(out, key, false) : out;
}

/** The abilities with Anti-X Y+ set (or replaced) to `y` for every keyword in `keywords`. */
export function withAntiValue(a: WeaponAbilities, keywords: readonly AntiKeyword[], y: number): WeaponAbilities {
  const anti = { ...a.anti };
  for (const keyword of keywords) anti[keyword] = y;
  return { ...a, anti };
}

/** The abilities without Anti for any of `keywords`. */
export function withoutAnti(a: WeaponAbilities, keywords: readonly AntiKeyword[]): WeaponAbilities {
  const anti = { ...a.anti };
  for (const keyword of keywords) delete anti[keyword];
  return { ...a, anti };
}

/** Y of Anti-X Y+ as typed: "4", "4+", " 4 + " → 4. Only 2–6; anything else is null. */
export function parseAntiValue(text: string): number | null {
  const match = /^\s*([2-6])\s*\+?\s*$/.exec(text);
  return match ? Number(match[1]) : null;
}

/** "Lethal Hits, Sustained Hits 1", or '' for none. */
export function abilitiesSummary(a: WeaponAbilities): string {
  return activeAbilities(a)
    .map((x) => x.label)
    .join(', ');
}

export function sameAbilities(a: WeaponAbilities, b: WeaponAbilities): boolean {
  const sameValue = (key: ValueAbilityKey) => (a[key] === null ? null : normaliseDice(a[key])) === (b[key] === null ? null : normaliseDice(b[key]));
  return (
    a.lethalHits === b.lethalHits &&
    a.devastatingWounds === b.devastatingWounds &&
    a.lance === b.lance &&
    a.twinLinked === b.twinLinked &&
    a.torrent === b.torrent &&
    a.ignoresCover === b.ignoresCover &&
    a.ignoresHitModifiers === b.ignoresHitModifiers &&
    a.psychic === b.psychic &&
    sameValue('sustainedHits') &&
    sameValue('blast') &&
    sameValue('cleave') &&
    sameValue('rapidFire') &&
    sameValue('melta') &&
    ANTI_KEYWORDS.every((k) => a.anti[k] === b.anti[k]) &&
    RESTRICTABLE_ABILITIES.every((k) => isLimited(a, k) === isLimited(b, k))
  );
}

/** Dice are compared and shown case- and space-insensitively: " d3 " → "D3". */
export function normaliseDice(expr: string | null): string {
  return (expr ?? '').replace(/\s+/g, '').toUpperCase();
}
