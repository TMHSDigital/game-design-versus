/**
 * Seeded session explorer: plays random sessions through the service layer (the functions the MCP tools call), mixing
 * valid and invalid actions, and checks the invariants of docs/superpowers/specs/2026-11-29-edge-case-sweep-design.md
 * after every step. Test helper only; explore.test.ts drives it.
 */
import { isDeepStrictEqual } from 'node:util';
import type { Knowledge } from '../../src/engine/data';
import { isBinary } from '../../src/engine/ontology';
import { hashSeed, mulberry32 } from '../../src/engine/prng';
import { ENGINE } from '../../src/engine/config';
import { claritySummary, effectiveEvents, foldSession, TENSION_STANCES, type Question, type SessionEvent, type SessionState } from '../../src/engine/session';
import { buildBrief, renderBriefMarkdown } from '../../src/engine/brief';
import { buildSessionExport } from '../../src/engine/transfer';
import { findForbiddenChars } from '../../src/engine/validate';
import { loadSession } from '../../src/store/fs-store';
import { TOOL_INPUTS, type ToolName } from '../../src/tools/inputs';
import * as svc from '../../src/service';

export type Expect = 'valid' | 'schema-invalid' | 'service-invalid' | 'either';
export type Action = { tool: ToolName | 'revise_then_undo'; input: Record<string, unknown>; expect: Expect };
export type ExploreContext = { sessionId: string; customCount: number; /** Fold of the session after the last step. */ state?: SessionState };
export type ExploreFailure = { ok: false; seed: number; step: number; invariant: string; detail: string; actions: Action[] };
export type ExploreResult = { ok: true; steps: number } | ExploreFailure;

type Rand = () => number;
const pick = <T>(rand: Rand, xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
const int = (rand: Rand, lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

/** Plain-JSON view of a fold used to compare states; numbers rounded to 1e-9, ids sorted. */
export type Projection = {
  axes: [string, unknown][];
  custom: [string, unknown][];
  modules: [string, string][];
  tensions: string[];
  replies: [string, string, string | undefined][];
  questionCount: number;
};

const r9 = (x: unknown): unknown => {
  if (typeof x === 'number') return Math.round(x * 1e9) / 1e9;
  if (Array.isArray(x)) return x.map(r9);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, r9(v)]));
  return x;
};

export function project(k: Knowledge, s: SessionState): Projection {
  const sum = claritySummary(k, s);
  return {
    axes: [...s.axes.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, st]) => [
      id, r9({ status: st.status, applicable: st.applicable, dist: st.dist, poleDist: st.poleDist, inclusion: st.inclusion, selected: st.selected, leanPct: st.leanPct, clarity: st.clarity }),
    ]),
    custom: [...s.custom.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, c]) => [id, r9(c)]),
    modules: sum.modules.map((m) => [m.module, m.status] as [string, string]).sort(([a], [b]) => a.localeCompare(b)),
    tensions: s.tensions.map((t) => t.id).sort(),
    replies: [...s.tensionReplies.entries()].map(([id, r]) => [id, r.response, r.stance] as [string, string, string | undefined]).sort(([a], [b]) => a.localeCompare(b)),
    questionCount: s.questionCount,
  };
}

const fold = (k: Knowledge, events: SessionEvent[]) => foldSession(k, events);

function valueFor(rand: Rand, k: Knowledge, axisId: string): number | string | string[] {
  const a = k.axisById.get(axisId);
  if (!a) return 'x';
  if (isBinary(a)) return rand() < 0.5 ? int(rand, -2, 2) : pick(rand, a.poles).id;
  if (a.kind === 'categorical') return pick(rand, a.poles).id;
  const n = int(rand, 1, Math.min(2, a.poles.length));
  return [...new Set(Array.from({ length: n }, () => pick(rand, a.poles).id))];
}

