import { describe, expect, it } from 'vitest';
import { breakdown } from '../engine/breakdown';
import { boltRifles, defender, gravis, mortal, weapon } from '../engine/testFixtures';
import { calculationText, chance, mortalCalc, num, weaponCalc } from './calculation';

/** The numbers follow the browser's locale: write expectations with a '.' and swap in its decimal separator. */
const SEP = (1.5).toLocaleString().charAt(1);
const dec = (s: string) => s.replace(/\./g, SEP);

describe('chance', () => {
  it('writes d6 chances as sixths', () => {
    expect(chance(4 / 6)).toBe('4/6');
    expect(chance(0)).toBe('0');
    expect(chance(1)).toBe('1');
    expect(chance(28 / 36)).toBe(dec('0.778'));
  });
});

describe('num', () => {
  it('drops needless decimals', () => {
    expect(num(10)).toBe('10');
    expect(num(3.5)).toBe(dec('3.5'));
    expect(num(20 / 3)).toBe(dec('6.67'));
  });
});

describe('weaponCalc', () => {
  it('writes each step of a plain weapon as a formula', () => {
    const calc = breakdown([boltRifles], gravis);
    const lines = weaponCalc(calc.weapons[0], 0, gravis).lines;
    expect(lines.map((l) => [l.step, l.formula])).toEqual([
      ['Attacks', '5 models × 2'],
      ['Hits', '10 × 4/6'],
      ['Wounds', dec('6.67 × 3/6')],
      ['Unsaved', dec('3.33 × 3/6')],
      ['Damage', dec('1.67 × 1')],
      ['Applied', dec('1.67 − 0 lost')],
      ['Destroyed', 'exact'],
    ]);
  });

  it('shows re-rolls, Sustained, Lethal and Devastating Wounds in the formulas', () => {
    const gun = weapon('Gun', 10, '1', 3, 4, 0, '1', { sustainedHits: '1', lethalHits: true, devastatingWounds: true }, {}, { rerollHits: 'failed' });
    const target = defender(20, 4, 4, 1);
    const lines = weaponCalc(breakdown([gun], target).weapons[0], 0, target).lines;
    const formula = (step: string) => lines.find((l) => l.step === step)!.formula;
    expect(formula('Hits')).toBe('10 × (4/6 + 2/6 × 4/6) + 10 × (1/6 + 2/6 × 1/6) × 1');
    expect(formula('Wounds')).toMatch(/^\(\d+([.,]\d+)? − 2[.,]22\) × 3\/6 \+ 2[.,]22$/);
    expect(formula('Unsaved')).toMatch(/ × 3\/6 \+ /);
  });

  it('explains an invulnerable save that beats the armour save', () => {
    const calc = breakdown([weapon('Las', 1, '1', 3, 12, -3, '1')], defender(1, 4, 3, 3, 4));
    const unsaved = weaponCalc(calc.weapons[0], 0, defender(1, 4, 3, 3, 4)).lines.find((l) => l.step === 'Unsaved')!;
    expect(unsaved.notes.join(' ')).toContain('4++ invulnerable save (better than Sv 3+ with AP -3 is 6+)');
  });
});

describe('Torrent and damage re-rolls', () => {
  it('reads BS N/A and explains that a Torrent weapon hits automatically', () => {
    const flamer = weapon('Flamer', 1, 'D6', 3, 4, 0, '1', { torrent: true, sustainedHits: '1' });
    const wc = weaponCalc(breakdown([flamer], gravis).weapons[0], 0, gravis);
    expect(wc.statLine).toBe('A D6 · BS N/A · S 4 · AP 0 · D 1');
    const hits = wc.lines.find((l) => l.step === 'Hits')!;
    expect(hits.formula).toBe(dec('3.5 × 1'));
    expect(hits.notes).toEqual(['Torrent: every attack hits automatically. No hit roll is made, so there are no critical hits and Sustained Hits can’t trigger.'.replace('’', "'")]);
  });

  it('explains the damage re-roll', () => {
    const gun = weapon('Gun', 1, '1', 3, 4, 0, 'D6', {}, {}, { rerollDamageBelow: 4 });
    const damage = weaponCalc(breakdown([gun], gravis).weapons[0], 0, gravis).lines.find((l) => l.step === 'Damage')!;
    expect(damage.notes[0]).toBe(dec('Re-roll damage below 4 (Settings): a D D6 roll whose dice show less than 4 (3/6 of the rolls) is rolled again and the re-roll stands, which raises its average from 3.5 to 4.25') + '.');
  });
});

