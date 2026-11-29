import { describe, expect, it } from 'vitest';
import type { Army, CustomKeyword, Unit, UnitAbility } from '../types';
import {
  UNKNOWN_KEYWORD,
  abilityUsesKeyword,
  builtinKeywordByName,
  builtinKeywordNames,
  findKeywordByName,
  isBuiltinKeyword,
  keywordName,
  keywordNames,
  keywordRefs,
  keywordUsage,
  newKeyword,
  pruneUnitKeywords,
  removeKeywordFromUnits,
  sortKeywordRefs,
  sortKeywords,
  unitKeywordRefs,
} from './keywords';

const gravis: CustomKeyword = { id: 'k-gravis', name: 'Gravis' };
const terminator: CustomKeyword = { id: 'k-term', name: 'Terminator' };
const list = [gravis, terminator];

const unit = (overrides: Partial<Unit> = {}): Unit => ({
  id: 'u1',
  name: 'Aggressors',
  armyId: 'sm',
  toughness: 6,
  save: 3,
  invuln: null,
  wounds: 3,
  keywords: ['infantry'],
  customKeywords: ['k-gravis'],
  weapons: [],
  abilities: [],
  ...overrides,
});

const rule = (name: string, when: Partial<UnitAbility['when']> = {}): UnitAbility => ({
  id: `a-${name}`,
  name,
  description: '',
  appliesTo: 'unit',
  when: { toggle: false, conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [], ...when },
  effects: [{ kind: 'roll', roll: 'hit', amount: 1 }],
});

describe('keyword names', () => {
  it('creates keywords with a trimmed name and a keyword id that is never a built-in key', () => {
    const k = newKeyword('  Gravis ');
    expect(k.name).toBe('Gravis');
    expect(k.id).toMatch(/^keyword-/);
    expect(isBuiltinKeyword(k.id)).toBe(false);
  });

  it('tells built-in keys from custom ids', () => {
    expect(isBuiltinKeyword('monster')).toBe(true);
    expect(isBuiltinKeyword('Monster')).toBe(false);
    expect(isBuiltinKeyword('k-gravis')).toBe(false);
  });

  it('names built-in, custom and unknown references', () => {
    expect(keywordName('vehicle', list)).toBe('Vehicle');
    expect(keywordName('k-term', list)).toBe('Terminator');
    expect(keywordName('k-gone', list)).toBe(UNKNOWN_KEYWORD);
    expect(keywordNames(list)('k-gravis')).toBe('Gravis');
    expect(builtinKeywordNames('k-gravis')).toBe(UNKNOWN_KEYWORD);
    expect(builtinKeywordNames('fly')).toBe('Fly');
  });

  it('finds keywords by name, ignoring case and spaces', () => {
    expect(findKeywordByName(list, ' gravis ')).toBe(gravis);
    expect(findKeywordByName(list, 'Centurion')).toBeUndefined();
    expect(builtinKeywordByName('MONSTER')).toBe('monster');
    expect(builtinKeywordByName('Gravis')).toBeUndefined();
  });

  it('sorts the keyword list by name in place', () => {
    const keywords = [{ id: 'b', name: 'terminator' }, { id: 'a', name: 'Gravis' }, { id: 'c', name: 'Battleline' }];
    sortKeywords(keywords);
    expect(keywords.map((k) => k.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('keyword references of units', () => {
  it('lists built-in keys, then custom ids', () => {
    expect(keywordRefs(unit())).toEqual(['infantry', 'k-gravis']);
  });

  it('adds an attached leader’s keywords without duplicates', () => {
    const leader = unit({ id: 'u2', keywords: ['infantry', 'psyker'], customKeywords: ['k-term', 'k-gravis'] });
    expect(unitKeywordRefs(unit(), leader)).toEqual(['infantry', 'k-gravis', 'psyker', 'k-term']);
    expect(unitKeywordRefs(unit(), null)).toEqual(['infantry', 'k-gravis']);
  });

  it('sorts references: built-in order, then the list’s order, then unknown ones, without duplicates', () => {
    expect(sortKeywordRefs(['k-gone', 'k-term', 'fly', 'k-gravis', 'vehicle', 'k-term'], list)).toEqual(['vehicle', 'fly', 'k-gravis', 'k-term', 'k-gone']);
  });

  it('removes a keyword from the units that have it', () => {
    const units = [unit(), unit({ id: 'u2', customKeywords: ['k-term'] }), unit({ id: 'u3', customKeywords: ['k-term', 'k-gravis'] })];
    expect(removeKeywordFromUnits('k-gravis', units)).toBe(2);
    expect(units.map((u) => u.customKeywords)).toEqual([[], ['k-term'], ['k-term']]);
  });

  it('prunes unknown ids and duplicates, in the list’s order', () => {
    const units = [unit({ customKeywords: ['k-term', 'k-gone', 'k-gravis', 'k-term'] })];
    pruneUnitKeywords(units, list);
    expect(units[0].customKeywords).toEqual(['k-gravis', 'k-term']);
  });
});

describe('keywordUsage', () => {
  it('finds the units with a keyword and the rules whose condition uses it, with where they live', () => {
    const byUnit = rule('Ride hard', { unitKeywords: ['k-gravis'] });
    const byTarget = rule('Tank hunters', { targetKeyword: 'k-gravis' });
    const other = rule('Other', { unitKeywords: ['k-term'] });
    const armies: Army[] = [{ id: 'sm', name: 'Space Marines', abilities: [byTarget], detachments: [{ id: 'd1', name: 'Gladius', abilities: [byUnit, other] }] }];
    const units = [unit({ abilities: [byUnit] }), unit({ id: 'u2', name: 'Terminators', customKeywords: ['k-term'] })];
    const usage = keywordUsage('k-gravis', armies, units);
    expect(usage.units.map((u) => u.id)).toEqual(['u1']);
    expect(usage.abilities.map((a) => [a.ability.name, a.from])).toEqual([
      ['Tank hunters', 'Space Marines'],
      ['Ride hard', 'Gladius, Space Marines'],
      ['Ride hard', 'Aggressors'],
    ]);
    expect(keywordUsage('k-none', armies, units)).toEqual({ units: [], abilities: [] });
  });

  it('tells whether an ability’s condition uses a keyword', () => {
    expect(abilityUsesKeyword(rule('A', { unitKeywords: ['vehicle', 'k-term'] }), 'k-term')).toBe(true);
    expect(abilityUsesKeyword(rule('A', { targetKeyword: 'k-term' }), 'k-term')).toBe(true);
    expect(abilityUsesKeyword(rule('A'), 'k-term')).toBe(false);
  });
});
