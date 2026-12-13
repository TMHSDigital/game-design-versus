import type { Knowledge } from './data';
import { isBinary, type Axis } from './ontology';
import { rankAffinity } from './affinity';
import { claritySummary, countedAxes, topArchetypes, type AxisState, type CustomAxisState, type SessionState } from './session';
import { gameKey } from './coverage';

/** kept: the design matches; broken: the user decided otherwise; open: linked but undecided; check: no linked axis. */
export type ConventionStatus = 'kept' | 'broken' | 'open' | 'check';
export type BriefSystemItem = { axis: string; label: string; position: string; lean?: number; status: string; clarity: number; reference?: string; notes?: string[] };
export type Brief = {
  title: string;
  pitch: string;
  elevator: string;
  frame: Record<string, string>;
  experience: { aesthetics: string[]; motivations: string[]; tone: string; pace: string; challenge: string };
  genre: { families: string[]; forms: string[]; tags: string[]; archetypes: { label: string; p: number }[] };
  /** What players of the closest archetypes expect, and whether the design keeps or breaks each expectation. */
  conventions: { archetype: string; label: string; items: { text: string; exemplars: string[]; status: ConventionStatus; axis?: string }[] }[];
  /** implication: what the pillar commits the build to, and what it rules out. */
  pillars: { title: string; description: string; implication?: string }[];
  /** Choices in this design that are known to reinforce each other, with games that prove it. */
  synergies: { message: string; exemplars: string[] }[];
  /** beats: act, reward and invest steps of the loop, in the order a player meets them. */
  coreLoop: { moment: string; session: string; longTerm: string; beats: string[] };
  systems: { module: string; label: string; clarity: number; items: BriefSystemItem[] }[];
  comparables: { headline: string; titles: { game: string; score: number; borrow: string[]; why: string }[] };
  usps: string[];
  nonGoals: string[];
  scope: {
    team: string; timeline: string; mvp: string; verticalSlice: string; activeModules: number; warning?: string;
    /** Effort per active module: S 1 point, M 2, L 3, with the decisions that drive the cost. */
    effort: { module: string; label: string; size: 'S' | 'M' | 'L'; drivers: string[] }[];
    /** Effort points the team and timeline can carry, the points the design asks for, and the verdict. */
    capacity: number; load: number; verdict: 'fits' | 'tight' | 'over';
  };
  /** Experiments that settle the most important open questions and unanswered risks before production. */
  prototypes: { title: string; question: string; build: string; decideBy: string }[];
  nextSteps: string[];
  risks: { severity: string; message: string; probe?: string; response?: string; stance?: string }[];
  openQuestions: { axis: string; label: string; importance: number; clarity: number; question: string; unsure?: boolean }[];
  decisionLog: { at: string; kind: string; axis?: string; answer: string; note?: string; revised?: boolean }[];
  clarity: { overall: number; questionCount: number; stopRecommended: boolean };
};

const VERB3: Record<string, string> = {
  fight: 'fights', explore: 'explores', build: 'builds', manage: 'manages', solve: 'solves', race: 'races', talk: 'talks',
  collect: 'collects', create: 'creates', trade: 'trades',
};
const GOAL: Record<string, string> = {
  destruction: 'cause spectacular mayhem', excitement: 'chase the next thrill', competition: 'beat everyone else',
  community: 'thrive together with friends', challenge: 'master a demanding challenge', strategy: 'outthink every rival',
  completion: 'complete everything there is', power: 'become overwhelmingly powerful', fantasy: 'live out a fantasy',
  story: 'see the story through', design: 'make something their own', discovery: 'discover what lies beyond the map',
};

function poleLabel(a: Axis, id: string | undefined): string {
  return a.poles.find((p) => p.id === id)?.label ?? id ?? '';
}

/** Human-readable position for an axis. */
export function positionText(s: AxisState): string {
  const a = s.axis;
  if (s.status === 'na') return 'Not in this game';
  if (isBinary(a)) {
    const [pa, pb] = a.poles;
    const pct = s.leanPct ?? 50;
    if (s.status === 'flexible' && !s.evidenceCount) return 'Flexible (no strong preference)';
    if (s.lean === 'A') return pct <= 25 ? `${pa?.label}` : `Leans ${pa?.label}`;
    if (s.lean === 'B') return pct >= 75 ? `${pb?.label}` : `Leans ${pb?.label}`;
    return `Blend of ${pa?.label} and ${pb?.label}`;
  }
  if (s.status === 'flexible') return s.notes.length ? `Other: ${s.notes.join('; ')}` : 'Flexible (no strong preference)';
  const sel = (s.selected ?? []).map((p) => poleLabel(a, p)).filter(Boolean);
  return sel.length ? sel.join(', ') : 'Undecided';
}

/** The most important decided axes as "Label: position" lines, skipping ones with no position yet. */
export function settledDecisions(state: SessionState, limit: number): string[] {
  return [...state.axes.values()]
    .filter((a) => a.status === 'decided' && a.applicable !== false)
    .sort((x, y) => y.axis.importance - x.axis.importance)
    .map((a) => ({ a, pos: positionText(a) }))
    .filter((x) => x.pos !== 'Undecided')
    .slice(0, limit)
    .map(({ a, pos }) => `${a.axis.label}: ${pos}`);
}

