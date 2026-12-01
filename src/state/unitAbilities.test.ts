import { describe, expect, it } from 'vitest';
import { weapon } from '../engine/testFixtures';
import { noAbilities, noConditions, type AbilityEffect, type Army, type Detachment, type Unit, type UnitAbility, type WeaponAbilities } from '../types';
import {
  abilitiesFor,
  allAbilities,
  abilitySummary,
  activeFor,
  addToDice,
  applyAbilities,
  applyDefensiveAbilities,
  abilityNeeds,
  canLead,
  conditionSummary,
  copyAbility,
  defensiveAbilitiesFor,
  grantAbilities,
  hasDefensiveEffect,
  hasUnitKeyword,
  isDefensiveOnly,
  effectSummary,
  grantedCoreAbilities,
  isActive,
  isUnitLevelOnly,
  mortalWoundSources,
  newAbility,
  pruneToggles,
  sameAbilityContent,
  unitKeywordsSummary,
  woundPenalties,
  type AbilityContext,
} from './unitAbilities';

const ability = (name: string, effects: AbilityEffect[], overrides: Partial<UnitAbility> = {}): UnitAbility => ({
  id: `a-${name}`,
  name,
  description: '',
  appliesTo: 'unit',
  when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] },
  effects,
  ...overrides,
});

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
  weapons: [],
  abilities: [],
  ...overrides,
});

const ctx = (overrides: Partial<AbilityContext> = {}): AbilityContext => ({ conditions: noConditions(), toggles: [], keywords: ['infantry'], ...overrides });

const shockAssault = ability('Shock Assault', [{ kind: 'stat', stat: 'attacks', amount: 1 }], { when: { conditions: ['charged'], weaponType: 'melee', targetKeyword: null, unitKeywords: [] } });

describe('addToDice', () => {
  it('folds +X into the constant of a dice expression', () => {
    expect(addToDice('2', 1)).toBe('3');
    expect(addToDice('D6', 1)).toBe('D6+1');
    expect(addToDice('d6+1', 2)).toBe('D6+3');
    expect(addToDice('2D3', 0)).toBe('2D3');
    expect(addToDice('nonsense', 1)).toBe('nonsense');
  });
});

describe('isActive', () => {
  it('needs its toggle and every condition on, the weapon type and the target keyword', () => {
    const shockOn = ['a-Shock Assault'];
    expect(isActive(shockAssault, 'melee', ctx({ toggles: shockOn }))).toBe(false);
    expect(isActive(shockAssault, 'melee', ctx({ conditions: { halfRange: false, charged: true } }))).toBe(false);
    expect(isActive(shockAssault, 'melee', ctx({ toggles: shockOn, conditions: { halfRange: false, charged: true } }))).toBe(true);
    expect(isActive(shockAssault, 'ranged', ctx({ toggles: shockOn, conditions: { halfRange: false, charged: true } }))).toBe(false);

    const ingress = ability('Ingress', [{ kind: 'roll', roll: 'hit', amount: 1 }], { when: { conditions: ['halfRange'], weaponType: 'any', targetKeyword: null, unitKeywords: [] } });
    const halfRange = { halfRange: true, charged: false };
    expect(isActive(ingress, 'ranged', ctx({ toggles: ['a-Ingress'] }))).toBe(false);
    expect(isActive(ingress, 'ranged', ctx({ conditions: halfRange }))).toBe(false);
    expect(isActive(ingress, 'ranged', ctx({ toggles: ['other'], conditions: halfRange }))).toBe(false);
    expect(isActive(ingress, 'ranged', ctx({ toggles: ['a-Ingress'], conditions: halfRange }))).toBe(true);

    const monsterHunter = ability('Monster hunter', [{ kind: 'roll', roll: 'wound', amount: 1 }], { when: { conditions: [], weaponType: 'any', targetKeyword: 'monster', unitKeywords: [] } });
    const hunterOn = ['a-Monster hunter'];
    expect(isActive(monsterHunter, 'ranged', ctx({ toggles: hunterOn }))).toBe(false);
    expect(isActive(monsterHunter, 'ranged', ctx({ toggles: hunterOn, keywords: ['monster'] }))).toBe(true);
    expect(isActive(monsterHunter, 'ranged', ctx({ keywords: ['monster'] }))).toBe(false);
    expect(isActive(monsterHunter, 'ranged', ctx({ toggles: hunterOn, keywords: null }))).toBe(false);
  });

  it('says what is still needed', () => {
    const needs = abilityNeeds(shockAssault, 'ranged', ctx());
    expect(needs).toEqual({ toggle: true, conditions: ['charged'], weaponType: true, targetKeyword: false });
    expect(abilityNeeds(shockAssault, 'ranged', ctx({ toggles: ['a-Shock Assault'] })).toggle).toBe(false);
    expect(abilityNeeds(shockAssault, null, ctx()).weaponType).toBe(false);
    const oath = ability('Oath', [], { when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] } });
    expect(abilityNeeds(oath, null, ctx()).toggle).toBe(true);
    expect(abilityNeeds(oath, null, ctx({ toggles: ['a-Oath'] })).toggle).toBe(false);
  });

  it('filters sourced abilities per weapon type', () => {
    const list = [{ ability: shockAssault }, { ability: ability('Always', [{ kind: 'stat', stat: 'strength', amount: 1 }]) }];
    const charged = ctx({ conditions: { halfRange: false, charged: true }, toggles: ['a-Shock Assault', 'a-Always'] });
    expect(activeFor(list, 'melee', charged)).toHaveLength(2);
    expect(activeFor(list, 'ranged', charged).map((a) => a.ability.name)).toEqual(['Always']);
    expect(activeFor(list, 'ranged', { ...charged, toggles: ['a-Shock Assault'] })).toEqual([]);
  });
});

