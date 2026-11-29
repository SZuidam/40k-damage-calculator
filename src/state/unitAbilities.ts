import { MAX_CONSTANT, formatDiceSum, tryParseDice } from '../engine/dice';
import { abilitiesAgainst, damageRerollBelow, strongerReroll } from '../engine/rules';
import {
  ANTI_KEYWORDS,
  CORE_ABILITY_EFFECT_KINDS,
  DEFENSIVE_EFFECT_KINDS,
  RESTRICTABLE_ABILITIES,
  WEAPON_TYPE_NAMES,
  copyAbilities,
  defaultDamageRerolls,
  noAbilities,
  type AbilityCondition,
  type AbilityEffect,
  type AbilityEffectKind,
  type Army,
  type AttackConditions,
  type Detachment,
  type DamageRerollThresholds,
  type KeywordRef,
  type MortalWoundSource,
  type Unit,
  type UnitAbility,
  type WeaponAbilities,
  type WeaponProfile,
  type WeaponType,
} from '../types';
import { abilitiesSummary, normaliseDice, sameAbilities } from './abilities';
import { uid } from './ids';
import { builtinKeywordNames, keywordRefs, unitKeywordRefs, type KeywordNames } from './keywords';

/**
 * Where an ability that applies to the attack comes from: the attacking unit, its leader, its
 * army or a ticked detachment, or (defensive effects) the defending unit, its army or detachment.
 */
export type AbilityOrigin = 'unit' | 'leader' | 'army' | 'detachment' | 'defender' | 'defenderArmy' | 'defenderDetachment';

/** An ability that can apply to the attack, with the unit, army or detachment it comes from (for the UI). */
export interface SourcedAbility {
  ability: UnitAbility;
  origin: AbilityOrigin;
  /** The name of the unit, leader, army or detachment that has it. */
  from: string;
}

/** What decides whether an ability is active, besides the weapon: the page's toggles and the target. */
export interface AbilityContext {
  conditions: AttackConditions;
  /** The ids of the abilities switched on by hand (abilities with `when.toggle`). */
  toggles: readonly string[];
  /**
   * The target's keywords, built-in and custom (for the defender's abilities: the attacking
   * unit's); null while there is no target (target keyword conditions fail).
   */
  keywords: readonly KeywordRef[] | null;
}

/** Whether `e` works while the unit defends (and does nothing while it attacks). */
export function isDefensiveEffect(e: AbilityEffect): boolean {
  return DEFENSIVE_EFFECT_KINDS.includes(e.kind);
}

/** Whether `e` grants the defending unit a core ability (Stealth, Feel No Pain): unit-level, whatever the weapons. */
export function isCoreAbilityEffect(e: AbilityEffect): boolean {
  return CORE_ABILITY_EFFECT_KINDS.includes(e.kind);
}

/** Whether `ability` has an effect that works while its unit defends. */
export function hasDefensiveEffect(ability: UnitAbility): boolean {
  return ability.effects.some(isDefensiveEffect);
}

/** Whether every effect of `ability` is defensive, so it does nothing while its unit attacks. */
export function isDefensiveOnly(ability: UnitAbility): boolean {
  return ability.effects.length > 0 && ability.effects.every(isDefensiveEffect);
}

/** The built-in attack conditions an ability can need, with their short names and toggle labels. */
export const BUILTIN_CONDITIONS: { key: keyof AttackConditions; name: string; toggle: string }[] = [
  { key: 'halfRange', name: 'Half range', toggle: 'Within half range' },
  { key: 'charged', name: 'Charged', toggle: 'Charged this turn' },
];

/** "Charged" / "Half range": how a built-in condition reads in summaries and on the main page. */
export function conditionName(key: keyof AttackConditions): string {
  return BUILTIN_CONDITIONS.find((b) => b.key === key)?.name ?? key;
}

/** `keys` without duplicates, in BUILTIN_CONDITIONS order. */
export function sortConditions(keys: readonly (keyof AttackConditions)[]): (keyof AttackConditions)[] {
  return BUILTIN_CONDITIONS.map((b) => b.key).filter((k) => keys.includes(k));
}

export function newAbility(): UnitAbility {
  return { id: uid('ability'), name: '', description: '', appliesTo: 'unit', when: { toggle: false, conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] }, effects: [] };
}

/** A copy that shares no arrays or objects with `a`. */
export function copyAbility(a: UnitAbility): UnitAbility {
  return { id: a.id, ...abilityContent(a) };
}

