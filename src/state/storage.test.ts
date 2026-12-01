import { describe, expect, it } from 'vitest';
import { defaultDamageRerolls, noAbilities, noConditions, type StoredWeapon, type Unit } from '../types';
import { STORAGE_KEY, V4_STORAGE_KEY, defaultState, loadState, saveState, type KeyValueStorage } from './storage';
import { DEFAULT_UNIT_MODELS } from './loadout';

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

const bolt = (): StoredWeapon => ({ id: 'w-bolt', name: 'Bolt rifle', type: 'ranged', attacks: '2', skill: 3, strength: 4, ap: -1, damage: '1', abilities: noAbilities(), defaultWargear: true });
const las = (): StoredWeapon => ({ id: 'w-las', name: 'Lascannon', type: 'ranged', attacks: '1', skill: 3, strength: 12, ap: -3, damage: 'D6+1', abilities: noAbilities(), defaultWargear: true });

const intercessors = (overrides: Partial<Unit> = {}): Unit => ({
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
  weapons: [bolt(), las()],
  abilities: [],
  ...overrides,
});

/** A v5 save with one army, one unit, picked on both sides; `overrides` replace top-level keys. */
function v5(overrides: Record<string, unknown> = {}) {
  return {
    armies: [{ id: 'sm', name: 'Space Marines', abilities: [] }],
    units: [intercessors()],
    attacker: {
      armyId: 'sm',
      unitId: 'u1',
      rows: [
        { weaponId: 'w-bolt', carried: true, count: 9 },
        { weaponId: 'w-las', carried: true, count: 1 },
      ],
    },
    defender: { armyId: 'sm', unitId: 'u1', models: 10 },
    conditions: { halfRange: true, charged: false },
    iterations: 5_000,
    ...overrides,
  };
}

const load = (data: unknown) => loadState(memoryStorage({ [STORAGE_KEY]: JSON.stringify(data) }));

/** Load a v5 save whose first unit's first weapon has `abilities` as saved, and return what it loads as. */
const loadAbilities = (abilities: unknown) => load(v5({ units: [{ ...intercessors(), weapons: [{ ...bolt(), abilities }] }] })).units[0].weapons[0].abilities;

/** A v4 save from session 14: the old library, profiles and defender presets, plus armies and units. */
function v4(overrides: Record<string, unknown> = {}) {
  return {
    library: [bolt()],
    rows: [{ id: 'r1', models: 10, weapon: bolt() }],
    profiles: [{ id: 'p1', name: 'Bolt rifles', rows: [{ id: 'r2', models: 10, weapon: bolt() }] }],
    activeProfileId: 'p1',
    defender: { models: 10, toughness: 4, save: 3, invuln: null, wounds: 2, keywords: [] },
    defenderPresets: [],
    activeDefenderPresetId: null,
    conditions: { halfRange: false, charged: true },
    iterations: 20_000,
    armies: [
      { id: 'sm', name: 'Space Marines', abilities: [] },
      { id: 'ad', name: 'Adeptus Custodes', abilities: [] },
    ],
    units: [intercessors()],
    ...overrides,
  };
}