describe('abilitiesFor', () => {
  it('takes the unit’s own abilities, the leader’s abilities for its unit and the army rules', () => {
    const aura = ability('Rites of Battle', [{ kind: 'reroll', roll: 'hit', which: 'ones' }], { appliesTo: 'ledUnit' });
    const own = ability('Own', [{ kind: 'stat', stat: 'strength', amount: 1 }]);
    const captain = unit({ id: 'cap', name: 'Captain', abilities: [aura, ability('Captain only', [{ kind: 'stat', stat: 'damage', amount: 1 }])] });
    const squad = unit({ abilities: [own, ability('Leading', [{ kind: 'ap', amount: 1 }], { appliesTo: 'ledUnit' })] });
    const army: Army = { id: 'sm', name: 'Space Marines', detachments: [], abilities: [ability('Oath', [{ kind: 'reroll', roll: 'hit', which: 'failed' }])] };
    expect(abilitiesFor(squad, captain, army).map((a) => [a.ability.name, a.origin, a.from])).toEqual([
      ['Own', 'unit', 'Intercessors'],
      ['Rites of Battle', 'leader', 'Captain'],
      ['Oath', 'army', 'Space Marines'],
    ]);
    expect(abilitiesFor(squad, null, null).map((a) => a.ability.name)).toEqual(['Own']);
    expect(canLead(captain)).toBe(true);
    expect(canLead(unit({ abilities: [own] }))).toBe(false);
  });
});

describe('pruneToggles', () => {
  it('keeps only the ids of abilities that still exist', () => {
    const oath = ability('Oath', []);
    const toggles = ['gone', 'a-Oath', 'a-Shock Assault'];
    pruneToggles(toggles, [oath, shockAssault]);
    expect(toggles).toEqual(['a-Oath', 'a-Shock Assault']);
    pruneToggles(toggles, [shockAssault]);
    expect(toggles).toEqual(['a-Shock Assault']);
  });
});

