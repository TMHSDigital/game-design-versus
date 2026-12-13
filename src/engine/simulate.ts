import type { Knowledge } from './data';
import { isBinary, type Archetype } from './ontology';
import { claritySummary, foldSession, SYSTEMS_CHECKLIST, topArchetypes, type Choice, type SessionEvent, type SessionState, type Question } from './session';
import { nextQuestions } from './selection';
import { ENGINE } from './config';
import { hashSeed, mulberry32 } from './prng';

export type Persona = {
  id: string;
  label: string;
  archetype: string;
  /** Facts an agent would record from the pitch via versus_set before asking anything. */
  pitchAxes: string[];
  overrides?: Archetype['profile'];
};

export const PERSONAS: Persona[] = [
  { id: 'physics_brawler', label: 'Physics brawler like Half Sword', archetype: 'physics_brawler', pitchAxes: ['frame.platform', 'frame.players', 'genre.family'], overrides: { 'frame.platform': ['pc'], 'frame.players': 'local_versus', 'frame.team': 'small', 'frame.timeline': 'years' } },
  { id: 'business_sim', label: 'Business sim like Big Ambitions', archetype: 'business_tycoon', pitchAxes: ['frame.platform', 'frame.players', 'genre.family'], overrides: { 'frame.platform': ['pc'], 'frame.team': 'small', 'frame.timeline': 'years' } },
  { id: 'civ_4x', label: '4X like Civilization VI', archetype: 'x4', pitchAxes: ['frame.platform', 'frame.players', 'genre.family'], overrides: { 'frame.platform': ['pc', 'console'], 'frame.team': 'medium', 'frame.timeline': 'long' } },
  { id: 'cozy_farming', label: 'Cozy farming life sim', archetype: 'cozy_farming', pitchAxes: ['frame.platform', 'frame.players', 'genre.family'], overrides: { 'frame.platform': ['pc', 'handheld'], 'frame.team': 'solo', 'frame.timeline': 'years' } },
  { id: 'extraction', label: 'Extraction shooter', archetype: 'extraction_shooter', pitchAxes: ['frame.platform', 'frame.players', 'genre.family'], overrides: { 'frame.platform': ['pc'], 'frame.team': 'medium', 'frame.timeline': 'long' } },
  { id: 'deckbuilder', label: 'Roguelike deckbuilder', archetype: 'roguelike_deckbuilder', pitchAxes: ['frame.platform', 'frame.players', 'genre.family'], overrides: { 'frame.platform': ['pc', 'mobile'], 'frame.team': 'small', 'frame.timeline': 'years' } },
  { id: 'survival_horror', label: 'Survival horror', archetype: 'survival_horror', pitchAxes: ['frame.platform', 'frame.players', 'genre.family'], overrides: { 'frame.platform': ['pc', 'console'], 'frame.team': 'medium', 'frame.timeline': 'years' } },
  { id: 'party', label: 'Party game', archetype: 'party_game', pitchAxes: ['frame.platform', 'frame.players', 'genre.family'], overrides: { 'frame.platform': ['console', 'pc'], 'frame.team': 'small', 'frame.timeline': 'months' } },
];

export type SimResult = {
  persona: string;
  questions: number;
  clarity: number;
  reached: boolean;
  stopRecommended: boolean;
  /** Frame, gates and core settled when the run ended. */
  coreReady: boolean;
  stopReasons: string[];
  irrelevantAsked: string[];
  topArchetypes: string[];
  matchRank: number;
  trace: { axis: string; choice: string }[];
  state: SessionState;
};

export function personaProfile(k: Knowledge, p: Persona): Archetype['profile'] {
  const arch = k.archetypes.find((a) => a.id === p.archetype);
  if (!arch) throw new Error(`unknown archetype ${p.archetype}`);
  return { ...arch.profile, ...(p.overrides ?? {}) };
}