describe('loadState', () => {
  it('starts with the example army and unit, picked on both sides, when storage is empty', () => {
    const state = loadState(memoryStorage());
    expect(state.armies).toEqual([{ id: expect.any(String), name: 'Space Marines', abilities: [], detachments: [] }]);
    expect(state.units).toHaveLength(1);
    const [unit] = state.units;
    expect(unit).toMatchObject({ name: 'Intercessor Squad', armyId: state.armies[0].id, toughness: 4, save: 3, invuln: null, wounds: 2, keywords: ['infantry'] });
    expect(unit.weapons.map((w) => w.name)).toEqual(['Bolt rifle', 'Bolt pistol', 'Close combat weapon']);
    expect(unit.weapons[0]).toMatchObject({ type: 'ranged', attacks: '2', skill: 3, strength: 4, ap: -1, damage: '1' });
    expect(unit.weapons.map((w) => w.type)).toEqual(['ranged', 'ranged', 'melee']);
    // 5 bolt rifles fire; the other weapons start unticked at the default count.
    expect(state.attacker).toEqual({
      armyId: unit.armyId,
      unitId: unit.id,
      leaderId: null,
      models: 5,
      rows: [
        { weaponId: unit.weapons[0].id, carried: true, count: 5 },
        { weaponId: unit.weapons[1].id, carried: false, count: 5 },
        { weaponId: unit.weapons[2].id, carried: false, count: 5 },
      ],
      detachmentIds: [],
    });
    expect(state.defender).toEqual({ armyId: unit.armyId, unitId: unit.id, models: 5, detachmentIds: [] });
    expect(state.conditions).toEqual(noConditions());
    expect(state.iterations).toBe(10_000);
  });

  it('falls back to the defaults on corrupt JSON', () => {
    expect(loadState(memoryStorage({ [STORAGE_KEY]: '{not json' })).units[0].name).toBe('Intercessor Squad');
    expect(loadState(memoryStorage({ [V4_STORAGE_KEY]: '{not json' })).units[0].name).toBe('Intercessor Squad');
    expect(loadState(memoryStorage({ [STORAGE_KEY]: '42' })).units[0].name).toBe('Intercessor Squad');
  });

  it('round trips through saveState under the v5 key only', () => {
    const storage = memoryStorage();
    const state = load(v5());
    state.units[0].weapons[0].abilities = { ...noAbilities(), lethalHits: true, sustainedHits: '2', anti: { vehicle: 4 } };
    saveState(state, storage);
    expect(Object.keys(storage.data)).toEqual([STORAGE_KEY]);
    expect(loadState(storage)).toEqual(state);
    expect(state.attacker.rows).toEqual(v5().attacker.rows);
  });

  it('keeps no armies or units in a v5 save (the example is only for a new state)', () => {
    const state = load(v5({ armies: [], units: [] }));
    expect(state.armies).toEqual([]);
    expect(state.units).toEqual([]);
    expect(state.attacker).toEqual({ armyId: null, unitId: null, leaderId: null, models: 5, rows: [], detachmentIds: [] });
    expect(state.defender).toEqual({ armyId: null, unitId: null, models: 10, detachmentIds: [] });
  });

  it('round trips armies and units with their own weapons', () => {
    const storage = memoryStorage();
    const state = load(v5());
    state.armies.push({ id: 'cd', name: 'Chaos Daemons', abilities: [], detachments: [] });
    state.units.push({ ...intercessors(), id: 'u2', name: 'Test dummy', armyId: null, toughness: 10, save: 2, invuln: 4, wounds: 12, keywords: ['vehicle', 'fly'], weapons: [{ ...bolt(), strength: 5 }] });
    saveState(state, storage);
    expect(loadState(storage)).toEqual(state);
  });

  it('repairs units: stale army, missing ids, unknown keywords, broken weapons', () => {
    const saved = v5({
      armies: [{ id: 'sm', name: 'Space Marines', abilities: [] }, { id: 'broken' }, 'nope', { id: '', name: 'No id', abilities: [] }],
      units: [
        {
          name: 'Intercessors',
          armyId: 'gone',
          toughness: 4,
          save: 3,
          wounds: 2,
          keywords: ['infantry', 'tank', 'infantry'],
          weapons: [{ name: 'Bolt rifle', attacks: '2', damage: '1', skill: 3, strength: 4, ap: -1 }, { name: 'Broken' }, null],
        },
        { id: 'u2', name: 'Tough', armyId: 'sm', toughness: 'x', save: 99, invuln: 'no', wounds: 3 },
        { id: 'u3' },
        42,
      ],
    });
    const state = load(saved);
    expect(state.armies).toEqual([{ id: 'sm', name: 'Space Marines', abilities: [], detachments: [] }]);
    expect(state.units).toHaveLength(2);
    const [first, second] = state.units;
    expect(first.id).toMatch(/^unit-/);
    expect(first.armyId).toBeNull();
    expect(first.invuln).toBeNull();
    expect(first.keywords).toEqual(['infantry']);
    expect(first.weapons).toHaveLength(1);
    expect(first.weapons[0].id).toMatch(/^weapon-/);
    expect(first.weapons[0].abilities).toEqual(noAbilities());
    // Out-of-range numbers are kept for validation to flag; non-numbers get the defaults.
    expect(second).toEqual({ id: 'u2', name: 'Tough', armyId: 'sm', toughness: 4, save: 99, invuln: null, wounds: 3, keywords: [], stealth: false, feelNoPain: null, customKeywords: [], weapons: [], abilities: [] });
  });

  it('does not throw when storage throws', () => {
    const broken: KeyValueStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadState(broken).units).toHaveLength(1);
    expect(() => saveState(defaultState(), broken)).not.toThrow();
  });
});