describe('applyAbilities', () => {
  const base = () => weapon('Bolt rifle', 5, '2', 3, 4, -1, 'D3');

  it('adds +X to A and D dice, S, and improves AP down to -6', () => {
    const out = applyAbilities(base(), [
      ability('A', [
        { kind: 'stat', stat: 'attacks', amount: 1 },
        { kind: 'stat', stat: 'strength', amount: 2 },
        { kind: 'stat', stat: 'damage', amount: 1 },
        { kind: 'ap', amount: 1 },
      ]),
      ability('B', [{ kind: 'stat', stat: 'attacks', amount: 1 }]),
    ]);
    expect(out).toMatchObject({ attacks: '4', strength: 6, damage: 'D3+1', ap: -2 });
    expect(applyAbilities(base(), [ability('AP', [{ kind: 'ap', amount: 6 }])]).ap).toBe(-6);
  });

  it('sums roll modifiers, keeps the lowest critical threshold and the strongest re-roll', () => {
    const { modifiers } = applyAbilities(base(), [
      ability('A', [
        { kind: 'roll', roll: 'hit', amount: 1 },
        { kind: 'roll', roll: 'wound', amount: -1 },
        { kind: 'critical', roll: 'hit', on: 5 },
        { kind: 'reroll', roll: 'hit', which: 'ones' },
      ]),
      ability('B', [
        { kind: 'roll', roll: 'hit', amount: 1 },
        { kind: 'critical', roll: 'hit', on: 6 },
        { kind: 'critical', roll: 'wound', on: 4 },
        { kind: 'reroll', roll: 'hit', which: 'failed' },
        { kind: 'reroll', roll: 'wound', which: 'ones' },
      ]),
    ]);
    expect(modifiers).toEqual({ hit: 2, wound: -1, criticalHit: 5, criticalWound: 4, rerollHits: 'failed', rerollWounds: 'ones', rerollDamageBelow: 0 });
  });

  it('re-rolls damage below the Settings threshold for the dice of D', () => {
    const reroll = [ability('Re-roll', [{ kind: 'rerollDamage' }])];
    const thresholds = { d3: 3, d6: 5 };
    const withDamage = (damage: string) => ({ ...base(), damage });
    expect(applyAbilities(withDamage('D3'), reroll, thresholds).modifiers.rerollDamageBelow).toBe(3);
    expect(applyAbilities(withDamage('2D6'), reroll, thresholds).modifiers.rerollDamageBelow).toBe(5);
    // Fixed damage has nothing to re-roll.
    expect(applyAbilities(withDamage('2'), reroll, thresholds).modifiers.rerollDamageBelow).toBe(0);
    // Without thresholds the defaults apply: below 2 for D3, below 4 for D6.
    expect(applyAbilities(withDamage('D6'), reroll).modifiers.rerollDamageBelow).toBe(4);
    // D +1 from another effect keeps the D6 threshold, compared with the dice of D6+1 only.
    const plusOne = applyAbilities(withDamage('D6'), [ability('Both', [{ kind: 'stat', stat: 'damage', amount: 1 }, { kind: 'rerollDamage' }])], thresholds);
    expect(plusOne.damage).toBe('D6+1');
    expect(plusOne.modifiers.rerollDamageBelow).toBe(5);
    expect(abilitySummary(reroll[0])).toBe('Re-roll damage');
  });

  it('grants Torrent', () => {
    expect(grantAbilities(noAbilities(), { ...noAbilities(), torrent: true }).torrent).toBe(true);
    expect(grantAbilities(noAbilities(), { ...noAbilities(), ignoresCover: true, ignoresHitModifiers: true })).toEqual({ ...noAbilities(), ignoresCover: true, ignoresHitModifiers: true });
    expect(grantAbilities({ ...noAbilities(), ignoresCover: true }, noAbilities()).ignoresCover).toBe(true);
    expect(grantAbilities(noAbilities(), { ...noAbilities(), psychic: true })).toEqual({ ...noAbilities(), psychic: true });
    expect(grantAbilities({ ...noAbilities(), psychic: true }, noAbilities()).psychic).toBe(true);
  });

  it('ignores out-of-range values (validation flags them)', () => {
    const out = applyAbilities(base(), [ability('Bad', [{ kind: 'stat', stat: 'attacks', amount: 9 }, { kind: 'roll', roll: 'hit', amount: 2 }, { kind: 'critical', roll: 'hit', on: 1 }])]);
    expect(out.attacks).toBe('2');
    expect(out.modifiers).toEqual(base().modifiers);
  });

  it('grants weapon abilities without overriding the weapon’s own X, keeping the lower Anti Y', () => {
    const own = { ...noAbilities(), sustainedHits: '1', anti: { infantry: 4 } };
    const granted = { ...noAbilities(), lethalHits: true, sustainedHits: '2', blast: ' d3 ', anti: { infantry: 3, vehicle: 5 } };
    expect(grantAbilities(own, granted)).toEqual({ ...noAbilities(), lethalHits: true, sustainedHits: '1', blast: 'D3', anti: { infantry: 3, vehicle: 5 } });
    expect(grantAbilities({ ...noAbilities(), anti: { infantry: 2 } }, granted).anti.infantry).toBe(2);
    const out = applyAbilities({ ...base(), abilities: own }, [ability('Grant', [{ kind: 'grant', abilities: granted }])]);
    expect(out.abilities.lethalHits).toBe(true);
  });

  it('a non-Monster / non-Vehicle limit goes with the ability it is on when granting', () => {
    const limitedSh: WeaponAbilities = { ...noAbilities(), sustainedHits: '2', notVsMonsterVehicle: ['sustainedHits'] };
    const limitedDw: WeaponAbilities = { ...noAbilities(), devastatingWounds: true, notVsMonsterVehicle: ['devastatingWounds'] };
    const plainSh = { ...noAbilities(), sustainedHits: '1' };
    const plainDw = { ...noAbilities(), devastatingWounds: true };
    // Sustained Hits keeps the weapon's own X, with its limit (or none).
    expect(grantAbilities(limitedSh, plainSh)).toEqual(limitedSh);
    expect(grantAbilities(plainSh, limitedSh)).toEqual(plainSh);
    expect(grantAbilities(noAbilities(), limitedSh)).toEqual(limitedSh);
    // Devastating Wounds is only limited when every source that has it is.
    expect(grantAbilities(limitedDw, plainDw)).toEqual(plainDw);
    expect(grantAbilities(plainDw, limitedDw)).toEqual(plainDw);
    expect(grantAbilities(limitedDw, limitedDw)).toEqual(limitedDw);
    expect(grantAbilities(noAbilities(), limitedDw)).toEqual(limitedDw);
    expect(grantAbilities(limitedDw, noAbilities())).toEqual(limitedDw);
    expect(grantAbilities(limitedSh, limitedDw).notVsMonsterVehicle).toEqual(['sustainedHits', 'devastatingWounds']);
  });

  it('resolves limited abilities against the target before granting', () => {
    const own: WeaponAbilities = { ...noAbilities(), sustainedHits: '2', notVsMonsterVehicle: ['sustainedHits'] };
    const grant = [ability('Leader', [{ kind: 'grant', abilities: { ...noAbilities(), sustainedHits: '1', devastatingWounds: true, notVsMonsterVehicle: ['devastatingWounds'] } }])];
    const profile = { ...base(), abilities: own };
    // Against a Monster the weapon's limited Sustained Hits 2 drops out, so the granted 1 takes its place.
    expect(applyAbilities(profile, grant, undefined, ['monster']).abilities).toEqual({ ...noAbilities(), sustainedHits: '1' });
    expect(applyAbilities(profile, grant, undefined, ['infantry']).abilities).toEqual({
      ...noAbilities(),
      sustainedHits: '2',
      devastatingWounds: true,
      notVsMonsterVehicle: ['sustainedHits', 'devastatingWounds'],
    });
    expect(applyAbilities(profile, grant).abilities.sustainedHits).toBe('2');
    // Without any ability, the weapon's own limited abilities are still resolved.
    expect(applyAbilities(profile, [], undefined, ['vehicle']).abilities).toEqual(noAbilities());
    expect(profile.abilities).toEqual(own);
  });

  it('leaves the input profile alone', () => {
    const profile = base();
    const copy = structuredClone(profile);
    applyAbilities(profile, [ability('All', [{ kind: 'stat', stat: 'attacks', amount: 1 }, { kind: 'reroll', roll: 'hit', which: 'ones' }, { kind: 'grant', abilities: { ...noAbilities(), lance: true } }])]);
    expect(profile).toEqual(copy);
  });
});