function answerFor(rand: Rand, k: Knowledge, q: Question): { input: Record<string, unknown>; valid: boolean } {
  const axis = q.customAxis ? undefined : k.axisById.get(q.axis);
  const binary = !!q.customAxis || (!!axis && isBinary(axis));
  const r = rand();
  if (r < 0.08) return { input: { questionId: q.questionId, choice: 'd' }, valid: q.options.some((o) => o.key === 'd') };
  if (r < 0.12 && !binary) return { input: { questionId: q.questionId, choice: 'blend' }, valid: false };
  if (r < 0.15 && !q.multi) return { input: { questionId: q.questionId, choice: 'a', selected: ['a'] }, valid: false };
  if (q.multi) {
    const selected = q.options.filter(() => rand() < 0.4).map((o) => o.key);
    return { input: { questionId: q.questionId, choice: 'neither', selected }, valid: true };
  }
  const plain = pick(rand, ['unsure', 'no_pref', 'na', 'skip', 'neither'] as const);
  if (r < 0.35) return { input: { questionId: q.questionId, choice: plain, ...(plain === 'neither' ? { note: 'Something of my own' } : {}) }, valid: true };
  if (binary && r < 0.45) return { input: { questionId: q.questionId, choice: 'blend' }, valid: true };
  const opt = pick(rand, q.options);
  const lean = binary && rand() < 0.3 ? int(rand, 0, 100) : undefined;
  return { input: { questionId: q.questionId, choice: opt.key, ...(lean === undefined ? {} : { lean }) }, valid: true };
}

/** One random action against the current session. */
export function generateAction(k: Knowledge, rand: Rand, ctx: ExploreContext): Action {
  const sessionId = ctx.sessionId;
  const f = loadSession(sessionId);
  const s = ctx.state ?? fold(k, f.events);
  const pending = Object.values(f.pending);
  const r = rand();
  const binaries = k.axes.filter((a) => isBinary(a));

  if (r < 0.2) {
    if (rand() < 0.08) return { tool: 'versus_next', input: { sessionId, count: pick(rand, [0, 5]) }, expect: 'schema-invalid' };
    return { tool: 'versus_next', input: { sessionId, count: int(rand, 1, 4) }, expect: 'valid' };
  }
  if (r < 0.5) {
    if (!pending.length) return { tool: 'versus_next', input: { sessionId, count: int(rand, 1, 4) }, expect: 'valid' };
    const answers: Record<string, unknown>[] = [];
    let valid = 0;
    const qs = [...pending].sort(() => rand() - 0.5).slice(0, int(rand, 1, Math.min(3, pending.length)));
    for (const q of qs) {
      const a = answerFor(rand, k, q);
      answers.push(a.input);
      if (a.valid) valid++;
    }
    if (rand() < 0.1) answers.push({ questionId: `${sessionId}:q9999`, choice: 'a' });
    if (rand() < 0.04) return { tool: 'versus_answer', input: { sessionId, answers: [{ questionId: qs[0]?.questionId, choice: 'a', lean: 150 }] }, expect: 'schema-invalid' };
    return { tool: 'versus_answer', input: { sessionId, answers, _valid: valid }, expect: 'either' };
  }
  if (r < 0.6) {
    const t = rand();
    if (t < 0.08) return { tool: 'versus_set', input: { sessionId, axis: 'nope.axis', value: 'x', confidence: 0.8 }, expect: 'service-invalid' };
    if (t < 0.14) return { tool: 'versus_set', input: { sessionId, axis: 'frame.platform', value: ['pc'], confidence: pick(rand, [NaN, 1.5, -1]) }, expect: 'service-invalid' };
    if (t < 0.18) return { tool: 'versus_set', input: { sessionId, axis: 'frame.platform', value: ['pc'], confidence: 2 }, expect: 'schema-invalid' };
    const a = pick(rand, k.axes);
    return { tool: 'versus_set', input: { sessionId, axis: a.id, value: valueFor(rand, k, a.id), confidence: pick(rand, [0, 0.6, 0.8, 1]) }, expect: 'either' };
  }
  if (r < 0.66) {
    if (rand() < 0.4) {
      ctx.customCount++;
      return { tool: 'versus_ask', input: { sessionId, customAxis: { id: `custom.c${ctx.customCount}`, label: 'Custom topic', poleA: 'Left', poleB: 'Right' }, options: [{ game: 'Game A', how: 'left way' }, { game: 'Game B', how: 'right way' }] }, expect: 'valid' };
    }
    if (rand() < 0.15) return { tool: 'versus_ask', input: { sessionId, axis: 'nope.axis', options: [{ game: 'A', how: 'x' }, { game: 'B', how: 'y' }] }, expect: 'service-invalid' };
    const a = pick(rand, binaries);
    return { tool: 'versus_ask', input: { sessionId, axis: a.id, options: [{ game: 'Game A', how: 'one way' }, { game: 'Game B', how: 'the other' }] }, expect: 'valid' };
  }
  if (r < 0.76) {
    const logged = [...new Set(s.log.map((l) => l.axis).filter((x): x is string => !!x))];
    if (!logged.length || rand() < 0.1) return { tool: 'versus_revise', input: { sessionId, axis: 'nope.axis' }, expect: 'service-invalid' };
    const axis = pick(rand, logged);
    const withValue = k.axisById.has(axis) && rand() < 0.5;
    const input = { sessionId, axis, ...(withValue ? { value: valueFor(rand, k, axis) } : {}) };
    return { tool: rand() < 0.4 ? 'revise_then_undo' : 'versus_revise', input, expect: 'either' };
  }
  if (r < 0.81) {
    if (!s.tensions.length || rand() < 0.15) return { tool: 'versus_reply', input: { sessionId, tensionId: 'no-such-tension', response: 'fine' }, expect: 'service-invalid' };
    if (rand() < 0.1) return { tool: 'versus_reply', input: { sessionId, tensionId: pick(rand, s.tensions).id, response: '   ' }, expect: 'service-invalid' };
    return { tool: 'versus_reply', input: { sessionId, tensionId: pick(rand, s.tensions).id, response: 'We accept that trade', stance: pick(rand, TENSION_STANCES) }, expect: 'valid' };
  }
  if (r < 0.9) {
    const t = rand();
    const input = t < 0.2 ? { sessionId, round: true } : t < 0.3 ? { sessionId, steps: 10 } : { sessionId, steps: int(rand, 1, 3) };
    return { tool: 'versus_undo', input, expect: effectiveEvents(f.events).length > 1 ? 'valid' : 'service-invalid' };
  }
  if (r < 0.94) return { tool: 'versus_import', input: { sessionId }, expect: 'valid' };
  if (r < 0.97) return { tool: 'versus_brief', input: { sessionId, format: pick(rand, ['markdown', 'json'] as const) }, expect: 'valid' };
  return { tool: pick(rand, ['versus_status', 'versus_list'] as const), input: { sessionId }, expect: 'valid' };
}

