import {
  ANTI_KEYWORDS,
  DEFENDER_KEYWORDS,
  MAX_DAMAGE_REROLL_BELOW,
  RESTRICTABLE_ABILITIES,
  defaultDamageRerolls,
  noAbilities,
  noConditions,
  type AbilityCondition,
  type AbilityEffect,
  type Army,
  type Detachment,
  type AttackConditions,
  type AttackerSelection,
  type CustomKeyword,
  type DamageRerollThresholds,
  type DefenderKeyword,
  type DefenderSelection,
  type LoadoutRow,
  type RestrictableAbility,
  type StoredWeapon,
  type Unit,
  type UnitAbility,
  type UnitStats,
  type WeaponAbilities,
  type WeaponStats,
  type WeaponType,
} from '../types';
import { uid } from './ids';
import { promoteBuiltinKeywords, pruneUnitKeywords } from './keywords';
import { DEFAULT_UNIT_MODELS, defaultArmyId, newLoadout, reconcileAttacker, reconcileDefender } from './loadout';
import { pickStats } from './presets';
import { BUILTIN_CONDITIONS, allAbilities, pruneToggles, sortConditions } from './unitAbilities';

export const STORAGE_KEY = 'damage-calculator:v5';
/** The v4 state (sessions 13–14): weapon library, profiles and defender presets, plus armies and units. */
export const V4_STORAGE_KEY = 'damage-calculator:v4';

/** Everything the app keeps in localStorage (v5). */
export interface StoredState {
  /** Armies the user defined (free-text names). May be empty. */
  armies: Army[];
  /** Units the user defined, each with its own weapons. May be empty. */
  units: Unit[];
  /**
   * The user's own keywords (one global list, not per army), for units and ability conditions.
   * Saves from before they existed have none.
   */
  keywords: CustomKeyword[];
  /** The attacking unit on the main page and the weapons it carries. */
  attacker: AttackerSelection;
  /** The defending unit on the main page and its size. */
  defender: DefenderSelection;
  /** Situational attack conditions (half range, charged): page state only. */
  conditions: AttackConditions;
  /**
   * The ids of the abilities switched on on the main page (every ability has a toggle). Page
   * state only, like `conditions`; ids of abilities that are gone are dropped on load.
   */
  toggles: string[];
  iterations: number;
  /** Settings: "Re-roll damage" re-rolls a D3 / D6 damage roll below these. */
  damageRerolls: DamageRerollThresholds;
}

/** The subset of the Web Storage API the app uses, so tests can pass an in-memory stub. */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>;

const DEFAULT_ITERATIONS = 10_000;

const exampleWeapon = (name: string, attacks: string, ap: number, type: WeaponType = 'ranged'): StoredWeapon => ({
  id: uid('weapon'),
  name,
  type,
  attacks,
  skill: 3,
  strength: 4,
  ap,
  damage: '1',
  abilities: noAbilities(),
  defaultWargear: true,
});

/**
 * A brand-new state: the example army "Space Marines" with an "Intercessor Squad" (bolt rifle,
 * bolt pistol, close combat weapon), picked on both sides: 5 bolt rifles into 5 Intercessors.
 */
export function defaultState(): StoredState {
  return withExample({ armies: [], units: [], keywords: [], attacker: noAttacker(), defender: noDefender(), conditions: noConditions(), toggles: [], iterations: DEFAULT_ITERATIONS, damageRerolls: defaultDamageRerolls() });
}

