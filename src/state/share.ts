import { DEFENDER_KEYWORDS, type Army, type CustomKeyword, type DefenderKeyword, type KeywordRef, type StoredWeapon, type Unit, type UnitAbility, type UnitStats, type WeaponStats } from '../types';
import { MAX_WEAPON_NAME, validateAbilities, validateUnit } from '../ui/validation';
import { isBannerUrl, type Banners } from './banners';
import { uid } from './ids';
import { builtinKeywordByName, findKeywordByName, isBuiltinKeyword, newKeyword, sortKeywordRefs, sortKeywords } from './keywords';
import { armyOf } from './loadout';
import { pickStats, sameCombatStats, sameDefender } from './presets';
import { isRecord, list, toUnit, toUnitAbility } from './storage';
import { abilityContent, sameAbilityContent, type AbilityContent } from './unitAbilities';
import { isNameTaken, sameSet } from './units';

/** Marks a JSON document as a share file of this app. */
export const SHARE_FORMAT = 'damage-calculator-share';
/**
 * 3 (session 16): armies and units. 1–2 held profiles, defender presets and weapon profiles,
 * which units replaced; those files are refused with an explanation. Weapon types, unit
 * abilities and army rules (`armies`), banner links (`banner`), detachments (`armies[].detachments`)
 * and the user's own keywords (`units[].customKeywords`, and custom keywords in ability conditions,
 * all by name) and default wargear (`weapons[].defaultWargear`) were added to version 3 later;
 * files without them load with ranged weapons, no abilities, no banner, no detachments, no custom
 * keywords and every weapon as default wargear.
 */
export const SHARE_VERSION = 3;
/** Refuse pasted text or files above this many characters. */
export const MAX_SHARE_LENGTH = 1_000_000;

/**
 * A unit in a file: its army by name (null for "No army"), its stat line and its weapons, all
 * without ids. The importer matches the army by name and gives everything new ids.
 *
 * Keywords of the user's own travel by name, as nothing else ties two browsers' keyword lists
 * together: in `customKeywords` and in ability conditions, where a custom keyword is its name and a
 * built-in one its key ('monster'). A custom name can't be a built-in name, so the two never mix up.
 */
export interface SharedUnit extends UnitStats {
  name: string;
  army: string | null;
  /** The names of the unit's own keywords; left out when it has none. */
  customKeywords?: string[];
  weapons: WeaponStats[];
  /** The unit's abilities, without ids, with custom keywords by name. */
  abilities: AbilityContent[];
  /** The unit's banner when it is an online image (an https link); pictures from the PC stay home. */
  banner?: string;
}

/** A detachment of an army in the file, matched by name on import. */
export interface SharedDetachment {
  name: string;
  abilities: AbilityContent[];
}

/** The rules and detachments of an army whose units are in the file, matched by name on import. */
export interface SharedArmy {
  name: string;
  abilities: AbilityContent[];
  /** Left out when the army has none (and in files from before detachments). */
  detachments?: SharedDetachment[];
}

export interface ShareData {
  units: SharedUnit[];
  /** Army rules and detachments of the armies in the file (only armies that have either); [] for none. */
  armies: SharedArmy[];
}

export interface ShareFile extends ShareData {
  format: typeof SHARE_FORMAT;
  version: typeof SHARE_VERSION;
  exportedAt: string;
}

/** The parts of the app state that can be exported and imported. Arrays are mutated in place on import. */
export interface ShareState {
  armies: Army[];
  units: Unit[];
  /**
   * The user's own keywords: exports write them by name, imports match names to them
   * (case-insensitive) and add the ones that are missing. Treated as none when left out.
   */
  keywords?: CustomKeyword[];
  /** Banner images by unit id; links are exported and imported, pictures from the PC are not. */
  banners?: Banners;
}

// ---------- export ----------

/** The army name `unit` is listed under, or null for "No army". */
function armyName(unit: Unit, armies: readonly Army[]): string | null {
  const id = armyOf(unit, armies);
  return armies.find((a) => a.id === id)?.name ?? null;
}