describe('attacker and defender on load', () => {
  it('matches the loadout to the unit: drops stale, duplicate and malformed rows, adds missing weapons, follows the unit’s order', () => {
    const state = load(
      v5({
        units: [intercessors({ weapons: [bolt(), las(), { ...bolt(), id: 'w-new', name: 'New gun' }] })],
        attacker: {
          armyId: 'sm',
          unitId: 'u1',
          rows: [
            { weaponId: 'w-las', carried: true, count: 1 },
            { weaponId: 'w-gone', carried: true, count: 3 },
            { weaponId: 'w-las', carried: false, count: 7 },
            { carried: true, count: 2 },
            'nope',
            { weaponId: 'w-bolt', carried: 'yes', count: 'x' },
          ],
        },
      }),
    );
    expect(state.attacker.rows).toEqual([
      { weaponId: 'w-bolt', carried: false, count: 5 },
      { weaponId: 'w-las', carried: true, count: 1 },
      { weaponId: 'w-new', carried: false, count: 5 },
    ]);
  });

  it('keeps out-of-range counts and model numbers for validation to flag', () => {
    const state = load(v5({ attacker: { ...v5().attacker, rows: [{ weaponId: 'w-bolt', carried: true, count: 0 }] }, defender: { armyId: 'sm', unitId: 'u1', models: 99 } }));
    expect(state.attacker.rows[0].count).toBe(0);
    expect(state.defender.models).toBe(99);
  });

  it('unpicks a unit that is gone and keeps the army dropdown on an existing choice', () => {
    const state = load(v5({ attacker: { armyId: 'sm', unitId: 'gone', leaderId: null, rows: [{ weaponId: 'w-bolt', carried: true, count: 5 }] }, defender: { armyId: 'gone', unitId: 'gone', models: 'x' } }));
    expect(state.attacker).toEqual({ armyId: 'sm', unitId: null, leaderId: null, models: 5, rows: [], detachmentIds: [] });
    expect(state.defender).toEqual({ armyId: 'sm', unitId: null, models: 5, detachmentIds: [] });
  });

  it('moves the army dropdown to the picked unit’s army', () => {
    const state = load(
      v5({
        armies: [
          { id: 'sm', name: 'Space Marines', abilities: [] },
          { id: 'cd', name: 'Chaos Daemons', abilities: [] },
        ],
        units: [intercessors({ armyId: 'cd' })],
        defender: { armyId: 'sm', unitId: 'u1', models: 5 },
      }),
    );
    expect(state.attacker.armyId).toBe('cd');
    expect(state.defender.armyId).toBe('cd');
  });

  it('starts without a selection when nothing was saved for it', () => {
    const { attacker: _a, defender: _d, ...rest } = v5();
    const state = load(rest);
    expect(state.attacker).toEqual({ armyId: 'sm', unitId: null, leaderId: null, models: 5, rows: [], detachmentIds: [] });
    expect(state.defender).toEqual({ armyId: 'sm', unitId: null, models: 5, detachmentIds: [] });
  });
});

describe('v4 → v5', () => {
  it('keeps the armies, units, conditions and iterations, and drops the rest', () => {
    const storage = memoryStorage({ [V4_STORAGE_KEY]: JSON.stringify(v4()) });
    const state = loadState(storage);
    expect(Object.keys(state).sort()).toEqual(['armies', 'attacker', 'conditions', 'damageRerolls', 'defender', 'iterations', 'keywords', 'toggles', 'units']);
    expect(state.armies).toEqual(v4().armies.map((a) => ({ ...a, detachments: [] })));
    expect(state.units).toEqual([intercessors()]);
    expect(state.conditions).toEqual({ halfRange: false, charged: true });
    expect(state.iterations).toBe(20_000);
    // No unit is picked yet; the army dropdowns start on the first army (by name) that has units.
    expect(state.attacker).toEqual({ armyId: 'sm', unitId: null, leaderId: null, models: 5, rows: [], detachmentIds: [] });
    expect(state.defender).toEqual({ armyId: 'sm', unitId: null, models: 5, detachmentIds: [] });
  });

  it('starts the army dropdowns on the first army with units, also when some units have no army', () => {
    const units = [intercessors({ armyId: null }), intercessors({ id: 'u2', armyId: 'sm' })];
    const state = loadState(memoryStorage({ [V4_STORAGE_KEY]: JSON.stringify(v4({ units })) }));
    expect(state.attacker.armyId).toBe('sm');
    expect(state.defender.armyId).toBe('sm');
  });

  it('adds the example when the v4 save has no armies or units', () => {
    const state = loadState(memoryStorage({ [V4_STORAGE_KEY]: JSON.stringify(v4({ armies: undefined, units: [] })) }));
    expect(state.units.map((u) => u.name)).toEqual(['Intercessor Squad']);
    expect(state.attacker.unitId).toBe(state.units[0].id);
    expect(state.conditions).toEqual({ halfRange: false, charged: true });
  });

  it('prefers v5 over v4, and leaves the v4 key in place when saving', () => {
    const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify(v5({ iterations: 777 })), [V4_STORAGE_KEY]: JSON.stringify(v4()) });
    expect(loadState(storage).iterations).toBe(777);

    const old = memoryStorage({ [V4_STORAGE_KEY]: JSON.stringify(v4()) });
    saveState(loadState(old), old);
    expect(Object.keys(old.data).sort()).toEqual([V4_STORAGE_KEY, STORAGE_KEY]);
    expect(JSON.parse(old.data[V4_STORAGE_KEY])).toEqual(v4());
  });
});

