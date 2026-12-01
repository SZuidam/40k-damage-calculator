import { describe, expect, it } from 'vitest';
import { noAbilities, noConditions, type Army, type AttackerSelection, type DefenderSelection, type LoadoutRow, type StoredWeapon, type Unit, type UnitAbility } from '../types';
import {
  armyChoices,
  armyOf,
  carriedWeapons,
  defaultArmyId,
  defenderOf,
  leaderChoices,
  firingOrder,
  newLoadout,
  reconcileAttacker,
  reconcileDefender,
  resolveLoadout,
  scaleLoadout,
  selectedDetachments,
  startingModels,
  syncLoadout,
  unitsOfArmy,
  weaponCount,
} from './loadout';

const weapon = (id: string, name: string, attacks = '1'): StoredWeapon => ({ id, name, type: 'ranged', attacks, skill: 3, strength: 4, ap: 0, damage: '1', abilities: noAbilities(), defaultWargear: true });

const unit = (overrides: Partial<Unit> = {}): Unit => ({
  id: 'u1',
  name: 'Intercessors',
  customKeywords: [],
  armyId: 'sm',
  toughness: 4,
  save: 3,
  invuln: null,
  wounds: 2,
  keywords: ['infantry'],
  stealth: false,
  feelNoPain: null,
  weapons: [weapon('w-bolt', 'Bolt rifle', '2'), weapon('w-pistol', 'Bolt pistol'), weapon('w-ccw', 'Close combat weapon', '3')],
  abilities: [],
  ...overrides,
});

const armies = (): Army[] => [
  { id: 'sm', name: 'Space Marines', abilities: [], detachments: [] },
  { id: 'cd', name: 'Chaos Daemons', abilities: [], detachments: [] },
];

const row = (weaponId: string, carried: boolean, count: number): LoadoutRow => ({ weaponId, carried, count });

/** The test unit with its pistol as wargear only one model carries. */
const withPowerFist = () => unit({ weapons: [weapon('w-bolt', 'Bolt rifle', '2'), { ...weapon('w-fist', 'Power fist', '3'), defaultWargear: false }, weapon('w-ccw', 'Close combat weapon', '3')] });

describe('startingModels', () => {
  it('starts a Vehicle, Monster or Character at 1 model and anything else at 5', () => {
    expect(startingModels({ keywords: ['infantry'] })).toBe(5);
    expect(startingModels({ keywords: [] })).toBe(5);
    expect(startingModels({ keywords: ['vehicle', 'walker'] })).toBe(1);
    expect(startingModels({ keywords: ['monster'] })).toBe(1);
    expect(startingModels({ keywords: ['infantry', 'character'] })).toBe(1);
  });
});

describe('weaponCount', () => {
  it('gives default wargear one per model and other wargear 1', () => {
    expect(weaponCount(weapon('w', 'Bolt rifle'), 7)).toBe(7);
    expect(weaponCount({ ...weapon('w', 'Power fist'), defaultWargear: false }, 7)).toBe(1);
  });
});

describe('newLoadout', () => {
  it('lists every weapon, unticked, one per model', () => {
    expect(newLoadout(unit(), 5)).toEqual([row('w-bolt', false, 5), row('w-pistol', false, 5), row('w-ccw', false, 5)]);
    expect(newLoadout(unit(), 1)).toEqual([row('w-bolt', false, 1), row('w-pistol', false, 1), row('w-ccw', false, 1)]);
    expect(newLoadout(unit({ weapons: [] }), 5)).toEqual([]);
  });

  it('gives wargear that isn’t default a count of 1', () => {
    expect(newLoadout(withPowerFist(), 10)).toEqual([row('w-bolt', false, 10), row('w-fist', false, 1), row('w-ccw', false, 10)]);
  });
});