/**
 * A file with the units whose ids are in `unitIds`, in the order of `state.units`, plus the rules
 * and detachments of their armies (armies without either are left out).
 */
export function buildShareFile(state: ShareState, unitIds: readonly string[], now = new Date()): ShareFile {
  const units = state.units.filter((u) => unitIds.includes(u.id));
  const armyIds = new Set(units.map((u) => armyOf(u, state.armies)));
  const keywords = state.keywords ?? [];
  return {
    format: SHARE_FORMAT,
    version: SHARE_VERSION,
    exportedAt: now.toISOString(),
    units: units.map((u) => toShared(u, armyName(u, state.armies), state.banners?.[u.id], keywords)),
    armies: state.armies.filter((a) => armyIds.has(a.id) && (a.abilities.length > 0 || a.detachments.length > 0)).map((a) => sharedArmyOf(a, keywords)),
  };
}

/** A keyword reference as in a file: a built-in key stays the key, a custom id becomes its name (an unknown id stays as it is). */
function exportRef(ref: KeywordRef, keywords: readonly CustomKeyword[]): string {
  return isBuiltinKeyword(ref) ? ref : (keywords.find((k) => k.id === ref)?.name ?? ref);
}

/** An ability as in a file: without its id, with its keywords by name. */
function exportAbility(a: AbilityContent, keywords: readonly CustomKeyword[]): AbilityContent {
  return mapRefs(a, (ref) => exportRef(ref, keywords));
}

/** The ability without its id (sharing nothing with `a`), with every keyword reference of its condition passed through `map`. */
function mapRefs(a: AbilityContent, map: (ref: string) => string): AbilityContent {
  const out = abilityContent(a);
  out.when.unitKeywords = [...new Set(out.when.unitKeywords.map(map))];
  out.when.targetKeyword = out.when.targetKeyword === null ? null : map(out.when.targetKeyword);
  return out;
}

/** The names of the unit's own keywords, in the keyword list's order (unknown ids are left out). */
function keywordNamesOf(u: Unit, keywords: readonly CustomKeyword[]): string[] {
  return sortKeywordRefs(u.customKeywords, keywords).flatMap((id) => keywords.find((k) => k.id === id)?.name ?? []);
}

/** An army as in a file: its rules and (when it has any) its detachments, without ids. */
function sharedArmyOf(a: Army, keywords: readonly CustomKeyword[]): SharedArmy {
  const shared: SharedArmy = { name: a.name, abilities: a.abilities.map((x) => exportAbility(x, keywords)) };
  if (a.detachments.length > 0) shared.detachments = a.detachments.map((d) => ({ name: d.name, abilities: d.abilities.map((x) => exportAbility(x, keywords)) }));
  return shared;
}

function toShared(u: Unit, army: string | null, banner: string | undefined, keywords: readonly CustomKeyword[]): SharedUnit {
  const shared: SharedUnit = { name: u.name, army, ...stats(u), keywords: [...u.keywords], weapons: u.weapons.map(pickStats), abilities: u.abilities.map((a) => exportAbility(a, keywords)) };
  const custom = keywordNamesOf(u, keywords);
  if (custom.length > 0) shared.customKeywords = custom;
  if (isBannerUrl(banner)) shared.banner = banner;
  return shared;
}

export function serializeShareFile(file: ShareFile): string {
  return JSON.stringify(file, null, 2);
}

// ---------- parse ----------

export type ParseResult = { ok: true; data: ShareData } | { ok: false; error: string };

/** Read pasted text or a file's contents. Malformed entries are dropped, like stored state. Never throws. */
export function parseShareText(text: string): ParseResult {
  const fail = (error: string): ParseResult => ({ ok: false, error });
  if (text.trim() === '') return fail('Paste an export or choose a file first.');
  if (text.length > MAX_SHARE_LENGTH) return fail('This is too large to be an export of this app.');

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('This is not valid JSON. Paste the whole export, from the first { to the last }.');
  }
  if (!isRecord(raw) || raw.format !== SHARE_FORMAT) return fail('This is not an export of the Damage Calculator.');
  if (typeof raw.version !== 'number' || raw.version > SHARE_VERSION) return fail('This export was made by a newer version of the app.');
  if (raw.version < 3) return fail('This export holds profiles and weapon profiles from an older version of the app, which now uses armies and units instead.');

  const data: ShareData = { units: list(raw.units, toSharedUnit), armies: list(raw.armies, toSharedArmy) };
  if (data.units.length === 0) return fail('This export contains nothing to import.');
  return { ok: true, data };
}