describe('weapon abilities on load', () => {
  it('gives weapons saved without abilities none', () => {
    const { abilities: _, ...withoutAbilities } = bolt();
    const state = load(v5({ units: [{ ...intercessors(), weapons: [withoutAbilities] }] }));
    expect(state.units[0].weapons[0].abilities).toEqual(noAbilities());
  });

  it('repairs malformed abilities', () => {
    expect(loadAbilities({ lethalHits: 'yes', sustainedHits: '', devastatingWounds: true, blast: 1.5, cleave: [] })).toEqual({ ...noAbilities(), devastatingWounds: true });
  });

  it('keeps ability X as text and turns a whole number into text', () => {
    expect(loadAbilities({ sustainedHits: 2, blast: 2, cleave: '2', rapidFire: 1, melta: 2 })).toEqual({ ...noAbilities(), sustainedHits: '2', blast: '2', cleave: '2', rapidFire: '1', melta: '2' });
    expect(loadAbilities({ blast: 0, cleave: '  ', melta: '  ' })).toEqual(noAbilities());
  });

  it('keeps known Anti keywords with a number as Y, dropping the rest', () => {
    // Y out of range is kept: validation flags it in the UI.
    expect(loadAbilities({ anti: { vehicle: 4, titanic: 3, monster: '4', psyker: null, fly: 9 } }).anti).toEqual({ vehicle: 4, fly: 9 });
    expect(loadAbilities({ anti: [4] }).anti).toEqual({});
  });

  it('only takes true for the on / off abilities', () => {
    expect(loadAbilities({ lance: 'yes', twinLinked: 1, lethalHits: true })).toEqual({ ...noAbilities(), lethalHits: true });
    expect(loadAbilities({ lance: true, twinLinked: true })).toEqual({ ...noAbilities(), lance: true, twinLinked: true });
    expect(loadAbilities({ ignoresCover: true, ignoresHitModifiers: 'yes' })).toEqual({ ...noAbilities(), ignoresCover: true });
    expect(loadAbilities({ psychic: true })).toEqual({ ...noAbilities(), psychic: true });
    expect(loadAbilities({ psychic: 'true' })).toEqual(noAbilities());
  });

  it('round trips every ability', () => {
    const storage = memoryStorage();
    const state = load(v5());
    state.units[0].weapons[0].abilities = {
      lethalHits: true,
      sustainedHits: 'D3',
      devastatingWounds: true,
      blast: 'D6+2',
      cleave: '1',
      anti: { vehicle: 4, monster: 4, infantry: 2 },
      rapidFire: 'D3',
      melta: 'D3+1',
      lance: true,
      twinLinked: true,
      torrent: true,
      ignoresCover: true,
      ignoresHitModifiers: true,
      psychic: true,
      notVsMonsterVehicle: ['sustainedHits', 'devastatingWounds'],
    };
    saveState(state, storage);
    expect(loadState(storage)).toEqual(state);
  });

  it('keeps the non-Monster / non-Vehicle limit only for known abilities the weapon has', () => {
    expect(loadAbilities({ sustainedHits: '1' }).notVsMonsterVehicle).toEqual([]);
    expect(loadAbilities({ sustainedHits: '1', devastatingWounds: true, notVsMonsterVehicle: ['devastatingWounds', 'lethalHits', 'sustainedHits', 'sustainedHits'] }).notVsMonsterVehicle).toEqual([
      'sustainedHits',
      'devastatingWounds',
    ]);
    expect(loadAbilities({ devastatingWounds: true, notVsMonsterVehicle: ['sustainedHits', 'devastatingWounds'] }).notVsMonsterVehicle).toEqual(['devastatingWounds']);
    expect(loadAbilities({ sustainedHits: '1', notVsMonsterVehicle: 'sustainedHits' }).notVsMonsterVehicle).toEqual([]);
  });
});

describe('conditions on load', () => {
  it('defaults, repairs and round trips the attack conditions', () => {
    expect(defaultState().conditions).toEqual(noConditions());
    const { conditions: _, ...withoutConditions } = v5();
    expect(load(withoutConditions).conditions).toEqual(noConditions());
    expect(load(v5({ conditions: 'on' })).conditions).toEqual(noConditions());
    expect(load(v5({ conditions: { halfRange: 'yes', charged: true } })).conditions).toEqual({ halfRange: false, charged: true });
  });
});

describe('weapon type on load', () => {
  it('makes weapons saved without a type (or with an unknown one) ranged, and keeps melee', () => {
    const { type: _, ...untyped } = bolt();
    const state = load(v5({ units: [{ ...intercessors(), weapons: [untyped, { ...las(), type: 'psychic' }, { ...bolt(), id: 'w-ccw', name: 'Chainsword', type: 'melee' }] }] }));
    expect(state.units[0].weapons.map((w) => w.type)).toEqual(['ranged', 'ranged', 'melee']);
  });
});

describe('default wargear on load', () => {
  it('makes weapons saved without the flag default wargear, and keeps false', () => {
    const { defaultWargear: _, ...unflagged } = bolt();
    const state = load(v5({ units: [{ ...intercessors(), weapons: [unflagged, { ...las(), defaultWargear: false }] }] }));
    expect(state.units[0].weapons.map((w) => w.defaultWargear)).toEqual([true, false]);
    expect(loadState(memoryStorage({ [STORAGE_KEY]: JSON.stringify(state) })).units[0].weapons.map((w) => w.defaultWargear)).toEqual([true, false]);
  });
});