describe('copies, comparison and summaries', () => {
  it('copies deeply and compares content without ids', () => {
    const a = ability('Grant', [{ kind: 'grant', abilities: { ...noAbilities(), anti: { vehicle: 4 } } }], { when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] } });
    const b = copyAbility(a);
    expect(b).toEqual(a);
    if (b.effects[0].kind === 'grant') b.effects[0].abilities.anti.vehicle = 3;
    expect(a.effects[0]).toEqual({ kind: 'grant', abilities: { ...noAbilities(), anti: { vehicle: 4 } } });
    expect(sameAbilityContent(a, b)).toBe(false);
    const renumbered: UnitAbility = { ...copyAbility(a), id: 'other' };
    expect(sameAbilityContent(a, renumbered)).toBe(true);
    expect(sameAbilityContent(a, { ...copyAbility(a), when: { ...a.when, conditions: ['charged'] } })).toBe(false);
  });

  it('summarises the condition and the effects', () => {
    expect(abilitySummary(shockAssault)).toBe('Charged · Melee: +1 A');
    expect(abilitySummary(ability('Rites', [{ kind: 'reroll', roll: 'hit', which: 'ones' }]))).toBe('Re-roll hits of 1');
    expect(
      abilitySummary(
        ability(
          'Mix',
          [
            { kind: 'ap', amount: 1 },
            { kind: 'roll', roll: 'wound', amount: -1 },
            { kind: 'critical', roll: 'wound', on: 5 },
            { kind: 'reroll', roll: 'wound', which: 'failed' },
            { kind: 'grant', abilities: { ...noAbilities(), lethalHits: true, sustainedHits: '1' } },
          ],
          { when: { conditions: ['halfRange'], weaponType: 'ranged', targetKeyword: 'monster', unitKeywords: [] } },
        ),
      ),
    ).toBe('Half range · Ranged · vs Monster: Improve AP by 1, -1 to wound, Critical wounds on 5+, Re-roll failed wounds, Gain Lethal Hits, Sustained Hits 1');
  });
});