/** `state` plus the example army and unit, picked on both sides with the bolt rifle carried. Only for a state without armies or units. */
function withExample(state: StoredState): StoredState {
  const army: Army = { id: uid('army'), name: 'Space Marines', abilities: [], detachments: [] };
  const unit: Unit = {
    id: uid('unit'),
    name: 'Intercessor Squad',
    armyId: army.id,
    toughness: 4,
    save: 3,
    invuln: null,
    wounds: 2,
    keywords: ['infantry'],
    stealth: false,
    feelNoPain: null,
    customKeywords: [],
    weapons: [exampleWeapon('Bolt rifle', '2', -1), exampleWeapon('Bolt pistol', '1', 0), exampleWeapon('Close combat weapon', '3', 0, 'melee')],
    abilities: [],
  };
  const rows = newLoadout(unit, DEFAULT_UNIT_MODELS);
  rows[0].carried = true;
  return {
    ...state,
    armies: [army],
    units: [unit],
    attacker: { armyId: army.id, unitId: unit.id, leaderId: null, models: DEFAULT_UNIT_MODELS, rows, detachmentIds: [] },
    defender: { armyId: army.id, unitId: unit.id, models: DEFAULT_UNIT_MODELS, detachmentIds: [] },
  };
}

const noAttacker = (): AttackerSelection => ({ armyId: null, unitId: null, leaderId: null, models: DEFAULT_UNIT_MODELS, rows: [], detachmentIds: [] });
const noDefender = (): DefenderSelection => ({ armyId: null, unitId: null, models: DEFAULT_UNIT_MODELS, detachmentIds: [] });

function browserStorage(): KeyValueStorage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Load v5 state, take the armies and units (plus conditions and iterations) from v4 state, or
 * fall back to the defaults. Never throws. The v4 key and older keys are left in place: saving
 * writes the v5 key only.
 */
export function loadState(storage: KeyValueStorage | undefined = browserStorage()): StoredState {
  if (!storage) return defaultState();
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw) return normalise(JSON.parse(raw));
    const v4 = storage.getItem(V4_STORAGE_KEY);
    if (v4) return fromV4(JSON.parse(v4));
  } catch {
    // Corrupt JSON or storage blocked: start fresh.
  }
  return defaultState();
}

export function saveState(state: StoredState, storage: KeyValueStorage | undefined = browserStorage()): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable (private mode, blocked, full): the app works without it.
  }
}

/**
 * Check the shape of parsed v5 data and repair what can be repaired: malformed entries are
 * dropped, out-of-range values are kept for validation to flag, and the attacker and defender
 * are reconciled with the units (a missing unit is unpicked, the loadout follows the weapons).
 */
function normalise(raw: unknown): StoredState {
  if (!isRecord(raw)) return defaultState();
  const armies = list(raw.armies, toArmy);
  // A unit whose army is gone moves to "No army".
  const units = list(raw.units, toUnit).map((u) => (u.armyId === null || armies.some((a) => a.id === u.armyId) ? u : { ...u, armyId: null }));
  const keywords = toKeywordList(raw.keywords);
  // Keywords of the user's own that have since become built-in ones ("Character") turn into those.
  promoteBuiltinKeywords(keywords, armies, units);
  // Units drop keywords that are gone. Abilities keep theirs: validation flags them (they never match).
  pruneUnitKeywords(units, keywords);
  const attacker = toAttacker(raw.attacker);
  const defender = toDefenderSelection(raw.defender);
  // Nothing saved for a side (a v4 save): its army dropdown starts on the first army with units.
  if (!isRecord(raw.attacker)) attacker.armyId = defaultArmyId(armies, units);
  if (!isRecord(raw.defender)) defender.armyId = defaultArmyId(armies, units);
  reconcileAttacker(attacker, armies, units);
  reconcileDefender(defender, armies, units);
  const toggles = toToggles(raw.toggles);
  for (const id of alwaysOnAbilityIds(raw)) if (!toggles.includes(id)) toggles.push(id);
  pruneToggles(toggles, allAbilities(armies, units));
  return {
    armies,
    units,
    keywords,
    attacker,
    defender,
    conditions: toConditions(raw.conditions),
    toggles,
    iterations: num(raw.iterations, DEFAULT_ITERATIONS),
    damageRerolls: toDamageRerolls(raw.damageRerolls),
  };
}

/**
 * v4 → v5: keep the armies and units, the attack conditions and the iterations. The weapon
 * library, profiles, working area and defender presets are dropped (units replaced them), and
 * no unit is picked yet. Without any armies or units the example is added, as for a
 * brand-new state.
 */