/** The ability without its id, sharing no arrays or objects with `a`. */
export function abilityContent(a: AbilityContent): AbilityContent {
  return {
    name: a.name,
    description: a.description,
    appliesTo: a.appliesTo,
    when: { toggle: a.when.toggle, conditions: [...a.when.conditions], weaponType: a.when.weaponType, targetKeyword: a.when.targetKeyword, unitKeywords: [...a.when.unitKeywords] },
    effects: a.effects.map(copyEffect),
  };
}

export function copyEffect(e: AbilityEffect): AbilityEffect {
  return e.kind === 'grant' ? { kind: 'grant', abilities: copyAbilities(e.abilities) } : { ...e };
}

function sameEffect(a: AbilityEffect, b: AbilityEffect): boolean {
  if (a.kind === 'grant' || b.kind === 'grant') return a.kind === 'grant' && b.kind === 'grant' && sameAbilities(a.abilities, b.abilities);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}

/** An ability without its id, as in an export file. */
export type AbilityContent = Omit<UnitAbility, 'id'>;

/** Same name, description, target, condition and effects (in order); ids don't count. */
export function sameAbilityContent(a: AbilityContent, b: AbilityContent): boolean {
  return (
    a.name === b.name &&
    a.description === b.description &&
    a.appliesTo === b.appliesTo &&
    a.when.weaponType === b.when.weaponType &&
    a.when.targetKeyword === b.when.targetKeyword &&
    a.when.toggle === b.when.toggle &&
    a.when.conditions.length === b.when.conditions.length &&
    a.when.conditions.every((c, i) => c === b.when.conditions[i]) &&
    a.when.unitKeywords.length === b.when.unitKeywords.length &&
    a.when.unitKeywords.every((k, i) => k === b.when.unitKeywords[i]) &&
    a.effects.length === b.effects.length &&
    a.effects.every((e, i) => sameEffect(e, b.effects[i]))
  );
}

/** Whether two lists hold the same abilities in the same order (ids included when `withIds`). */
export function sameAbilityList(a: readonly UnitAbility[], b: readonly UnitAbility[], withIds = true): boolean {
  return a.length === b.length && a.every((x, i) => (!withIds || x.id === b[i].id) && sameAbilityContent(x, b[i]));
}

// ---------- which abilities apply ----------

/** Whether a unit with keywords `refs` meets `ability`'s "Unit has keyword" condition (any of them; none set: every unit). */
export function hasUnitKeyword(ability: UnitAbility, refs: readonly KeywordRef[]): boolean {
  const wanted = ability.when.unitKeywords;
  return wanted.length === 0 || wanted.some((k) => refs.includes(k));
}

/**
 * Every ability that can apply to `attacker`'s attacks: its own abilities for itself, the
 * leader's abilities for the unit it leads, the rules of the attacker's army and those of its
 * ticked `detachments` (in order). Abilities with only defensive effects are left out: they do
 * nothing while the unit attacks. So are abilities for units with keywords the attacker lacks
 * (an attached leader's keywords count for the unit), like other units' detachment rules.
 */
export function abilitiesFor(attacker: Unit, leader: Unit | null | undefined, army: Army | null | undefined, detachments: readonly Detachment[] = []): SourcedAbility[] {
  const refs = unitKeywordRefs(attacker, leader);
  return [
    ...attacker.abilities.filter((a) => a.appliesTo === 'unit').map((ability) => ({ ability, origin: 'unit' as const, from: attacker.name })),
    ...(leader ? leader.abilities.filter((a) => a.appliesTo === 'ledUnit').map((ability) => ({ ability, origin: 'leader' as const, from: leader.name })) : []),
    ...(army ? army.abilities.map((ability) => ({ ability, origin: 'army' as const, from: army.name })) : []),
    ...detachments.flatMap((d) => d.abilities.map((ability) => ({ ability, origin: 'detachment' as const, from: d.name }))),
  ].filter((a) => !isDefensiveOnly(a.ability) && hasUnitKeyword(a.ability, refs));
}

/**
 * Every ability that can apply to attacks against `defender`: its own abilities for itself and
 * the rules of its army and its ticked `detachments` that have a defensive effect. (The defender
 * has no leader on the main page, so abilities for the unit a leader leads never count here.)
 * Abilities for units with keywords the defender lacks are left out. Check them per weapon with
 * a context whose keywords are the attacking unit's: for a defending unit, "Target" is the attacker.
 */