function customPositionText(c: CustomAxisState): string {
  if (c.status === 'na') return 'Not in this game';
  if (c.lean === 'A') return c.def.poleA;
  if (c.lean === 'B') return c.def.poleB;
  if (c.lean === 'center') return `Blend of ${c.def.poleA} and ${c.def.poleB}`;
  if (c.notes.length) return `Other: ${c.notes.join('; ')}`;
  return c.status === 'flexible' ? 'Flexible (no strong preference)' : 'Undecided';
}

function referenceText(s: AxisState): string | undefined {
  const r = s.ref;
  if (!r?.chosen) return undefined;
  const not = r.rejected.length ? `, not ${r.rejected.map((x) => x.game).join(' or ')}` : '';
  return `like ${r.chosen.game}${r.chosen.how ? ` (${r.chosen.how})` : ''}${not}`;
}

function axisValue(state: SessionState, id: string): string {
  const s = state.axes.get(id);
  if (!s) return '';
  if (s.status === 'open' && s.clarity < 0.6) return 'Undecided';
  return positionText(s);
}

function sentenceCase(s: string): string {
  return s ? s[0]?.toUpperCase() + s.slice(1) : s;
}

function joinAnd(xs: string[]): string {
  if (xs.length <= 1) return xs[0] ?? '';
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

export function buildBrief(k: Knowledge, state: SessionState): Brief {
  const sum = claritySummary(k, state);
  const ax = (id: string) => state.axes.get(id);
  // Only values the user decided (or, for single-choice axes, confidently inferred) count as selections.
  const sel = (id: string) => {
    const s = ax(id);
    if (!s || s.status === 'na' || s.status === 'flexible') return [];
    if (s.status === 'decided') return s.selected ?? [];
    return s.axis.kind === 'categorical' && s.clarity >= 0.6 ? (s.selected ?? []) : [];
  };
  const labelsOf = (id: string) => {
    const a = k.axisById.get(id);
    return a ? sel(id).map((p) => poleLabel(a, p)) : [];
  };
  const arch = topArchetypes(k, state, 3);
  const affinity = rankAffinity(state.elo).filter((e) => e.games > 0);

  // Comparable titles: Elo winners, else the top archetype exemplars.
  const borrowFor = new Map<string, string[]>();
  for (const s of state.axes.values()) {
    const g = s.ref?.chosen?.game;
    if (!g || s.status !== 'decided') continue;
    const list = borrowFor.get(gameKey(g)) ?? [];
    list.push(`${s.axis.label.toLowerCase()}: ${s.ref?.chosen?.how ?? positionText(s)}`);
    borrowFor.set(gameKey(g), list);
  }
  const comps = (affinity.length ? affinity.filter((e) => e.score >= 1500) : [])
    .slice(0, 5)
    .map((e) => {
      const borrow = borrowFor.get(gameKey(e.game)) ?? [];
      const why = borrow.length ? `you picked its approach on ${borrow.length} ${borrow.length === 1 ? 'question' : 'questions'}` : 'it kept winning your head-to-head picks';
      return { game: e.game, score: Math.round(e.score), borrow, why };
    });
  if (comps.length < 2) {
    for (const ex of arch[0]?.exemplars ?? []) {
      if (comps.length < 5 && !comps.some((c) => c.game === ex)) {
        comps.push({ game: ex, score: 0, borrow: [`its overall ${arch[0]?.label.toLowerCase()} structure`], why: `an exemplar of the closest archetype, ${arch[0]?.label.toLowerCase()} (${Math.round((arch[0]?.p ?? 0) * 100)}%)` });
      }
    }
  }
  const headline = comps.length >= 2 ? `${comps[0]?.game} meets ${comps[1]?.game}` : (comps[0]?.game ?? arch[0]?.label ?? 'A new game');

  const counted = countedAxes(state);
  const decided = counted.filter((s) => s.status === 'decided');
  const byImportance = [...decided].sort((a, b) => b.axis.importance - a.axis.importance || b.clarity - a.clarity || a.axis.id.localeCompare(b.axis.id));

  // Pillars: highest-importance decided axes, one per module, 3 to 5.
  const pillars: Brief['pillars'] = [];
  const pillarModules = new Set<string>();
  for (const s of byImportance) {
    if (pillars.length >= 5) break;
    if (pillarModules.has(s.axis.module) || s.axis.kind === 'gate' || s.axis.tier === 0) continue;
    if (s.axis.kind === 'multi' || s.axis.kind === 'rank') continue;
    pillarModules.add(s.axis.module);
    const ref = referenceText(s);
    pillars.push({ title: `${s.axis.label}: ${positionText(s)}`, description: ref ? sentenceCase(ref) + '.' : (s.axis.poles.find((p) => p.id === s.selected?.[0])?.summary ?? `Committed position on ${s.axis.label.toLowerCase()}.`), implication: implicationOf(s) });
  }
  if (pillars.length < 3) for (const s of byImportance.filter((x) => !pillarModules.has(x.axis.module) && x.axis.kind !== 'gate' && x.axis.tier !== 0 && x.axis.kind !== 'multi' && x.axis.kind !== 'rank')) if (pillars.length < 3) { pillarModules.add(s.axis.module); pillars.push({ title: `${s.axis.label}: ${positionText(s)}`, description: referenceText(s) ?? '', implication: implicationOf(s) }); }

  // Pitch.
  const verbs = sel('loop.verb').map((v) => VERB3[v] ?? v).slice(0, 2);
  const commander = ax('ctl.embodiment')?.lean === 'B';
  const player = commander ? 'The player, as a commander,' : ax('narr.protagonist')?.lean === 'A' && ax('narr.presence')?.lean !== 'A' ? 'A defined hero' : 'The player';
  const motive = ax('exp.motivation')?.status === 'decided' ? (ax('exp.motivation')?.selected ?? [])[0] : undefined;
  const goal = (motive && GOAL[motive]) || 'reach their goals';
  const twistAxis = byImportance.find((s) => s.ref?.chosen && isBinary(s.axis)) ?? byImportance.find((s) => isBinary(s.axis) && s.axis.kind !== 'gate');
  const twist = twistAxis ? `${positionText(twistAxis).replace(/^Leans /, '').toLowerCase()} ${twistAxis.axis.label.toLowerCase()}` : 'a distinctive twist';
  const pitch = `${player} ${verbs.length ? joinAnd(verbs) : 'plays'} in order to ${goal}, with ${twist}.`;
  const families = labelsOf('genre.family');
  const forms = labelsOf('genre.form');
  const setting = labelsOf('world.setting')[0];
  const article = (w: string) => (/^[aeiou]/i.test(w) ? 'an' : 'a');
  const kind = forms.length ? forms.slice(0, 2).join(' and ').toLowerCase() : families.length ? `${families.slice(0, 2).join(' and ').toLowerCase()} game` : `${arch[0]?.label.toLowerCase() ?? 'new'} game`;
  // Title and pitch are free text: collapse whitespace and newlines so they cannot break a heading or open a code block.
  const oneLine = (t: string | undefined) => t?.replace(/\s+/g, ' ').trim() || undefined;
  const title = oneLine(state.title);
  const userPitch = oneLine(state.pitch);
  const elevator = [
    `${title ?? 'This game'} is ${article(kind)} ${kind}${setting ? ` in a ${setting.toLowerCase()} setting` : ''}.`,
    `Think ${headline}.`,
    userPitch ? `Original pitch: ${userPitch.replace(/[.!?]?$/, '.')}` : '',
    pillars.length ? `Its pillars: ${pillars.slice(0, 3).map((p) => p.title).join('; ')}.` : '',
  ].filter(Boolean).join(' ');

  const frameIds = ['frame.platform', 'frame.input', 'frame.players', 'frame.session', 'frame.length', 'frame.monetization', 'frame.team', 'frame.timeline', 'frame.engine', 'frame.rating', 'frame.dimension', 'frame.realism'];
  const frame: Record<string, string> = {};
  for (const id of frameIds) frame[k.axisById.get(id)?.label ?? id] = axisValue(state, id);

  const tags = [...new Set([...forms, ...families, ...labelsOf('cam.view'), ...labelsOf('frame.dimension'), ...labelsOf('frame.players'), ...(setting ? [setting] : [])])].slice(0, 5);

  // Systems spec per applicable module.
  const systems: Brief['systems'] = [];
  for (const m of k.modules) {
    if (['frame', 'experience', 'genre'].includes(m.id)) continue;
    const items = counted
      .filter((s) => s.axis.module === m.id && s.axis.kind !== 'gate' && (s.status !== 'open' || s.clarity >= 0.6))
      .map((s) => ({
        axis: s.axis.id, label: s.axis.label, position: positionText(s), lean: isBinary(s.axis) ? s.leanPct : undefined,
        status: s.status === 'open' ? 'inferred' : s.status, clarity: round(s.clarity), reference: referenceText(s), notes: s.notes.length ? s.notes : undefined,
      }));
    if (!items.length) continue;
    systems.push({ module: m.id, label: m.label, clarity: round(sum.modules.find((x) => x.module === m.id)?.clarity ?? 0), items });
  }
  if (state.custom.size) {
    systems.push({
      module: 'custom', label: 'Custom axes', clarity: 1,
      items: [...state.custom.values()].map((c) => ({
        axis: c.def.id, label: c.def.label, position: customPositionText(c),
        status: c.status, clarity: 1, reference: c.ref?.chosen ? `like ${c.ref.chosen.game}` : undefined, notes: c.notes.length ? c.notes : undefined,
      })),
    });
  }

  // USPs: decided strong positions that differ from the top archetype's norm.
  const top = k.archetypes.find((a) => a.id === arch[0]?.id);
  const usps: string[] = [];
  for (const s of byImportance) {
    if (usps.length >= 3) break;
    if (!isBinary(s.axis) || s.axis.kind === 'gate' || s.lean === 'center') continue;
    const norm = top?.profile[s.axis.id];
    const bin = s.lean === 'A' ? -2 : 2;
    if (typeof norm === 'number' && Math.sign(norm) === Math.sign(bin)) continue;
    usps.push(`${positionText(s)} ${s.axis.label.toLowerCase()}, unusual for a ${top?.label.toLowerCase() ?? 'game of this kind'}${s.ref?.chosen ? ` (${referenceText(s)})` : ''}`);
  }
  if (!usps.length && pillars[0]) usps.push(pillars[0].title);

  const nonGoals: string[] = [];
  for (const m of sum.modules) if (m.status === 'skipped') nonGoals.push(`No ${k.moduleById.get(m.module)?.label.toLowerCase() ?? m.module} module`);
  for (const s of decided) {
    if (!isBinary(s.axis) || s.axis.kind === 'gate' || s.lean === 'center') continue;
    if ((s.leanPct ?? 50) > 25 && (s.leanPct ?? 50) < 75) continue;
    const other = s.lean === 'A' ? s.axis.poles[1] : s.axis.poles[0];
    if (other) nonGoals.push(`Not ${other.label.toLowerCase()} (${s.axis.label.toLowerCase()})`);
  }

  const team = axisValue(state, 'frame.team');
  const timeline = axisValue(state, 'frame.timeline');
  const scope = scopeFor(k, state, sum.modules, team, timeline, pillars.map((p) => p.title));

  // An answered probe becomes a recorded decision: show the reply instead of asking the probe again.
  const risks: Brief['risks'] = state.tensions.map((t) => {
    const reply = state.tensionReplies.get(t.id);
    return reply
      ? { severity: t.severity, message: t.message, response: reply.response, ...(reply.stance ? { stance: reply.stance } : {}) }
      : { severity: t.severity, message: t.message, probe: t.probe };
  });
  for (const s of state.axes.values()) {
    const c = s.ref?.comparisonId ? k.comparisonById.get(s.ref.comparisonId) : undefined;
    if (c?.note && /patent/i.test(c.note) && s.ref?.chosen && c.options.some((o) => o.game === s.ref?.chosen?.game && /mordor|patent/i.test(`${o.game} ${c.note}`))) {
      risks.push({ severity: 'risk', message: `${c.options.map((o) => o.game).join(' vs ')}: ${c.note}` });
    }
  }
  if (scope.warning) risks.push({ severity: 'warn', message: scope.warning });

  const openQuestions = counted
    .filter((s) => s.clarity < 0.6)
    .sort((a, b) => b.axis.importance - a.axis.importance || a.clarity - b.clarity || a.axis.id.localeCompare(b.axis.id))
    .map((s) => ({ axis: s.axis.id, label: s.axis.label, importance: s.axis.importance, clarity: round(s.clarity), ...(s.deferred ? { unsure: true } : {}), question: s.axis.questionTemplate.replace('{label}', s.axis.label).replace('{a}', s.axis.poles[0]?.label ?? '').replace('{b}', s.axis.poles[1]?.label ?? '').replace(' or {c}', '') }));

  return {
    title: title ?? 'Untitled game',
    pitch,
    elevator,
    frame,
    experience: {
      aesthetics: labelsOf('exp.aesthetics').slice(0, 3),
      motivations: labelsOf('exp.motivation').slice(0, 4),
      tone: axisValue(state, 'exp.tone'),
      pace: axisValue(state, 'exp.pace'),
      challenge: axisValue(state, 'exp.challenge'),
    },
    genre: { families, forms, tags, archetypes: arch.map((a) => ({ label: a.label, p: round(a.p) })) },
    conventions: conventionsFor(k, state, arch),
    pillars: pillars.slice(0, 5),
    synergies: state.synergies.map((s) => ({ message: s.message, exemplars: s.exemplars })),
    coreLoop: coreLoop(state, verbs),
    systems,
    comparables: { headline, titles: comps },
    usps,
    nonGoals: [...new Set(nonGoals)].slice(0, 12),
    scope,
    risks,
    openQuestions,
    prototypes: prototypesFor(k, state, openQuestions, risks, pillars),
    nextSteps: nextStepsFor(k, scope, openQuestions, risks),
    decisionLog: state.log.map((l) => ({ at: l.at, kind: l.kind, axis: l.axis, answer: l.answer, note: l.note, ...(l.revised ? { revised: true } : {}) })),
    clarity: { overall: round(sum.overall), questionCount: sum.questionCount, stopRecommended: sum.stop.recommended },
  };
}

/** Conventions of the top archetype, and of the second when it holds at least 20%. */
function conventionsFor(k: Knowledge, state: SessionState, arch: { id: string; label: string; p: number }[]): Brief['conventions'] {
  const picked = arch.filter((a, i) => i === 0 || (i === 1 && a.p >= 0.2));
  return picked
    .map((a) => ({
      archetype: a.id, label: a.label,
      items: (k.conventions.get(a.id) ?? []).map((c) => ({
        text: c.text, exemplars: c.exemplars, status: c.axis && c.pole ? conventionStatus(state, c.axis, c.pole) : ('check' as const),
        ...(c.axis ? { axis: c.axis } : {}),
      })),
    }))
    .filter((x) => x.items.length > 0);
}

/** Kept when the position matches (decided, or confidently inferred); broken only when the user decided otherwise. */
export function conventionStatus(state: SessionState, axisId: string, pole: string): ConventionStatus {
  const s = state.axes.get(axisId);
  if (!s) return 'open';
  if (s.status === 'na' || s.applicable === false) return 'broken';
  const confident = s.status === 'decided' || (s.status === 'open' && s.applicable === true && s.clarity >= 0.7);
  if (!confident) return 'open';
  if (isBinary(s.axis)) {
    const idx = s.axis.poles.findIndex((p) => p.id === pole);
    if (s.lean === 'center' || s.lean === undefined) return 'open';
    const match = (s.lean === 'A' && idx === 0) || (s.lean === 'B' && idx === 1);
    return match ? 'kept' : s.status === 'decided' ? 'broken' : 'open';
  }
  const has = (s.selected ?? []).includes(pole);
  return has ? 'kept' : s.status === 'decided' ? 'broken' : 'open';
}

function round(x: number): number {
  return Math.round(x * 100) / 100;
}

function coreLoop(state: SessionState, verbs: string[]): Brief['coreLoop'] {
  const ax = (id: string) => state.axes.get(id);
  // Decided axes, plus open axes the archetype inference is confident about (clarity >= 0.7).
  const lean = (id: string) => {
    const a = ax(id);
    return a && (a.status === 'decided' || (a.status === 'open' && a.applicable === true && a.clarity >= 0.7)) ? a.lean : undefined;
  };
  const doing = verbs.length ? joinAnd(verbs) : 'plays';
  const pace = lean('exp.pace') === 'B' ? 'under constant pressure' : lean('exp.pace') === 'A' ? 'at their own pace' : 'with rising and falling pressure';
  const cadence = lean('loop.cadence') === 'A' ? 'reading the situation and executing in the moment' : lean('loop.cadence') === 'B' ? 'planning each move before committing' : 'mixing quick execution with short planning beats';
  const moment = `Seconds: the player ${doing} ${pace}, ${cadence}${ax('combat.sim')?.applicable === true && lean('combat.sim') ? `; combat is ${(lean('combat.sim') === 'A' ? 'physics-simulated' : lean('combat.sim') === 'B' ? 'animation and stat driven' : 'a hybrid of physics and animation')}` : ''}.`;
  const runs = lean('loop.run') === 'B';
  const sessionLen = lean('frame.session') === 'A' ? 'under 20 minutes' : lean('frame.session') === 'B' ? 'two hours or more' : 'about an hour';
  const session = `Minutes: a session of ${sessionLen} ${runs ? 'is one or more runs that reset on failure' : lean('loop.run') === 'A' ? 'advances one persistent campaign' : 'is the unit of play'}${lean('loop.goal') === 'B' ? ', toward goals the player sets' : lean('loop.goal') === 'A' ? ', toward explicit objectives' : ''}.`;
  const prog = ax('prog.presence');
  const longParts: string[] = [];
  if (state.flags.has_progression === true || (prog?.status === 'decided' && prog.lean !== 'A')) longParts.push(lean('prog.direction') === 'B' ? 'new options unlock rather than raw power' : 'the player grows stronger');
  if (runs && lean('prog.meta') === 'B') longParts.push('runs feed permanent meta upgrades');
  if (lean('world.persistence') === 'B') longParts.push('the world keeps the changes the player makes');
  if (lean('live.model') === 'B') longParts.push('seasons and live updates add goals');
  if (lean('frame.length') === 'A') longParts.push('the experience builds to a designed ending');
  if (state.flags.has_collection === true) longParts.push(lean('collect.roster') === 'B' ? 'the roster grows toward a complete collection' : 'a small roster of companions deepens');
  if (state.flags.has_relationships === true) longParts.push('relationships with the cast deepen');
  if (state.flags.has_ugc === true) longParts.push('players make and share their own content');
  const longTerm = `Weeks: ${longParts.length ? joinAnd(longParts) : 'mastery and variety keep the player returning'}.`;
  return { moment, session, longTerm, beats: loopBeats(state, verbs, lean) };
}

const REWARD: Record<string, string> = {
  xp: 'experience that levels the character', use: 'skill that improves with use', gear: 'gear and loot', unlocks: 'unlocks of new options',
  knowledge: 'knowledge the player carries in their head',
};

/** The act, reward and invest beats, from the verbs and the systems that are in the game. */
function loopBeats(state: SessionState, verbs: string[], lean: (id: string) => string | undefined): string[] {
  const f = state.flags;
  const src = state.axes.get('prog.source');
  const reward = f.has_progression === true && src && (src.status === 'decided' || src.clarity >= 0.6) ? REWARD[src.selected?.[0] ?? ''] : undefined;
  const beats = [`Act: the player ${verbs.length ? joinAnd(verbs) : 'plays'}.`];
  const gains = [reward, f.has_economy === true ? 'currency and resources' : undefined, f.has_collection === true ? 'new creatures or recruits' : undefined].filter(Boolean) as string[];
  beats.push(`Reward: ${gains.length ? joinAnd(gains) : 'mastery, progress through the content and the satisfaction of the core verb'}.`);
  const sinks = [
    f.has_crafting === true ? 'crafting' : undefined, f.has_building === true ? 'building' : undefined, f.has_management === true ? 'running people and facilities' : undefined,
    f.has_relationships === true ? 'time with characters' : undefined, f.has_progression === true ? (lean('prog.build') === 'B' ? 'a freeform build' : 'upgrades') : undefined,
  ].filter(Boolean) as string[];
  beats.push(`Invest: ${sinks.length ? `rewards go into ${joinAnd(sinks)}` : 'the player spends what they learned on the next attempt'}.`);
  beats.push(lean('loop.run') === 'B' ? 'Return: a new run starts with what carries over.' : 'Return: the stronger position opens the next goal.');
  return beats;
}

/** What a pillar commits the build to and what it rules out. */
function implicationOf(s: AxisState): string | undefined {
  if (!isBinary(s.axis) || s.lean === 'center' || s.lean === undefined) {
    const p = s.axis.poles.find((x) => x.id === s.selected?.[0]);
    return p?.summary ? `Build for: ${p.summary.toLowerCase()}.` : undefined;
  }
  const [pa, pb] = s.axis.poles;
  const chosen = s.lean === 'A' ? pa : pb;
  const other = s.lean === 'A' ? pb : pa;
  if (!chosen || !other) return undefined;
  return `Build for: ${(chosen.summary ?? chosen.label).toLowerCase()}. Rules out: ${(other.summary ?? other.label).toLowerCase()}.`;
}

/** Up to 5 experiments: the open core questions first, then risks nobody has answered yet. */
function prototypesFor(k: Knowledge, state: SessionState, open: Brief['openQuestions'], risks: Brief['risks'], pillars: Brief['pillars']): Brief['prototypes'] {
  const out: Brief['prototypes'] = [];
  const pillarNames = pillars.slice(0, 2).map((p) => p.title.split(':')[0]?.toLowerCase()).filter((x): x is string => !!x);
  const against = pillarNames.length ? `whichever makes ${joinAnd(pillarNames)} stronger in play` : 'whichever playtesters return to unprompted';
  // Frame axes (platform, team, timeline, business model) are business decisions, settled in next steps instead.
  const design = open.filter((x) => x.importance >= 2 && k.axisById.get(x.axis)?.module !== 'frame');
  for (const q of design.slice(0, 3)) {
    const a = k.axisById.get(q.axis);
    if (!a) continue;
    if (isBinary(a)) {
      const [pa, pb] = a.poles;
      out.push({
        title: `${a.label}: ${pa?.label} or ${pb?.label}`, question: q.question,
        build: `Greybox the core loop twice. (A) ${pa?.label}: ${(pa?.summary ?? pa?.label ?? '').toLowerCase()}. (B) ${pb?.label}: ${(pb?.summary ?? pb?.label ?? '').toLowerCase()}. Play each for 15 minutes.`,
        decideBy: `Keep ${against}; if it is a tie, keep the cheaper one.`,
      });
    } else {
      // The three likeliest answers: the pole distribution for single-choice axes, inclusion for multi-select ones.
      const st = state.axes.get(a.id);
      const weight = (id: string) => st?.poleDist?.[id] ?? st?.inclusion?.[id] ?? 0;
      const top = a.poles.filter((p) => !p.noExemplar).sort((x, y) => weight(y.id) - weight(x.id)).slice(0, 3).map((p) => p.label);
      out.push({
        title: a.label, question: q.question,
        build: top.length ? `Paper or greybox tests of ${joinAnd(top)}, one session each.` : `List three candidate answers and paper-test each in one session.`,
        decideBy: `Keep ${against}.`,
      });
    }
  }
  for (const r of risks.filter((x) => x.probe && x.severity === 'risk').slice(0, Math.max(0, 5 - out.length))) {
    out.push({ title: `Risk spike: ${r.message.split(/[:.;]/)[0]}`, question: r.probe as string, build: 'A one to two week technical or design spike that answers the question with a working build, not a document.', decideBy: 'If the spike fails, change the design before the vertical slice rather than after.' });
  }
  return out;
}

function nextStepsFor(k: Knowledge, scope: Brief['scope'], open: Brief['openQuestions'], risks: Brief['risks']): string[] {
  const steps: string[] = [];
  const frame = open.filter((q) => q.importance >= 3 && k.axisById.get(q.axis)?.module === 'frame').map((q) => q.label.toLowerCase());
  if (frame.length) steps.push(`Decide the frame first: ${joinAnd(frame)}. Scope, platform risks and the MVP depend on it.`);
  const core = open.filter((q) => q.importance >= 3 && k.axisById.get(q.axis)?.module !== 'frame').length;
  const unanswered = risks.filter((r) => r.probe && r.severity === 'risk').length;
  if (core) steps.push(`Settle the ${core} open core ${core === 1 ? 'question' : 'questions'} with the prototype plan before committing to content.`);
  if (unanswered) steps.push(`Answer or spike the ${unanswered} unanswered ${unanswered === 1 ? 'risk' : 'risks'}.`);
  if (scope.verdict !== 'fits') steps.push(`Cut scope: the design asks for ${scope.load} effort points and the team and timeline carry about ${scope.capacity}. Start with the largest modules in the effort table.`);
  steps.push(`MVP: ${scope.mvp}`);
  steps.push(`Vertical slice: ${scope.verticalSlice}`);
  steps.push('Turn this brief into a GDD: one page per pillar, then one page per active module using its systems spec.');
  return steps;
}

const SCOPE: Record<string, { mvp: string; slice: string; budget: number }> = {
  jam: { mvp: 'One room or level that proves the core verb in under 10 minutes of play.', slice: 'The jam build itself: one polished loop, placeholder everything else.', budget: 2 },
  months: { mvp: 'The core loop playable end to end with greybox art and one content set.', slice: '15 to 30 minutes at final quality covering the core loop once.', budget: 4 },
  years: { mvp: 'All active systems at minimal depth plus one region or mode of content.', slice: 'A 30 to 60 minute slice at shipping quality that shows every pillar.', budget: 7 },
  long: { mvp: 'Every pillar implemented with content tooling ready for scale.', slice: 'A one-hour slice at shipping quality plus a content pipeline proof.', budget: 10 },
};

/** Decisions that make a module costlier to build than its axis count suggests. */
const COST_DRIVERS: { module: string; axis: string; lean?: 'A' | 'B'; pole?: string; why: string }[] = [
  { module: 'multiplayer', axis: 'mp.structure', lean: 'B', why: 'persistent online world' },
  { module: 'multiplayer', axis: 'mp.size', lean: 'B', why: 'large player counts' },
  { module: 'multiplayer', axis: 'mp.hosting', lean: 'B', why: 'dedicated servers' },
  { module: 'narrative', axis: 'narr.branching', lean: 'B', why: 'branching story' },
  { module: 'narrative', axis: 'narr.dialogue', lean: 'B', why: 'deep dialogue' },
  { module: 'world', axis: 'world.size', lean: 'B', why: 'vast world' },
  { module: 'world', axis: 'world.destruction', lean: 'B', why: 'destructible world' },
  { module: 'combat', axis: 'combat.sim', lean: 'A', why: 'physics-simulated combat' },
  { module: 'combat', axis: 'combat.ai', lean: 'B', why: 'systemic AI' },
  { module: 'collection', axis: 'collect.roster', lean: 'B', why: 'hundreds of collectibles' },
  { module: 'relationships', axis: 'social.model', lean: 'B', why: 'written relationship arcs' },
  { module: 'creation', axis: 'ugc.sharing', lean: 'B', why: 'public sharing and moderation' },
  { module: 'creation', axis: 'ugc.tools', lean: 'B', why: 'full creation editor' },
  { module: 'fighting', axis: 'fight.roster', lean: 'B', why: 'large roster' },
  { module: 'movement', axis: 'veh.damage', lean: 'B', why: 'soft-body damage' },
  { module: 'economy', axis: 'econ.openness', lean: 'B', why: 'player-driven market' },
  { module: 'presentation', axis: 'art.fidelity', lean: 'B', why: 'high-fidelity art' },
];

function scopeFor(k: Knowledge, state: SessionState, modules: ReturnType<typeof claritySummary>['modules'], team: string, timeline: string, pillars: string[]): Brief['scope'] {
  const decidedPole = (id: string) => (state.axes.get(id)?.status === 'decided' ? state.axes.get(id)?.selected?.[0] : undefined);
  const tl = decidedPole('frame.timeline') ?? 'years';
  const tm = decidedPole('frame.team') ?? 'small';
  const s = SCOPE[tl] ?? (SCOPE.years as (typeof SCOPE)[string]);
  const teamFactor = { solo: 0.6, small: 1, medium: 1.6, large: 2.5 }[tm] ?? 1;
  const budget = Math.round(s.budget * teamFactor);
  const active = modules.filter((m) => m.status === 'active');
  const activeModules = active.length;
  const warning = activeModules > budget + 4 ? `Scope: ${activeModules} active modules for a team of ${team.toLowerCase()} on a timeline of ${timeline.toLowerCase()}. Cut to the pillars (${pillars.slice(0, 3).map((p) => p.split(':')[0]).join(', ')}) for the MVP.` : undefined;

  // Effort: frame, experience and genre describe the game rather than build it.
  const leaning = (id: string, lean: 'A' | 'B') => {
    const a = state.axes.get(id);
    return !!a && a.applicable !== false && (a.status === 'decided' || a.clarity >= 0.7) && a.lean === lean;
  };
  const effort: Brief['scope']['effort'] = [];
  for (const m of active) {
    if (['frame', 'experience', 'genre', 'loop', 'meta'].includes(m.module)) continue;
    const live = [...state.axes.values()].filter((a) => a.axis.module === m.module && a.applicable === true && a.status !== 'na' && a.axis.kind !== 'gate');
    if (!live.length) continue;
    const drivers = COST_DRIVERS.filter((d) => d.module === m.module && d.lean && leaning(d.axis, d.lean)).map((d) => d.why);
    const base = live.length <= 3 ? 1 : live.length <= 7 ? 2 : 3;
    const pts = Math.min(3, base + (drivers.length ? 1 : 0));
    effort.push({ module: m.module, label: k.moduleById.get(m.module)?.label ?? m.module, size: pts === 1 ? 'S' : pts === 2 ? 'M' : 'L', drivers });
  }
  effort.sort((x, y) => 'LMS'.indexOf(x.size) - 'LMS'.indexOf(y.size) || x.label.localeCompare(y.label));
  const load = effort.reduce((t, e) => t + (e.size === 'S' ? 1 : e.size === 'M' ? 2 : 3), 0);
  const capacity = Math.max(2, Math.round(s.budget * teamFactor * 2));
  const verdict = load <= capacity ? 'fits' : load <= capacity * 1.3 ? 'tight' : 'over';
  return { team, timeline, mvp: s.mvp, verticalSlice: s.slice, activeModules, warning, effort, capacity, load, verdict };
}

/** Makes free text safe inside a markdown table cell: escapes pipes and folds line breaks. */
function cell(v: string): string {
  return v.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

export function renderBriefMarkdown(b: Brief): string {
  const L: string[] = [];
  L.push(`# ${b.title}`, '', `> ${b.pitch}`, '', b.elevator, '');
  L.push(`Overall clarity ${b.clarity.overall} after ${b.clarity.questionCount} questions.`, '');
  L.push('## 1. Frame', '', '| Aspect | Decision |', '| --- | --- |', ...Object.entries(b.frame).map(([k, v]) => `| ${cell(k)} | ${cell(v || 'Undecided')} |`), '');
  L.push('## 2. Experience targets', '');
  L.push(`- MDA aesthetics: ${b.experience.aesthetics.join(', ') || 'Undecided'}`);
  L.push(`- Player motivations: ${b.experience.motivations.join(', ') || 'Undecided'}`);
  L.push(`- Tone: ${b.experience.tone}`, `- Pace: ${b.experience.pace}`, `- Challenge: ${b.experience.challenge}`, '');
  L.push('## 3. Genre', '');
  L.push(`- Families: ${b.genre.families.join(', ') || 'Undecided'}`, `- Forms: ${b.genre.forms.join(', ') || 'None'}`, `- Tags: ${b.genre.tags.join(', ') || 'None'}`);
  L.push(`- Closest archetypes: ${b.genre.archetypes.map((a) => `${a.label} (${Math.round(a.p * 100)}%)`).join(', ')}`, '');
  const MARK: Record<ConventionStatus, string> = { broken: 'Breaks it', kept: 'Keeps it', open: 'Undecided', check: 'Check' };
  for (const c of b.conventions) {
    L.push(`**What players of ${c.label.toLowerCase()} games expect**`, '');
    const order: ConventionStatus[] = ['broken', 'open', 'check', 'kept'];
    for (const st of order) for (const i of c.items.filter((x) => x.status === st)) L.push(`- ${MARK[st]}: ${i.text} (${i.exemplars.join(', ')})`);
    if (c.items.some((x) => x.status === 'broken')) L.push('', 'Breaking a genre expectation can be the point; say why in the GDD so players are told early.');
    L.push('');
  }
  L.push('## 4. Design pillars', '', ...b.pillars.map((p, i) => `${i + 1}. **${p.title}**${p.description ? `. ${p.description}` : ''}${p.implication ? ` ${p.implication}` : ''}`), '');
  if (b.synergies.length) L.push('**What reinforces what**', '', ...b.synergies.map((x) => `- ${x.message} (${x.exemplars.join(', ')})`), '');
  L.push('## 5. Core loop', '', `- ${b.coreLoop.moment}`, `- ${b.coreLoop.session}`, `- ${b.coreLoop.longTerm}`, '', '**Loop beats**', '', ...b.coreLoop.beats.map((x, i) => `${i + 1}. ${x}`), '');
  L.push('## 6. Systems spec', '');
  for (const m of b.systems) {
    L.push(`### ${m.label} (clarity ${m.clarity})`, '', '| Axis | Position | Status | Reference |', '| --- | --- | --- | --- |');
    for (const i of m.items) L.push(`| ${cell(i.label)} | ${cell(i.position)}${i.lean !== undefined ? ` (lean ${i.lean})` : ''} | ${i.status} | ${cell((i.reference ?? '') + (i.notes ? ` Notes: ${i.notes.join('; ')}` : ''))} |`);
    L.push('');
  }
  L.push('## 7. Comparable titles', '', `**${b.comparables.headline}**`, '');
  for (const t of b.comparables.titles) L.push(`- **${t.game}** (${t.why})${t.borrow.length ? `: borrow ${t.borrow.join('; ')}` : ''}`);
  L.push('', '## 8. USPs and non-goals', '', '**USPs**', '', ...b.usps.map((u) => `- ${u}`), '', '**Non-goals**', '', ...(b.nonGoals.length ? b.nonGoals.map((n) => `- ${n}`) : ['- None recorded']), '');
  const VERDICT = { fits: 'fits the team and timeline', tight: 'is tight for the team and timeline', over: 'is over what the team and timeline can carry' };
  L.push('## 9. Scope', '', `- Team: ${b.scope.team}`, `- Timeline: ${b.scope.timeline}`, `- Active modules: ${b.scope.activeModules}`, `- Effort: ${b.scope.load} points against a capacity of about ${b.scope.capacity}; the design ${VERDICT[b.scope.verdict]}.`, `- MVP: ${b.scope.mvp}`, `- Vertical slice: ${b.scope.verticalSlice}`, '');
  if (b.scope.effort.length) L.push('| Module | Size | Cost drivers |', '| --- | --- | --- |', ...b.scope.effort.map((e) => `| ${cell(e.label)} | ${e.size} | ${cell(e.drivers.join(', ') || 'none')} |`), '');
  L.push('## 10. Risks', '', ...(b.risks.length ? b.risks.map((r) => `- **${r.severity}**: ${r.message}${r.response ? ` Response${r.stance ? ` (${r.stance.replace('_', ' ')})` : ''}: ${r.response}` : r.probe ? ` Probe: ${r.probe}` : ''}`) : ['- None detected']), '');
  L.push('## 11. Open questions', '', ...(b.openQuestions.length ? b.openQuestions.map((q) => `- (${q.importance}) ${q.question.startsWith(`${q.label}:`) ? q.question : `${q.label}: ${q.question}`} (clarity ${q.clarity}${q.unsure ? '; you were not sure yet' : ''})`) : ['- None below 0.6 clarity']), '');
  L.push('## 12. Prototype plan', '', ...(b.prototypes.length ? b.prototypes.flatMap((p, i) => [`${i + 1}. **${p.question}**`, `   - Build: ${p.build}`, `   - Decide by: ${p.decideBy}`]) : ['- Nothing open enough to need a prototype.']), '');
  L.push('## 13. Next steps', '', ...b.nextSteps.map((x, i) => `${i + 1}. ${x}`), '');
  L.push('## 14. Decision log', '', '| When | Kind | Axis | Answer |', '| --- | --- | --- | --- |', ...b.decisionLog.map((d) => `| ${d.at} | ${d.kind} | ${cell(d.axis ?? '')} | ${cell(`${d.revised ? '(revised later) ' : ''}${d.answer}${d.note ? ` (${d.note})` : ''}`)} |`), '');
  return L.join('\n').replace(new RegExp('\\u2014', 'g'), ',');
}