describe('calculationText', () => {
  it('ends with the exact totals', () => {
    const text = calculationText(breakdown([boltRifles], gravis), gravis);
    expect(text).toContain('1. 5× Bolt rifles (A 2 · BS 3+ · S 4 · AP -1 · D 1)');
    expect(text.trim().split('\n').at(-1)).toMatch(/^Total: 1[.,]67 damage applied/);
  });
});

describe('mortal wounds', () => {
  it('writes the dice, the successes and the mortal wounds as formulas', () => {
    const target = defender(10, 4, 3, 1);
    const calc = breakdown([boltRifles], target, [mortal('Hammer of Wrath', 11, 4, 'D3')]);
    const mc = mortalCalc(calc.mortals[0], target, true);
    expect(mc.title).toBe('Hammer of Wrath (mortal wounds)');
    expect(mc.statLine).toBe('11 D6, each 4+: D3 MW');
    expect(mc.lines.map((l) => [l.step, l.formula, l.value])).toEqual([
      ['Successes', '11 D6 × 3/6', dec('5.50')],
      ['Mortal', dec('5.5 × 2'), dec('11.00')],
      ['Applied', expect.stringMatching(/^11 − /), expect.any(String)],
      ['Destroyed', 'exact', expect.any(String)],
    ]);
  });

  it('lists the mortal wounds before the weapons in the text', () => {
    const target = defender(10, 4, 3, 1);
    const text = calculationText(breakdown([boltRifles], target, [mortal('Hammer of Wrath', 10, 4, '1')]), target);
    expect(text.indexOf('Hammer of Wrath (mortal wounds)')).toBeGreaterThan(0);
    expect(text.indexOf('Hammer of Wrath (mortal wounds)')).toBeLessThan(text.indexOf('1. 5× Bolt rifles'));
  });
});

