import { DEFENDER_KEYWORDS, KEYWORD_NAMES, type Army, type CustomKeyword, type DefenderKeyword, type KeywordRef, type Unit, type UnitAbility } from '../types';
import { uid } from './ids';

/** How a keyword reference that matches no keyword reads (a deleted keyword, or a bad save or import). */
export const UNKNOWN_KEYWORD = 'Unknown keyword';

/** Turns a keyword reference into its name, for summaries and status lines. */
export type KeywordNames = (ref: KeywordRef) => string;

/** A new keyword of the user's own, with a fresh id and the trimmed name. */
export function newKeyword(name: string): CustomKeyword {
  return { id: uid('keyword'), name: name.trim() };
}

/** Whether `ref` is one of the built-in keywords ('vehicle', 'monster', …) rather than a custom keyword id. */
export function isBuiltinKeyword(ref: string): ref is DefenderKeyword {
  return (DEFENDER_KEYWORDS as readonly string[]).includes(ref);
}

/** "Vehicle" for a built-in key, the keyword's name for a custom id, UNKNOWN_KEYWORD for anything else. */
export function keywordName(ref: KeywordRef, keywords: readonly CustomKeyword[]): string {
  if (isBuiltinKeyword(ref)) return KEYWORD_NAMES[ref];
  return keywords.find((k) => k.id === ref)?.name ?? UNKNOWN_KEYWORD;
}

/** A KeywordNames resolver over the user's keyword list. */
export function keywordNames(keywords: readonly CustomKeyword[]): KeywordNames {
  return (ref) => keywordName(ref, keywords);
}

/** A resolver that only knows the built-in keywords (custom ids read as UNKNOWN_KEYWORD). */
export const builtinKeywordNames: KeywordNames = (ref) => keywordName(ref, []);

/** Every keyword of a unit, built-in keys first, then its custom keyword ids. */
export function keywordRefs(unit: Pick<Unit, 'keywords' | 'customKeywords'>): KeywordRef[] {
  return [...unit.keywords, ...unit.customKeywords];
}

/** The keywords of an attacking unit together with those of its attached leader, without duplicates. */
export function unitKeywordRefs(unit: Pick<Unit, 'keywords' | 'customKeywords'>, leader?: Pick<Unit, 'keywords' | 'customKeywords'> | null): KeywordRef[] {
  return [...new Set([...keywordRefs(unit), ...(leader ? keywordRefs(leader) : [])])];
}

/**
 * `refs` without duplicates in display order: built-in keywords in DEFENDER_KEYWORDS order, then
 * custom keywords in the order of `keywords`, then unknown references as they came.
 */
export function sortKeywordRefs(refs: readonly KeywordRef[], keywords: readonly CustomKeyword[]): KeywordRef[] {
  const builtins = DEFENDER_KEYWORDS.filter((k) => refs.includes(k));
  const custom = keywords.map((k) => k.id).filter((id) => refs.includes(id));
  const unknown = refs.filter((r) => !isBuiltinKeyword(r) && !keywords.some((k) => k.id === r));
  return [...builtins, ...custom, ...new Set(unknown)];
}

/** Whether `ability`'s condition uses keyword `ref` (as a unit keyword or as the target keyword). */
export function abilityUsesKeyword(ability: UnitAbility, ref: KeywordRef): boolean {
  return ability.when.targetKeyword === ref || ability.when.unitKeywords.includes(ref);
}

/** Where a keyword is used: the units that carry it and the abilities whose condition needs it. */
export interface KeywordUsage {
  units: Unit[];
  /** Each with where it lives: "Space Marines", "Gladius Task Force, Space Marines", "Intercessors". */
  abilities: { ability: UnitAbility; from: string }[];
}