function fromV4(raw: unknown): StoredState {
  if (!isRecord(raw)) return defaultState();
  const state = normalise({ armies: raw.armies, units: raw.units, conditions: raw.conditions, iterations: raw.iterations });
  return state.armies.length === 0 && state.units.length === 0 ? withExample(state) : state;
}

/** The attacker: ids as saved (reconciled afterwards), its size (saves from before it existed get the default) and its loadout rows. */
function toAttacker(value: unknown): AttackerSelection {
  if (!isRecord(value)) return noAttacker();
  return {
    armyId: optionalId(value.armyId),
    unitId: optionalId(value.unitId),
    leaderId: optionalId(value.leaderId),
    models: num(value.models, DEFAULT_UNIT_MODELS),
    rows: list(value.rows, toLoadoutRow),
    detachmentIds: toIds(value.detachmentIds),
  };
}

function toLoadoutRow(value: unknown): LoadoutRow | null {
  if (!isRecord(value) || typeof value.weaponId !== 'string') return null;
  return { weaponId: value.weaponId, carried: value.carried === true, count: num(value.count, DEFAULT_UNIT_MODELS) };
}

function toDefenderSelection(value: unknown): DefenderSelection {
  if (!isRecord(value)) return noDefender();
  return { armyId: optionalId(value.armyId), unitId: optionalId(value.unitId), models: num(value.models, DEFAULT_UNIT_MODELS), detachmentIds: toIds(value.detachmentIds) };
}

const optionalId = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/**
 * The user's keywords: each with a trimmed, non-empty name (a missing id gets a new one); entries
 * with an id already seen are dropped. Saves from before keywords existed have none.
 */
function toKeywordList(value: unknown): CustomKeyword[] {
  const out: CustomKeyword[] = [];
  for (const k of Array.isArray(value) ? value : []) {
    const keyword = toCustomKeyword(k);
    if (keyword && !out.some((o) => o.id === keyword.id)) out.push(keyword);
  }
  return out;
}

function toCustomKeyword(value: unknown): CustomKeyword | null {
  if (!isRecord(value) || typeof value.name !== 'string' || value.name.trim() === '') return null;
  return { id: typeof value.id === 'string' && value.id !== '' ? value.id : uid('keyword'), name: value.name.trim() };
}

/** Non-empty strings without duplicates, in order (keyword ids or, in share files, keyword names). */
const toStrings = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string' && v.trim() !== ''))] : []);

/** The non-empty string ids of a list (saves from before detachments have none); reconciled afterwards. */
const toIds = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : []);

/** States saved before conditions existed have none switched on. */
function toConditions(value: unknown): AttackConditions {
  if (!isRecord(value)) return noConditions();
  return { halfRange: value.halfRange === true, charged: value.charged === true };
}

/**
 * The damage re-roll thresholds: each a whole number from 2 to its maximum, else the default
 * (states saved before the setting existed get the defaults).
 */
export function toDamageRerolls(value: unknown): DamageRerollThresholds {
  const out = defaultDamageRerolls();
  if (!isRecord(value)) return out;
  for (const key of ['d3', 'd6'] as const) {
    const v = value[key];
    if (typeof v === 'number' && Number.isInteger(v) && v >= 2 && v <= MAX_DAMAGE_REROLL_BELOW[key]) out[key] = v;
  }
  return out;
}

/** The switched-on ability ids: non-empty strings without duplicates. (The older `situations` are not carried over.) */
function toToggles(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((v): v is string => typeof v === 'string' && v !== ''))];
}

// ---------- shape checks ----------

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A finite number, or the fallback. Out-of-range numbers are kept: validation flags them in the UI. */
function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function list<T>(value: unknown, convert: (item: unknown) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value.map(convert).filter((x): x is T => x !== null);
}

