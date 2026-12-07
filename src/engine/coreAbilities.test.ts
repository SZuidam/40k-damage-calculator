import { describe, expect, it } from 'vitest';
import { breakdown } from './breakdown';
import { exactResult, mortalKernel, weaponKernel } from './exact';
import { mulberry32 } from './rng';
import { createAttackContext, feelNoPainFails, hitChance, hitModifier, hitModifiersIgnoredBy, ignoredHitPenalty, ignoresCoverAgainstStealth, rollFeelNoPain, stealthIgnoredBy, stealthPenalty, thin } from './rules';
import { simulate } from './simulate';
import { defender, mortal, weapon } from './testFixtures';

describe('Stealth', () => {
  const stealthy = defender(10, 4, 3, 2, null, [], { stealth: true });

  it('gives ranged attacks -1 to hit, but not melee attacks', () => {
    expect(stealthPenalty({ type: 'ranged' }, stealthy)).toBe(1);
    expect(stealthPenalty({ type: 'melee' }, stealthy)).toBe(0);
    expect(stealthPenalty({ type: 'ranged' }, defender(10, 4, 3, 2))).toBe(0);
    expect(stealthPenalty({ type: 'ranged' })).toBe(0);
  });

  it('moves BS 3+ to 4+ for a ranged weapon', () => {
    const ctx = createAttackContext(weapon('Bolt rifle', 10, '2', 3, 4, -1, '1'), stealthy);
    expect(ctx.hitModifier).toBe(-1);
    expect(hitChance(ctx)).toBeCloseTo(3 / 6, 12);
    const chainsword = { ...weapon('Chainsword', 10, '2', 3, 4, -1, '1'), type: 'melee' as const };
    expect(hitChance(createAttackContext(chainsword, stealthy))).toBeCloseTo(4 / 6, 12);
  });

  it('cancels an attacker +1 to hit and caps with a -1', () => {
    expect(hitModifier(weapon('Gun', 1, '1', 3, 4, 0, '1', {}, {}, { hit: 1 }), stealthy)).toBe(0);
    expect(hitModifier(weapon('Gun', 1, '1', 3, 4, 0, '1', {}, {}, { hit: -1 }), stealthy)).toBe(-1);
  });

  it('does nothing to a Torrent weapon', () => {
    const ctx = createAttackContext(weapon('Flamer', 1, 'D6', 6, 4, 0, '1', { torrent: true }), stealthy);
    expect(ctx.hitModifier).toBe(0);
    expect(hitChance(ctx)).toBeCloseTo(1, 12);
  });

  it('keeps critical hits on an unmodified 6', () => {
    // BS 2+ with -1: a 2 misses, 3–6 hit; Sustained Hits still triggers on every 6.
    const ctx = createAttackContext(weapon('Gun', 1, '1', 2, 4, 0, '1', { sustainedHits: '1' }), stealthy);
    expect(hitChance(ctx)).toBeCloseTo(4 / 6, 12);
  });
});