/** Trimmed and cut to the name limit; '' when there is no usable name. */
function cleanName(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, MAX_WEAPON_NAME).trim() : '';
}

/** The storage shape checks for a unit, plus a clean name; ids are dropped. */
function toSharedUnit(value: unknown): SharedUnit | null {
  if (!isRecord(value)) return null;
  const name = cleanName(value.name);
  const unit = toUnit({ ...value, id: 'x', armyId: null });
  if (name === '' || !unit) return null;
  const army = cleanName(value.army);
  const custom = cleanKeywordNames(unit.customKeywords);
  return {
    name,
    army: army === '' ? null : army,
    ...stats(unit),
    ...(custom.length > 0 ? { customKeywords: custom } : {}),
    weapons: unit.weapons.map((w) => ({ ...pickStats(w), name: cleanName(w.name) })),
    abilities: unit.abilities.map(toSharedAbility),
    ...(isBannerUrl(value.banner) ? { banner: value.banner } : {}),
  };
}

/** Keyword names from a file: clean names without duplicates (case-insensitive), in order. */
function cleanKeywordNames(names: readonly string[]): string[] {
  const out: string[] = [];
  for (const name of names.map(cleanName)) if (name !== '' && !out.some((n) => sameName(n, name))) out.push(name);
  return out;
}

/** An ability as read by storage, without its id, with a clean name and clean keyword names (built-in keys stay as they are). */
function toSharedAbility(a: UnitAbility): AbilityContent {
  return { ...mapRefs(a, (ref) => (isBuiltinKeyword(ref) ? ref : cleanName(ref))), name: cleanName(a.name) };
}

/** An army's rules and detachments: a clean name and the abilities and detachments that could be read. */
function toSharedArmy(value: unknown): SharedArmy | null {
  if (!isRecord(value)) return null;
  const name = cleanName(value.name);
  if (name === '') return null;
  const army: SharedArmy = { name, abilities: list(value.abilities, toUnitAbility).map(toSharedAbility) };
  const detachments = list(value.detachments, toSharedDetachment);
  if (detachments.length > 0) army.detachments = detachments;
  return army;
}

/** A detachment: a clean name and the rules that could be read. */
function toSharedDetachment(value: unknown): SharedDetachment | null {
  if (!isRecord(value)) return null;
  const name = cleanName(value.name);
  if (name === '') return null;
  return { name, abilities: list(value.abilities, toUnitAbility).map(toSharedAbility) };
}

// ---------- plan ----------

/**
 * - new: the army has no unit with this name.
 * - duplicate: a unit with this name and the same content is already in that army.
 * - conflict: a unit with this name but different content (or, when the file has a banner link,
 *   a different banner) is in that army.
 * - invalid: values out of range; `problem` says which.
 */
export type ImportStatus = 'new' | 'duplicate' | 'conflict' | 'invalid';