export function toWeaponStats(value: unknown): WeaponStats | null {
  if (!isRecord(value)) return null;
  const { name, attacks, damage } = value;
  if (typeof name !== 'string' || typeof attacks !== 'string' || typeof damage !== 'string') return null;
  return pickStats({
    name,
    type: value.type === 'melee' ? 'melee' : 'ranged',
    attacks,
    damage,
    skill: num(value.skill, 3),
    strength: num(value.strength, 4),
    ap: num(value.ap, 0),
    abilities: toAbilities(value.abilities),
    // Weapons saved before the flag existed scaled with the unit (5 each): they stay default wargear.
    defaultWargear: value.defaultWargear !== false,
  });
}

/** Weapons saved before abilities existed (and v1 weapons) have none. */
function toAbilities(value: unknown): WeaponAbilities {
  const a = noAbilities();
  if (!isRecord(value)) return a;
  const sustainedHits = toAbilityDice(value.sustainedHits);
  const devastatingWounds = value.devastatingWounds === true;
  return {
    lethalHits: value.lethalHits === true,
    sustainedHits,
    devastatingWounds,
    blast: toAbilityDice(value.blast),
    cleave: toAbilityDice(value.cleave),
    anti: toAnti(value.anti),
    rapidFire: toAbilityDice(value.rapidFire),
    melta: toAbilityDice(value.melta),
    lance: value.lance === true,
    twinLinked: value.twinLinked === true,
    torrent: value.torrent === true,
    ignoresCover: value.ignoresCover === true,
    ignoresHitModifiers: value.ignoresHitModifiers === true,
    psychic: value.psychic === true,
    notVsMonsterVehicle: toRestrictions(value.notVsMonsterVehicle, { sustainedHits, devastatingWounds }),
  };
}

/**
 * The abilities limited to non-Monster / non-Vehicle targets: known names of abilities the
 * weapon has, deduplicated, in RESTRICTABLE_ABILITIES order. Weapons saved before this existed
 * have none.
 */
function toRestrictions(value: unknown, has: Pick<WeaponAbilities, RestrictableAbility>): RestrictableAbility[] {
  if (!Array.isArray(value)) return [];
  const present = (key: RestrictableAbility) => (key === 'sustainedHits' ? has.sustainedHits !== null : has.devastatingWounds);
  return RESTRICTABLE_ABILITIES.filter((key) => value.includes(key) && present(key));
}

/**
 * Anti-X Y+ per keyword: known keywords with a finite Y. Weapons saved before Anti existed
 * have none. Y out of range is kept, like other stats: ui/validation flags it.
 */
function toAnti(value: unknown): WeaponAbilities['anti'] {
  const anti: WeaponAbilities['anti'] = {};
  if (!isRecord(value)) return anti;
  for (const keyword of ANTI_KEYWORDS) {
    const y = value[keyword];
    if (typeof y === 'number' && Number.isFinite(y)) anti[keyword] = y;
  }
  return anti;
}

/** Known keywords only, without duplicates, in display order. Defenders saved before keywords existed have none. */
function toKeywords(value: unknown): DefenderKeyword[] {
  if (!Array.isArray(value)) return [];
  return DEFENDER_KEYWORDS.filter((k) => value.includes(k));
}

/**
 * X of Sustained Hits / Blast / Cleave / Rapid Fire / Melta: a non-empty dice expression, or null. Blast and
 * Cleave were saved as whole numbers before they took dice; those become "2". The
 * expression itself is checked by ui/validation.
 */
function toAbilityDice(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? String(value) : null;
}

/**
 * The stat line of a unit; non-numbers get T4, Sv 3+, W2. Units saved before core abilities have
 * no Stealth and no Feel No Pain; a Feel No Pain other than a whole number 2–6 is dropped.
 */
function toUnitStats(value: Record<string, unknown>): UnitStats {
  const fnp = value.feelNoPain;
  return {
    toughness: num(value.toughness, 4),
    save: num(value.save, 3),
    invuln: typeof value.invuln === 'number' && Number.isFinite(value.invuln) ? value.invuln : null,
    wounds: num(value.wounds, 2),
    keywords: toKeywords(value.keywords),
    stealth: value.stealth === true,
    feelNoPain: typeof fnp === 'number' && Number.isInteger(fnp) && fnp >= 2 && fnp <= 6 ? fnp : null,
  };
}