describe('mortal wounds', () => {
  const hammer = ability('Hammer of Wrath', [{ kind: 'mortalWounds', on: 4, perSuccess: '1' }], { when: { conditions: ['charged'], weaponType: 'melee', targetKeyword: null, unitKeywords: [] } });
  const charged = ctx({ conditions: { halfRange: false, charged: true }, toggles: ['a-Hammer of Wrath'] });

  it('gives one source per effect of an active ability, with the dice to roll', () => {
    expect(mortalWoundSources([hammer], charged, 11)).toEqual([{ id: 'a-Hammer of Wrath:0', name: 'Hammer of Wrath', dice: 11, on: 4, perSuccess: '1' }]);
    const two = ability('Two', [{ kind: 'mortalWounds', on: 5, perSuccess: 'd3' }, { kind: 'stat', stat: 'attacks', amount: 1 }, { kind: 'mortalWounds', on: 6, perSuccess: '2' }]);
    expect(mortalWoundSources([two], ctx({ toggles: ['a-Two'] }), 5).map((s) => [s.id, s.on, s.perSuccess])).toEqual([
      ['a-Two:0', 5, 'D3'],
      ['a-Two:2', 6, '2'],
    ]);
  });

  it('respects the toggle, the conditions and the target keyword, but not the weapon type', () => {
    expect(mortalWoundSources([hammer], ctx(), 10)).toEqual([]);
    expect(mortalWoundSources([hammer], { ...charged, toggles: [] }, 10)).toEqual([]);
    expect(mortalWoundSources([hammer], { ...charged, conditions: noConditions() }, 10)).toEqual([]);
    expect(mortalWoundSources([hammer], charged, 10)).toHaveLength(1);
    const toggled = ability('Toggled', [{ kind: 'mortalWounds', on: 4, perSuccess: '1' }], { when: { conditions: [], weaponType: 'any', targetKeyword: 'monster', unitKeywords: [] } });
    expect(mortalWoundSources([toggled], ctx({ keywords: ['monster'] }), 10)).toEqual([]);
    expect(mortalWoundSources([toggled], ctx({ toggles: ['a-Toggled'] }), 10)).toEqual([]);
    expect(mortalWoundSources([toggled], ctx({ toggles: ['a-Toggled'], keywords: ['monster'] }), 10)).toHaveLength(1);
  });

  it('skips invalid effects and a unit without models', () => {
    const bad = ability('Bad', [{ kind: 'mortalWounds', on: 7, perSuccess: '1' }, { kind: 'mortalWounds', on: 4, perSuccess: 'D7' }]);
    expect(mortalWoundSources([bad], ctx(), 10)).toEqual([]);
    expect(mortalWoundSources([hammer], charged, 0)).toEqual([]);
    expect(mortalWoundSources([hammer], charged, Number.NaN)).toEqual([]);
  });

  it('is ignored by applyAbilities', () => {
    const profile = weapon('Bolt rifle', 5, '2', 3, 4, -1, '1');
    expect(applyAbilities(profile, [hammer])).toEqual(profile);
  });

  it('is unit-level only when every effect inflicts mortal wounds', () => {
    expect(isUnitLevelOnly(hammer)).toBe(true);
    expect(isUnitLevelOnly(shockAssault)).toBe(false);
    expect(isUnitLevelOnly(ability('Mixed', [...hammer.effects, ...shockAssault.effects]))).toBe(false);
    expect(isUnitLevelOnly(ability('Empty', []))).toBe(false);
  });

  it('summarises the effect', () => {
    expect(effectSummary({ kind: 'mortalWounds', on: 4, perSuccess: '1' })).toBe('D6 per model, 4+: 1 MW');
    expect(effectSummary({ kind: 'mortalWounds', on: 5, perSuccess: 'd3' })).toBe('D6 per model, 5+: D3 MW');
    expect(abilitySummary(hammer)).toBe('Charged · Melee: D6 per model, 4+: 1 MW');
  });
});