describe('firingOrder', () => {
  const melee = (id: string, name: string): StoredWeapon => ({ ...weapon(id, name), type: 'melee' });
  const mixed = () => unit({ weapons: [melee('w-fist', 'Power fist'), weapon('w-bolt', 'Bolt rifle'), melee('w-ccw', 'Close combat weapon'), weapon('w-pistol', 'Bolt pistol')] });

  it('puts the ranged weapons before the melee weapons, each in the unit’s order', () => {
    expect(firingOrder(mixed()).map((w) => w.id)).toEqual(['w-bolt', 'w-pistol', 'w-fist', 'w-ccw']);
  });

  it('is the order of a new and a synced loadout', () => {
    expect(newLoadout(mixed(), 5).map((r) => r.weaponId)).toEqual(['w-bolt', 'w-pistol', 'w-fist', 'w-ccw']);
    expect(syncLoadout([row('w-fist', true, 1), row('w-bolt', true, 5)], mixed(), 5)).toEqual([row('w-bolt', true, 5), row('w-pistol', false, 5), row('w-fist', true, 1), row('w-ccw', false, 5)]);
  });
});

describe('scaleLoadout', () => {
  it('sets every default-wargear row to the new size, overwriting typed counts, and leaves the rest', () => {
    const rows = [row('w-bolt', true, 7), row('w-fist', true, 2), row('w-ccw', false, 10), row('w-gone', true, 3)];
    scaleLoadout(rows, withPowerFist(), 6);
    expect(rows).toEqual([row('w-bolt', true, 6), row('w-fist', true, 2), row('w-ccw', false, 6), row('w-gone', true, 3)]);
  });
});

describe('syncLoadout', () => {
  it('appends new weapons by weaponCount', () => {
    expect(syncLoadout([row('w-bolt', true, 4)], withPowerFist(), 4)).toEqual([row('w-bolt', true, 4), row('w-fist', false, 1), row('w-ccw', false, 4)]);
  });

  it('follows the firing order, keeps ticks and counts, drops removed weapons and duplicates, adds new weapons', () => {
    const rows = [row('w-ccw', true, 2), row('w-gone', true, 1), row('w-bolt', true, 8), row('w-ccw', false, 9)];
    const synced = syncLoadout(rows, unit(), 5);
    expect(synced).toEqual([row('w-bolt', true, 8), row('w-pistol', false, 5), row('w-ccw', true, 2)]);
    // Copies: editing the result leaves the input alone.
    synced[2].count = 3;
    expect(rows[0].count).toBe(2);
  });
});

describe('armies in the dropdown', () => {
  it('armyOf treats a missing army as "No army"', () => {
    expect(armyOf(unit(), armies())).toBe('sm');
    expect(armyOf(unit({ armyId: 'gone' }), armies())).toBeNull();
    expect(armyOf(unit({ armyId: null }), armies())).toBeNull();
  });

  it('lists the armies by name, with "No army" only when a unit has none or there are no armies', () => {
    expect(armyChoices(armies(), [unit()])).toEqual([
      { id: 'cd', name: 'Chaos Daemons' },
      { id: 'sm', name: 'Space Marines' },
    ]);
    expect(armyChoices(armies(), [unit(), unit({ id: 'u2', armyId: null })]).map((c) => c.id)).toEqual(['cd', 'sm', null]);
    expect(armyChoices([], [])).toEqual([{ id: null, name: 'No army' }]);
  });

  it('unitsOfArmy lists one army’s units (or those without an army) by name', () => {
    const units = [unit({ id: 'b', name: 'Hellblasters', abilities: [] }), unit({ id: 'a', name: 'Aggressors', abilities: [] }), unit({ id: 'c', name: 'Bloodletters', armyId: 'cd' }), unit({ id: 'd', name: 'Dummy', armyId: null })];
    expect(unitsOfArmy(units, armies(), 'sm').map((u) => u.id)).toEqual(['a', 'b']);
    expect(unitsOfArmy(units, armies(), 'cd').map((u) => u.id)).toEqual(['c']);
    expect(unitsOfArmy(units, armies(), null).map((u) => u.id)).toEqual(['d']);
  });

  it('starts on the first army by name that has units', () => {
    expect(defaultArmyId(armies(), [unit()])).toBe('sm');
    expect(defaultArmyId(armies(), [unit(), unit({ id: 'u2', armyId: 'cd' })])).toBe('cd');
    expect(defaultArmyId(armies(), [])).toBe('cd');
    expect(defaultArmyId([], [unit({ armyId: null })])).toBeNull();
  });
});