export function defensiveAbilitiesFor(defender: Unit, army: Army | null | undefined, detachments: readonly Detachment[] = []): SourcedAbility[] {
  const refs = keywordRefs(defender);
  return [
    ...defender.abilities.filter((a) => a.appliesTo === 'unit').map((ability) => ({ ability, origin: 'defender' as const, from: defender.name })),
    ...(army ? army.abilities.map((ability) => ({ ability, origin: 'defenderArmy' as const, from: army.name })) : []),
    ...detachments.flatMap((d) => d.abilities.map((ability) => ({ ability, origin: 'defenderDetachment' as const, from: d.name }))),
  ].filter((a) => hasDefensiveEffect(a.ability) && hasUnitKeyword(a.ability, refs));
}

/** Every ability the user defined: army rules, detachment rules and unit abilities (e.g. for pruneToggles). */
export function allAbilities(armies: readonly Army[], units: readonly Unit[]): UnitAbility[] {
  return [...armies.flatMap((a) => [...a.abilities, ...a.detachments.flatMap((d) => d.abilities)]), ...units.flatMap((u) => u.abilities)];
}

/** Whether `unit` can lead: it has at least one ability for the unit it leads. */
export function canLead(unit: Unit): boolean {
  return unit.abilities.some((a) => a.appliesTo === 'ledUnit');
}

/** What an ability still needs to apply to a weapon (all empty / false when it applies). */
export interface AbilityNeeds {
  /** It is switched on by hand and its toggle is off. */
  toggle: boolean;
  /** Built-in conditions that are off. */
  conditions: (keyof AttackConditions)[];
  /** The weapon is of the other type. */
  weaponType: boolean;
  /** The target lacks the keyword (or no target is picked). */
  targetKeyword: boolean;
}

/** What `ability` still needs for a weapon of `type` (any type when `type` is null). */
export function abilityNeeds(ability: UnitAbility, type: WeaponType | null, ctx: AbilityContext): AbilityNeeds {
  const { when } = ability;
  return {
    toggle: when.toggle && !ctx.toggles.includes(ability.id),
    conditions: when.conditions.filter((key) => ctx.conditions[key] !== true),
    weaponType: type !== null && when.weaponType !== 'any' && when.weaponType !== type,
    targetKeyword: when.targetKeyword !== null && !(ctx.keywords ?? []).includes(when.targetKeyword),
  };
}

/** Whether `ability` applies to the attacks of a weapon of `type`. */
export function isActive(ability: UnitAbility, type: WeaponType, ctx: AbilityContext): boolean {
  const needs = abilityNeeds(ability, type, ctx);
  return !needs.toggle && needs.conditions.length === 0 && !needs.weaponType && !needs.targetKeyword;
}

/** The abilities of `abilities` that apply to a weapon of `type`, in order. */
export function activeFor<T extends { ability: UnitAbility }>(abilities: readonly T[], type: WeaponType, ctx: AbilityContext): T[] {
  return abilities.filter((a) => isActive(a.ability, type, ctx));
}

/** Whether every effect of `ability` is unit-level (mortal wounds), so weapons and their types don't matter to it. */
export function isUnitLevelOnly(ability: UnitAbility): boolean {
  return ability.effects.length > 0 && ability.effects.every((e) => e.kind === 'mortalWounds');
}

/** The core abilities the defending unit gains from its active rules, with the rules that grant them. */
export interface CoreAbilityGrant<T> {
  /** Every active source of Stealth, in order (empty: no Stealth from rules). */
  stealth: T[];
  /** The best Feel No Pain from rules (the lowest X, the first source on a tie), or null for none. */
  feelNoPain: { on: number; from: T } | null;
}

/**
 * The core abilities `abilities` (the defender's, see defensiveAbilitiesFor) grant its unit:
 * Stealth from any active "Gain Stealth" effect, and the best of the active "Gain Feel No Pain
 * X+" effects (only one Feel No Pain can be used). Like mortalWoundSources these are unit-level:
 * the weapon type filter is ignored, the toggle, built-in conditions and target keyword (the
 * attacking unit's, see defenseContext) still count. A Feel No Pain outside 2+ to 6+ is skipped
 * (validation flags it).
 */