describe('defensive abilities', () => {
  const ironHide = ability('Iron Hide', [{ kind: 'woundPenalty', strongerOnly: true }]);
  const shockAssault = ability('Shock Assault', [{ kind: 'stat', stat: 'attacks', amount: 1 }]);
  const mixed = ability('Mixed', [...shockAssault.effects, ...ironHide.effects]);

  it('tells defensive effects and abilities apart', () => {
    expect(hasDefensiveEffect(ironHide)).toBe(true);
    expect(hasDefensiveEffect(mixed)).toBe(true);
    expect(hasDefensiveEffect(shockAssault)).toBe(false);
    expect(isDefensiveOnly(ironHide)).toBe(true);
    expect(isDefensiveOnly(mixed)).toBe(false);
    expect(isDefensiveOnly(ability('Empty', []))).toBe(false);
  });

  it('leaves abilities that only defend out of the attack', () => {
    const squad = unit({ abilities: [ironHide, mixed, shockAssault] });
    const army: Army = { id: 'sm', name: 'Space Marines', detachments: [], abilities: [ability('Army hide', ironHide.effects)] };
    expect(abilitiesFor(squad, null, army).map((a) => a.ability.name)).toEqual(['Mixed', 'Shock Assault']);
  });

  it('takes the defender’s own abilities and army rules with a defensive effect, not those for a led unit', () => {
    const squad = unit({ abilities: [ironHide, mixed, shockAssault, ability('Aura', ironHide.effects, { appliesTo: 'ledUnit' })] });
    const army: Army = { id: 'sm', name: 'Space Marines', detachments: [], abilities: [ability('Army hide', ironHide.effects), ability('Oath', [{ kind: 'reroll', roll: 'hit', which: 'failed' }])] };
    expect(defensiveAbilitiesFor(squad, army).map((a) => [a.ability.name, a.origin, a.from])).toEqual([
      ['Iron Hide', 'defender', 'Intercessors'],
      ['Mixed', 'defender', 'Intercessors'],
      ['Army hide', 'defenderArmy', 'Space Marines'],
    ]);
    expect(defensiveAbilitiesFor(unit({ abilities: [shockAssault] }), null)).toEqual([]);
  });

  it('subtracts 1 from the wound roll only while S is greater than T, or always', () => {
    const at = (strength: number) => weapon('Gun', 5, '2', 3, strength, 0, '1');
    expect(applyDefensiveAbilities(at(5), [ironHide], 4).modifiers.wound).toBe(-1);
    expect(applyDefensiveAbilities(at(4), [ironHide], 4).modifiers.wound).toBe(0);
    expect(applyDefensiveAbilities(at(3), [ironHide], 4).modifiers.wound).toBe(0);
    const always = ability('Always', [{ kind: 'woundPenalty', strongerOnly: false }]);
    expect(applyDefensiveAbilities(at(3), [always], 4).modifiers.wound).toBe(-1);
    // Summed with the attacker's modifiers; the engine caps the total.
    expect(applyDefensiveAbilities({ ...at(8), modifiers: { ...at(8).modifiers, wound: 1 } }, [ironHide, always], 4).modifiers.wound).toBe(-1);
    expect(woundPenalties(8, [ironHide, always, shockAssault], 4)).toBe(2);
  });

  it('ignores other effects and leaves the input profile alone', () => {
    const profile = weapon('Gun', 5, '2', 3, 5, 0, '1');
    expect(applyDefensiveAbilities(profile, [shockAssault], 4)).toBe(profile);
    applyDefensiveAbilities(profile, [ironHide], 4);
    expect(profile.modifiers.wound).toBe(0);
  });

  it('does nothing while the unit attacks', () => {
    const profile = weapon('Gun', 5, '2', 3, 5, 0, '1');
    expect(applyAbilities(profile, [ironHide])).toEqual(profile);
  });

  it('summarises the effect', () => {
    expect(effectSummary({ kind: 'woundPenalty', strongerOnly: true })).toBe('Enemy -1 to wound if S > T');
    expect(effectSummary({ kind: 'woundPenalty', strongerOnly: false })).toBe('Enemy -1 to wound');
    expect(abilitySummary(ironHide)).toBe('Enemy -1 to wound if S > T');
  });
});