describe('abilities, leader and toggles on load', () => {
  const oath = { id: 'a-oath', name: 'Oath', description: 'Oath of **Moment**\n- re-roll', appliesTo: 'unit', when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] }, effects: [{ kind: 'reroll', roll: 'hit', which: 'failed' }] };

  it('gives units and armies saved without abilities none', () => {
    const { abilities: _, ...withoutAbilities } = intercessors();
    const state = load(v5({ armies: [{ id: 'sm', name: 'Space Marines' }], units: [withoutAbilities] }));
    expect(state.units[0].abilities).toEqual([]);
    expect(state.armies[0].abilities).toEqual([]);
    expect(state.attacker.leaderId).toBeNull();
    expect(state.toggles).toEqual([]);
  });

  it('round trips unit and army abilities, the leader and the toggles', () => {
    const storage = memoryStorage();
    const rites = { ...oath, id: 'a-rites', name: 'Rites', appliesTo: 'ledUnit', when: { conditions: ['halfRange', 'charged'], weaponType: 'melee', targetKeyword: 'monster', unitKeywords: [] }, effects: [{ kind: 'critical', roll: 'hit', on: 5 }, { kind: 'grant', abilities: { ...noAbilities(), lethalHits: true } }] };
    const state = load(
      v5({
        armies: [{ id: 'sm', name: 'Space Marines', abilities: [oath] }],
        units: [intercessors(), { ...intercessors(), id: 'cap', name: 'Captain', weapons: [], abilities: [rites] }],
        attacker: { ...v5().attacker, leaderId: 'cap' },
        toggles: ['a-oath'],
      }),
    );
    expect(state.attacker.leaderId).toBe('cap');
    expect(state.armies[0].abilities).toEqual([oath]);
    expect(state.toggles).toEqual(['a-oath']);
    saveState(state, storage);
    expect(loadState(storage)).toEqual(state);
  });

  it('repairs abilities: drops malformed ones and effects, defaults the rest', () => {
    const broken = {
      name: 'Kept',
      appliesTo: 'aura',
      when: { conditions: ['charged', 'flying', 'charged', 3], weaponType: 'psychic', targetKeyword: 'titan', unitKeywords: ['gravis', 4, '', 'gravis'] },
      effects: [
        { kind: 'stat', stat: 'attacks', amount: 9 },
        { kind: 'stat', stat: 'toughness', amount: 1 },
        { kind: 'roll', roll: 'save', amount: 1 },
        { kind: 'reroll', roll: 'hit', which: 'all' },
        { kind: 'grant' },
        { kind: 'teleport' },
      ],
    };
    const abilities = load(v5({ armies: [{ id: 'sm', name: 'Space Marines', abilities: [broken, { id: 'nameless', effects: [] }, 'junk'] }] })).armies[0].abilities;
    expect(abilities).toHaveLength(1);
    const [kept] = abilities;
    expect(kept.id).toMatch(/^ability-/);
    // Keyword references that match nothing are kept: validation flags them, and they never match.
    expect(kept).toMatchObject({ name: 'Kept', description: '', appliesTo: 'unit', when: { conditions: ['charged'], weaponType: 'any', targetKeyword: 'titan', unitKeywords: ['gravis'] } });
    // Out of range stays for validation to flag; unknown stats, rolls, re-rolls and kinds are dropped.
    expect(kept.effects).toEqual([{ kind: 'stat', stat: 'attacks', amount: 9 }]);
  });

  it('drops a leader that is gone, in another army, the attacker itself or without abilities for its unit', () => {
    const lead = { ...oath, id: 'a-lead', appliesTo: 'ledUnit' };
    const captain = { ...intercessors(), id: 'cap', name: 'Captain', abilities: [lead] };
    const armies = [
      { id: 'sm', name: 'Space Marines' },
      { id: 'cd', name: 'Chaos Daemons' },
    ];
    const leaderOf = (leaderId: string, units: unknown[]) => load(v5({ armies, units, attacker: { ...v5().attacker, leaderId } })).attacker.leaderId;
    expect(leaderOf('cap', [intercessors(), captain])).toBe('cap');
    expect(leaderOf('gone', [intercessors(), captain])).toBeNull();
    expect(leaderOf('cap', [intercessors(), { ...captain, armyId: 'cd' }])).toBeNull();
    expect(leaderOf('cap', [intercessors(), { ...captain, abilities: [] }])).toBeNull();
    expect(leaderOf('u1', [{ ...intercessors(), abilities: [lead] }])).toBeNull();
  });

  it('drops the unit keyword and built-in condition filters of a unit’s own abilities', () => {
    const filtered = { ...oath, when: { conditions: ['charged'], weaponType: 'melee', targetKeyword: 'monster', unitKeywords: ['vehicle'] } };
    const state = load(v5({ armies: [{ id: 'sm', name: 'Space Marines', abilities: [filtered] }], units: [{ ...intercessors(), abilities: [filtered] }] }));
    expect(state.units[0].abilities[0].when).toEqual({ conditions: [], weaponType: 'melee', targetKeyword: 'monster', unitKeywords: [] });
    // Army (and detachment) rules keep them.
    expect(state.armies[0].abilities[0].when).toEqual(filtered.when);
  });

  it('turns the situations of older saves into built-in conditions', () => {
    const old = (situations: unknown[]) => load(v5({ armies: [{ id: 'sm', name: 'Space Marines', abilities: [{ ...oath, when: { situations, weaponType: 'any', targetKeyword: null, unitKeywords: [] } }] }] })).armies[0].abilities[0].when;
    expect(old([{ builtin: 'charged' }, { name: 'Oath target' }, { builtin: 'halfRange' }, { builtin: 'flying' }])).toEqual({ conditions: ['halfRange', 'charged'], weaponType: 'any', targetKeyword: null, unitKeywords: [] });
    expect(old([{ name: '  ' }, { builtin: 'charged' }, 'x'])).toEqual({ conditions: ['charged'], weaponType: 'any', targetKeyword: null, unitKeywords: [] });
  });

  it('keeps the toggles of abilities that exist, without duplicates', () => {
    const armies = [{ id: 'sm', name: 'Space Marines', abilities: [oath, { ...oath, id: 'a-other', name: 'Other' }] }];
    expect(load(v5({ armies, toggles: ['a-oath', 'a-oath', '', 3, null, 'gone', 'a-other'] })).toggles).toEqual(['a-oath', 'a-other']);
    expect(load(v5({ armies, toggles: 'a-oath' })).toggles).toEqual([]);
    // The switched-on situations of older saves are not carried over.
    expect(load(v5({ armies, situations: ['oath target'] })).toggles).toEqual([]);
  });

  it('switches on the toggles of abilities that applied without one before every ability had a toggle', () => {
    const when = (extra: Record<string, unknown>) => ({ conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [], ...extra });
    const armies = [
      {
        id: 'sm',
        name: 'Space Marines',
        abilities: [
          { ...oath, id: 'a-always', when: when({ toggle: false }) },
          { ...oath, id: 'a-by-hand', when: when({ toggle: true }) },
          { ...oath, id: 'a-new', when: when({}) },
        ],
        detachments: [{ id: 'd', name: 'Gladius', abilities: [{ ...oath, id: 'a-old-builtin', when: { situations: [{ builtin: 'charged' }] } }, { ...oath, id: 'a-old-named', when: { situations: [{ name: 'Oath target' }] } }] }],
      },
    ];
    const units = [{ ...intercessors(), abilities: [{ ...oath, id: 'a-unit', when: when({ toggle: false }) }] }];
    const state = load(v5({ armies, units, toggles: ['a-by-hand'] }));
    expect(state.toggles).toEqual(['a-by-hand', 'a-always', 'a-old-builtin', 'a-unit']);
    // Saved again, without the old flag: a toggle switched off stays off.
    const storage = memoryStorage();
    state.toggles.splice(0, state.toggles.length, 'a-by-hand');
    saveState(state, storage);
    expect(loadState(storage).toggles).toEqual(['a-by-hand']);
    expect(JSON.stringify(state)).not.toContain('"toggle"');
  });
});