export function grantedCoreAbilities<T extends { ability: UnitAbility }>(abilities: readonly T[], ctx: AbilityContext): CoreAbilityGrant<T> {
  const out: CoreAbilityGrant<T> = { stealth: [], feelNoPain: null };
  for (const sourced of abilities) {
    const needs = abilityNeeds(sourced.ability, null, ctx);
    if (needs.toggle || needs.conditions.length > 0 || needs.targetKeyword) continue;
    for (const e of sourced.ability.effects) {
      if (e.kind === 'stealth' && !out.stealth.includes(sourced)) out.stealth.push(sourced);
      if (e.kind === 'feelNoPain' && Number.isInteger(e.on) && e.on >= 2 && e.on <= 6 && (out.feelNoPain === null || e.on < out.feelNoPain.on)) {
        out.feelNoPain = { on: e.on, from: sourced };
      }
    }
  }
  return out;
}

/**
 * The mortal wounds `abilities` inflict before the attacks: one source per "Inflict mortal
 * wounds" effect of an ability that is active, whatever the weapons (the weapon type filter is
 * ignored; the toggle, built-in conditions and target keyword still count). `dice` is the number
 * of D6 rolled (one per model of the attacking unit, an attached leader included). Effects with
 * an invalid threshold or dice expression are skipped (validation flags them).
 */
export function mortalWoundSources(abilities: readonly UnitAbility[], ctx: AbilityContext, dice: number): MortalWoundSource[] {
  if (!Number.isInteger(dice) || dice < 1) return [];
  const out: MortalWoundSource[] = [];
  for (const ability of abilities) {
    const needs = abilityNeeds(ability, null, ctx);
    if (needs.toggle || needs.conditions.length > 0 || needs.targetKeyword) continue;
    ability.effects.forEach((e, i) => {
      if (e.kind !== 'mortalWounds' || !Number.isInteger(e.on) || e.on < 2 || e.on > 6 || !tryParseDice(e.perSuccess)) return;
      out.push({ id: `${ability.id}:${i}`, name: ability.name, dice, on: e.on, perSuccess: normaliseDice(e.perSuccess) });
    });
  }
  return out;
}

/** `toggles` without the ids of abilities that are gone or no longer switched on by hand (in place). */
export function pruneToggles(toggles: string[], abilities: readonly UnitAbility[]): void {
  const ids = new Set(abilities.filter((a) => a.when.toggle).map((a) => a.id));
  for (let i = toggles.length - 1; i >= 0; i--) if (!ids.has(toggles[i])) toggles.splice(i, 1);
}

// ---------- applying effects ----------

/** `expr` + `amount`, folded into its constant: "2" + 1 → "3", "D6" + 1 → "D6+1". Invalid dice stay as they are. */
export function addToDice(expr: string, amount: number): string {
  const parsed = tryParseDice(expr);
  if (!parsed || amount === 0) return expr;
  return formatDiceSum([{ ...parsed, bonus: Math.min(MAX_CONSTANT, Math.max(0, parsed.bonus + amount)) }]);
}

/** The total +X of one stat over `effects`. */
export function statAmount(effects: readonly AbilityEffect[], stat: 'attacks' | 'strength' | 'damage'): number {
  return effects.reduce((sum, e) => sum + (e.kind === 'stat' && e.stat === stat ? amountOf(e.amount) : 0), 0);
}

/** The total AP improvement over `effects`. */
export function apAmount(effects: readonly AbilityEffect[]): number {
  return effects.reduce((sum, e) => sum + (e.kind === 'ap' ? amountOf(e.amount) : 0), 0);
}

/** A usable +X: a whole number from 0 up (out-of-range values are flagged by validation, not applied). */
const amountOf = (x: number) => (Number.isInteger(x) && x > 0 && x <= 6 ? x : 0);

/**
 * The weapon abilities `granted` adds to `base`: on / off abilities are switched on, an X
 * ability (Sustained Hits, Blast, …) is taken only when the weapon has none, and Anti-X Y+
 * keeps the lower Y per keyword. A non-Monster / non-Vehicle limit goes with the ability it is
 * on: Sustained Hits keeps the limit of the X it keeps, and Devastating Wounds is only limited
 * when every source that has it is. Resolve both against the target first (abilitiesAgainst):
 * a limited ability of the weapon that drops out lets a granted one take its place.
 */
