import './style.css';
import { optimiseOrder, type OptimiseResult } from './engine/optimise';
import { simulate } from './engine/simulate';
import { armyOf, carriedWeapons, defenseContext, defenderOf, leaderChoices, newLoadout, reconcileAttacker, reconcileDefender, reorderCarried, resolveLoadout, scaleLoadout, selectedDetachments, startingModels, unitsOfArmy } from './state/loadout';
import { bannerCss, loadBanners, pruneBanners, saveBanners } from './state/banners';
import { keywordNames, keywordRefs } from './state/keywords';
import { loadState, saveState } from './state/storage';
import { abilitiesFor, activeFor, allAbilities, defensiveAbilitiesFor, grantedCoreAbilities, mortalWoundSources, pruneToggles, type AbilityContext, type SourcedAbility } from './state/unitAbilities';
import { MAX_DAMAGE_REROLL_BELOW, type MortalWoundSource, type StoredWeapon, type Unit, type WeaponProfile } from './types';
import { renderAbilitiesLine } from './ui/abilitiesLine';
import { ArmiesPanel } from './ui/armiesPanel';
import { renderAttackerModels } from './ui/attackerModels';
import { renderAttackConditions } from './ui/conditionsForm';
import { renderDefenderPanel } from './ui/defenderPanel';
import { field, h, numberValue, select, setFieldError } from './ui/dom';
import { Drawer } from './ui/drawer';
import { KeywordsPanel } from './ui/keywordsPanel';
import { LoadoutRows } from './ui/loadoutRows';
import { createResultsView } from './ui/results';
import { openExportModal, openImportModal } from './ui/shareModal';
import { UnitPicker } from './ui/unitPicker';
import { UnitsPanel } from './ui/unitsPanel';
import { hasErrors, validateAbilities, validateAttackerModels, validateDefender, validateIterations, validateLoadoutRow } from './ui/validation';

const OPTIMISE_DEBOUNCE_MS = 200;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** All app state. Objects and arrays are mutated in place: the views hold references to them. */
const state = loadState();
/** Banner images by unit id: stored apart from `state`; only links are exported. */
const banners = loadBanners();
const form = $<HTMLFormElement>('calculator');
const optimiseButton = $<HTMLButtonElement>('optimise');
const optimiseBadge = $<HTMLSpanElement>('optimise-badge');
const optimiseStatus = $<HTMLParagraphElement>('optimise-status');
const simulateButton = $<HTMLButtonElement>('simulate');
const runStatus = $<HTMLParagraphElement>('run-status');
const results = createResultsView($('results'));

let hasResults = false;
let optimiseTimer: number | undefined;
let lastOptimise: OptimiseResult | null = null;
let reorderNote = '';
let reordering = false;

const findUnit = (id: string | null): Unit | undefined => state.units.find((u) => u.id === id);
const attackingUnit = () => findUnit(state.attacker.unitId);
const defendingUnit = () => findUnit(state.defender.unitId);
const leadingUnit = () => findUnit(state.attacker.leaderId);
const findArmy = (id: string | null) => state.armies.find((a) => a.id === id);
/** Names keyword references: the list is mutated in place, so this always reads the current names. */
const names = keywordNames(state.keywords);
const keywordIds = () => state.keywords.map((k) => k.id);

/** Every unit, leader, army and ticked detachment ability that can apply to the attack (empty without an attacker). */
function attackAbilities(): SourcedAbility[] {
  const unit = attackingUnit();
  if (!unit) return [];
  const army = findArmy(armyOf(unit, state.armies));
  return abilitiesFor(unit, leadingUnit(), army, selectedDetachments(army, state.attacker.detachmentIds));
}

/** The toggles and the target (its built-in and custom keywords), which decide whether an ability is active. */
function abilityContext(): AbilityContext {
  const defender = defendingUnit();
  return { conditions: state.conditions, toggles: state.toggles, keywords: defender ? keywordRefs(defender) : null };
}

/** The abilities active for `weapon`'s attacks. */
const activeAbilitiesFor = (weapon: StoredWeapon) => activeFor(attackAbilities(), weapon.type, abilityContext());

/** The defending unit's abilities, army rules and ticked detachment rules with a defensive effect (empty without a defender). */
function defenseAbilities(): SourcedAbility[] {
  const unit = defendingUnit();
  if (!unit) return [];
  const army = findArmy(armyOf(unit, state.armies));
  return defensiveAbilitiesFor(unit, army, selectedDetachments(army, state.defender.detachmentIds));
}