function toArmy(value: unknown): Army | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id === '' || typeof value.name !== 'string') return null;
  // Saves from before detachments have none.
  return { id: value.id, name: value.name, abilities: list(value.abilities, toUnitAbility), detachments: list(value.detachments, toDetachment) };
}

/** A detachment: a name and the rules that could be read, with a new id when it has none. */
export function toDetachment(value: unknown): Detachment | null {
  if (!isRecord(value) || typeof value.name !== 'string') return null;
  return { id: typeof value.id === 'string' && value.id !== '' ? value.id : uid('detachment'), name: value.name, abilities: list(value.abilities, toUnitAbility) };
}

const BUILTIN_KEYS: readonly (keyof AttackConditions)[] = BUILTIN_CONDITIONS.map((b) => b.key);
const isBuiltinKey = (v: unknown): v is keyof AttackConditions => BUILTIN_KEYS.includes(v as keyof AttackConditions);

/**
 * When an ability applies. Abilities saved before toggles existed have `situations`: a list of
 * `{ builtin }` (a built-in condition) and `{ name }` (a situation of the user's own, now the
 * ability's toggle). The built-ins become `conditions`. (Every ability has a toggle now: an old
 * `toggle` flag is dropped, see alwaysOnAbilityIds.)
 */
function toAbilityCondition(value: unknown): AbilityCondition {
  const c = isRecord(value) ? value : {};
  const legacy = Array.isArray(c.situations) ? c.situations.filter(isRecord) : [];
  const conditions = [
    ...(Array.isArray(c.conditions) ? c.conditions.filter(isBuiltinKey) : []),
    ...legacy.map((s) => s.builtin).filter(isBuiltinKey),
  ];
  return {
    conditions: sortConditions(conditions),
    weaponType: c.weaponType === 'ranged' || c.weaponType === 'melee' ? c.weaponType : 'any',
    // Built-in keys or custom keyword ids. Unknown ones are kept for validation to flag.
    targetKeyword: typeof c.targetKeyword === 'string' && c.targetKeyword.trim() !== '' ? c.targetKeyword : null,
    unitKeywords: toStrings(c.unitKeywords),
  };
}

const isRoll = (v: unknown): v is 'hit' | 'wound' => v === 'hit' || v === 'wound';
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * One effect of an ability. An unknown kind or a missing / mistyped field drops it; numbers out
 * of range are kept for validation to flag (the engine ignores them), except a Feel No Pain
 * outside 2+ to 6+, which is dropped like the unit's own.
 */
export function toAbilityEffect(value: unknown): AbilityEffect | null {
  if (!isRecord(value)) return null;
  switch (value.kind) {
    case 'stat':
      return (value.stat === 'attacks' || value.stat === 'strength' || value.stat === 'damage') && finite(value.amount) ? { kind: 'stat', stat: value.stat, amount: value.amount } : null;
    case 'ap':
      return finite(value.amount) ? { kind: 'ap', amount: value.amount } : null;
    case 'roll':
      return isRoll(value.roll) && finite(value.amount) ? { kind: 'roll', roll: value.roll, amount: value.amount } : null;
    case 'critical':
      return isRoll(value.roll) && finite(value.on) ? { kind: 'critical', roll: value.roll, on: value.on } : null;
    case 'reroll':
      return isRoll(value.roll) && (value.which === 'ones' || value.which === 'failed') ? { kind: 'reroll', roll: value.roll, which: value.which } : null;
    case 'rerollDamage':
      return { kind: 'rerollDamage' };
    case 'grant':
      return isRecord(value.abilities) ? { kind: 'grant', abilities: toAbilities(value.abilities) } : null;
    case 'mortalWounds':
      return finite(value.on) && typeof value.perSuccess === 'string' ? { kind: 'mortalWounds', on: value.on, perSuccess: value.perSuccess } : null;
    case 'woundPenalty':
      return typeof value.strongerOnly === 'boolean' ? { kind: 'woundPenalty', strongerOnly: value.strongerOnly } : null;
    case 'stealth':
      return { kind: 'stealth' };
    case 'feelNoPain':
      // Like the unit's own Feel No Pain: anything but 2+ to 6+ is dropped.
      return typeof value.on === 'number' && Number.isInteger(value.on) && value.on >= 2 && value.on <= 6 ? { kind: 'feelNoPain', on: value.on } : null;
    default:
      return null;
  }
}