describe('Ignores Cover and Ignores hit modifiers', () => {
  const stealthy = defender(10, 4, 3, 2, null, [], { stealth: true });
  const gun = (abilities = {}, hit = 0) => weapon('Gun', 10, '2', 3, 4, 0, '1', abilities, {}, { hit });

  it("Ignores Cover does not cancel Stealth: its benefit of cover can't be ignored", () => {
    expect(stealthPenalty(gun({ ignoresCover: true }), stealthy)).toBe(1);
    expect(stealthIgnoredBy(gun({ ignoresCover: true }), stealthy)).toBeNull();
    expect(stealthIgnoredBy(gun({ ignoresCover: true }), defender(10, 4, 3, 2))).toBeNull();
    expect(stealthIgnoredBy({ ...gun({ ignoresCover: true }), type: 'melee' }, stealthy)).toBeNull();
    expect(stealthIgnoredBy(gun(), stealthy)).toBeNull();
    expect(hitModifier(gun({ ignoresCover: true }), stealthy)).toBe(-1);
    expect(hitModifier(gun({ ignoresCover: true }, 1), stealthy)).toBe(0);
    // -1 from abilities and -1 from Stealth, capped at -1.
    expect(hitModifier(gun({ ignoresCover: true }, -1), stealthy)).toBe(-1);
    expect(ignoredHitPenalty(gun({ ignoresCover: true }), stealthy)).toBe(0);
    expect(hitChance(createAttackContext(gun({ ignoresCover: true }), stealthy))).toBeCloseTo(3 / 6, 12);
  });

  it('flags Ignores Cover against Stealth for the notes, for a ranged weapon only', () => {
    expect(ignoresCoverAgainstStealth(gun({ ignoresCover: true }), stealthy)).toBe(true);
    expect(ignoresCoverAgainstStealth(gun(), stealthy)).toBe(false);
    expect(ignoresCoverAgainstStealth({ ...gun({ ignoresCover: true }), type: 'melee' }, stealthy)).toBe(false);
    expect(ignoresCoverAgainstStealth(gun({ ignoresCover: true }), defender(10, 4, 3, 2))).toBe(false);
  });

  it('Ignores hit modifiers drops Stealth and a net penalty from abilities, and keeps a bonus', () => {
    const ignoring = (hit = 0) => gun({ ignoresHitModifiers: true }, hit);
    expect(stealthPenalty(ignoring(), stealthy)).toBe(0);
    expect(stealthIgnoredBy(ignoring(), stealthy)).toBe('ignoresHitModifiers');
    expect(hitModifier(ignoring(), stealthy)).toBe(0);
    expect(hitModifier(ignoring(-1), defender(10, 4, 3, 2))).toBe(0);
    // A +1 to hit stays, and Stealth no longer cancels it.
    expect(hitModifier(ignoring(1), stealthy)).toBe(1);
    expect(ignoredHitPenalty(ignoring(-1), stealthy)).toBe(2);
    expect(ignoredHitPenalty(ignoring(1), stealthy)).toBe(1);
    expect(ignoredHitPenalty(ignoring(1), defender(10, 4, 3, 2))).toBe(0);
    expect(ignoredHitPenalty(gun({}, -1), stealthy)).toBe(0);
    // With Ignores Cover as well, Ignores hit modifiers is what drops Stealth.
    expect(stealthIgnoredBy(gun({ ignoresCover: true, ignoresHitModifiers: true }), stealthy)).toBe('ignoresHitModifiers');
    expect(hitModifier(gun({ ignoresCover: true, ignoresHitModifiers: true }), stealthy)).toBe(0);
    expect(hitChance(createAttackContext(ignoring(-1), stealthy))).toBeCloseTo(4 / 6, 12);
  });

  it('matches between the simulation and the exact engine and shows in the breakdown', () => {
    const w = gun({ ignoresHitModifiers: true }, -1);
    const exact = exactResult([w], stealthy);
    const sim = simulate([w], stealthy, 50_000, mulberry32(7));
    expect(Math.abs(sim.total.modelsDestroyed - exact.expectedModelsDestroyed)).toBeLessThan(0.03 * exact.expectedModelsDestroyed);
    // Same as without Stealth or the -1: BS 3+ unmodified.
    expect(exact.expectedModelsDestroyed).toBeCloseTo(exactResult([gun()], defender(10, 4, 3, 2)).expectedModelsDestroyed, 12);
    const [b] = breakdown([w], stealthy).weapons;
    expect(b.stealth).toBe(false);
    expect(b.stealthIgnoredBy).toBe('ignoresHitModifiers');
    expect(b.ignoredHitPenalty).toBe(2);
    expect(b.hitModifier).toBe(0);
  });
});