/** The context for the defender's abilities: their "target" is the attacking unit (no keywords without one). */
function defenseAbilityContext(): AbilityContext {
  const unit = attackingUnit();
  return unit ? defenseContext(abilityContext(), unit) : { ...abilityContext(), keywords: null };
}

/** The core abilities (Stealth, Feel No Pain) the defender's active rules grant it, with the rules they come from. */
const grantedToDefender = () => grantedCoreAbilities(defenseAbilities(), defenseAbilityContext());

/** Engine input for the defender: `unit` with its number of models and the core abilities its rules grant. */
const effectiveDefender = (unit: Unit) => defenderOf(unit, state.defender.models, grantedToDefender());

/** The carried weapons of the attacking unit, in firing order (empty without a unit). */
function carried() {
  const unit = attackingUnit();
  return unit ? carriedWeapons(unit, state.attacker.rows) : [];
}

/** Engine input for the attacker: its carried weapons (empty without a unit). */
function attackerWeapons(): WeaponProfile[] {
  const unit = attackingUnit();
  if (!unit) return [];
  const ctx = abilityContext();
  return resolveLoadout(unit, state.attacker.rows, state.conditions, {
    abilities: attackAbilities().map((a) => a.ability),
    toggles: ctx.toggles,
    keywords: ctx.keywords,
    damageRerolls: state.damageRerolls,
    defense: defenseOf(),
  });
}

/** The defender's abilities and Toughness for resolveLoadout, or undefined without a defender. */
function defenseOf() {
  const unit = defendingUnit();
  return unit ? { abilities: defenseAbilities().map((a) => a.ability), toughness: unit.toughness } : undefined;
}

/**
 * Engine input for the mortal wounds the attacker's active abilities inflict before the attacks:
 * one D6 per model of the unit, plus one for an attached leader.
 */
function attackerMortals(): MortalWoundSource[] {
  if (!attackingUnit()) return [];
  const dice = state.attacker.models + (state.attacker.leaderId !== null ? 1 : 0);
  return mortalWoundSources(attackAbilities().map((a) => a.ability), abilityContext(), dice);
}

/**
 * Where to fix the first invalid ability of the attack (only from a bad save or import): "the
 * abilities of X under ☰ → Units", "the army rules of X under ☰ → Armies" or "the rules of the
 * detachment X under ☰ → Armies".
 */
function invalidAbility(): string | undefined {
  const bySource = new Map<string, SourcedAbility[]>();
  for (const a of [...attackAbilities(), ...defenseAbilities()]) {
    const key = `${a.origin}:${a.from}`;
    bySource.set(key, [...(bySource.get(key) ?? []), a]);
  }
  for (const list of bySource.values()) {
    if (validateAbilities(list.map((a) => a.ability), keywordIds()) === undefined) continue;
    const { origin, from } = list[0];
    if (origin === 'army' || origin === 'defenderArmy') return `the army rules of ${from} under ☰ → Armies`;
    if (origin === 'detachment' || origin === 'defenderDetachment') return `the rules of the detachment ${from} under ☰ → Armies`;
    return `the abilities of ${from} under ☰ → Units`;
  }
  return undefined;
}

const carriedValid = () => carried().every(({ row, weapon }) => !hasErrors(validateLoadoutRow(row.count, weapon)));

function defenderValid(): boolean {
  const unit = defendingUnit();
  return unit !== undefined && !hasErrors(validateDefender(effectiveDefender(unit)));
}

/** Why Simulate is disabled, or '' when it isn't. */
function blockedReason(): string {
  const unit = attackingUnit();
  if (state.units.length === 0) return 'Create units under ☰ → Units to simulate.';
  if (!unit) return 'Pick an attacking unit to simulate.';
  if (unit.weapons.length === 0) return 'Give the attacking unit weapons under ☰ → Units to simulate.';
  if (carried().length === 0) return 'Tick the weapons the attacking unit carries to simulate.';
  if (!carriedValid()) return 'Fix the highlighted weapons to simulate.';
  if (validateAttackerModels(state.attacker.models) !== undefined) return 'Fix the attacker’s Models to simulate.';
  const badAbilities = invalidAbility();
  if (badAbilities !== undefined) return `Fix ${badAbilities} to simulate.`;
  if (!defendingUnit()) return 'Pick a defending unit to simulate.';
  if (!defenderValid()) return 'Fix the defender to simulate.';
  if (validateIterations(state.iterations) !== undefined) return 'Set a valid number of iterations under ☰ → Settings to simulate.';
  return '';
}