export function grantAbilities(base: WeaponAbilities, granted: WeaponAbilities): WeaponAbilities {
  const out = copyAbilities(base);
  const limited = new Set(base.notVsMonsterVehicle);
  if (granted.devastatingWounds) {
    const grantedLimited = granted.notVsMonsterVehicle.includes('devastatingWounds');
    if (!base.devastatingWounds ? grantedLimited : limited.has('devastatingWounds') && grantedLimited) limited.add('devastatingWounds');
    else limited.delete('devastatingWounds');
  }
  if (base.sustainedHits === null && granted.sustainedHits !== null && tryParseDice(granted.sustainedHits) && granted.notVsMonsterVehicle.includes('sustainedHits')) {
    limited.add('sustainedHits');
  }
  out.lethalHits ||= granted.lethalHits;
  out.devastatingWounds ||= granted.devastatingWounds;
  out.lance ||= granted.lance;
  out.twinLinked ||= granted.twinLinked;
  out.torrent ||= granted.torrent;
  out.ignoresCover ||= granted.ignoresCover;
  out.ignoresHitModifiers ||= granted.ignoresHitModifiers;
  for (const key of ['sustainedHits', 'blast', 'cleave', 'rapidFire', 'melta'] as const) {
    if (out[key] === null && granted[key] !== null && tryParseDice(granted[key])) out[key] = normaliseDice(granted[key]);
  }
  for (const keyword of ANTI_KEYWORDS) {
    const y = granted.anti[keyword];
    if (y === undefined || !Number.isInteger(y) || y < 2 || y > 6) continue;
    const own = out.anti[keyword];
    if (own === undefined || y < own) out.anti[keyword] = y;
  }
  out.notVsMonsterVehicle = RESTRICTABLE_ABILITIES.filter((key) => limited.has(key));
  return out;
}

/**
 * `profile` with the effects of `abilities` folded in (they are assumed active; see activeFor).
 * A / D get +X added to their dice, S +X, AP is improved by X (to -6 at most). Roll modifiers are
 * summed (the engine caps them), the lowest critical threshold and the strongest re-roll win,
 * and granted weapon abilities are merged (grantAbilities). "Re-roll damage" takes the threshold
 * of `damageRerolls` for the dice of the resulting D (none for fixed damage). "Inflict mortal
 * wounds" is unit-level and ignored here (see mortalWoundSources). With the target's `keywords`,
 * the weapon's own and the granted abilities are first resolved against it (abilitiesAgainst), so
 * against a Monster or Vehicle a limited Sustained Hits / Devastating Wounds drops out before a
 * granted one is merged; null (no target) keeps them. Returns a new profile.
 */
export function applyAbilities(
  profile: WeaponProfile,
  abilities: readonly UnitAbility[],
  damageRerolls: DamageRerollThresholds = defaultDamageRerolls(),
  keywords: readonly KeywordRef[] | null = null,
): WeaponProfile {
  const effects = abilities.flatMap((a) => a.effects);
  const out: WeaponProfile = {
    ...profile,
    attacks: addToDice(profile.attacks, statAmount(effects, 'attacks')),
    strength: profile.strength + statAmount(effects, 'strength'),
    ap: Math.max(-6, profile.ap - apAmount(effects)),
    damage: addToDice(profile.damage, statAmount(effects, 'damage')),
    abilities: abilitiesAgainst(profile.abilities, keywords),
    conditions: { ...profile.conditions },
    modifiers: { ...profile.modifiers },
  };
  const m = out.modifiers;
  for (const e of effects) {
    if (e.kind === 'roll' && (e.amount === 1 || e.amount === -1)) {
      if (e.roll === 'hit') m.hit += e.amount;
      else m.wound += e.amount;
    } else if (e.kind === 'critical' && Number.isInteger(e.on) && e.on >= 2 && e.on <= 6) {
      if (e.roll === 'hit') m.criticalHit = Math.min(m.criticalHit, e.on);
      else m.criticalWound = Math.min(m.criticalWound, e.on);
    } else if (e.kind === 'reroll') {
      if (e.roll === 'hit') m.rerollHits = strongerReroll(m.rerollHits, e.which);
      else m.rerollWounds = strongerReroll(m.rerollWounds, e.which);
    } else if (e.kind === 'rerollDamage') {
      m.rerollDamageBelow = damageRerollBelow(out.damage, damageRerolls);
    } else if (e.kind === 'grant') {
      out.abilities = grantAbilities(out.abilities, abilitiesAgainst(e.abilities, keywords));
    }
  }
  return out;
}

/**
 * `profile` with the defensive effects of `abilities` (the defender's, assumed active for this
 * weapon) folded in: each "-1 to wound" subtracts 1 from the wound modifier, a "S > T" one only
 * while the profile's Strength (after the attacker's abilities, so call this after
 * applyAbilities) is greater than `toughness`. The engine caps the sum with the attacker's
 * modifiers and Lance at -1 / +1. Other effects are ignored. Returns a new profile.
 */