describe('Psychic', () => {
  const stealthy = defender(10, 4, 3, 2, null, [], { stealth: true });
  const plain = defender(10, 4, 3, 2);
  const psychic = (hit = 0, abilities = {}) => weapon('Smite', 10, '2', 3, 4, 0, '1', { psychic: true, ...abilities }, {}, { hit });

  it('ignores Stealth and a net penalty from abilities, and keeps a bonus', () => {
    expect(hitModifiersIgnoredBy(psychic())).toBe('psychic');
    expect(hitModifiersIgnoredBy(weapon('Gun', 1, '1', 3, 4, 0, '1'))).toBeNull();
    expect(stealthPenalty(psychic(), stealthy)).toBe(0);
    expect(stealthIgnoredBy(psychic(), stealthy)).toBe('psychic');
    expect(stealthIgnoredBy(psychic(), plain)).toBeNull();
    expect(hitModifier(psychic(), stealthy)).toBe(0);
    expect(hitModifier(psychic(-1), plain)).toBe(0);
    expect(hitModifier(psychic(-2), stealthy)).toBe(0);
    expect(hitModifier(psychic(1), stealthy)).toBe(1);
    expect(ignoredHitPenalty(psychic(-1), stealthy)).toBe(2);
    expect(ignoredHitPenalty(psychic(1), stealthy)).toBe(1);
    expect(ignoredHitPenalty(psychic(), plain)).toBe(0);
    expect(hitChance(createAttackContext(psychic(-1), stealthy))).toBeCloseTo(4 / 6, 12);
  });

  it('a melee psychic weapon ignores a -1 to hit; Stealth does not concern it', () => {
    const sword = { ...psychic(-1), type: 'melee' as const };
    expect(stealthIgnoredBy(sword, stealthy)).toBeNull();
    expect(hitModifier(sword, stealthy)).toBe(0);
    expect(ignoredHitPenalty(sword, stealthy)).toBe(1);
  });

  it('is named before Ignores hit modifiers, and drops Stealth also with Ignores Cover', () => {
    expect(hitModifiersIgnoredBy(psychic(0, { ignoresHitModifiers: true }))).toBe('psychic');
    expect(stealthIgnoredBy(psychic(0, { ignoresHitModifiers: true }), stealthy)).toBe('psychic');
    expect(ignoredHitPenalty(psychic(-1, { ignoresHitModifiers: true }), stealthy)).toBe(2);
    expect(stealthIgnoredBy(psychic(0, { ignoresCover: true }), stealthy)).toBe('psychic');
    // Ignores Cover doesn't cancel Stealth, so Psychic ignores both its -1 and the -1 from abilities.
    expect(ignoredHitPenalty(psychic(-1, { ignoresCover: true }), stealthy)).toBe(2);
  });

  it('matches between the simulation and the exact engine and shows in the breakdown', () => {
    const w = psychic(-1);
    const exact = exactResult([w], stealthy);
    const sim = simulate([w], stealthy, 50_000, mulberry32(11));
    expect(Math.abs(sim.total.modelsDestroyed - exact.expectedModelsDestroyed)).toBeLessThan(0.03 * exact.expectedModelsDestroyed);
    expect(exact.expectedModelsDestroyed).toBeCloseTo(exactResult([psychic()], plain).expectedModelsDestroyed, 12);
    const [b] = breakdown([w], stealthy).weapons;
    expect(b.stealth).toBe(false);
    expect(b.stealthIgnoredBy).toBe('psychic');
    expect(b.hitModifiersIgnoredBy).toBe('psychic');
    expect(b.ignoredHitPenalty).toBe(2);
    expect(b.hitModifier).toBe(0);
    // Torrent makes no hit roll, so there is nothing to ignore.
    const [t] = breakdown([psychic(-1, { torrent: true })], stealthy).weapons;
    expect(t.hitModifiersIgnoredBy).toBeNull();
    expect(t.ignoredHitPenalty).toBe(0);
  });
});