/** Anything that feeds the simulation changed: save, refresh the views and re-run the optimiser. */
function onInputsChanged(): void {
  saveState(state);
  // The Blast / Cleave extra attacks on the A chips depend on the defender's model count,
  // the Anti markers on its keywords, Rapid Fire, Melta and Lance on the attack conditions,
  // unit abilities on the conditions, ability toggles, target and ticked weapons.
  loadoutRows.refreshStats();
  // Stealth and Feel No Pain from the defender's rules follow ticked detachments, toggles and the attacker.
  defenderPanel.render();
  renderBanners();
  const carriedTypes = carried().map(({ weapon }) => weapon.type);
  abilitiesLine.update(attackAbilities(), carriedTypes, abilityContext());
  // "S > T" compares the Strength after the attacker's abilities.
  const defender = defendingUnit();
  defenseLine.update(
    defenseAbilities(),
    carriedTypes,
    defenseAbilityContext(),
    defender ? { toughness: defender.toughness, weapons: attackerWeapons().map((w) => ({ type: w.type, strength: w.strength })) } : undefined,
  );
  if (!reordering) reorderNote = '';
  const reason = blockedReason();
  simulateButton.disabled = reason !== '';
  runStatus.textContent = reason;
  if (hasResults) results.markStale(true);
  scheduleOptimise();
}

/**
 * The Armies or Units tab changed armies or units: follow them on the main page (a deleted unit
 * is unpicked, weapons sync, deleted detachments are unticked).
 */
function onUnitsChanged(): void {
  reconcileAttacker(state.attacker, state.armies, state.units);
  reconcileDefender(state.defender, state.armies, state.units);
  // Forget the toggles of abilities that were deleted, and the banners of deleted units.
  pruneToggles(state.toggles, allAbilities(state.armies, state.units));
  if (pruneBanners(banners, state.units.map((u) => u.id))) saveBanners(banners);
  attackerPicker.render();
  attackerModels.render();
  defenderPicker.render();
  loadoutRows.render();
  defenderPanel.render();
  onInputsChanged();
}

// ---------- Optimiser ----------

function scheduleOptimise(): void {
  window.clearTimeout(optimiseTimer);
  lastOptimise = null;
  setOptimiseState('pending');
  optimiseTimer = window.setTimeout(runOptimise, OPTIMISE_DEBOUNCE_MS);
}

function runOptimise(): void {
  if (carried().length < 2) return setOptimiseState('single');
  if (blockedReason() !== '') return setOptimiseState('invalid');
  // Resolved index i is carried row i.
  // Mortal wounds always come first and aren't reordered.
  lastOptimise = optimiseOrder(attackerWeapons(), effectiveDefender(defendingUnit()!), undefined, attackerMortals());
  setOptimiseState('ready');
}

type OptimiseState = 'pending' | 'single' | 'invalid' | 'ready';

/** Update the Optimise order button, its badge and its status line under the rows. */
function setOptimiseState(kind: OptimiseState): void {
  const result = lastOptimise;
  const beneficial = kind === 'ready' && result !== null && result.beneficial;
  optimiseButton.classList.toggle('is-recommended', beneficial);
  optimiseButton.disabled = kind !== 'ready';
  optimiseBadge.hidden = !beneficial;

  if (kind === 'single') {
    optimiseStatus.textContent = carried().length === 0 ? '' : 'Tick a second weapon to compare orders.';
    optimiseButton.title = '';
  } else if (kind === 'invalid') {
    optimiseStatus.textContent = '';
    optimiseButton.title = '';
  } else if (kind === 'pending' || !result) {
    optimiseButton.title = '';
  } else if (result.beneficial) {
    const gain = `+${result.gain.toFixed(2)}`;
    const weapons = attackerWeapons();
    const order = result.bestOrder.map((i) => weaponLabel(weapons, i)).join(' → ');
    const range = `${result.current.expectedModelsDestroyed.toFixed(2)} → ${result.best.expectedModelsDestroyed.toFixed(2)}`;
    optimiseBadge.textContent = `${gain} models`;
    optimiseStatus.textContent = `Better order found: ${gain} models destroyed on average (${range}).`;
    optimiseButton.title = `${order}${result.method === 'greedy' ? ' (greedy search)' : ''}`;
  } else {
    const verdict = result.method === 'greedy' ? 'No better order found (greedy search).' : 'Current order is already the best.';
    optimiseStatus.textContent = reorderNote ? `${reorderNote} ${verdict}` : verdict;
    reorderNote = '';
    optimiseButton.title = 'Reordering would not destroy more models on average.';
  }
}