export interface ImportItem {
  /** Index into `data.units`. */
  index: number;
  name: string;
  /** The army name as in the file, or null for "No army". */
  army: string | null;
  /** Whether that army must be created (no army with this name exists). */
  newArmy: boolean;
  status: ImportStatus;
  problem?: string;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The army with `name` (case-insensitive), or undefined. */
function findArmy(armies: readonly Army[], name: string): Army | undefined {
  return armies.find((a) => sameName(a.name, name));
}

/** The units listed under the army named `army` (null: "No army"). */
function unitsUnder(state: ShareState, army: string | null): Unit[] {
  const id = army === null ? null : (findArmy(state.armies, army)?.id ?? undefined);
  if (id === undefined) return [];
  return state.units.filter((u) => armyOf(u, state.armies) === id);
}

const stats = (u: UnitStats): UnitStats => ({
  toughness: u.toughness,
  save: u.save,
  invuln: u.invuln,
  wounds: u.wounds,
  keywords: u.keywords,
  stealth: u.stealth,
  feelNoPain: u.feelNoPain,
});

/** What a unit is made of, with its own keywords as names (`customKeywords`) and its abilities' keywords as in a file. */
type UnitContent = UnitStats & { customKeywords?: readonly string[]; weapons: WeaponStats[]; abilities: readonly AbilityContent[] };

/**
 * Same stat line, keywords (built-in, and custom by name), weapons (names, default wargear and combat stats, in
 * order) and abilities (in order); names, ids and army don't count. Both sides must name their
 * custom keywords the same way (see canonicalUnit and savedContent).
 */
export function sameUnitContent(a: UnitContent, b: UnitContent): boolean {
  return (
    sameDefender({ ...stats(a), models: 0 }, { ...stats(b), models: 0 }) &&
    sameSet(a.customKeywords ?? [], b.customKeywords ?? []) &&
    a.weapons.length === b.weapons.length &&
    a.weapons.every((w, i) => w.name === b.weapons[i].name && w.defaultWargear === b.weapons[i].defaultWargear && sameCombatStats(w, b.weapons[i])) &&
    a.abilities.length === b.abilities.length &&
    a.abilities.every((x, i) => sameAbilityContent(x, b.abilities[i]))
  );
}

/** Abilities with new ids. */
const withIds = (abilities: readonly AbilityContent[]): UnitAbility[] => abilities.map((a) => ({ id: uid('ability'), ...abilityContent(a) }));

/**
 * A keyword reference from a file in canonical form: a built-in key; a built-in keyword's name
 * becomes its key; the name of a saved keyword (case-insensitive) becomes that keyword's exact
 * name; any other name stays as it is (a keyword the import will add).
 */
function canonicalRef(ref: string, keywords: readonly CustomKeyword[]): string {
  if (isBuiltinKeyword(ref)) return ref;
  return builtinKeywordByName(ref) ?? findKeywordByName(keywords, ref)?.name ?? ref;
}

/** A unit from a file with canonical keywords: a custom name that is a built-in keyword's moves to `keywords`. */
function canonicalUnit(u: SharedUnit, keywords: readonly CustomKeyword[]): UnitContent & { keywords: DefenderKeyword[]; customKeywords: string[] } {
  const refs = (u.customKeywords ?? []).map((name) => canonicalRef(name, keywords));
  return {
    ...u,
    keywords: DEFENDER_KEYWORDS.filter((k) => u.keywords.includes(k) || refs.includes(k)),
    customKeywords: [...new Set(refs.filter((r) => !isBuiltinKeyword(r)))],
    abilities: u.abilities.map((a) => mapRefs(a, (ref) => canonicalRef(ref, keywords))),
  };
}

/** A saved unit as it would be in a file (custom keywords by name), to compare with canonicalUnit. */
function savedContent(u: Unit, keywords: readonly CustomKeyword[]): UnitContent {
  return { ...u, customKeywords: keywordNamesOf(u, keywords), abilities: u.abilities.map((a) => exportAbility(a, keywords)) };
}

/** As a Unit, for validation: no id or army needed. */
const asUnit = (u: SharedUnit): Unit => ({ ...u, id: '', armyId: null, customKeywords: [], weapons: u.weapons.map((w) => ({ ...w, id: '' })), abilities: u.abilities.map((a) => ({ ...a, id: '' })) });

/** Compare every unit in the file with the units saved under the same army. */
export function planImport(data: ShareData, state: ShareState): ImportItem[] {
  const keywords = state.keywords ?? [];
  return data.units.map((unit, index) => {
    const problem = Object.values(validateUnit(asUnit(unit)))[0];
    const match = unitsUnder(state, unit.army).find((u) => sameName(u.name, unit.name));
    const sameBanner = unit.banner === undefined || (match !== undefined && state.banners?.[match.id] === unit.banner);
    const same = match !== undefined && sameUnitContent(savedContent(match, keywords), canonicalUnit(unit, keywords));
    const status: ImportStatus = problem ? 'invalid' : !match ? 'new' : same && sameBanner ? 'duplicate' : 'conflict';
    const newArmy = unit.army !== null && !findArmy(state.armies, unit.army);
    return { index, name: unit.name, army: unit.army, newArmy, status, ...(problem ? { problem } : {}) };
  });
}

// ---------- apply ----------

/** What to do with an imported unit whose name is already in use in its army. */
export type ConflictPolicy = 'rename' | 'replace';

export interface ImportSummary {
  added: number;
  /** Added under a new name because the name was in use. */
  renamed: number;
  /** Overwrote the saved unit with the same name. */
  replaced: number;
  /** Armies created because no army had the file's army name. */
  armies: number;
  /** Army rules added to or replaced in the armies of the imported units. */
  armyRules: number;
  /** Detachments added to, or whose rules changed in, the armies of the imported units. */
  detachments: number;
  /** Keywords of the user's own added because no keyword had a name in the file. */
  keywords: number;
}

/**
 * `name`, or `Name (2)`, `Name (3)`, … when it is taken (case-insensitive), cut so the
 * result stays within the 40-character name limit.
 */
export function uniqueName(taken: readonly string[], name: string): string {
  const base = name.slice(0, MAX_WEAPON_NAME).trimEnd();
  if (!isNameTaken(taken, base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = ` (${n})`;
    const candidate = `${base.slice(0, MAX_WEAPON_NAME - suffix.length).trimEnd()}${suffix}`;
    if (!isNameTaken(taken, candidate)) return candidate;
  }
}

/**
 * Add the chosen units to the state, mutating its arrays in place. Invalid and duplicate items
 * are skipped. A missing army is created. A conflict is replaced or added under a new name per
 * `policy`. A replaced unit keeps its id, and its weapons keep their ids where the name stays,
 * so a loadout on the main page that uses them stays linked. Everything else gets new ids. A
 * banner link in the file is put in `state.banners`; a replaced unit without one keeps its banner.
 * Keywords in the file are matched by name to `state.keywords`; missing ones are added to it.
 */
export function applyImport(data: ShareData, items: readonly ImportItem[], state: ShareState, policy: ConflictPolicy): ImportSummary {
  const summary: ImportSummary = { added: 0, renamed: 0, replaced: 0, armies: 0, armyRules: 0, detachments: 0, keywords: 0 };
  const touched = new Set<Army>();
  const keywords = (state.keywords ??= []);

  /** The id of the keyword with this (canonical) name, adding it when there is none. */
  const keywordId = (name: string): string => {
    const existing = findKeywordByName(keywords, name);
    if (existing) return existing.id;
    const keyword = newKeyword(name);
    keywords.push(keyword);
    sortKeywords(keywords);
    summary.keywords += 1;
    return keyword.id;
  };
  /** A keyword reference from the file as stored: a built-in key, or a keyword id. */
  const importRef = (ref: string): KeywordRef => {
    const canonical = canonicalRef(ref, keywords);
    return isBuiltinKeyword(canonical) ? canonical : keywordId(canonical);
  };
  const importAbility = (a: AbilityContent): AbilityContent => mapRefs(a, importRef);

  const armyIdFor = (name: string | null): string | null => {
    if (name === null) return null;
    const existing = findArmy(state.armies, name);
    if (existing) return existing.id;
    const army: Army = { id: uid('army'), name, abilities: [], detachments: [] };
    state.armies.push(army);
    summary.armies += 1;
    return army.id;
  };

  for (const item of items) {
    if (item.status === 'invalid' || item.status === 'duplicate') continue;
    const file = data.units[item.index];
    const canonical = canonicalUnit(file, keywords);
    const unit = { ...file, keywords: canonical.keywords, abilities: file.abilities.map(importAbility) };
    const customKeywords = sortKeywordRefs(canonical.customKeywords.map(keywordId), keywords);
    const armyId = armyIdFor(unit.army);
    const army = state.armies.find((a) => a.id === armyId);
    if (army) touched.add(army);
    const siblings = state.units.filter((u) => armyOf(u, state.armies) === armyId);
    const match = siblings.find((u) => sameName(u.name, unit.name));

    if (match && item.status === 'conflict' && policy === 'replace') {
      const weapons: StoredWeapon[] = unit.weapons.map((w) => ({ ...pickStats(w), id: match.weapons.find((m) => sameName(m.name, w.name))?.id ?? uid('weapon') }));
      Object.assign(match, { ...stats(unit), keywords: [...unit.keywords], customKeywords, weapons, abilities: withIds(unit.abilities) });
      if (unit.banner !== undefined && state.banners) state.banners[match.id] = unit.banner;
      summary.replaced += 1;
      continue;
    }
    const name = uniqueName(
      siblings.map((u) => u.name),
      unit.name,
    );
    if (name === unit.name) summary.added += 1;
    else summary.renamed += 1;
    const id = uid('unit');
    if (unit.banner !== undefined && state.banners) state.banners[id] = unit.banner;
    state.units.push({
      id,
      name,
      armyId,
      ...stats(unit),
      keywords: [...unit.keywords],
      customKeywords,
      weapons: unit.weapons.map((w) => ({ ...pickStats(w), id: uid('weapon') })),
      abilities: withIds(unit.abilities),
    });
  }
  for (const army of touched) {
    const merged = mergeArmy(army, data.armies, importAbility);
    summary.armyRules += merged.armyRules;
    summary.detachments += merged.detachments;
  }
  return summary;
}

/** Whether a list of rules from a file is valid (as the abilities of one unit, army or detachment). */
const validRules = (rules: readonly AbilityContent[]) => validateAbilities(rules.map((a) => ({ ...a, id: '' }))) === undefined;

/**
 * Merge `rules` into `target` (in place) by ability name: a rule with a new name is added, one
 * with a name in use replaces that rule (keeping its id) unless it is the same already. Returns
 * how many rules were added or replaced.
 */
function mergeRules(target: UnitAbility[], rules: readonly AbilityContent[]): number {
  let changed = 0;
  for (const rule of rules) {
    const existing = target.find((a) => sameName(a.name, rule.name));
    if (existing && sameAbilityContent(existing, rule)) continue;
    if (existing) Object.assign(existing, abilityContent(rule));
    else target.push({ id: uid('ability'), ...abilityContent(rule) });
    changed += 1;
  }
  return changed;
}

/**
 * Merge the file's rules and detachments for `army` (matched by name) into it. Army rules merge
 * by name (mergeRules). A detachment with a new name is added with new ids; one with a name in
 * use merges its rules by name the same way. An invalid list of rules (the army's, or one
 * detachment's) is skipped. Returns how many army rules were added or replaced, and how many
 * detachments were added or had rules added or replaced. `importAbility` turns a valid rule from
 * the file into the form it is stored in (its keywords by id); by default rules are taken as they are.
 */
export function mergeArmy(
  army: Army,
  armies: readonly SharedArmy[],
  importAbility: (a: AbilityContent) => AbilityContent = abilityContent,
): { armyRules: number; detachments: number } {
  const result = { armyRules: 0, detachments: 0 };
  const shared = armies.find((a) => sameName(a.name, army.name));
  if (!shared) return result;
  if (validRules(shared.abilities)) result.armyRules = mergeRules(army.abilities, shared.abilities.map(importAbility));
  for (const detachment of shared.detachments ?? []) {
    if (!validRules(detachment.abilities)) continue;
    const rules = detachment.abilities.map(importAbility);
    const existing = army.detachments.find((d) => sameName(d.name, detachment.name));
    if (existing) {
      if (mergeRules(existing.abilities, rules) > 0) result.detachments += 1;
    } else {
      army.detachments.push({ id: uid('detachment'), name: detachment.name, abilities: withIds(rules) });
      result.detachments += 1;
    }
  }
  return result;
}