describe('damage re-roll thresholds on load', () => {
  it('defaults to below 2 for D3 and below 4 for D6, also for saves from before the setting', () => {
    expect(defaultState().damageRerolls).toEqual({ d3: 2, d6: 4 });
    const { damageRerolls: _, ...older } = load(v5());
    expect(load(older).damageRerolls).toEqual(defaultDamageRerolls());
  });

  it('round trips the thresholds and repairs values out of range', () => {
    expect(load(v5({ damageRerolls: { d3: 3, d6: 6 } })).damageRerolls).toEqual({ d3: 3, d6: 6 });
    expect(load(v5({ damageRerolls: { d3: 7, d6: 1.5 } })).damageRerolls).toEqual(defaultDamageRerolls());
    expect(load(v5({ damageRerolls: { d3: '3', d6: 12 } })).damageRerolls).toEqual({ d3: 2, d6: 12 });
    expect(load(v5({ damageRerolls: 'often' })).damageRerolls).toEqual(defaultDamageRerolls());
  });

  it('keeps the Re-roll damage effect of unit abilities', () => {
    const reroll = { id: 'a-dmg', name: 'Gets Hot', description: '', appliesTo: 'unit', when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] }, effects: [{ kind: 'rerollDamage' }] };
    expect(load(v5({ units: [{ ...intercessors(), abilities: [reroll] }] })).units[0].abilities[0].effects).toEqual([{ kind: 'rerollDamage' }]);
  });
});