export function applyDefensiveAbilities(profile: WeaponProfile, abilities: readonly UnitAbility[], toughness: number): WeaponProfile {
  const penalty = woundPenalties(profile.strength, abilities, toughness);
  return penalty === 0 ? profile : { ...profile, modifiers: { ...profile.modifiers, wound: profile.modifiers.wound - penalty } };
}

/** How many "-1 to wound" effects of `abilities` hit an attack of Strength `strength` against Toughness `toughness`. */
export function woundPenalties(strength: number, abilities: readonly UnitAbility[], toughness: number): number {
  return abilities.reduce((sum, a) => sum + a.effects.filter((e) => e.kind === 'woundPenalty' && (!e.strongerOnly || strength > toughness)).length, 0);
}

// ---------- text ----------

export const EFFECT_KIND_NAMES: Record<AbilityEffectKind, string> = {
  stat: 'Characteristic +X',
  ap: 'Improve AP',
  roll: 'Roll modifier',
  critical: 'Critical on',
  reroll: 'Re-roll',
  rerollDamage: 'Re-roll damage',
  grant: 'Gain weapon abilities',
  mortalWounds: 'Inflict mortal wounds',
  woundPenalty: 'Enemy -1 to wound',
  stealth: 'Gain Stealth',
  feelNoPain: 'Gain Feel No Pain',
};

const STAT_SHORT = { attacks: 'A', strength: 'S', damage: 'D' } as const;

/**
 * "+1 A", "Improve AP by 1", "+1 to hit", "Critical wounds on 5+", "Re-roll hits of 1", "Gain
 * Lethal Hits", "D6 per model, 4+: 1 MW", "Enemy -1 to wound if S > T", "Gain Stealth", "Gain Feel No
 * Pain 5+".
 */
export function effectSummary(e: AbilityEffect): string {
  switch (e.kind) {
    case 'stat':
      return `+${e.amount} ${STAT_SHORT[e.stat]}`;
    case 'ap':
      return `Improve AP by ${e.amount}`;
    case 'roll':
      return `${e.amount >= 0 ? '+' : ''}${e.amount} to ${e.roll}`;
    case 'critical':
      return `Critical ${e.roll}s on ${e.on}+`;
    case 'reroll':
      return e.which === 'ones' ? `Re-roll ${e.roll}s of 1` : `Re-roll failed ${e.roll}s`;
    case 'rerollDamage':
      return 'Re-roll damage';
    case 'grant': {
      const text = abilitiesSummary(e.abilities);
      return text === '' ? 'Gain nothing' : `Gain ${text}`;
    }
    case 'mortalWounds':
      return `D6 per model, ${e.on}+: ${normaliseDice(e.perSuccess)} MW`;
    case 'woundPenalty':
      return e.strongerOnly ? 'Enemy -1 to wound if S > T' : 'Enemy -1 to wound';
    case 'stealth':
      return 'Gain Stealth';
    case 'feelNoPain':
      return `Gain Feel No Pain ${e.on}+`;
  }
}

/** "Gravis or Terminator units": the "Unit has keyword" condition, or '' for every unit. */
export function unitKeywordsSummary(refs: readonly KeywordRef[], names: KeywordNames = builtinKeywordNames): string {
  return refs.length === 0 ? '' : `${refs.map((r) => names(r)).join(' or ')} units`;
}

/**
 * "Gravis units · Toggled · Charged · Melee · vs Monster", or '' when the ability always applies.
 * `names` turns keyword references into names (only the built-in ones are known without it).
 */
export function conditionSummary(c: AbilityCondition, names: KeywordNames = builtinKeywordNames): string {
  return [
    unitKeywordsSummary(c.unitKeywords, names),
    c.toggle ? 'Toggled' : '',
    ...c.conditions.map(conditionName),
    c.weaponType === 'any' ? '' : WEAPON_TYPE_NAMES[c.weaponType],
    c.targetKeyword === null ? '' : `vs ${names(c.targetKeyword)}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * "Charged · Melee: +1 A", "Gravis units: +1 to hit", "Re-roll hits of 1" (no condition), with
 * every effect joined by ", ". `names` as for conditionSummary.
 */
export function abilitySummary(a: UnitAbility, names: KeywordNames = builtinKeywordNames): string {
  const effects = a.effects.length === 0 ? 'No effects' : a.effects.map(effectSummary).join(', ');
  const when = conditionSummary(a.when, names);
  return when === '' ? effects : `${when}: ${effects}`;
}

/** A grant effect with nothing granted yet. */
export function emptyGrant(): AbilityEffect {
  return { kind: 'grant', abilities: noAbilities() };
}