describe('Feel No Pain', () => {
  it('fails (X − 1)/6 of the time, and always without it', () => {
    expect(feelNoPainFails(defender(1, 4, 3, 1, null, [], { feelNoPain: 5 }))).toBeCloseTo(4 / 6, 12);
    expect(feelNoPainFails(defender(1, 4, 3, 1, null, [], { feelNoPain: 2 }))).toBeCloseTo(1 / 6, 12);
    expect(feelNoPainFails(defender(1, 4, 3, 1))).toBe(1);
    // An unusable value counts as none.
    expect(feelNoPainFails(defender(1, 4, 3, 1, null, [], { feelNoPain: 7 }))).toBe(1);
  });

  it('thins a count binomially', () => {
    // Always 2 items, each kept with 1/3: Binomial(2, 1/3).
    const out = thin([0, 0, 1], 1 / 3);
    expect(out[0]).toBeCloseTo(4 / 9, 12);
    expect(out[1]).toBeCloseTo(4 / 9, 12);
    expect(out[2]).toBeCloseTo(1 / 9, 12);
    expect(thin([0.5, 0.5], 1)).toEqual([0.5, 0.5]);
  });

  it('rolls one die per wound and keeps the ones below X', () => {
    const rng = mulberry32(7);
    let lost = 0;
    for (let i = 0; i < 60_000; i++) lost += rollFeelNoPain(1, { feelNoPain: 5 }, rng);
    expect(lost / 60_000).toBeCloseTo(4 / 6, 2);
    expect(rollFeelNoPain(3, { feelNoPain: null }, rng)).toBe(3);
  });

  it('scales the damage of a big unit by (X − 1)/6', () => {
    // 1 damage per unsaved wound into 40 W1 models: nothing is lost to excess damage or a wiped unit.
    const gun = weapon('Gun', 10, '1', 3, 4, 0, '1');
    const plain = exactResult([gun], defender(40, 4, 7, 1));
    const fnp = exactResult([gun], defender(40, 4, 7, 1, null, [], { feelNoPain: 5 }));
    expect(fnp.expectedDamage).toBeCloseTo(plain.expectedDamage * (4 / 6), 12);
  });

  it('rolls for every point of a damage roll: D2 into W1 needs both to pass', () => {
    // One attack: Torrent hits, S 20 vs T 1 wounds on 2+, no save. D 2 into 1×W1 with FNP 5+.
    const gun = weapon('Gun', 1, '1', 2, 20, 0, '2', { torrent: true });
    const result = exactResult([gun], defender(1, 1, 7, 1, null, [], { feelNoPain: 5 }));
    const unsaved = 5 / 6; // S 20 vs T 1 wounds on 2+
    expect(result.expectedModelsDestroyed).toBeCloseTo(unsaved * (1 - (2 / 6) ** 2), 12);
  });

  it('keeps every unsaved wound in the kernel a step that removes at least 1 wound', () => {
    const kernel = weaponKernel(weapon('Gun', 5, 'D6', 3, 4, 0, 'D3'), defender(10, 4, 3, 3, null, [], { feelNoPain: 4 }));
    expect(kernel.damage[0]).toBe(0);
    expect(kernel.damage.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(kernel.unsaved.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });

  it('thins mortal wounds too', () => {
    const target = defender(20, 4, 3, 1, null, [], { feelNoPain: 6 });
    const source = mortal('Charge', 10, 4, '1');
    const mean = mortalKernel(source, target).unsaved.reduce((sum, p, k) => sum + p * k, 0);
    expect(mean).toBeCloseTo(10 * (3 / 6) * (5 / 6), 12);
  });

  const target = defender(5, 4, 3, 3, 5, [], { feelNoPain: 5 });
  const weapons = [weapon('Lascannon', 2, '1', 3, 12, -3, 'D6+1'), weapon('Heavy bolter', 2, '3', 3, 5, -1, '2'), weapon('Bolt rifles', 5, '2', 3, 4, -1, '1')];
  const mortals = [mortal('Charge', 6, 4, 'D3')];

  it('matches between the simulation and the exact engine', () => {
    const sim = simulate(weapons, target, 100_000, mulberry32(3), mortals);
    const exact = exactResult(weapons, target, mortals);
    expect(Math.abs(sim.total.damage - exact.expectedDamage)).toBeLessThan(0.05 * exact.expectedDamage);
    expect(Math.abs(sim.total.modelsDestroyed - exact.expectedModelsDestroyed)).toBeLessThan(0.05 * exact.expectedModelsDestroyed);
    sim.killDistribution.forEach((p, k) => expect(Math.abs(p - exact.killDistribution[k])).toBeLessThan(0.01));
  });

  it('shows the wounds lost after Feel No Pain in the breakdown', () => {
    const b = breakdown(weapons, target, mortals);
    for (const w of b.weapons) {
      expect(w.feelNoPain).toEqual({ on: 5, fails: 4 / 6 });
      expect(w.lost).toBeCloseTo(w.damage * (4 / 6), 12);
      expect(w.applied).toBeLessThanOrEqual(w.lost + 1e-9);
    }
    expect(b.mortals[0].lost).toBeCloseTo(b.mortals[0].mortalWounds * (4 / 6), 12);
    expect(b.destroyedTotal).toBeCloseTo(exactResult(weapons, target, mortals).expectedModelsDestroyed, 12);
    const none = breakdown(weapons, defender(5, 4, 3, 3, 5));
    expect(none.weapons[0].feelNoPain).toBeNull();
    expect(none.weapons[0].lost).toBe(none.weapons[0].damage);
  });
});