describe('core abilities', () => {
  it('adds a Feel No Pain line between Damage and Applied, and applies what it lets through', () => {
    const target = defender(10, 4, 3, 2, null, [], { feelNoPain: 5 });
    const lines = weaponCalc(breakdown([boltRifles], target).weapons[0], 0, target).lines;
    expect(lines.map((l) => [l.step, l.formula])).toEqual([
      ['Attacks', '5 models × 2'],
      ['Hits', '10 × 4/6'],
      ['Wounds', dec('6.67 × 3/6')],
      ['Unsaved', dec('3.33 × 3/6')],
      ['Damage', dec('1.67 × 1')],
      ['FNP', dec('1.67 × 4/6')],
      ['Applied', dec('1.11 − 0 lost')],
      ['Destroyed', 'exact'],
    ]);
    expect(lines.find((l) => l.step === 'FNP')!.notes[0]).toBe('Feel No Pain 5+: the target rolls a D6 for every wound it would lose from this damage; on 5+ that wound is not lost, so 4/6 of them are.');
  });

  it('adds a Feel No Pain line to mortal wounds', () => {
    const target = defender(10, 4, 3, 1, null, [], { feelNoPain: 6 });
    const mc = mortalCalc(breakdown([], target, [mortal('Hammer of Wrath', 12, 4, '1')]).mortals[0], target, true);
    expect(mc.lines.map((l) => [l.step, l.formula])).toEqual([
      ['Successes', '12 D6 × 3/6'],
      ['Mortal', '6 × 1'],
      ['FNP', '6 × 5/6'],
      ['Applied', expect.stringMatching(/^5 − /)],
      ['Destroyed', 'exact'],
    ]);
  });

  it('explains Stealth on the hit roll of a ranged weapon only', () => {
    const target = defender(10, 4, 3, 2, null, [], { stealth: true });
    const hits = weaponCalc(breakdown([boltRifles], target).weapons[0], 0, target).lines.find((l) => l.step === 'Hits')!;
    expect(hits.formula).toBe('10 × 3/6');
    expect(hits.notes[0]).toBe('The hit roll passes on 4+ (BS 3+, -1 to hit); an unmodified 1 always fails.');
    expect(hits.notes[1]).toMatch(/^Stealth: the target always has the benefit of cover/);
    const sword = { ...weapon('Chainsword', 5, '2', 3, 4, 0, '1'), type: 'melee' as const };
    const melee = weaponCalc(breakdown([sword], target).weapons[0], 0, target).lines.find((l) => l.step === 'Hits')!;
    expect(melee.notes.some((n) => n.startsWith('Stealth'))).toBe(false);
  });

  it('explains Ignores Cover and Ignores hit modifiers on the hit roll', () => {
    const target = defender(10, 4, 3, 2, null, [], { stealth: true });
    const hitsOf = (w: typeof boltRifles) => weaponCalc(breakdown([w], target).weapons[0], 0, target).lines.find((l) => l.step === 'Hits')!;
    const cover = hitsOf({ ...boltRifles, abilities: { ...boltRifles.abilities, ignoresCover: true } });
    // The benefit of cover from Stealth can't be ignored: still -1 to hit.
    expect(cover.formula).toBe('10 × 3/6');
    expect(cover.notes[1]).toBe(
      "Stealth: the target always has the benefit of cover, so ranged attacks get -1 to hit (hit roll modifiers add up to at most +1 / -1). This weapon Ignores Cover, but the benefit of cover from Stealth can't be ignored.",
    );
    const ignoring = hitsOf({ ...boltRifles, abilities: { ...boltRifles.abilities, ignoresHitModifiers: true }, modifiers: { ...boltRifles.modifiers, hit: -1 } });
    expect(ignoring.formula).toBe('10 × 4/6');
    expect(ignoring.notes[1]).toMatch(/ignores hit modifiers, so its -1 to hit is ignored/);
    expect(ignoring.notes[2]).toBe('Ignores hit modifiers: the -1 to hit from abilities is ignored; bonuses to the hit roll still count.');
  });

  it('explains Psychic on the hit roll', () => {
    const target = defender(10, 4, 3, 2, null, [], { stealth: true });
    const hitsOf = (w: typeof boltRifles, d = target) => weaponCalc(breakdown([w], d).weapons[0], 0, d).lines.find((l) => l.step === 'Hits')!;
    const smite = { ...boltRifles, abilities: { ...boltRifles.abilities, psychic: true }, modifiers: { ...boltRifles.modifiers, hit: -1 } };
    const psychic = hitsOf(smite);
    expect(psychic.formula).toBe('10 × 4/6');
    expect(psychic.notes[1]).toBe('Stealth: the target has the benefit of cover, but this is a Psychic weapon, which ignores hit modifiers, so its -1 to hit is ignored.');
    expect(psychic.notes[2]).toBe('Psychic: the -1 to hit from abilities is ignored; bonuses to the hit roll still count.');
    // Without Stealth only the note on the -1 from abilities.
    const plain = hitsOf(smite, defender(10, 4, 3, 2));
    expect(plain.notes.filter((n) => n.startsWith('Stealth'))).toEqual([]);
    expect(plain.notes).toContain('Psychic: the -1 to hit from abilities is ignored; bonuses to the hit roll still count.');
  });

  it('names the core abilities in the defender line', () => {
    const text = calculationText(breakdown([boltRifles], gravis), { ...gravis, stealth: true, feelNoPain: 5 });
    expect(text.split('\n')[0]).toBe('Against 5 models · T 4 · Sv 3+ · 3 W each · Feel No Pain 5+ · Stealth');
  });
});
