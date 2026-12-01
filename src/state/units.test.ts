import { describe, expect, it } from 'vitest';
import { noAbilities, type Army, type StoredWeapon, type Unit, type UnitAbility } from '../types';
import { armySummary, copyArmy, copyUnit, deleteArmy, detachmentSummary, groupUnits, isNameTaken, newArmy, newDetachment, newUnit, sameArmy, sameUnit, unitSummary, unitsInArmy } from './units';

const bolt = (): StoredWeapon => ({ id: 'w-bolt', name: 'Bolt rifle', type: 'ranged', attacks: '2', skill: 3, strength: 4, ap: -1, damage: '1', abilities: noAbilities(), defaultWargear: true });
const pistol = (): StoredWeapon => ({ id: 'w-pistol', name: 'Bolt pistol', type: 'ranged', attacks: '1', skill: 3, strength: 4, ap: 0, damage: '1', abilities: noAbilities(), defaultWargear: true });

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
  weapons: [bolt(), pistol()],
  abilities: [],
  ...overrides,
});

const armies = (): Army[] => [
  { id: 'sm', name: 'Space Marines', abilities: [], detachments: [] },
  { id: 'cd', name: 'Chaos Daemons', abilities: [], detachments: [] },
];

describe('newUnit', () => {
  it('starts empty, in the given army', () => {
    const u = newUnit('sm');
    expect(u).toMatchObject({ name: '', armyId: 'sm', invuln: null, keywords: [], weapons: [] });
    expect(newUnit().armyId).toBeNull();
    expect(newUnit().id).not.toBe(u.id);
  });
});

describe('copyUnit', () => {
  it('copies everything and shares no arrays or objects', () => {
    const original = unit({ stealth: true, feelNoPain: 5, weapons: [{ ...bolt(), abilities: { ...noAbilities(), anti: { vehicle: 4 } } }] });
    const copy = copyUnit(original);
    expect(copy).toEqual(original);
    expect(copy.keywords).not.toBe(original.keywords);
    expect(copy.weapons).not.toBe(original.weapons);
    expect(copy.weapons[0]).not.toBe(original.weapons[0]);
    expect(copy.weapons[0].abilities.anti).not.toBe(original.weapons[0].abilities.anti);
    copy.weapons[0].strength = 8;
    copy.keywords.push('vehicle');
    expect(original.weapons[0].strength).toBe(4);
    expect(original.keywords).toEqual(['infantry']);
  });
});

describe('sameUnit', () => {
  it('is true for a copy and false after any change', () => {
    const a = unit();
    expect(sameUnit(a, copyUnit(a))).toBe(true);
    expect(sameUnit(a, { ...copyUnit(a), name: 'Assault Intercessors' })).toBe(false);
    expect(sameUnit(a, { ...copyUnit(a), armyId: null })).toBe(false);
    expect(sameUnit(a, { ...copyUnit(a), invuln: 4 })).toBe(false);
    expect(sameUnit(a, { ...copyUnit(a), stealth: true })).toBe(false);
    expect(sameUnit(a, { ...copyUnit(a), feelNoPain: 5 })).toBe(false);
    expect(sameUnit(a, { ...copyUnit(a), keywords: [] })).toBe(false);
    expect(sameUnit(a, { ...copyUnit(a), weapons: [bolt()] })).toBe(false);
    expect(sameUnit(a, { ...copyUnit(a), weapons: [{ ...bolt(), name: 'Bolt rifles' }, pistol()] })).toBe(false);
    expect(sameUnit(a, { ...copyUnit(a), weapons: [{ ...bolt(), ap: -2 }, pistol()] })).toBe(false);
  });
});

describe('isNameTaken', () => {
  it('ignores case and surrounding spaces', () => {
    expect(isNameTaken(['Bolt rifle'], '  bolt RIFLE ')).toBe(true);
    expect(isNameTaken(['Bolt rifle'], 'Bolt rifles')).toBe(false);
    expect(isNameTaken([], 'Bolt rifle')).toBe(false);
  });
});

describe('unitSummary', () => {
  it('shows the stat line and the weapon count', () => {
    expect(unitSummary(unit())).toBe('T4 · Sv 3+ · W2 · Infantry · 2 weapons');
    expect(unitSummary(unit({ save: 2, invuln: 5, wounds: 12, keywords: ['vehicle', 'monster'], weapons: [bolt()] }))).toBe('T4 · Sv 2+ · Inv 5+ · W12 · Vehicle, Monster · 1 weapon');
    expect(unitSummary(unit({ save: 7, keywords: [], weapons: [] }))).toBe('T4 · Sv 7+ · W2 · no weapons');
  });
});

