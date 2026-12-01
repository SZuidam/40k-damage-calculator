import { noModifiers, type Army, type AttackConditions, type Detachment, type AttackerSelection, type DamageRerollThresholds, type DefenderKeyword, type DefenderProfile, type DefenderSelection, type KeywordRef, type LoadoutRow, type StoredWeapon, type Unit, type UnitAbility, type WeaponProfile } from '../types';
import { keywordRefs } from './keywords';
import { byName, pickStats } from './presets';
import { applyAbilities, applyDefensiveAbilities, canLead, isActive, type AbilityContext, type CoreAbilityGrant } from './unitAbilities';

/** The size of a unit that isn't a Vehicle, Monster or Character until the user changes it. */
export const DEFAULT_UNIT_MODELS = 5;

/** The keywords of units that start as a single model. */
const SINGLE_MODEL_KEYWORDS: readonly DefenderKeyword[] = ['vehicle', 'monster', 'character'];

/** The size a unit starts at when it is picked: 1 for a Vehicle, Monster or Character, else DEFAULT_UNIT_MODELS. */
export function startingModels(unit: Pick<Unit, 'keywords'>): number {
  return unit.keywords.some((k) => SINGLE_MODEL_KEYWORDS.includes(k)) ? 1 : DEFAULT_UNIT_MODELS;
}

/** How many of `weapon` a unit of `models` models carries: all of them for default wargear, else 1. */
export function weaponCount(weapon: StoredWeapon, models: number): number {
  return weapon.defaultWargear ? models : 1;
}

/** A fresh loadout for `unit` of `models` models: every weapon, in the unit's order, not carried, weaponCount each. */
export function newLoadout(unit: Unit, models: number): LoadoutRow[] {
  return unit.weapons.map((w) => ({ weaponId: w.id, carried: false, count: weaponCount(w, models) }));
}

/**
 * `rows` matched to the unit's current weapons: rows keep their order, ticks and counts; rows of
 * weapons the unit no longer has (and duplicate rows) are dropped; weapons without a row are
 * appended as in newLoadout (for a unit of `models` models).
 */
export function syncLoadout(rows: readonly LoadoutRow[], unit: Unit, models: number): LoadoutRow[] {
  const ids = new Set(unit.weapons.map((w) => w.id));
  const kept: LoadoutRow[] = [];
  for (const row of rows) {
    if (!ids.has(row.weaponId)) continue;
    ids.delete(row.weaponId);
    kept.push({ ...row });
  }
  const added = unit.weapons.filter((w) => ids.has(w.id)).map((w) => ({ weaponId: w.id, carried: false, count: weaponCount(w, models) }));
  return [...kept, ...added];
}

/**
 * The unit's size changed to `models`, in place: every row of a default-wargear weapon gets that
 * count (overwriting a hand-typed one); the other rows keep theirs.
 */
export function scaleLoadout(rows: LoadoutRow[], unit: Unit, models: number): void {
  for (const row of rows) {
    if (unit.weapons.find((w) => w.id === row.weaponId)?.defaultWargear) row.count = models;
  }
}

/** The army a unit is listed under: its army when that exists, else null ("No army"). */
export function armyOf(unit: Unit, armies: readonly Army[]): string | null {
  return unit.armyId !== null && armies.some((a) => a.id === unit.armyId) ? unit.armyId : null;
}

/** The units of the army dropdown's choice (`null` = the units without an army), by name. */
export function unitsOfArmy(units: readonly Unit[], armies: readonly Army[], armyId: string | null): Unit[] {
  return byName(units.filter((u) => armyOf(u, armies) === armyId));
}

/**
 * The choices of the army dropdown: every army by name, then "No army" (value null) when a unit
 * has no army or there are no armies at all.
 */
export function armyChoices(armies: readonly Army[], units: readonly Unit[]): { id: string | null; name: string }[] {
  const choices: { id: string | null; name: string }[] = byName(armies).map((a) => ({ id: a.id, name: a.name }));
  if (armies.length === 0 || units.some((u) => armyOf(u, armies) === null)) choices.push({ id: null, name: 'No army' });
  return choices;
}