function weaponLabel(weapons: WeaponProfile[], index: number): string {
  const weapon = weapons[index];
  return weapon ? `${weapon.models}× ${weapon.name}` : `Weapon ${index + 1}`;
}

function applyBestOrder(): void {
  if (!lastOptimise) return;
  const { bestOrder, beneficial, gain } = lastOptimise;
  const changed = bestOrder.some((v, i) => v !== i);
  reorderNote = beneficial ? `Reordered: +${gain.toFixed(2)} models destroyed on average.` : '';
  if (!changed) return;
  const rows = state.attacker.rows;
  rows.splice(0, rows.length, ...reorderCarried(rows, bestOrder));
  reordering = true;
  loadoutRows.render();
  onInputsChanged();
  reordering = false;
}

optimiseButton.addEventListener('click', applyBestOrder);

// ---------- Simulation ----------

function runSimulation(): void {
  if (blockedReason() !== '') return;
  simulateButton.disabled = true;
  runStatus.textContent = 'Simulating…';
  // Let the status paint before the (synchronous) simulation blocks the thread.
  window.setTimeout(() => {
    const weapons = attackerWeapons();
    const mortals = attackerMortals();
    const defender = effectiveDefender(defendingUnit()!);
    const started = performance.now();
    const result = simulate(weapons, defender, state.iterations, undefined, mortals);
    const ms = Math.round(performance.now() - started);
    results.show(result, weapons, defender, mortals);
    hasResults = true;
    simulateButton.disabled = false;
    runStatus.textContent = `${state.iterations.toLocaleString()} runs in ${ms.toLocaleString()} ms.`;
  }, 20);
}

// ---------- Attacker ----------

// The unit's size, at the end of the picker row. Picking a unit resets it to the unit's starting
// size (startingModels); changing it rescales the default-wargear rows of the loadout.
const attackerModels = renderAttackerModels(state.attacker, onAttackerModelsChanged);

/** The attacker's Models changed: default-wargear rows follow it (only while the value is valid). */
function onAttackerModelsChanged(): void {
  const unit = attackingUnit();
  if (unit && !validateAttackerModels(state.attacker.models)) {
    scaleLoadout(state.attacker.rows, unit, state.attacker.models);
    // Rebuilds only the rows, so the Models input keeps its focus.
    loadoutRows.render();
  }
  onInputsChanged();
}

const attackerPicker = new UnitPicker({
  idPrefix: 'attacker',
  armies: state.armies,
  units: state.units,
  selection: () => state.attacker,
  onArmyChange: (armyId) => {
    state.attacker.armyId = armyId;
    // Detachments belong to an army: another army starts without any ticked.
    state.attacker.detachmentIds = [];
    // The picked unit stays only when it belongs to the new army.
    if (!unitsOfArmy(state.units, state.armies, armyId).some((u) => u.id === state.attacker.unitId)) pickAttacker(null);
    attackerPicker.render();
    onInputsChanged();
  },
  onUnitChange: (unitId) => {
    pickAttacker(unitId);
    attackerPicker.render();
    onInputsChanged();
  },
  detachments: {
    army: () => findArmy(state.attacker.armyId),
    selected: () => state.attacker.detachmentIds,
    onChange: (ids) => {
      state.attacker.detachmentIds = ids;
      onInputsChanged();
    },
  },
  leader: {
    choices: () => {
      const unit = attackingUnit();
      return unit ? leaderChoices(unit, state.armies, state.units) : [];
    },
    selected: () => state.attacker.leaderId,
    onChange: (leaderId) => {
      state.attacker.leaderId = leaderId;
      attackerModels.render();
      loadoutRows.refreshStats();
      onInputsChanged();
    },
  },
  extra: [attackerModels.field, attackerModels.hint],
});
// The picked units' banner images, faintly behind each panel's heading and Army / Unit pickers
// (not the conditions, weapons or defender stats).
const attackerBanner = h('div', { class: 'unit-banner', 'aria-hidden': 'true', hidden: true });
const defenderBanner = h('div', { class: 'unit-banner', 'aria-hidden': 'true', hidden: true });
$('attacker-head').prepend(attackerBanner);
$('defender-head').prepend(defenderBanner);
$('attacker-picker').append(attackerPicker.element);