const BAD_TEXT = ['undefined', 'NaN', '[object Object]', String.fromCharCode(0x2014)];

class Broken extends Error {
  constructor(readonly invariant: string, detail: string) {
    super(detail);
  }
}
const check = (cond: boolean, invariant: string, detail: () => string) => {
  if (!cond) throw new Broken(invariant, detail());
};

function checkNumbers(k: Knowledge, s: SessionState) {
  const sums = (v: number[] | undefined, what: string) => {
    if (!v) return;
    check(v.every((x) => Number.isFinite(x) && x >= 0), '7 numbers', () => `${what} has a bad entry: ${JSON.stringify(v)}`);
    const t = v.reduce((a, b) => a + b, 0);
    check(Math.abs(t - 1) < 1e-9, '7 numbers', () => `${what} sums to ${t}`);
  };
  for (const [id, st] of s.axes) {
    sums(st.dist, `${id}.dist`);
    if (st.poleDist) sums(Object.values(st.poleDist), `${id}.poleDist`);
    check(Number.isFinite(st.clarity) && st.clarity >= 0 && st.clarity <= 1, '7 numbers', () => `${id}.clarity ${st.clarity}`);
  }
  sums(s.archetypePost, 'archetypePost');
  const sum = claritySummary(k, s);
  check(sum.overall >= 0 && sum.overall <= 1, '7 numbers', () => `overall clarity ${sum.overall}`);
  for (const m of sum.modules) check(m.clarity >= 0 && m.clarity <= 1, '7 numbers', () => `${m.module} clarity ${m.clarity}`);
  check(sum.core.settled <= sum.core.total, '7 numbers', () => `core ${sum.core.settled}/${sum.core.total}`);
  if (s.questionCount >= ENGINE.maxQuestions) check(sum.stop.recommended, '8 soft stop', () => `stopRecommended false at ${s.questionCount} questions`);
}