describe('core abilities from rules', () => {
  const stealthy = ability('Shadowmark', [{ kind: 'stealth' }]);
  const fnp = (name: string, on: number, overrides: Partial<UnitAbility> = {}) => ability(name, [{ kind: 'feelNoPain', on }], overrides);
  const talon: Detachment = { id: 'talon', name: 'Shadowmark Talon', abilities: [stealthy] };
  const army: Army = { id: 'sm', name: 'Space Marines', abilities: [], detachments: [talon] };
  const sourced = (...abilities: UnitAbility[]) => abilities.map((a) => ({ ability: a, origin: 'defenderDetachment' as const, from: 'Shadowmark Talon' }));

  it('are defensive: the defender picks them up and the attack leaves them out', () => {
    expect(isDefensiveOnly(stealthy)).toBe(true);
    expect(isDefensiveOnly(fnp('Tough', 5))).toBe(true);
    expect(defensiveAbilitiesFor(unit(), army, [talon]).map((a) => [a.ability.name, a.origin, a.from])).toEqual([['Shadowmark', 'defenderDetachment', 'Shadowmark Talon']]);
    expect(abilitiesFor(unit(), null, army, [talon])).toEqual([]);
    // They change nothing about the attacks themselves.
    const profile = weapon('Gun', 5, '2', 3, 5, 0, '1');
    expect(applyAbilities(profile, [stealthy, fnp('Tough', 5)])).toEqual(profile);
    expect(applyDefensiveAbilities(profile, [stealthy, fnp('Tough', 5)], 4)).toBe(profile);
  });

  it('grants Stealth from a ticked detachment, whatever the weapon type', () => {
    const meleeOnly = ability('Odd', [{ kind: 'stealth' }], { when: { conditions: [], weaponType: 'melee', targetKeyword: null, unitKeywords: [] } });
    const granted = grantedCoreAbilities(sourced(stealthy, meleeOnly), ctx({ toggles: [stealthy.id, meleeOnly.id] }));
    expect(granted.stealth.map((s) => s.ability.name)).toEqual(['Shadowmark', 'Odd']);
    expect(granted.feelNoPain).toBeNull();
    expect(grantedCoreAbilities([], ctx())).toEqual({ stealth: [], feelNoPain: null });
  });

  it('only for units with the rule’s keyword', () => {
    const gravisOnly = ability('Gravis stealth', [{ kind: 'stealth' }], { when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: ['k-gravis'] } });
    const det: Detachment = { id: 'd', name: 'D', abilities: [gravisOnly] };
    expect(defensiveAbilitiesFor(unit(), army, [det])).toEqual([]);
    expect(grantedCoreAbilities(defensiveAbilitiesFor(unit({ customKeywords: ['k-gravis'] }), army, [det]), ctx({ toggles: [gravisOnly.id] })).stealth).toHaveLength(1);
  });

  it('needs the toggle, the built-in conditions and the attacker keyword', () => {
    const toggled = ability('Toggled', [{ kind: 'stealth' }], { when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: [] } });
    expect(grantedCoreAbilities(sourced(toggled), ctx()).stealth).toEqual([]);
    expect(grantedCoreAbilities(sourced(toggled), ctx({ toggles: ['a-Toggled'] })).stealth).toHaveLength(1);
    const charged = fnp('Charged', 4, { when: { conditions: ['charged'], weaponType: 'any', targetKeyword: null, unitKeywords: [] } });
    expect(grantedCoreAbilities(sourced(charged), ctx({ toggles: [charged.id] })).feelNoPain).toBeNull();
    expect(grantedCoreAbilities(sourced(charged), ctx({ toggles: [charged.id], conditions: { halfRange: false, charged: true } })).feelNoPain?.on).toBe(4);
    const vsMonster = fnp('Vs monster', 4, { when: { conditions: [], weaponType: 'any', targetKeyword: 'monster', unitKeywords: [] } });
    expect(grantedCoreAbilities(sourced(vsMonster), ctx({ toggles: [vsMonster.id] })).feelNoPain).toBeNull();
    expect(grantedCoreAbilities(sourced(vsMonster), ctx({ toggles: [vsMonster.id], keywords: ['monster'] })).feelNoPain?.on).toBe(4);
  });

  it('keeps the best Feel No Pain, the first source on a tie, and skips invalid ones', () => {
    const [six, four, otherFour, bad] = sourced(fnp('Six', 6), fnp('Four', 4), fnp('Other four', 4), fnp('Bad', 1));
    const allOn = ctx({ toggles: [six, bad, four, otherFour].map((a) => a.ability.id) });
    const granted = grantedCoreAbilities([six, bad, four, otherFour], allOn);
    expect(granted.feelNoPain).toEqual({ on: 4, from: four });
    const invalid = sourced(fnp('Seven', 7), fnp('Half', 4.5));
    expect(grantedCoreAbilities(invalid, ctx({ toggles: invalid.map((a) => a.ability.id) })).feelNoPain).toBeNull();
  });

  it('summarises the effects', () => {
    expect(effectSummary({ kind: 'stealth' })).toBe('Gain Stealth');
    expect(effectSummary({ kind: 'feelNoPain', on: 5 })).toBe('Gain Feel No Pain 5+');
    expect(abilitySummary(ability('Both', [{ kind: 'stealth' }, { kind: 'feelNoPain', on: 6 }]))).toBe('Gain Stealth, Gain Feel No Pain 6+');
    const copy = copyAbility(fnp('Tough', 5));
    expect(sameAbilityContent(copy, fnp('Tough', 5))).toBe(true);
    expect(sameAbilityContent(copy, fnp('Tough', 4))).toBe(false);
  });
});

describe('detachment rules', () => {
  const hide = ability('Hide', [{ kind: 'woundPenalty', strongerOnly: false }]);
  const plusHit = ability('Plus hit', [{ kind: 'roll', roll: 'hit', amount: 1 }]);
  const rerollOnes = ability('Re-roll ones', [{ kind: 'reroll', roll: 'hit', which: 'ones' }]);
  const gladius: Detachment = { id: 'gladius', name: 'Gladius', abilities: [plusHit, hide] };
  const firestorm: Detachment = { id: 'firestorm', name: 'Firestorm', abilities: [rerollOnes] };
  const army: Army = { id: 'sm', name: 'Space Marines', abilities: [ability('Oath', [{ kind: 'reroll', roll: 'hit', which: 'failed' }])], detachments: [gladius, firestorm] };

  it('adds the ticked detachments’ rules after the army rules, for the attack', () => {
    expect(abilitiesFor(unit(), null, army, [gladius, firestorm]).map((a) => [a.ability.name, a.origin, a.from])).toEqual([
      ['Oath', 'army', 'Space Marines'],
      ['Plus hit', 'detachment', 'Gladius'],
      ['Re-roll ones', 'detachment', 'Firestorm'],
    ]);
    // Without detachments only the army rules count.
    expect(abilitiesFor(unit(), null, army).map((a) => a.origin)).toEqual(['army']);
  });

  it('adds their defensive rules for the defender', () => {
    expect(defensiveAbilitiesFor(unit(), army, [gladius, firestorm]).map((a) => [a.ability.name, a.origin, a.from])).toEqual([['Hide', 'defenderDetachment', 'Gladius']]);
    expect(defensiveAbilitiesFor(unit(), army)).toEqual([]);
  });

  it('lists every ability for pruning toggles: army rules, detachment rules and unit abilities', () => {
    const own = ability('Own', []);
    expect(allAbilities([army], [unit({ abilities: [own] })]).map((a) => a.name)).toEqual(['Oath', 'Plus hit', 'Hide', 'Re-roll ones', 'Own']);
  });
});