function renderBanner(element: HTMLElement, unitId: string | null): void {
  const image = bannerCss(unitId ? banners[unitId] : undefined);
  if (element.style.backgroundImage !== image) element.style.backgroundImage = image;
  element.hidden = image === '';
}

function renderBanners(): void {
  renderBanner(attackerBanner, state.attacker.unitId);
  renderBanner(defenderBanner, state.defender.unitId);
}

/**
 * Pick the attacking unit, without a leader: Models starts at the unit's starting size
 * (startingModels) and its weapons start unticked, weaponCount each.
 */
function pickAttacker(unitId: string | null): void {
  const unit = findUnit(unitId);
  state.attacker.unitId = unit?.id ?? null;
  state.attacker.leaderId = null;
  if (unit) state.attacker.models = startingModels(unit);
  state.attacker.rows = unit ? newLoadout(unit, state.attacker.models) : [];
  attackerModels.render();
  loadoutRows.render();
}

// Situational: saved with the page state, but not part of a unit. Every ability of the attack
// gets its own toggle in the Abilities line under the conditions.
renderAttackConditions($('attack-conditions'), { conditions: state.conditions, onChange: onInputsChanged });
const abilitiesLine = renderAbilitiesLine($('attack-conditions'), { toggles: state.toggles, onToggle: onInputsChanged, names });

const loadoutRows = new LoadoutRows($('loadout'), state.attacker, {
  onChange: onInputsChanged,
  unit: attackingUnit,
  defender: () => {
    // Stealth from a rule shows on the BS chips too.
    const unit = defendingUnit();
    return unit ? effectiveDefender(unit) : undefined;
  },
  conditions: () => state.conditions,
  abilities: activeAbilitiesFor,
  damageRerolls: () => state.damageRerolls,
  defense: (weapon) => {
    const unit = defendingUnit();
    return unit ? { applied: activeFor(defenseAbilities(), weapon.type, defenseAbilityContext()), toughness: unit.toughness } : undefined;
  },
});

// ---------- Defender ----------

const defenderPicker = new UnitPicker({
  idPrefix: 'defender',
  armies: state.armies,
  units: state.units,
  selection: () => state.defender,
  onArmyChange: (armyId) => {
    state.defender.armyId = armyId;
    state.defender.detachmentIds = [];
    if (!unitsOfArmy(state.units, state.armies, armyId).some((u) => u.id === state.defender.unitId)) state.defender.unitId = null;
    defenderPicker.render();
    defenderPanel.render();
    onInputsChanged();
  },
  onUnitChange: (unitId) => {
    // The number of models starts at the picked unit's starting size (1 for a Vehicle, Monster or Character).
    const unit = findUnit(unitId);
    state.defender.unitId = unit?.id ?? null;
    if (unit) state.defender.models = startingModels(unit);
    defenderPicker.render();
    defenderPanel.render();
    onInputsChanged();
  },
  detachments: {
    army: () => findArmy(state.defender.armyId),
    selected: () => state.defender.detachmentIds,
    onChange: (ids) => {
      state.defender.detachmentIds = ids;
      onInputsChanged();
    },
  },
});
$('defender-picker').append(defenderPicker.element);

const defenderPanel = renderDefenderPanel($('defender'), state.defender, defendingUnit, onInputsChanged, state.keywords, grantedToDefender);
// The defender's defensive abilities, under its stats; their toggles share the page's toggle list.
const defenseLine = renderAbilitiesLine($('defender'), { toggles: state.toggles, onToggle: onInputsChanged, side: 'defense', names });

// ---------- Configuration drawer ----------

const armiesPanel = new ArmiesPanel({
  armies: state.armies,
  units: state.units,
  keywords: state.keywords,
  onChange: () => {
    // The Units tab's army filter and groups and the unit editor's Army list follow.
    unitsPanel.render();
    onUnitsChanged();
  },
});