/** A unit or army ability: a name and the effects that could be read, with a new id when it has none. */
export function toUnitAbility(value: unknown): UnitAbility | null {
  if (!isRecord(value) || typeof value.name !== 'string') return null;
  return {
    id: typeof value.id === 'string' && value.id !== '' ? value.id : uid('ability'),
    name: value.name,
    description: typeof value.description === 'string' ? value.description : '',
    appliesTo: value.appliesTo === 'ledUnit' ? 'ledUnit' : 'unit',
    when: toAbilityCondition(value.when),
    effects: list(value.effects, toAbilityEffect),
  };
}

/** A weapon of a unit: a usable weapon profile, with a new id when it has none. */
function toUnitWeapon(value: unknown): StoredWeapon | null {
  const stats = toWeaponStats(value);
  if (!stats || !isRecord(value)) return null;
  return { ...stats, id: typeof value.id === 'string' && value.id !== '' ? value.id : uid('weapon') };
}

/**
 * A unit: a name, its stat line and keywords, and its weapons. Its custom keywords are read as
 * strings (ids, or names in a share file); unknown ids are pruned once the keyword list is known.
 * Malformed weapons are dropped; out-of-range stats are kept for validation to flag.
 */
export function toUnit(value: unknown): Unit | null {
  if (!isRecord(value) || typeof value.name !== 'string') return null;
  return {
    id: typeof value.id === 'string' && value.id !== '' ? value.id : uid('unit'),
    name: value.name,
    armyId: typeof value.armyId === 'string' ? value.armyId : null,
    ...toUnitStats(value),
    customKeywords: toStrings(value.customKeywords),
    weapons: list(value.weapons, toUnitWeapon),
    abilities: list(value.abilities, toUnitAbility).map(asOwnAbility),
  };
}

/**
 * A unit's own ability: the "Units with keyword" filter and the built-in conditions are for army
 * and detachment rules only, so a unit ability saved with them (before they were taken out of
 * its editor) drops them rather than keep filters that can't be seen or changed.
 */
function asOwnAbility(ability: UnitAbility): UnitAbility {
  return { ...ability, when: { ...ability.when, conditions: [], unitKeywords: [] } };
}

/**
 * The ids of the saved abilities that applied without a toggle: saves from before every ability
 * had one mark them with `toggle: false` (or, older still, have `situations` without a named
 * one). Their toggles start switched on, so they keep applying after the upgrade. Saves since
 * then have neither field, so a toggle switched off stays off.
 */
function alwaysOnAbilityIds(raw: Record<string, unknown>): string[] {
  const abilities = (value: unknown): unknown[] => (isRecord(value) && Array.isArray(value.abilities) ? value.abilities : []);
  const armies = Array.isArray(raw.armies) ? raw.armies : [];
  const units = Array.isArray(raw.units) ? raw.units : [];
  const all = [
    ...armies.flatMap((army) => [...abilities(army), ...(isRecord(army) && Array.isArray(army.detachments) ? army.detachments.flatMap(abilities) : [])]),
    ...units.flatMap(abilities),
  ];
  return all.filter(isRecord).flatMap((a) => {
    const when = isRecord(a.when) ? a.when : {};
    const legacy = Array.isArray(when.situations) ? when.situations.filter(isRecord) : null;
    const named = legacy?.some((s) => typeof s.name === 'string' && s.name.trim() !== '') ?? false;
    const wasAlwaysOn = when.toggle === false || (legacy !== null && when.toggle !== true && !named);
    return wasAlwaysOn && typeof a.id === 'string' && a.id !== '' ? [a.id] : [];
  });
}