/** Where the army dropdown starts: the first army (by name) with units, else the first choice. */
export function defaultArmyId(armies: readonly Army[], units: readonly Unit[]): string | null {
  const choices = armyChoices(armies, units);
  return (choices.find((c) => units.some((u) => armyOf(u, armies) === c.id)) ?? choices[0]).id;
}

/** Keep the army dropdown on a choice that exists, falling back to defaultArmyId. */
function validArmy(armyId: string | null, armies: readonly Army[], units: readonly Unit[]): string | null {
  return armyChoices(armies, units).some((c) => c.id === armyId) ? armyId : defaultArmyId(armies, units);
}

/** The detachments of `army` whose ids are in `ids`, in the army's order (none without an army). */
export function selectedDetachments(army: Army | null | undefined, ids: readonly string[]): Detachment[] {
  return army ? army.detachments.filter((d) => ids.includes(d.id)) : [];
}

/** `ids` kept to the detachments of army `armyId`, de-duplicated, in the army's order. */
function validDetachments(ids: readonly string[], armyId: string | null, armies: readonly Army[]): string[] {
  return selectedDetachments(
    armies.find((a) => a.id === armyId),
    ids,
  ).map((d) => d.id);
}

/**
 * The units that can lead `unit` on the main page: the other units of its army (or of "No army")
 * with at least one ability for the unit they lead, by name.
 */
export function leaderChoices(unit: Unit, armies: readonly Army[], units: readonly Unit[]): Unit[] {
  const army = armyOf(unit, armies);
  return byName(units.filter((u) => u.id !== unit.id && armyOf(u, armies) === army && canLead(u)));
}

/**
 * Bring the attacker in line with the armies and units, in place (after loading, or after the
 * Units tab changed something): a deleted unit is unpicked, the army follows the picked unit,
 * the loadout follows the unit's weapons (syncLoadout), and a leader that is gone, in another
 * army or can no longer lead is dropped. Ticked detachments that the (reconciled) army doesn't
 * have are dropped too.
 */
export function reconcileAttacker(sel: AttackerSelection, armies: readonly Army[], units: readonly Unit[]): void {
  const unit = units.find((u) => u.id === sel.unitId);
  if (unit) {
    sel.armyId = armyOf(unit, armies);
    sel.rows = syncLoadout(sel.rows, unit, sel.models);
    if (!leaderChoices(unit, armies, units).some((u) => u.id === sel.leaderId)) sel.leaderId = null;
  } else {
    sel.unitId = null;
    sel.leaderId = null;
    sel.rows = [];
    sel.armyId = validArmy(sel.armyId, armies, units);
  }
  sel.detachmentIds = validDetachments(sel.detachmentIds, sel.armyId, armies);
}

/** As reconcileAttacker, for the defender (which has no loadout). */
export function reconcileDefender(sel: DefenderSelection, armies: readonly Army[], units: readonly Unit[]): void {
  const unit = units.find((u) => u.id === sel.unitId);
  if (unit) {
    sel.armyId = armyOf(unit, armies);
  } else {
    sel.unitId = null;
    sel.armyId = validArmy(sel.armyId, armies, units);
  }
  sel.detachmentIds = validDetachments(sel.detachmentIds, sel.armyId, armies);
}

/** The carried rows with their weapons, in firing order. Rows whose weapon is missing are skipped. */
export function carriedWeapons(unit: Unit, rows: readonly LoadoutRow[]): { row: LoadoutRow; weapon: StoredWeapon }[] {
  return rows.flatMap((row) => {
    const weapon = row.carried ? unit.weapons.find((w) => w.id === row.weaponId) : undefined;
    return weapon ? [{ row, weapon }] : [];
  });
}