const unitsPanel = new UnitsPanel({
  armies: state.armies,
  units: state.units,
  keywords: state.keywords,
  onChange: onUnitsChanged,
  banners,
  onBannersChange: () => {
    const saved = saveBanners(banners);
    renderBanners();
    return saved;
  },
});

const keywordsPanel = new KeywordsPanel({
  keywords: state.keywords,
  armies: state.armies,
  units: state.units,
  // Renames show everywhere (units and rules refer to keywords by id); a deleted keyword is
  // gone from its units, so the main page's abilities and keyword line follow.
  onChange: () => {
    unitsPanel.keywordsChanged();
    armiesPanel.render();
    onUnitsChanged();
  },
});

function settingsPanel(): HTMLElement {
  const iterations = h('input', { id: 'iterations', type: 'number', inputmode: 'numeric', min: 100, max: 1_000_000, step: 1000, value: state.iterations });
  const sync = () => setFieldError(iterations, validateIterations(state.iterations));
  iterations.addEventListener('input', () => {
    state.iterations = numberValue(iterations);
    sync();
    onInputsChanged();
  });
  sync();

  // Re-roll damage: a D3 / D6 damage roll below its threshold is re-rolled once.
  const rerollSelect = (key: 'd3' | 'd6') => {
    const options = [];
    for (let below = 2; below <= MAX_DAMAGE_REROLL_BELOW[key]; below++) options.push({ value: below, label: `below ${below}` });
    const el = select({ id: `damage-reroll-${key}` }, options, state.damageRerolls[key]);
    el.addEventListener('input', () => {
      state.damageRerolls[key] = numberValue(el);
      // The re-roll levers on the rows show the threshold.
      onInputsChanged();
    });
    return el;
  };

  const importButton = h('button', { type: 'button', class: 'button secondary' }, 'Import…');
  const exportButton = h('button', { type: 'button', class: 'button secondary' }, 'Export…');
  exportButton.addEventListener('click', () => openExportModal({ armies: state.armies, units: state.units, keywords: state.keywords, banners }));
  importButton.addEventListener('click', () =>
    openImportModal({
      state: { armies: state.armies, units: state.units, keywords: state.keywords, banners },
      // Units, armies and keywords may have been added or replaced: the tabs and the main page follow.
      onImported: () => {
        saveBanners(banners);
        armiesPanel.render();
        unitsPanel.keywordsChanged();
        keywordsPanel.render();
        onUnitsChanged();
      },
    }),
  );

  return h(
    'div',
    { class: 'settings-panel' },
    h(
      'section',
      { class: 'settings-section' },
      h('h3', {}, 'Simulation'),
      field('Iterations', iterations, 'field--iterations'),
      h('p', { class: 'panel-hint' }, 'Simulated runs per press of Simulate, from 100 to 1,000,000. More runs give smoother results but take longer.'),
    ),
    h(
      'section',
      { class: 'settings-section' },
      h('h3', {}, 'Damage re-rolls'),
      h('div', { class: 'settings-row' }, field('Re-roll D3 damage', rerollSelect('d3')), field('Re-roll D6 damage', rerollSelect('d6'))),
      h(
        'p',
        { class: 'panel-hint' },
        'For abilities with the “Re-roll damage” effect. A damage roll whose dice show less than the threshold is rolled again once, and the re-roll stands. Only the dice count, not the +X: with “below 4”, D6, D6+1 and D6+2 all re-roll a 1, 2 or 3. Melta is added afterwards. Fixed damage is never re-rolled.',
      ),
    ),
    h(
      'section',
      { class: 'settings-section' },
      h('h3', {}, 'Import and export'),
      h('p', { class: 'panel-hint' }, 'Share units, with their weapons, army and keywords, with another browser or device as a JSON file.'),
      h('div', { class: 'panel-actions-group' }, importButton, exportButton),
    ),
  );
}

const drawer = new Drawer([
  { tab: 'armies', label: 'Armies', content: armiesPanel.element, onShow: () => armiesPanel.render() },
  { tab: 'units', label: 'Units', content: unitsPanel.element, onShow: () => unitsPanel.render() },
  { tab: 'keywords', label: 'Keywords', content: keywordsPanel.element, onShow: () => keywordsPanel.render() },
  { tab: 'settings', label: 'Settings', content: settingsPanel() },
]);

$('open-config').addEventListener('click', () => drawer.open());

form.addEventListener('submit', (event) => {
  event.preventDefault();
  runSimulation();
});

onInputsChanged();