/** The units that have keyword `id` and the army rules, detachment rules and unit abilities whose condition uses it. */
export function keywordUsage(id: string, armies: readonly Army[], units: readonly Unit[]): KeywordUsage {
  const abilities: KeywordUsage['abilities'] = [];
  const add = (list: readonly UnitAbility[], from: string) => {
    for (const ability of list) if (abilityUsesKeyword(ability, id)) abilities.push({ ability, from });
  };
  for (const army of armies) {
    add(army.abilities, army.name);
    for (const d of army.detachments) add(d.abilities, `${d.name}, ${army.name}`);
  }
  for (const unit of units) add(unit.abilities, unit.name);
  return { units: units.filter((u) => u.customKeywords.includes(id)), abilities };
}

/** Remove keyword `id` from every unit that has it (in place). Returns how many units changed. */
export function removeKeywordFromUnits(id: string, units: readonly Unit[]): number {
  let changed = 0;
  for (const unit of units) {
    const index = unit.customKeywords.indexOf(id);
    if (index < 0) continue;
    unit.customKeywords = unit.customKeywords.filter((k) => k !== id);
    changed += 1;
  }
  return changed;
}

/** Keep the units' custom keywords to the ids in `keywords`, without duplicates, in the list's order (in place). */
export function pruneUnitKeywords(units: readonly Unit[], keywords: readonly CustomKeyword[]): void {
  for (const unit of units) unit.customKeywords = keywords.map((k) => k.id).filter((id) => unit.customKeywords.includes(id));
}

/** Sort the keyword list by name, in place (case-insensitive, numbers in numeric order): the order pills and lists show. */
export function sortKeywords(keywords: CustomKeyword[]): void {
  keywords.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
}

/** The keyword named `name` (case-insensitive, spaces around it ignored), or undefined. */
export function findKeywordByName(keywords: readonly CustomKeyword[], name: string): CustomKeyword | undefined {
  const key = name.trim().toLowerCase();
  return keywords.find((k) => k.name.trim().toLowerCase() === key);
}

/** The built-in keyword named `name` (case-insensitive: "monster" and "Monster" are both Monster), or undefined. */
export function builtinKeywordByName(name: string): DefenderKeyword | undefined {
  const key = name.trim().toLowerCase();
  return DEFENDER_KEYWORDS.find((k) => KEYWORD_NAMES[k].toLowerCase() === key);
}

/**
 * Turn keywords of the user's own that are named like a built-in keyword (made before that
 * keyword was built in, such as "Character") into the built-in one, in place: units carry the
 * built-in key instead and abilities refer to it, and the custom keyword leaves the list.
 * Returns how many keywords were turned.
 */
export function promoteBuiltinKeywords(keywords: CustomKeyword[], armies: readonly Army[], units: readonly Unit[]): number {
  const builtinOf = new Map<string, DefenderKeyword>();
  for (const k of keywords) {
    const builtin = builtinKeywordByName(k.name);
    if (builtin) builtinOf.set(k.id, builtin);
  }
  if (builtinOf.size === 0) return 0;
  const toRef = (ref: KeywordRef): KeywordRef => builtinOf.get(ref) ?? ref;
  const abilities = [...armies.flatMap((a) => [...a.abilities, ...a.detachments.flatMap((d) => d.abilities)]), ...units.flatMap((u) => u.abilities)];
  for (const ability of abilities) {
    ability.when.unitKeywords = [...new Set(ability.when.unitKeywords.map(toRef))];
    if (ability.when.targetKeyword !== null) ability.when.targetKeyword = toRef(ability.when.targetKeyword);
  }
  for (const unit of units) {
    const promoted = unit.customKeywords.flatMap((id) => builtinOf.get(id) ?? []);
    if (promoted.length === 0) continue;
    unit.keywords = DEFENDER_KEYWORDS.filter((k) => unit.keywords.includes(k) || promoted.includes(k));
    unit.customKeywords = unit.customKeywords.filter((id) => !builtinOf.has(id));
  }
  const kept = keywords.filter((k) => !builtinOf.has(k.id));
  keywords.splice(0, keywords.length, ...kept);
  return builtinOf.size;
}