describe('reconcile', () => {
  it('syncs the attacker’s loadout and moves its army to the unit’s army', () => {
    const sel: AttackerSelection = { armyId: 'cd', unitId: 'u1', leaderId: null, models: 5, rows: [row('w-pistol', true, 2), row('w-gone', true, 1)], detachmentIds: [] };
    reconcileAttacker(sel, armies(), [unit()]);
    expect(sel).toEqual({ armyId: 'sm', unitId: 'u1', leaderId: null, models: 5, rows: [row('w-bolt', false, 5), row('w-pistol', true, 2), row('w-ccw', false, 5)], detachmentIds: [] });
  });

  it('unpicks a deleted unit and keeps the army dropdown on an existing choice', () => {
    const sel: AttackerSelection = { armyId: 'gone', unitId: 'gone', leaderId: null, models: 5, rows: [row('w-bolt', true, 5)], detachmentIds: [] };
    reconcileAttacker(sel, armies(), [unit()]);
    expect(sel).toEqual({ armyId: 'sm', unitId: null, leaderId: null, models: 5, rows: [], detachmentIds: [] });

    const kept: AttackerSelection = { armyId: 'cd', unitId: null, leaderId: null, models: 5, rows: [], detachmentIds: [] };
    reconcileAttacker(kept, armies(), [unit()]);
    expect(kept.armyId).toBe('cd');
  });

  it('does the same for the defender and keeps its model count', () => {
    const sel: DefenderSelection = { armyId: null, unitId: 'u1', models: 10, detachmentIds: [] };
    reconcileDefender(sel, armies(), [unit()]);
    expect(sel).toEqual({ armyId: 'sm', unitId: 'u1', models: 10, detachmentIds: [] });
    reconcileDefender(sel, armies(), []);
    expect(sel).toEqual({ armyId: 'sm', unitId: null, models: 10, detachmentIds: [] });
  });
});

describe('detachments', () => {
  const withDetachments = (): Army[] => {
    const list = armies();
    list[0].detachments = [
      { id: 'gladius', name: 'Gladius', abilities: [] },
      { id: 'firestorm', name: 'Firestorm', abilities: [] },
    ];
    list[1].detachments = [{ id: 'host', name: 'Daemonic Incursion', abilities: [] }];
    return list;
  };

  it('picks the ticked detachments of an army in the army’s order', () => {
    const [sm] = withDetachments();
    expect(selectedDetachments(sm, ['firestorm', 'gladius', 'gone']).map((d) => d.id)).toEqual(['gladius', 'firestorm']);
    expect(selectedDetachments(undefined, ['gladius'])).toEqual([]);
  });

  it('keeps only detachments of the side’s army, de-duplicated and in the army’s order', () => {
    const sel: AttackerSelection = { armyId: 'sm', unitId: 'u1', leaderId: null, models: 5, rows: [], detachmentIds: ['firestorm', 'host', 'gladius', 'firestorm', 'gone'] };
    reconcileAttacker(sel, withDetachments(), [unit()]);
    expect(sel.detachmentIds).toEqual(['gladius', 'firestorm']);
  });

  it('drops a deleted detachment, and all of them when the unit moved to another army', () => {
    const list = withDetachments();
    list[0].detachments.splice(0, 1);
    const sel: AttackerSelection = { armyId: 'sm', unitId: 'u1', leaderId: null, models: 5, rows: [], detachmentIds: ['gladius', 'firestorm'] };
    reconcileAttacker(sel, list, [unit()]);
    expect(sel.detachmentIds).toEqual(['firestorm']);
    reconcileAttacker(sel, list, [unit({ armyId: 'cd' })]);
    expect(sel).toMatchObject({ armyId: 'cd', detachmentIds: [] });
  });

  it('does the same for the defender, and drops them when its army is deleted', () => {
    const list = withDetachments();
    const sel: DefenderSelection = { armyId: 'sm', unitId: null, models: 5, detachmentIds: ['host', 'firestorm'] };
    reconcileDefender(sel, list, [unit()]);
    expect(sel.detachmentIds).toEqual(['firestorm']);
    reconcileDefender(sel, list.slice(1), [unit({ armyId: null })]);
    expect(sel).toMatchObject({ armyId: null, detachmentIds: [] });
  });
});