describe('unit keywords', () => {
  const gravisOnly = (name: string, effects: AbilityEffect[], overrides: Partial<UnitAbility> = {}) =>
    ability(name, effects, { ...overrides, when: { conditions: [], weaponType: 'any', targetKeyword: null, unitKeywords: ['k-gravis', 'k-term'] } });
  const plusHit = gravisOnly('Gravis strike', [{ kind: 'roll', roll: 'hit', amount: 1 }]);
  const hide = gravisOnly('Gravis hide', [{ kind: 'woundPenalty', strongerOnly: false }]);
  const army: Army = { id: 'sm', name: 'Space Marines', abilities: [], detachments: [] };
  const gladius: Detachment = { id: 'd-gladius', name: 'Gladius', abilities: [plusHit, hide] };
  const names = (refs: string) => ({ 'k-gravis': 'Gravis', 'k-term': 'Terminator' })[refs] ?? refs;

  it('matches any of the keywords, and every unit without any', () => {
    expect(hasUnitKeyword(plusHit, ['infantry', 'k-term'])).toBe(true);
    expect(hasUnitKeyword(plusHit, ['infantry'])).toBe(false);
    expect(hasUnitKeyword(shockAssault, [])).toBe(true);
  });

  it('leaves rules for other units out of the attack, counting an attached leader’s keywords', () => {
    const names = (list: ReturnType<typeof abilitiesFor>) => list.map((a) => a.ability.name);
    expect(names(abilitiesFor(unit(), null, army, [gladius]))).toEqual([]);
    expect(names(abilitiesFor(unit({ customKeywords: ['k-gravis'] }), null, army, [gladius]))).toEqual(['Gravis strike']);
    const leader = unit({ id: 'cap', name: 'Captain in Gravis', customKeywords: ['k-gravis'] });
    expect(names(abilitiesFor(unit(), leader, army, [gladius]))).toEqual(['Gravis strike']);
    // The leader's own aura for its unit checks the keywords too.
    const aura = gravisOnly('Aura', [{ kind: 'stat', stat: 'strength', amount: 1 }], { appliesTo: 'ledUnit' });
    expect(names(abilitiesFor(unit(), unit({ id: 'cap', abilities: [aura] }), null))).toEqual([]);
    expect(names(abilitiesFor(unit({ customKeywords: ['k-term'] }), unit({ id: 'cap', abilities: [aura] }), null))).toEqual(['Aura']);
  });

  it('checks the defender’s own keywords for its defensive rules', () => {
    expect(defensiveAbilitiesFor(unit(), army, [gladius])).toEqual([]);
    expect(defensiveAbilitiesFor(unit({ customKeywords: ['k-term'] }), army, [gladius]).map((a) => a.ability.name)).toEqual(['Gravis hide']);
  });

  it('applies a custom target keyword against a target that has it', () => {
    const hunter = ability('Terminator hunter', [{ kind: 'roll', roll: 'wound', amount: 1 }], { when: { conditions: [], weaponType: 'any', targetKeyword: 'k-term', unitKeywords: [] } });
    const toggles = [hunter.id];
    expect(isActive(hunter, 'ranged', ctx({ toggles, keywords: ['infantry', 'k-term'] }))).toBe(true);
    expect(isActive(hunter, 'ranged', ctx({ toggles, keywords: ['infantry', 'k-gravis'] }))).toBe(false);
    expect(isActive(hunter, 'ranged', ctx({ toggles, keywords: null }))).toBe(false);
  });

  it('copies and compares unit keywords', () => {
    const copy = copyAbility(plusHit);
    expect(copy.when.unitKeywords).not.toBe(plusHit.when.unitKeywords);
    expect(sameAbilityContent(copy, plusHit)).toBe(true);
    copy.when.unitKeywords = ['k-gravis'];
    expect(sameAbilityContent(copy, plusHit)).toBe(false);
    expect(newAbility().when.unitKeywords).toEqual([]);
  });

  it('summarises the units and a custom target with the keyword names', () => {
    expect(abilitySummary(plusHit, names)).toBe('Gravis or Terminator units: +1 to hit');
    const melee = ability('Hunt', [{ kind: 'roll', roll: 'hit', amount: 1 }], { when: { conditions: [], weaponType: 'melee', targetKeyword: 'k-term', unitKeywords: ['k-gravis'] } });
    expect(conditionSummary(melee.when, names)).toBe('Gravis units · Melee · vs Terminator');
    expect(unitKeywordsSummary(['vehicle'])).toBe('Vehicle units');
    // Without names only the built-in keywords are known.
    expect(abilitySummary(plusHit)).toBe('Unknown keyword or Unknown keyword units: +1 to hit');
  });
});