describe('mortal wounds and attacker models', () => {
  const ability = (effects: unknown[]) => ({ id: 'a-mw', name: 'Hammer of Wrath', description: '', appliesTo: 'unit', when: { conditions: ['charged'], weaponType: 'any', targetKeyword: null, unitKeywords: [] }, effects });
  const effectsOf = (effects: unknown[]) => load(v5({ units: [{ ...intercessors(), abilities: [ability(effects)] }] })).units[0].abilities[0]?.effects;

  it('keeps the Inflict mortal wounds effect', () => {
    expect(effectsOf([{ kind: 'mortalWounds', on: 4, perSuccess: 'D3' }])).toEqual([{ kind: 'mortalWounds', on: 4, perSuccess: 'D3' }]);
  });

  it('keeps the defensive -1 to wound effect and drops it without a valid flag', () => {
    expect(effectsOf([{ kind: 'woundPenalty', strongerOnly: true }, { kind: 'woundPenalty', strongerOnly: false }])).toEqual([
      { kind: 'woundPenalty', strongerOnly: true },
      { kind: 'woundPenalty', strongerOnly: false },
    ]);
    expect(effectsOf([{ kind: 'woundPenalty' }, { kind: 'woundPenalty', strongerOnly: 'yes' }])).toEqual([]);
  });

  it('keeps the Stealth and Feel No Pain effects, and drops a Feel No Pain outside 2+ to 6+', () => {
    expect(effectsOf([{ kind: 'stealth' }, { kind: 'feelNoPain', on: 2 }, { kind: 'feelNoPain', on: 6 }])).toEqual([
      { kind: 'stealth' },
      { kind: 'feelNoPain', on: 2 },
      { kind: 'feelNoPain', on: 6 },
    ]);
    expect(effectsOf([{ kind: 'feelNoPain', on: 7 }, { kind: 'feelNoPain', on: 1 }, { kind: 'feelNoPain', on: 4.5 }, { kind: 'feelNoPain', on: '5' }, { kind: 'feelNoPain' }])).toEqual([]);
  });

  it('drops a mortal wounds effect with a missing or mistyped field, and keeps out-of-range values for validation', () => {
    expect(effectsOf([{ kind: 'mortalWounds', on: '4', perSuccess: '1' }, { kind: 'mortalWounds', on: 4 }, { kind: 'mortalWounds', on: 9, perSuccess: 'x' }])).toEqual([
      { kind: 'mortalWounds', on: 9, perSuccess: 'x' },
    ]);
  });

  it('round trips the attacker models', () => {
    const storage = memoryStorage();
    const state = load(v5({ attacker: { ...v5().attacker, models: 10 } }));
    expect(state.attacker.models).toBe(10);
    saveState(state, storage);
    expect(loadState(storage).attacker.models).toBe(10);
  });

  it('gives an old save without attacker models the default, and keeps out-of-range values', () => {
    expect(load(v5()).attacker.models).toBe(DEFAULT_UNIT_MODELS);
    expect(load(v5({ attacker: { ...v5().attacker, models: 'ten' } })).attacker.models).toBe(DEFAULT_UNIT_MODELS);
    expect(load(v5({ attacker: { ...v5().attacker, models: 99 } })).attacker.models).toBe(99);
  });
});

describe('detachments', () => {
  const rule = { id: 'a-gladius', name: 'Gladius strike', description: '', appliesTo: 'unit', when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] }, effects: [{ kind: 'roll', roll: 'hit', amount: 1 }] };
  const armies = () => [
    {
      id: 'sm',
      name: 'Space Marines',
      abilities: [],
      detachments: [
        { id: 'gladius', name: 'Gladius', abilities: [rule] },
        { id: 'firestorm', name: 'Firestorm', abilities: [] },
      ],
    },
  ];

  it('round trips detachments and the ticked ones on both sides', () => {
    const storage = memoryStorage();
    const state = load(v5({ armies: armies() }));
    state.attacker.detachmentIds = ['gladius', 'firestorm'];
    state.defender.detachmentIds = ['firestorm'];
    saveState(state, storage);
    const loaded = loadState(storage);
    expect(loaded).toEqual(state);
    expect(loaded.armies[0].detachments.map((d) => d.name)).toEqual(['Gladius', 'Firestorm']);
    expect(loaded.armies[0].detachments[0].abilities[0]).toMatchObject({ id: 'a-gladius', name: 'Gladius strike' });
  });

  it('reads saves from before detachments with none', () => {
    const state = load(v5());
    expect(state.armies[0].detachments).toEqual([]);
    expect(state.attacker.detachmentIds).toEqual([]);
    expect(state.defender.detachmentIds).toEqual([]);
  });

  it('repairs detachments: malformed ones dropped, missing ids added, unknown or foreign ticks dropped', () => {
    const saved: Record<string, unknown> = v5({
      armies: [{ ...armies()[0], detachments: [...armies()[0].detachments, { name: 'No id' }, { id: 'x' }, 'nope'] }, { id: 'cd', name: 'Chaos Daemons', abilities: [], detachments: [{ id: 'host', name: 'Host' }] }],
    });
    saved.attacker = { ...(saved.attacker as object), detachmentIds: ['firestorm', 'host', 'gone', 7, 'gladius', 'gladius'] };
    saved.defender = { models: 5, armyId: 'sm', unitId: 'u1', detachmentIds: 'gladius' };
    const state = load(saved);
    expect(state.armies[0].detachments.map((d) => d.name)).toEqual(['Gladius', 'Firestorm', 'No id']);
    expect(state.armies[0].detachments[2].id).toMatch(/^detachment-/);
    expect(state.armies[1].detachments).toEqual([{ id: 'host', name: 'Host', abilities: [] }]);
    expect(state.attacker.detachmentIds).toEqual(['gladius', 'firestorm']);
    expect(state.defender.detachmentIds).toEqual([]);
  });
});