describe('the attack', () => {
  const rows = () => [row('w-ccw', true, 2), row('w-pistol', false, 5), row('w-bolt', true, 8)];

  it('carriedWeapons lists only the ticked rows with their weapons, in order', () => {
    expect(carriedWeapons(unit(), rows()).map(({ row: r, weapon: w }) => [w.name, r.count])).toEqual([
      ['Close combat weapon', 2],
      ['Bolt rifle', 8],
    ]);
    expect(carriedWeapons(unit(), [row('w-gone', true, 1)])).toEqual([]);
  });

  it('resolveLoadout fires each carried weapon with its count and copies of weapon and conditions', () => {
    const u = unit();
    const conditions = { halfRange: true, charged: false };
    const profiles = resolveLoadout(u, rows(), conditions);
    expect(profiles.map((p) => [p.id, p.name, p.models, p.attacks])).toEqual([
      ['w-ccw', 'Close combat weapon', 2, '3'],
      ['w-bolt', 'Bolt rifle', 8, '2'],
    ]);
    expect(profiles[0].conditions).toEqual(conditions);
    expect(profiles[0].conditions).not.toBe(conditions);
    expect(profiles[0].abilities).not.toBe(u.weapons[2].abilities);
  });

  it('defenderOf combines the unit’s stat line with the model count', () => {
    const u = unit({ invuln: 4, keywords: ['infantry', 'fly'] });
    const d = defenderOf(u, 10);
    expect(d).toEqual({ models: 10, toughness: 4, save: 3, invuln: 4, wounds: 2, keywords: ['infantry', 'fly'], stealth: false, feelNoPain: null });
    d.keywords.push('vehicle');
    expect(u.keywords).toEqual(['infantry', 'fly']);
  });

  it('defenderOf merges the core abilities the defender’s rules grant: Stealth from either, the best Feel No Pain', () => {
    const grant = (stealth: boolean, feelNoPain: number | null) => ({ stealth: stealth ? ['rule'] : [], feelNoPain: feelNoPain === null ? null : { on: feelNoPain, from: 'rule' } });
    expect(defenderOf(unit({ stealth: true, feelNoPain: 6 }), 5)).toMatchObject({ stealth: true, feelNoPain: 6 });
    expect(defenderOf(unit({ stealth: true }), 5, grant(false, null))).toMatchObject({ stealth: true, feelNoPain: null });
    expect(defenderOf(unit(), 5, grant(true, null))).toMatchObject({ stealth: true, feelNoPain: null });
    expect(defenderOf(unit({ feelNoPain: 6 }), 5, grant(false, 5))).toMatchObject({ stealth: false, feelNoPain: 5 });
    expect(defenderOf(unit({ feelNoPain: 4 }), 5, grant(false, 5)).feelNoPain).toBe(4);
    expect(defenderOf(unit(), 5, grant(false, 5)).feelNoPain).toBe(5);
  });
});