/** What resolveLoadout needs besides the conditions to apply unit, leader and army abilities. */
export interface LoadoutAbilities {
  /** Every ability that can apply (see abilitiesFor); each is checked per weapon with isActive. */
  abilities: readonly UnitAbility[];
  /** The ids of the abilities switched on by hand. */
  toggles: readonly string[];
  /** The defender's keywords, built-in and custom (keywordRefs), or null without a defender. */
  keywords: readonly KeywordRef[] | null;
  /** The Settings thresholds for "Re-roll damage" (the defaults when left out). */
  damageRerolls?: DamageRerollThresholds;
  /**
   * The defending unit's abilities with a defensive effect (see defensiveAbilitiesFor) and its
   * Toughness. Each is checked per weapon with isActive against the attacking unit's keywords.
   */
  defense?: { abilities: readonly UnitAbility[]; toughness: number };
}

/** The context for the defender's abilities: the same toggles and conditions, with the attacker as their "target". */
export function defenseContext(ctx: AbilityContext, attacker: Unit): AbilityContext {
  return { ...ctx, keywords: keywordRefs(attacker) };
}

/**
 * Engine input for the attacker: one profile per carried weapon, in firing order, fired by
 * `count` models. The weapon id becomes the profile id (unique within the unit). Every profile
 * gets its own copy of the weapon and the attack conditions, and the abilities that are active
 * for it (by its type, the toggles and the target) folded in with applyAbilities. Abilities
 * limited to non-Monster / non-Vehicle targets are dropped against one (abilitiesAgainst). Then
 * the defender's defensive abilities active for it are folded in (applyDefensiveAbilities).
 */
export function resolveLoadout(unit: Unit, rows: readonly LoadoutRow[], conditions: AttackConditions, extra?: LoadoutAbilities): WeaponProfile[] {
  const ctx: AbilityContext = { conditions, toggles: extra?.toggles ?? [], keywords: extra?.keywords ?? null };
  const defenseCtx = defenseContext(ctx, unit);
  return carriedWeapons(unit, rows).map(({ row, weapon }) => {
    const profile: WeaponProfile = { ...pickStats(weapon), id: weapon.id, models: row.count, conditions: { ...conditions }, modifiers: noModifiers() };
    const active = (extra?.abilities ?? []).filter((a) => isActive(a, weapon.type, ctx));
    // Resolved against the target even without abilities, so the engine input holds only what applies.
    const attacked = applyAbilities(profile, active, extra?.damageRerolls, ctx.keywords);
    // The defender's abilities come last: "S > T" compares the Strength the attacker's abilities raised.
    if (!extra?.defense) return attacked;
    const defending = extra.defense.abilities.filter((a) => isActive(a, weapon.type, defenseCtx));
    return applyDefensiveAbilities(attacked, defending, extra.defense.toughness);
  });
}

/**
 * The engine's defender: the unit's stat line with `models` models. Shares no arrays with the
 * unit. With `granted` (see grantedCoreAbilities) the core abilities its rules grant are merged
 * in: Stealth from the unit or a rule, and the best Feel No Pain of the unit's own and the rules'.
 */
export function defenderOf(unit: Unit, models: number, granted?: CoreAbilityGrant<unknown>): DefenderProfile {
  const ruleFnp = granted?.feelNoPain?.on ?? null;
  return {
    models,
    toughness: unit.toughness,
    save: unit.save,
    invuln: unit.invuln,
    wounds: unit.wounds,
    keywords: [...unit.keywords],
    stealth: unit.stealth || (granted?.stealth.length ?? 0) > 0,
    feelNoPain: ruleFnp === null ? unit.feelNoPain : unit.feelNoPain === null ? ruleFnp : Math.min(unit.feelNoPain, ruleFnp),
  };
}

/**
 * Apply a new firing order of the carried rows (`order` holds indices into the carried rows, as
 * the optimiser returns them). The carried rows move between the slots they already hold; rows
 * that aren't carried stay where they are.
 */
export function reorderCarried(rows: readonly LoadoutRow[], order: readonly number[]): LoadoutRow[] {
  const carried = rows.filter((r) => r.carried);
  const reordered = order.map((i) => carried[i]);
  let next = 0;
  return rows.map((r) => (r.carried ? reordered[next++] : r));
}