/** How a persona with a hidden profile answers a rendered question. */
export function personaAnswer(k: Knowledge, profile: Archetype['profile'], q: Question): { choice: Choice; selected?: string[] } {
  if (q.axis === SYSTEMS_CHECKLIST) {
    // A system is present unless the profile leans to "none".
    return { choice: 'neither', selected: q.options.filter((o) => { const v = profile[o.pole]; return typeof v === 'number' && v >= 0; }).map((o) => o.key) };
  }
  const a = k.axisById.get(q.axis);
  const truth = profile[q.axis];
  if (!a || truth === undefined) return { choice: 'no_pref' };
  if (isBinary(a)) {
    const bin = typeof truth === 'number' ? truth : 0;
    if (bin === 0) return { choice: 'blend' };
    const pole = bin < 0 ? a.poles[0]?.id : a.poles[1]?.id;
    const opt = q.options.find((o) => o.pole === pole);
    return opt ? { choice: opt.key } : { choice: 'blend' };
  }
  const vals = Array.isArray(truth) ? truth : [String(truth)];
  if (a.kind === 'categorical') {
    const opt = q.options.find((o) => vals.includes(o.pole));
    return opt ? { choice: opt.key } : { choice: 'neither' };
  }
  return { choice: 'neither', selected: q.options.filter((o) => vals.includes(o.pole)).map((o) => o.key) };
}

export function runPersona(k: Knowledge, p: Persona, opts: { maxQuestions?: number; seed?: number; batch?: number } = {}): SimResult {
  const max = opts.maxQuestions ?? 45;
  const profile = personaProfile(k, p);
  const at = '2026-11-23T00:00:00.000Z';
  const events: SessionEvent[] = [{ type: 'start', at, sessionId: `sim-${p.id}`, seed: opts.seed ?? 7 }];
  for (const axis of p.pitchAxes) {
    const v = profile[axis];
    if (v !== undefined) events.push({ type: 'set', at, axis, value: v, confidence: 0.9, source: 'user_statement' });
  }
  // Ground truth applicability: fold every profile fact and see which axes apply.
  const truthEvents: SessionEvent[] = [events[0] as SessionEvent];
  for (const [axis, v] of Object.entries(profile)) truthEvents.push({ type: 'set', at, axis, value: v, confidence: 1, source: 'user_statement' });
  const truth = foldSession(k, truthEvents);

  const trace: SimResult['trace'] = [];
  const irrelevant: string[] = [];
  let state = foldSession(k, events);
  let issued = 0;
  let reachedAt = -1;
  while (state.questionCount < max) {
    const summary = claritySummary(k, state);
    if (summary.overall >= 0.8 && reachedAt < 0) reachedAt = state.questionCount;
    if (summary.stop.recommended) break;
    const qs = nextQuestions(k, state, { count: opts.batch ?? 1, issued });
    issued += qs.length;
    if (!qs.length) break;
    for (const q of qs) {
      const ans = personaAnswer(k, profile, q);
      // A whole question about an axis that does not apply is a wasted round. A systems checklist entry is one checkbox:
      // it only counts when its module was already known not to apply when it was offered.
      if (q.axis === SYSTEMS_CHECKLIST) {
        for (const o of q.options) if (truth.axes.get(o.pole)?.applicable === false && state.axes.get(o.pole)?.applicable !== undefined) irrelevant.push(o.pole);
      } else if (truth.axes.get(q.axis)?.applicable === false) irrelevant.push(q.axis);
      trace.push({ axis: q.axis, choice: ans.selected ? `[${ans.selected.join(',')}]` : ans.choice });
      events.push({ type: 'answer', at, question: q, choice: ans.choice, selected: ans.selected });
    }
    state = foldSession(k, events);
  }
  const summary = claritySummary(k, state);
  const top = topArchetypes(k, state, 5).map((a) => a.id);
  return {
    persona: p.id,
    questions: state.questionCount,
    clarity: summary.overall,
    reached: summary.overall >= 0.8,
    stopRecommended: summary.stop.recommended,
    coreReady: summary.coreReady,
    stopReasons: summary.stop.reasons,
    irrelevantAsked: irrelevant,
    topArchetypes: top,
    matchRank: top.indexOf(p.archetype) + 1,
    trace,
    state,
  };
}

/**
 * A realistic user: the game mixes two archetypes (per module, or axis by axis), the agent asks 4 questions per
 * round, and the user sometimes answers blend, "not sure" (on game questions) or no preference. Ideal personas
 * above test that the engine converges; hybrids test that real sessions end well before the hard cap.
 */
