import { describe, expect, it } from 'vitest';
import type { SourcedAbility } from '../state/unitAbilities';
import { noConditions, type AbilityCondition, type WeaponType } from '../types';
import { abilityStatus, originText } from './abilitiesLine';

const sourced = (when: Partial<AbilityCondition>): SourcedAbility => ({
  ability: { id: 'a', name: 'A', description: '', appliesTo: 'unit', when: { toggle: false, conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [], ...when }, effects: [{ kind: 'stat', stat: 'attacks', amount: 1 }] },
  origin: 'unit',
  from: 'Intercessors',
});

const ctx = { conditions: noConditions(), toggles: [] as string[], keywords: ['infantry' as const] };

describe('abilityStatus', () => {
  it('is active when its toggle and conditions are on, the target fits and a weapon of its type is ticked', () => {
    expect(abilityStatus(sourced({}), ['ranged'], ctx)).toEqual({ active: true, reason: '' });
    expect(abilityStatus(sourced({ conditions: ['charged'], weaponType: 'melee' }), ['ranged', 'melee'], { ...ctx, conditions: { halfRange: false, charged: true } }).active).toBe(true);
    expect(abilityStatus(sourced({ toggle: true }), ['ranged'], { ...ctx, toggles: ['a'] }).active).toBe(true);
  });

  it('says what it is waiting for', () => {
    expect(abilityStatus(sourced({ toggle: true, conditions: ['charged'] }), ['ranged'], ctx).reason).toBe('Switched off');
    expect(abilityStatus(sourced({ toggle: true, conditions: ['halfRange', 'charged'] }), ['ranged'], { ...ctx, toggles: ['a'] }).reason).toBe('Needs: Half range, Charged');
    expect(abilityStatus(sourced({ targetKeyword: 'monster' }), ['ranged'], ctx).reason).toBe('Needs a Monster target');
    expect(abilityStatus(sourced({ weaponType: 'melee' }), ['ranged'], ctx).reason).toBe('No melee weapon ticked');
    expect(abilityStatus(sourced({}), [], ctx).reason).toBe('No weapon ticked');
  });

  it('names a custom target keyword with the resolver it is given', () => {
    const names = (ref: string) => (ref === 'k-gravis' ? 'Gravis' : ref);
    expect(abilityStatus(sourced({ targetKeyword: 'k-gravis' }), ['ranged'], ctx, undefined, names).reason).toBe('Needs a Gravis target');
    expect(abilityStatus(sourced({ targetKeyword: 'k-gravis' }), ['ranged'], ctx, { toughness: 4, weapons: [] }, names).reason).toBe('Needs a Gravis attacker');
    expect(abilityStatus(sourced({ targetKeyword: 'k-gravis' }), ['ranged'], { ...ctx, keywords: ['infantry', 'k-gravis'] }, undefined, names).active).toBe(true);
  });

  it('for the defender: the attacker is the target, and "S > T" needs a ticked weapon stronger than its Toughness', () => {
    const hide = sourced({});
    hide.ability.effects = [{ kind: 'woundPenalty', strongerOnly: true }];
    hide.origin = 'defender';
    const defense = (...weapons: [WeaponType, number][]) => ({ toughness: 4, weapons: weapons.map(([type, strength]) => ({ type, strength })) });
    expect(abilityStatus(hide, ['ranged'], ctx, defense(['ranged', 5]))).toEqual({ active: true, reason: '' });
    expect(abilityStatus(hide, ['ranged'], ctx, defense(['ranged', 4])).reason).toBe('Needs S above T 4');
    expect(abilityStatus(hide, [], ctx, defense()).reason).toBe('No weapon ticked');
    hide.ability.when.weaponType = 'melee';
    expect(abilityStatus(hide, ['ranged', 'melee'], ctx, defense(['ranged', 8], ['melee', 4])).reason).toBe('Needs S above T 4');
    expect(abilityStatus(hide, ['ranged', 'melee'], ctx, defense(['ranged', 8], ['melee', 5])).active).toBe(true);
    hide.ability.when = { ...hide.ability.when, weaponType: 'any', targetKeyword: 'monster', unitKeywords: [] };
    expect(abilityStatus(hide, ['ranged'], ctx, defense(['ranged', 5])).reason).toBe('Needs a Monster attacker');
    // Always -1: no Strength needed.
    hide.ability.when.targetKeyword = null;
    hide.ability.effects = [{ kind: 'woundPenalty', strongerOnly: false }];
    expect(abilityStatus(hide, ['ranged'], ctx, defense(['ranged', 3])).active).toBe(true);
  });

  it('for the defender: Stealth and Feel No Pain need no weapon, only the toggle, conditions and attacker keyword', () => {
    const talon = sourced({ weaponType: 'melee' });
    talon.ability.effects = [{ kind: 'stealth' }];
    talon.origin = 'defenderDetachment';
    const defense = { toughness: 4, weapons: [] };
    expect(abilityStatus(talon, [], ctx, defense)).toEqual({ active: true, reason: '' });
    talon.ability.effects = [{ kind: 'feelNoPain', on: 5 }, { kind: 'woundPenalty', strongerOnly: true }];
    expect(abilityStatus(talon, ['ranged'], ctx, { toughness: 4, weapons: [{ type: 'ranged', strength: 3 }] })).toEqual({ active: true, reason: '' });
    talon.ability.when = { ...talon.ability.when, toggle: true };
    expect(abilityStatus(talon, [], ctx, defense).reason).toBe('Switched off');
    talon.ability.when = { ...talon.ability.when, toggle: false, targetKeyword: 'monster' };
    expect(abilityStatus(talon, [], ctx, defense).reason).toBe('Needs a Monster attacker');
  });

  it('needs no weapon for an ability that only inflicts mortal wounds', () => {
    const hammer = sourced({ conditions: ['charged'], weaponType: 'melee' });
    hammer.ability.effects = [{ kind: 'mortalWounds', on: 4, perSuccess: '1' }];
    expect(abilityStatus(hammer, [], ctx).reason).toBe('Needs: Charged');
    expect(abilityStatus(hammer, ['ranged'], { ...ctx, conditions: { halfRange: false, charged: true } })).toEqual({ active: true, reason: '' });
  });
});

describe('originText', () => {
  it('names where an ability comes from, detachments included', () => {
    expect(originText({ origin: 'army', from: 'Space Marines' })).toBe('Army rule of Space Marines');
    expect(originText({ origin: 'detachment', from: 'Gladius' })).toBe('Detachment rule of Gladius');
    expect(originText({ origin: 'defenderDetachment', from: 'Firestorm' })).toBe('Detachment rule of the defender’s detachment, Firestorm');
  });
});