function checkBrief(k: Knowledge, s: SessionState) {
  const b = buildBrief(k, s);
  for (const [what, text] of [['markdown', renderBriefMarkdown(b)], ['json', JSON.stringify(b)]] as const) {
    for (const bad of BAD_TEXT) check(!text.includes(bad), '9 brief text', () => `${what} brief contains ${JSON.stringify(bad)}`);
  }
  const hits = findForbiddenChars(b, 'brief');
  check(hits.length === 0, '9 brief text', () => hits.join('; '));
}

function callService(k: Knowledge, a: Action): unknown {
  // Inputs already passed the tool schema (or are deliberately invalid for the service), so they are untyped here.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const i = a.input as any;
  switch (a.tool) {
    case 'versus_next': return svc.next(k, i.sessionId, i.count);
    case 'versus_answer': return svc.answer(k, i.sessionId, i.answers);
    case 'versus_set': return svc.setFact(k, i.sessionId, i);
    case 'versus_ask': return svc.ask(k, i.sessionId, i);
    case 'versus_revise': case 'revise_then_undo': return svc.revise(k, i.sessionId, i);
    case 'versus_reply': return svc.reply(k, i.sessionId, i);
    case 'versus_undo': return svc.undo(k, i.sessionId, i);
    case 'versus_brief': return svc.brief(k, i.sessionId, i.format);
    case 'versus_status': return svc.status(k, i.sessionId);
    case 'versus_list': return svc.list(k, { query: i.sessionId });
    default: throw new Error(`unhandled ${a.tool}`);
  }
}

const BUG_ERRORS = [TypeError, RangeError, ReferenceError, SyntaxError];