export type HybridOptions = { seed: number; mix?: 'module' | 'axis'; pBlend?: number; pUnsure?: number; pNoPref?: number; maxQuestions?: number };
export type HybridResult = {
  questions: number; rounds: number; clarity: number; stopRecommended: boolean; coreReady: boolean; stopReasons: string[]; archetypes: [string, string];
  /** Questions answered when frame, gates and core were first all settled (-1 if never). */
  coreAt: number;
  /** Questions asked per selection phase: 0 frame and gates, 1 core, 2 detail. */
  phases: [number, number, number];
  /** Every round's answers, for debugging a run: axis and choice per question. */
  trace: { axis: string; choice: string }[];
  state: SessionState;
};

export function runHybrid(k: Knowledge, opts: HybridOptions): HybridResult {
  const { seed, mix = 'module', pBlend = 0.15, pUnsure = 0.1, pNoPref = 0.04, maxQuestions = ENGINE.maxQuestions } = opts;
  const rand = mulberry32(hashSeed(seed, 1, 2));
  const a1 = k.archetypes[Math.floor(rand() * k.archetypes.length)] as Archetype;
  const a2 = k.archetypes[Math.floor(rand() * k.archetypes.length)] as Archetype;
  const firstFor = new Map<string, boolean>();
  const profile: Archetype['profile'] = {};
  for (const ax of k.axes) {
    if (mix === 'module' && !firstFor.has(ax.module)) firstFor.set(ax.module, rand() < 0.5);
    const first = mix === 'module' ? (firstFor.get(ax.module) as boolean) : rand() < 0.5;
    const v = first ? (a1.profile[ax.id] ?? a2.profile[ax.id]) : (a2.profile[ax.id] ?? a1.profile[ax.id]);
    if (v !== undefined) profile[ax.id] = v;
  }
  const at = '2026-11-23T00:00:00.000Z';
  const events: SessionEvent[] = [{ type: 'start', at, sessionId: `hybrid-${seed}`, seed }];
  for (const axis of ['frame.platform', 'frame.players', 'genre.family']) {
    const v = profile[axis];
    if (v !== undefined) events.push({ type: 'set', at, axis, value: v, confidence: 0.8, source: 'user_statement' });
  }
  let state = foldSession(k, events);
  let issued = 0;
  let rounds = 0;
  let coreAt = -1;
  const trace: HybridResult['trace'] = [];
  const phases: [number, number, number] = [0, 0, 0];
  while (state.questionCount < maxQuestions) {
    const sum = claritySummary(k, state);
    if (sum.coreReady && coreAt < 0) coreAt = state.questionCount;
    if (sum.stop.recommended) break;
    const qs = nextQuestions(k, state, { count: 4, issued });
    if (!qs.length) break;
    issued += qs.length;
    rounds++;
    for (const q of qs) {
      phases[q.phase ?? 2]++;
      const r = rand();
      const games = !q.multi && q.options.some((o) => o.game);
      const a = k.axisById.get(q.axis);
      let ans: { choice: Choice; selected?: string[] };
      if (games && r < pUnsure) ans = { choice: 'unsure' };
      else if (a && isBinary(a) && r < pUnsure + pBlend) ans = { choice: 'blend' };
      else if (r > 1 - pNoPref) ans = { choice: 'no_pref' };
      else ans = personaAnswer(k, profile, q);
      events.push({ type: 'answer', at, question: q, choice: ans.choice, selected: ans.selected });
      trace.push({ axis: q.axis, choice: ans.selected ? `[${ans.selected.join(',')}]` : ans.choice });
    }
    state = foldSession(k, events);
  }
  const sum = claritySummary(k, state);
  return {
    questions: state.questionCount, rounds, clarity: sum.overall, stopRecommended: sum.stop.recommended, coreReady: sum.coreReady,
    stopReasons: sum.stop.reasons, archetypes: [a1.id, a2.id], coreAt: coreAt < 0 && sum.coreReady ? state.questionCount : coreAt, phases, trace, state,
  };
}