describe('abilities in the loadout', () => {
  const shock: UnitAbility = {
    id: 'a-shock',
    name: 'Shock Assault',
    description: '',
    appliesTo: 'unit',
    when: { conditions: ['charged'], weaponType: 'melee', targetKeyword: null, unitKeywords: [] },
    effects: [{ kind: 'stat', stat: 'attacks', amount: 1 }],
  };
  const oath: UnitAbility = { ...shock, id: 'a-oath', name: 'Oath', when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] }, effects: [{ kind: 'reroll', roll: 'hit', which: 'failed' }] };
  const squad = () => {
    const u = unit();
    u.weapons[2].type = 'melee';
    return u;
  };
  const allCarried = (u: Unit) => newLoadout(u, 5).map((r) => ({ ...r, carried: true }));

  it('applies an ability only to the weapons it is active for', () => {
    const u = squad();
    const charged = { halfRange: false, charged: true };
    const profiles = resolveLoadout(u, allCarried(u), charged, { abilities: [shock], toggles: ['a-shock'], keywords: ['infantry'] });
    expect(profiles.map((p) => p.attacks)).toEqual(['2', '1', '4']);
    expect(resolveLoadout(u, allCarried(u), noConditions(), { abilities: [shock], toggles: ['a-shock'], keywords: null }).map((p) => p.attacks)).toEqual(['2', '1', '3']);
    expect(resolveLoadout(u, allCarried(u), charged, { abilities: [shock], toggles: [], keywords: null }).map((p) => p.attacks)).toEqual(['2', '1', '3']);
  });

  it('applies an ability only while its toggle is on', () => {
    const u = squad();
    const off = resolveLoadout(u, allCarried(u), noConditions(), { abilities: [oath], toggles: [], keywords: null });
    const on = resolveLoadout(u, allCarried(u), noConditions(), { abilities: [oath], toggles: ['a-oath'], keywords: null });
    expect(off.every((p) => p.modifiers.rerollHits === 'none')).toBe(true);
    expect(on.every((p) => p.modifiers.rerollHits === 'failed')).toBe(true);
  });

  it('passes the damage re-roll thresholds of the Settings on', () => {
    const u = squad();
    u.weapons[0].damage = 'D3';
    u.weapons[1].damage = 'D6+1';
    const reroll: UnitAbility = { ...shock, id: 'a-dmg', when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] }, effects: [{ kind: 'rerollDamage' }] };
    const profiles = resolveLoadout(u, allCarried(u), noConditions(), { abilities: [reroll], toggles: ['a-dmg'], keywords: null, damageRerolls: { d3: 3, d6: 5 } });
    expect(profiles.map((p) => p.modifiers.rerollDamageBelow)).toEqual([3, 5, 0]);
  });

  it('drops a weapon’s abilities limited to non-Monster / non-Vehicle targets against one, also without unit abilities', () => {
    const u = squad();
    u.weapons[0].abilities = { ...noAbilities(), sustainedHits: '1', devastatingWounds: true, notVsMonsterVehicle: ['sustainedHits'] };
    const vsMonster = resolveLoadout(u, allCarried(u), noConditions(), { abilities: [], toggles: [], keywords: ['monster'] });
    expect(vsMonster[0].abilities).toEqual({ ...noAbilities(), devastatingWounds: true });
    const vsInfantry = resolveLoadout(u, allCarried(u), noConditions(), { abilities: [], toggles: [], keywords: ['infantry'] });
    expect(vsInfantry[0].abilities.sustainedHits).toBe('1');
    expect(u.weapons[0].abilities.sustainedHits).toBe('1');
  });

  it('applies an ability whose target keyword is one of the user’s own when the defender has it', () => {
    const u = squad();
    const hunter: UnitAbility = { ...shock, id: 'a-hunt', when: { conditions: [], weaponType: 'any', targetKeyword: 'k-term', unitKeywords: [] }, effects: [{ kind: 'roll', roll: 'wound', amount: 1 }] };
    const run = (keywords: string[] | null) => resolveLoadout(u, allCarried(u), noConditions(), { abilities: [hunter], toggles: ['a-hunt'], keywords }).map((p) => p.modifiers.wound);
    expect(run(['infantry', 'k-term'])).toEqual([1, 1, 1]);
    expect(run(['infantry'])).toEqual([0, 0, 0]);
    expect(run(null)).toEqual([0, 0, 0]);
  });

  describe('the defender’s abilities', () => {
    const ironHide: UnitAbility = { ...shock, id: 'a-hide', name: 'Iron Hide', when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] }, effects: [{ kind: 'woundPenalty', strongerOnly: true }] };
    const strength = (u: Unit, ...values: number[]) => values.forEach((s, i) => (u.weapons[i].strength = s));
    const wound = (profiles: { modifiers: { wound: number } }[]) => profiles.map((p) => p.modifiers.wound);

    it('subtracts 1 from the wound roll of the weapons with S above the defender’s T', () => {
      const u = squad();
      strength(u, 5, 4, 3);
      const profiles = resolveLoadout(u, allCarried(u), noConditions(), { abilities: [], toggles: ['a-hide'], keywords: ['infantry'], defense: { abilities: [ironHide], toughness: 4 } });
      expect(wound(profiles)).toEqual([-1, 0, 0]);
      expect(wound(resolveLoadout(u, allCarried(u), noConditions(), { abilities: [], toggles: [], keywords: ['infantry'] }))).toEqual([0, 0, 0]);
    });

    it('compares the Strength after the attacker’s abilities', () => {
      const u = squad();
      const strong: UnitAbility = { ...shock, id: 'a-strong', when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] }, effects: [{ kind: 'stat', stat: 'strength', amount: 1 }, { kind: 'roll', roll: 'wound', amount: 1 }] };
      const profiles = resolveLoadout(u, allCarried(u), noConditions(), { abilities: [strong], toggles: ['a-strong', 'a-hide'], keywords: ['infantry'], defense: { abilities: [ironHide], toughness: 4 } });
      expect(profiles.map((p) => p.strength)).toEqual([5, 5, 5]);
      // +1 to wound from the attacker and -1 from the defender cancel out.
      expect(wound(profiles)).toEqual([0, 0, 0]);
    });

    it('checks the weapon type, the toggle, the conditions and the attacking unit’s keywords', () => {
      const u = squad();
      strength(u, 5, 5, 5);
      const defense = (when: Partial<UnitAbility['when']>) => ({ abilities: [{ ...ironHide, when: { ...ironHide.when, ...when } }], toughness: 4 });
      const run = (when: Partial<UnitAbility['when']>, toggles: string[] = ['a-hide'], conditions = noConditions()) =>
        wound(resolveLoadout(u, allCarried(u), conditions, { abilities: [], toggles, keywords: ['monster'], defense: defense(when) }));
      expect(run({ weaponType: 'melee' })).toEqual([0, 0, -1]);
      expect(run({}, [])).toEqual([0, 0, 0]);
      expect(run({})).toEqual([-1, -1, -1]);
      expect(run({ conditions: ['charged'] })).toEqual([0, 0, 0]);
      expect(run({ conditions: ['charged'] }, undefined, { halfRange: false, charged: true })).toEqual([-1, -1, -1]);
      // "Target" is the attacker for a defending unit: the Intercessors are Infantry, the defender a Monster.
      expect(run({ targetKeyword: 'infantry' })).toEqual([-1, -1, -1]);
      expect(run({ targetKeyword: 'monster' })).toEqual([0, 0, 0]);
      // The attacker's own keywords count too.
      expect(run({ targetKeyword: 'k-gravis' })).toEqual([0, 0, 0]);
      u.customKeywords = ['k-gravis'];
      expect(run({ targetKeyword: 'k-gravis' })).toEqual([-1, -1, -1]);
    });
  });

  it('offers the units of the same army that can lead', () => {
    const lead: UnitAbility = { ...shock, id: 'a-lead', appliesTo: 'ledUnit' };
    const captain = unit({ id: 'cap', name: 'Captain', abilities: [lead] });
    const chaplain = unit({ id: 'chap', name: 'Chaplain', abilities: [lead] });
    const outsider = unit({ id: 'lord', name: 'Daemon Prince', armyId: 'cd', abilities: [lead] });
    const plain = unit({ id: 'tac', name: 'Tacticals' });
    const units = [unit(), chaplain, captain, outsider, plain];
    expect(leaderChoices(units[0], armies(), units).map((u) => u.id)).toEqual(['cap', 'chap']);
  });
});
