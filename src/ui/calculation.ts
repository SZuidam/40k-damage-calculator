import type { Breakdown, DiceTerm, FeelNoPainStep, MortalBreakdown, RollBreakdown, WeaponBreakdown } from '../engine/breakdown';
import { KEYWORD_NAMES, type DefenderProfile } from '../types';
import { h } from './dom';

/** One line of the worked-out calculation: `Hits   20 × 4/6   = 13.33`, plus notes on where the numbers come from. */
export interface CalcLine {
  step: string;
  formula: string;
  value: string;
  notes: string[];
}

export interface WeaponCalc {
  title: string;
  statLine: string;
  lines: CalcLine[];
}

const fixed = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** An operand in a formula: whole numbers without decimals, others with at most 2. */
export function num(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return rounded.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

/** A chance on a d6 as k/6 when it is one (0 and 1 as is), else as a decimal. */
export function chance(p: number): string {
  const sixths = p * 6;
  const k = Math.round(sixths);
  if (Math.abs(sixths - k) < 1e-9) return k === 0 ? '0' : k === 6 ? '1' : `${k}/6`;
  return p.toLocaleString(undefined, { maximumFractionDigits: 3 });
}

/** P(pass) as a formula: `4/6`, or `(4/6 + 2/6 × 4/6)` with a re-roll. */
function rollFormula(first: number, rerolled: number): string {
  if (rerolled === 0 || first === 0) return chance(first);
  return `(${chance(first)} + ${chance(rerolled)} × ${chance(first)})`;
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

function rerollNote(roll: RollBreakdown, what: string): string | null {
  if (roll.reroll === 'none' || roll.rerolled === 0) return null;
  const which = roll.reroll === 'ones' ? `${what} rolls of 1` : `failed ${what} rolls`;
  return `Re-roll ${which} (${chance(roll.rerolled)} of the dice): a re-rolled die passes ${chance(roll.first)} again, so P = ${rollFormula(roll.first, roll.rerolled)} = ${chance(roll.chance)}.`;
}

function passText(roll: RollBreakdown): string {
  return roll.passOn === null ? 'never passes' : `passes on ${roll.passOn}+`;
}

function termsFormula(terms: DiceTerm[]): string {
  const means = terms.map((t) => num(t.mean));
  return means.length === 1 ? means[0] : `(${means.join(' + ')})`;
}

/** "D6 averages 3.5" notes for the dice terms; nothing when every term is a plain number. */
function termsNote(terms: DiceTerm[], per: string): string | null {
  if (terms.length === 1 && terms[0].expr === num(terms[0].mean)) return null;
  const parts = terms.map((t) => (t.expr === num(t.mean) ? `${t.label} ${t.expr}` : `${t.label} ${t.expr} averages ${num(t.mean)}`));
  return `${per}: ${parts.join(' + ')}.`;
}

/** How a damage re-roll changes the average of D. */
function damageRerollNote(b: WeaponBreakdown): string | null {
  const r = b.damageReroll;
  if (r === null) return null;
  const head = `Re-roll damage below ${r.below} (Settings): `;
  if (r.rerolled === 0) return `${head}the dice of D ${b.weapon.damage} never show less than ${r.below}, so nothing is re-rolled.`;
  return `${head}a D ${b.weapon.damage} roll whose dice show less than ${r.below} (${chance(r.rerolled)} of the rolls) is rolled again and the re-roll stands, which raises its average from ${num(r.plainMean)} to ${num(r.mean)}.`;
}

/** BS / WS as shown: "BS 3+", or "BS N/A" for a Torrent weapon (it makes no hit roll). */
function skillText(b: WeaponBreakdown): string {
  const skill = b.weapon.type === 'melee' ? 'WS' : 'BS';
  return b.torrent ? `${skill} N/A` : `${skill} ${b.weapon.skill}+`;
}

/** The note on the hit roll: what it passes on, or that Torrent skips it. */
function hitNote(b: WeaponBreakdown): string {
  if (b.torrent) {
    const lost = [b.weapon.abilities.lethalHits ? 'Lethal Hits' : '', b.weapon.abilities.sustainedHits !== null ? 'Sustained Hits' : ''].filter(Boolean);
    const without = lost.length === 0 ? '' : `, so there are no critical hits and ${lost.join(' and ')} can't trigger`;
    return `Torrent: every attack hits automatically. No hit roll is made${without}.`;
  }
  const why = [skillText(b)];
  if (b.hitModifier !== 0) why.push(`${signed(b.hitModifier)} to hit`);
  return `The hit roll ${passText(b.hit)} (${why.join(', ')}); an unmodified 1 always fails.`;
}

/**
 * The note on Stealth, when it gives this weapon -1 to hit (also with Ignores Cover: the benefit
 * of cover from Stealth can't be ignored), or when Psychic / Ignores hit modifiers cancels it.
 */
function stealthNote(b: WeaponBreakdown): string | null {
  if (b.stealthIgnoredBy === 'psychic') return 'Stealth: the target has the benefit of cover, but this is a Psychic weapon, which ignores hit modifiers, so its -1 to hit is ignored.';
  if (b.stealthIgnoredBy === 'ignoresHitModifiers') return 'Stealth: the target has the benefit of cover, but this weapon ignores hit modifiers, so its -1 to hit is ignored.';
  if (!b.stealth) return null;
  const note = 'Stealth: the target always has the benefit of cover, so ranged attacks get -1 to hit (hit roll modifiers add up to at most +1 / -1).';
  return b.ignoresCoverVsStealth ? `${note} This weapon Ignores Cover, but the benefit of cover from Stealth can't be ignored.` : note;
}

/** The note on Psychic / Ignores hit modifiers, when it ignores a -1 to hit from abilities (Stealth has its own note). */
function ignoredHitNote(b: WeaponBreakdown): string | null {
  if (b.hitModifiersIgnoredBy === null) return null;
  const fromAbilities = b.ignoredHitPenalty - (b.stealthIgnoredBy === b.hitModifiersIgnoredBy ? 1 : 0);
  if (fromAbilities <= 0) return null;
  const name = b.hitModifiersIgnoredBy === 'psychic' ? 'Psychic' : 'Ignores hit modifiers';
  return `${name}: the -${fromAbilities} to hit from abilities is ignored; bonuses to the hit roll still count.`;
}

/**
 * The Feel No Pain line: `damage × (X − 1)/6 = wounds lost`, or none without it. Rolling for every
 * point of damage before excess damage is lost gives the same result as rolling one by one.
 */
function feelNoPainLine(fnp: FeelNoPainStep | null, damage: number, lost: number, what: string): CalcLine[] {
  if (fnp === null) return [];
  return [
    {
      step: 'FNP',
      formula: `${num(damage)} × ${chance(fnp.fails)}`,
      value: fixed(lost),
      notes: [`Feel No Pain ${fnp.on}+: the target rolls a D6 for every wound it would lose from ${what}; on ${fnp.on}+ that wound is not lost, so ${chance(fnp.fails)} of them are.`],
    },
  ];
}

function weaponTitle(b: WeaponBreakdown, index: number): string {
  const name = b.weapon.name || `Weapon ${index + 1}`;
  return `${index + 1}. ${b.weapon.models}× ${name}`;
}

function weaponStatLine(b: WeaponBreakdown): string {
  const w = b.weapon;
  return `A ${w.attacks} · ${skillText(b)} · S ${w.strength} · AP ${w.ap} · D ${w.damage}`;
}

export function defenderLine(defender: DefenderProfile): string {
  const parts = [`${defender.models} model${defender.models === 1 ? '' : 's'}`, `T ${defender.toughness}`, `Sv ${defender.save}+`];
  if (defender.invuln !== null) parts.push(`${defender.invuln}++ invulnerable`);
  parts.push(`${defender.wounds} W each`);
  if (defender.feelNoPain !== null) parts.push(`Feel No Pain ${defender.feelNoPain}+`);
  if (defender.stealth) parts.push('Stealth');
  if (defender.keywords.length > 0) parts.push(defender.keywords.map((k) => KEYWORD_NAMES[k]).join(', '));
  return parts.join(' · ');
}

/** `afterOthers`: weapons or mortal wounds resolved before this weapon (the defender may be weakened). */
export function weaponCalc(b: WeaponBreakdown, index: number, defender: DefenderProfile, afterOthers = index > 0): WeaponCalc {
  const w = b.weapon;
  const lines: CalcLine[] = [];
  const notes = (...items: (string | null)[]) => items.filter((n): n is string => n !== null);

  // Attacks
  lines.push({
    step: 'Attacks',
    formula: `${w.models} model${w.models === 1 ? '' : 's'} × ${termsFormula(b.attackTerms)}`,
    value: fixed(b.attacks),
    notes: notes(termsNote(b.attackTerms, 'Attacks per model')),
  });

  // Hits
  const hitFormula = `${num(b.attacks)} × ${rollFormula(b.hit.first, b.hit.rerolled)}`;
  const critHitFormula = rollFormula(b.hit.criticalFirst, b.hit.rerolled);
  lines.push({
    step: 'Hits',
    formula: b.sustained === null || b.torrent ? hitFormula : `${hitFormula} + ${num(b.attacks)} × ${critHitFormula} × ${num(b.sustained.mean)}`,
    value: fixed(b.hits),
    notes: notes(
      hitNote(b),
      stealthNote(b),
      ignoredHitNote(b),
      rerollNote(b.hit, 'hit'),
      b.sustained === null || b.torrent
        ? null
        : `${b.sustained.label}: critical hits (unmodified ${b.hit.criticalOn}+) are ${num(b.attacks)} × ${critHitFormula} = ${num(b.criticalHits)}, each scoring ${b.sustained.expr}${b.sustained.expr === num(b.sustained.mean) ? '' : ` (avg ${num(b.sustained.mean)})`} extra hits = ${num(b.extraHits)}.`,
    ),
  });

  // Wounds
  const woundWhy = [`S ${w.strength} vs T ${defender.toughness} needs ${b.strengthVsToughness}+`];
  if (b.woundModifier !== 0) woundWhy.push(`${signed(b.woundModifier)} to wound`);
  if (b.wound.criticalOn < 6) woundWhy.push(`a critical wound on an unmodified ${b.wound.criticalOn}+ always wounds`);
  const woundFormula = rollFormula(b.wound.first, b.wound.rerolled);
  lines.push({
    step: 'Wounds',
    formula: b.lethal > 0 ? `(${num(b.hits)} − ${num(b.lethal)}) × ${woundFormula} + ${num(b.lethal)}` : `${num(b.hits)} × ${woundFormula}`,
    value: fixed(b.wounds),
    notes: notes(
      b.lethal > 0 ? `Lethal Hits: the ${num(b.lethal)} critical hits (unmodified ${b.hit.criticalOn}+) wound automatically; the other ${num(b.woundRolls)} hits roll to wound.` : null,
      `The wound roll ${passText(b.wound)} (${woundWhy.join('; ')}); an unmodified 1 always fails.`,
      rerollNote(b.wound, 'wound'),
    ),
  });

  // Unsaved
  const armour = defender.save > 6 ? `Sv ${defender.save}+, which can't be rolled on a D6` : `Sv ${defender.save}+ with AP ${w.ap} is ${b.armourOn > 6 ? `${b.armourOn}+, which can't pass` : `${b.armourOn}+`}`;
  const saveWhy =
    b.save === null
      ? `No save can pass (${armour}${defender.invuln === null ? '' : `, ${defender.invuln}++ invulnerable can't pass either`}), so every wound goes through.`
      : b.save.invulnerable
        ? `Saved with the ${b.save.on}++ invulnerable save (better than ${armour}); it fails ${chance(b.failSave)}.`
        : `Saved on ${b.save.on}+ (${armour}); it fails ${chance(b.failSave)} (an unmodified 1 always fails).`;
  lines.push({
    step: 'Unsaved',
    formula: b.devastating > 0 ? `(${num(b.wounds)} − ${num(b.devastating)}) × ${chance(b.failSave)} + ${num(b.devastating)}` : `${num(b.wounds)} × ${chance(b.failSave)}`,
    value: fixed(b.unsaved),
    notes: notes(
      b.devastating > 0
        ? `Devastating Wounds: critical wounds (unmodified ${b.wound.criticalOn}+) skip the save: ${num(b.woundRolls)} wound rolls × ${rollFormula(b.wound.criticalFirst, b.wound.rerolled)} = ${num(b.devastating)}.`
        : null,
      saveWhy,
    ),
  });

  // Damage
  lines.push({
    step: 'Damage',
    formula: `${num(b.unsaved)} × ${termsFormula(b.damageTerms)}`,
    value: fixed(b.damage),
    notes: notes(damageRerollNote(b), termsNote(b.damageTerms, 'Damage per unsaved wound')),
  });
  lines.push(...feelNoPainLine(b.feelNoPain, b.damage, b.lost, 'this damage'));

  lines.push({
    step: 'Applied',
    formula: `${num(b.lost)} − ${num(Math.max(0, b.lost - b.applied))} lost`,
    value: fixed(b.applied),
    notes: [
      `Damage beyond a model's remaining wounds (${defender.wounds} W each) is lost, as is damage after the whole unit is destroyed. Worked out exactly over every possible roll${afterOthers ? ', starting from what was resolved before it left behind (a partly wounded model carries over)' : ''}.`,
    ],
  });
  lines.push({
    step: 'Destroyed',
    formula: 'exact',
    value: fixed(b.destroyed),
    notes: ['Models destroyed on average, over every possible roll. Not simply damage ÷ wounds, because excess damage is lost.'],
  });

  return { title: weaponTitle(b, index), statLine: weaponStatLine(b), lines };
}

/**
 * A mortal wound source worked out, in the same shape as a weapon:
 * `11 D6 × 3/6 = 5.5 successes`, `5.5 × 1 = 5.5 mortal wounds`, then applied and destroyed.
 */
export function mortalCalc(m: MortalBreakdown, defender: DefenderProfile, isFirst: boolean): WeaponCalc {
  const perSuccessIsDice = m.perSuccessExpr !== num(m.perSuccessMean);
  const lines: CalcLine[] = [
    {
      step: 'Successes',
      formula: `${m.dice} D6 × ${chance(m.chance)}`,
      value: fixed(m.successes),
      notes: [`One D6 per model (an attached leader adds one); each roll of ${m.on}+ succeeds.`],
    },
    {
      step: 'Mortal',
      formula: `${num(m.successes)} × ${num(m.perSuccessMean)}`,
      value: fixed(m.mortalWounds),
      notes: [
        `Each success inflicts ${m.perSuccessExpr}${perSuccessIsDice ? ` (avg ${num(m.perSuccessMean)})` : ''} mortal wound${m.perSuccessExpr === '1' ? '' : 's'}. Mortal wounds skip the hit, wound and save rolls (armour and invulnerable), and each one removes 1 wound.`,
      ],
    },
    ...feelNoPainLine(m.feelNoPain, m.mortalWounds, m.lost, 'these mortal wounds'),
    {
      step: 'Applied',
      formula: `${num(m.lost)} − ${num(Math.max(0, m.lost - m.applied))} lost`,
      value: fixed(m.applied),
      notes: [
        `Only damage after the whole unit is destroyed is lost. Worked out exactly over every possible roll${isFirst ? '' : ', after the mortal wounds before'}; they resolve before every weapon.`,
      ],
    },
    {
      step: 'Destroyed',
      formula: 'exact',
      value: fixed(m.destroyed),
      notes: [`Models destroyed on average (${defender.wounds} W each), over every possible roll.`],
    },
  ];
  return { title: `${m.source.name} (mortal wounds)`, statLine: `${m.dice} D6, each ${m.on}+: ${m.perSuccessExpr} MW`, lines };
}

/** Every block of the calculation in order: the mortal wound sources, then the weapons. */
function allCalcs(calc: Breakdown, defender: DefenderProfile): WeaponCalc[] {
  return [...calc.mortals.map((m, i) => mortalCalc(m, defender, i === 0)), ...calc.weapons.map((b, i) => weaponCalc(b, i, defender, i > 0 || calc.mortals.length > 0))];
}

/** The whole calculation as plain text, for copying. */
export function calculationText(calc: Breakdown, defender: DefenderProfile): string {
  const out = [`Against ${defenderLine(defender)}`, ''];
  allCalcs(calc, defender).forEach((wc) => {
    out.push(`${wc.title} (${wc.statLine})`);
    for (const line of wc.lines) {
      out.push(`  ${line.step.padEnd(10)}${line.formula} = ${line.value}`);
      for (const note of line.notes) out.push(`  ${''.padEnd(10)}${note}`);
    }
    out.push('');
  });
  out.push(`Total: ${fixed(calc.appliedTotal)} damage applied, ${fixed(calc.destroyedTotal)} models destroyed (exact).`);
  return out.join('\n');
}

/** The "Show the calculation" content: one block per weapon, then the exact totals. */
export function renderCalculation(calc: Breakdown, defender: DefenderProfile): HTMLElement {
  const blocks = allCalcs(calc, defender).map((wc) => {
    const rows = wc.lines.flatMap((line) => [
      h('span', { class: 'calc-step' }, line.step),
      h('span', { class: 'calc-formula' }, line.formula),
      h('span', { class: 'calc-value num' }, `= ${line.value}`),
      ...line.notes.map((note) => h('span', { class: 'calc-note' }, note)),
    ]);
    return h(
      'div',
      { class: 'calc-weapon' },
      h('p', { class: 'calc-title' }, h('strong', {}, wc.title), ' ', h('span', { class: 'calc-stats' }, wc.statLine)),
      h('div', { class: 'calc-grid' }, ...rows),
    );
  });

  const copy = h('button', { type: 'button', class: 'button secondary calc-copy' }, 'Copy as text');
  copy.addEventListener('click', () => {
    void navigator.clipboard.writeText(calculationText(calc, defender)).then(
      () => (copy.textContent = 'Copied'),
      () => (copy.textContent = 'Copy failed'),
    );
    window.setTimeout(() => (copy.textContent = 'Copy as text'), 1500);
  });

  return h(
    'div',
    { class: 'calc' },
    h(
      'p',
      { class: 'calc-intro' },
      `Against ${defenderLine(defender)}. These are the exact averages, worked out step by step; the simulated table above differs from them by a little random noise.`,
    ),
    ...blocks,
    h(
      'p',
      { class: 'calc-total' },
      h('strong', {}, 'Total'),
      ` ${fixed(calc.appliedTotal)} damage applied, ${fixed(calc.destroyedTotal)} models destroyed.`,
    ),
    copy,
  );
}