/** Runs one action and checks every invariant; returns the session id to continue with. */
function step(k: Knowledge, a: Action, ctx: ExploreContext): void {
  const sessionId = ctx.sessionId;
  const before = loadSession(sessionId);
  const beforeState = ctx.state ?? fold(k, before.events);
  const schemaName = a.tool === 'revise_then_undo' ? 'versus_revise' : a.tool;
  const { _valid: expectedValid, ...input } = a.input as Record<string, unknown> & { _valid?: number };
  const parsed = TOOL_INPUTS[schemaName].safeParse(input);
  if (a.expect === 'schema-invalid') {
    check(!parsed.success, 'schema rejects', () => `${schemaName} schema accepted ${JSON.stringify(input)}`);
    return;
  }
  if (a.expect !== 'service-invalid') check(parsed.success, 'schema accepts', () => `${schemaName} schema rejected: ${parsed.error?.issues[0]?.message}`);

  if (a.tool === 'versus_import') {
    const exp = buildSessionExport(k, before.events, before.issued);
    const r = svc.importSession(k, { snapshot: JSON.parse(JSON.stringify(exp)) });
    const imported = loadSession(r.sessionId);
    const after = fold(k, imported.events);
    check(isDeepStrictEqual(project(k, after), project(k, beforeState)), '6 import round trip', () => 'projection differs after import');
    const strip = (st: SessionState, id: string) => JSON.stringify(buildBrief(k, st)).split(id).join('ID');
    check(strip(after, r.sessionId) === strip(beforeState, sessionId), '6 import round trip', () => 'brief differs after import');
    ctx.sessionId = r.sessionId;
    checkAfter(k, ctx, true);
    return;
  }

  let result: unknown;
  let threw: unknown;
  try {
    result = callService(k, { ...a, input });
  } catch (e) {
    threw = e;
  }
  if (threw !== undefined) {
    check(threw instanceof Error && !BUG_ERRORS.some((C) => threw instanceof C) && threw.message.length > 0, '1 clean errors', () => `${a.tool} threw ${String((threw as Error)?.stack ?? threw)}`);
    check(a.expect !== 'valid', 'valid accepted', () => `${a.tool} rejected a valid input: ${(threw as Error).message}`);
    const now = loadSession(sessionId);
    check(isDeepStrictEqual(now.events, before.events), '3 rejection leaves no trace', () => `${a.tool} failed but changed the log`);
    checkAfter(k, ctx);
    return;
  }
  check(a.expect !== 'service-invalid', 'invalid rejected', () => `${a.tool} accepted ${JSON.stringify(input)}`);
  const full = a.tool === 'versus_brief' || a.tool === 'versus_list' || a.tool === 'versus_status';
  const after = loadSession(sessionId);

  if (a.tool === 'versus_answer') {
    const r = result as { recorded: number; errors: string[] };
    check(after.events.length - before.events.length === r.recorded, '3 rejection leaves no trace', () => `recorded ${r.recorded} but log grew by ${after.events.length - before.events.length}`);
    if (expectedValid !== undefined) check(r.recorded === expectedValid, '3 partial answers', () => `expected ${expectedValid} recorded, got ${r.recorded}: ${r.errors.join(' | ')}`);
  }
  if (a.tool === 'versus_undo') {
    const n = (result as { undone: number }).undone;
    const expected = effectiveEvents(before.events).slice(0, -n);
    check(isDeepStrictEqual(project(k, fold(k, after.events)), project(k, fold(k, expected))), '4 undo is exact', () => `undo of ${n} does not match dropping ${n} events`);
  }
  if (a.tool === 'revise_then_undo') {
    svc.undo(k, sessionId, { steps: 1 });
    const back = loadSession(sessionId);
    check(isDeepStrictEqual(project(k, fold(k, back.events)), project(k, beforeState)), '5 revise then undo', () => 'state differs from before the revise');
  }
  if (a.tool === 'versus_next') {
    const qs = (result as { questions: Question[] }).questions;
    const want = Math.max(1, Math.min(4, Number(input.count ?? 1)));
    check(qs.length <= want, '8 next count', () => `asked ${want}, got ${qs.length}`);
    const skipped = new Set(claritySummary(k, beforeState).modules.filter((m) => m.status === 'skipped').map((m) => m.module));
    const bad = qs.filter((q) => skipped.has(q.module));
    check(!bad.length, '8 gating', () => `next asked ${bad.map((q) => q.axis).join(', ')} from skipped modules`);
  }
  checkAfter(k, ctx, full);
}

/** Invariants 2 and 7 after every step; 9 and 10 (brief text, list) only when `full`, since they cost the most. */
function checkAfter(k: Knowledge, ctx: ExploreContext, full = false) {
  let f;
  let s: SessionState;
  try {
    f = loadSession(ctx.sessionId);
    s = fold(k, f.events);
  } catch (e) {
    throw new Broken('2 reload and fold', (e as Error).stack ?? String(e));
  }
  ctx.state = s;
  checkNumbers(k, s);
  if (!full) return;
  checkBrief(k, s);
  const l = svc.list(k, { query: ctx.sessionId });
  const row = l.sessions.find((x) => x.sessionId === ctx.sessionId);
  check(!!row && row.questionCount === s.questionCount, '10 list agrees', () => `list row ${JSON.stringify(row)} vs questionCount ${s.questionCount}`);
}

/** Plays one seeded session of `steps` actions; on failure returns the replay data. */
export function runExplore(k: Knowledge, seed: number, steps: number): ExploreResult {
  const rand = mulberry32(hashSeed(seed, 17, 29));
  const actions: Action[] = [];
  const start = svc.startSession(k, { seed, title: `Explore ${seed}`, pitch: 'A random game' });
  const ctx: ExploreContext = { sessionId: start.sessionId, customCount: 0 };
  for (let i = 0; i < steps; i++) {
    let a: Action | undefined;
    try {
      a = generateAction(k, rand, ctx);
      actions.push(a);
      step(k, a, ctx);
      if (i === steps - 1) checkAfter(k, ctx, true);
    } catch (e) {
      const invariant = e instanceof Broken ? e.invariant : 'harness';
      return { ok: false, seed, step: i, invariant, detail: e instanceof Error ? (e instanceof Broken ? e.message : e.stack ?? e.message) : String(e), actions };
    }
  }
  return { ok: true, steps };
}