describe('groupUnits', () => {
  const units = [
    unit({ id: 'a', name: 'Terminators', armyId: 'sm' }),
    unit({ id: 'b', name: 'Bloodletters', armyId: 'cd' }),
    unit({ id: 'c', name: 'Intercessors', armyId: 'sm' }),
    unit({ id: 'd', name: 'Test dummy', armyId: null }),
    unit({ id: 'e', name: 'Orphan', armyId: 'gone' }),
  ];
  const shape = (groups: ReturnType<typeof groupUnits>) => groups.map((g) => [g.army?.name ?? null, g.units.map((u) => u.name)]);

  it('groups by army in name order, units by name, "No army" last', () => {
    expect(shape(groupUnits(units, armies(), 'all'))).toEqual([
      ['Chaos Daemons', ['Bloodletters']],
      ['Space Marines', ['Intercessors', 'Terminators']],
      [null, ['Orphan', 'Test dummy']],
    ]);
  });

  it('filters on one army or on "No army"', () => {
    expect(shape(groupUnits(units, armies(), 'sm'))).toEqual([['Space Marines', ['Intercessors', 'Terminators']]]);
    expect(shape(groupUnits(units, armies(), 'none'))).toEqual([[null, ['Orphan', 'Test dummy']]]);
  });

  it('leaves out armies without units', () => {
    expect(shape(groupUnits([units[3]], armies(), 'all'))).toEqual([[null, ['Test dummy']]]);
    expect(groupUnits([], armies(), 'all')).toEqual([]);
    expect(groupUnits(units, armies(), 'unknown')).toEqual([]);
  });
});

describe('deleteArmy', () => {
  it('removes the army in place and moves its units to "No army"', () => {
    const list = armies();
    const units = [unit({ id: 'a', armyId: 'sm' }), unit({ id: 'b', armyId: 'cd' }), unit({ id: 'c', armyId: 'sm' })];
    expect(unitsInArmy(units, 'sm')).toBe(2);
    expect(deleteArmy(list, units, 'sm')).toBe(2);
    expect(list.map((a) => a.id)).toEqual(['cd']);
    expect(units.map((u) => u.armyId)).toEqual([null, 'cd', null]);
    expect(deleteArmy(list, units, 'missing')).toBe(0);
    expect(list).toHaveLength(1);
  });
});

describe('armies and detachments', () => {
  const rule = (id: string, name: string): UnitAbility => ({
    id,
    name,
    description: '',
    appliesTo: 'unit',
    when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] },
    effects: [{ kind: 'roll', roll: 'hit', amount: 1 }],
  });
  const marines = (): Army => ({
    id: 'sm',
    name: 'Space Marines',
    abilities: [rule('oath', 'Oath of Moment')],
    detachments: [
      { id: 'gladius', name: 'Gladius', abilities: [rule('doctrine', 'Combat Doctrines')] },
      { id: 'firestorm', name: 'Firestorm', abilities: [] },
    ],
  });

  it('starts new armies and detachments empty, with fresh ids', () => {
    expect(newArmy()).toMatchObject({ id: expect.stringMatching(/^army-/), name: '', abilities: [], detachments: [] });
    expect(newDetachment()).toMatchObject({ id: expect.stringMatching(/^detachment-/), name: '', abilities: [] });
  });

  it('copies an army without sharing its rules or detachments', () => {
    const army = marines();
    const copy = copyArmy(army);
    expect(copy).toEqual(army);
    expect(sameArmy(copy, army)).toBe(true);
    copy.detachments[0].abilities[0].name = 'Changed';
    copy.detachments[1].name = 'Ironstorm';
    copy.abilities.pop();
    expect(army).toEqual(marines());
  });

  it('tells changed names, rules and detachments (in order) apart', () => {
    const changed = (edit: (a: Army) => void) => {
      const army = marines();
      edit(army);
      return sameArmy(army, marines());
    };
    expect(changed((a) => (a.name = 'Marines'))).toBe(false);
    expect(changed((a) => a.abilities.pop())).toBe(false);
    expect(changed((a) => a.detachments.reverse())).toBe(false);
    expect(changed((a) => (a.detachments[1].name = 'Ironstorm'))).toBe(false);
    expect(changed((a) => a.detachments[1].abilities.push(rule('x', 'Extra')))).toBe(false);
    expect(changed(() => undefined)).toBe(true);
  });

  it('summarises an army and a detachment', () => {
    const units = [unit(), unit({ id: 'u2' }), unit({ id: 'u3', armyId: 'cd' })];
    expect(armySummary(marines(), units)).toBe('1 army rule · 2 detachments · 2 units');
    expect(armySummary({ id: 'cd', name: 'Chaos Daemons', abilities: [], detachments: [] }, units)).toBe('No rules · 1 unit');
    expect(armySummary({ ...marines(), id: 'x', detachments: [marines().detachments[0]] }, units)).toBe('1 army rule · 1 detachment · no units');
    expect(detachmentSummary(marines().detachments[0])).toBe('1 rule');
    expect(detachmentSummary(marines().detachments[1])).toBe('No rules');
  });
});

describe('custom keywords of units', () => {
  const keywords = [
    { id: 'k-gravis', name: 'Gravis' },
    { id: 'k-term', name: 'Terminator' },
  ];

  it('copies and compares them, in any order', () => {
    const a = unit({ customKeywords: ['k-gravis', 'k-term'] });
    const copy = copyUnit(a);
    expect(copy.customKeywords).not.toBe(a.customKeywords);
    expect(sameUnit(a, copy)).toBe(true);
    expect(sameUnit(a, { ...copy, customKeywords: ['k-term', 'k-gravis'] })).toBe(true);
    expect(sameUnit(a, { ...copy, customKeywords: ['k-gravis'] })).toBe(false);
    expect(newUnit().customKeywords).toEqual([]);
  });

  it('names them in the summary after the built-in ones, in the list’s order', () => {
    expect(unitSummary(unit({ customKeywords: ['k-term', 'k-gravis', 'k-gone'] }), keywords)).toMatch(/· Infantry, Gravis, Terminator ·/);
    expect(unitSummary(unit({ customKeywords: ['k-term'] }))).not.toMatch(/Terminator/);
  });
});