describe('keywords of the user’s own', () => {
  const gravis = { id: 'k-gravis', name: 'Gravis' };
  const rule = (when: Record<string, unknown>) => ({ id: 'a-gravis', name: 'Gravis strike', description: '', appliesTo: 'unit', when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [], ...when }, effects: [{ kind: 'roll', roll: 'hit', amount: 1 }] });

  it('round trips the keyword list, unit keywords and keywords in conditions', () => {
    const storage = memoryStorage();
    const state = defaultState();
    state.keywords.push(gravis, { id: 'k-term', name: 'Terminator' });
    state.units[0].customKeywords = ['k-gravis'];
    state.armies[0].abilities = [rule({ unitKeywords: ['k-gravis', 'vehicle'], targetKeyword: 'k-term' }) as Unit['abilities'][number]];
    state.units[0].abilities = [rule({ targetKeyword: 'k-term' }) as Unit['abilities'][number]];
    saveState(state, storage);
    const loaded = loadState(storage);
    expect(loaded.keywords).toEqual(state.keywords);
    expect(loaded.units[0].customKeywords).toEqual(['k-gravis']);
    expect(loaded.armies[0].abilities[0].when).toMatchObject({ unitKeywords: ['k-gravis', 'vehicle'], targetKeyword: 'k-term' });
    expect(loaded.units[0].abilities[0].when).toMatchObject({ unitKeywords: [], targetKeyword: 'k-term' });
  });

  it('starts saves from before keywords without any', () => {
    const state = load(v5());
    expect(state.keywords).toEqual([]);
    expect(state.units[0].customKeywords).toEqual([]);
    expect(state.units[0].abilities).toEqual([]);
    expect(defaultState().keywords).toEqual([]);
  });

  it('repairs the keyword list: trims names, gives missing ids, drops nameless entries and repeated ids', () => {
    const keywords = load(v5({ keywords: [{ id: 'k-gravis', name: ' Gravis ' }, { name: 'Terminator' }, { id: 'k-gravis', name: 'Again' }, { id: 'x', name: '  ' }, 'junk'] })).keywords;
    expect(keywords.map((k) => k.name)).toEqual(['Gravis', 'Terminator']);
    expect(keywords[0].id).toBe('k-gravis');
    expect(keywords[1].id).toMatch(/^keyword-/);
  });

  it('drops unit keywords that are not in the list, keeping the list’s order', () => {
    const units = [intercessors({ customKeywords: ['k-term', 'k-gone', 'k-gravis', 7] as unknown as string[] })];
    const state = load(v5({ keywords: [gravis, { id: 'k-term', name: 'Terminator' }], units }));
    expect(state.units[0].customKeywords).toEqual(['k-gravis', 'k-term']);
  });

  it('keeps unknown keywords in conditions, for validation to flag', () => {
    const armies = [{ id: 'sm', name: 'Space Marines', abilities: [rule({ unitKeywords: ['k-gone'], targetKeyword: 'k-gone' })] }];
    const when = load(v5({ keywords: [gravis], armies })).armies[0].abilities[0].when;
    expect(when).toMatchObject({ unitKeywords: ['k-gone'], targetKeyword: 'k-gone' });
  });

  it('turns keywords of the user’s own that are now built in (like Walker) into the built-in ones', () => {
    const units = [intercessors({ customKeywords: ['k-walker', 'k-gravis'], abilities: [rule({ targetKeyword: 'k-walker' })] as unknown as Unit['abilities'] })];
    const armies = [{ id: 'sm', name: 'Space Marines', abilities: [rule({ unitKeywords: ['k-walker'] })] }];
    const state = load(v5({ keywords: [gravis, { id: 'k-walker', name: 'Walker' }], armies, units }));
    expect(state.keywords).toEqual([gravis]);
    expect(state.units[0].keywords).toContain('walker');
    expect(state.units[0].customKeywords).toEqual(['k-gravis']);
    expect(state.units[0].abilities[0].when.targetKeyword).toBe('walker');
    expect(state.armies[0].abilities[0].when.unitKeywords).toEqual(['walker']);
  });
});

describe('core abilities on load', () => {
  const load = (json: unknown) => loadState(memoryStorage({ [STORAGE_KEY]: JSON.stringify(json) }));
  const withUnit = (fields: Record<string, unknown>) => ({ version: 5, armies: [], units: [{ ...intercessors(), ...fields }] });

  it('round trips Stealth and Feel No Pain', () => {
    const storage = memoryStorage();
    const state = loadState(memoryStorage({ [STORAGE_KEY]: JSON.stringify(withUnit({ stealth: true, feelNoPain: 5 })) }));
    saveState(state, storage);
    expect(loadState(storage).units[0]).toMatchObject({ stealth: true, feelNoPain: 5 });
  });

  it('gives units saved before core abilities none, and drops a malformed Feel No Pain', () => {
    const { stealth, feelNoPain, ...old } = intercessors();
    expect([stealth, feelNoPain]).toEqual([false, null]);
    expect(load({ version: 5, armies: [], units: [old] }).units[0]).toMatchObject({ stealth: false, feelNoPain: null });
    for (const bad of [1, 7, 4.5, '5', true]) expect(load(withUnit({ feelNoPain: bad })).units[0].feelNoPain).toBeNull();
    expect(load(withUnit({ stealth: 'yes' })).units[0].stealth).toBe(false);
  });
});
