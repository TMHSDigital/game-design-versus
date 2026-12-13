/**
 * Property-based tests: the math primitives, three-valued gating and whole sessions driven by random answers.
 * GDV_PROPERTY_RUNS raises the number of generated cases (default 60 for sessions, 300 for math).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { binPosterior, catPosterior, entropy, leanLik, multiPosterior, normalize, statedBinLik } from '../../src/engine/posterior';
import { axisClarity, bernoulliClarity, entropyClarity, weightedClarity } from '../../src/engine/clarity';
import { eigBinary, eigCategorical, eigMulti, nextQuestions } from '../../src/engine/selection';
import { evalExpr, type GateContext } from '../../src/engine/gating';
import { CHOICES, claritySummary, foldSession, type Choice, type SessionEvent } from '../../src/engine/session';
import { buildSessionExport, parseSessionExport } from '../../src/engine/transfer';
import { buildBrief, renderBriefMarkdown } from '../../src/engine/brief';
import { findForbiddenChars } from '../../src/engine/validate';
import { knowledge } from '../../src/engine/data';
import { ENGINE } from '../../src/engine/config';
import type { Expr } from '../../src/engine/ontology';

const k = knowledge();
const scale = Number(process.env.GDV_PROPERTY_RUNS ?? 1);
const mathRuns = { numRuns: 300 * scale };
const sessionRuns = { numRuns: 60 * scale };

const prob = fc.double({ min: 0, max: 1, noNaN: true });
const posVec = (n: number) => fc.array(fc.double({ min: 1e-6, max: 1, noNaN: true }), { minLength: n, maxLength: n });
const dist = (n: number) => posVec(n).map(normalize);
const finiteSum1 = (v: number[]) => v.every((x) => Number.isFinite(x) && x >= 0) && Math.abs(v.reduce((s, x) => s + x, 0) - 1) < 1e-9;

describe('posterior math', () => {
  it('bin posteriors stay normalized and finite for any positive likelihoods', () => {
    fc.assert(fc.property(dist(5), fc.array(posVec(5), { maxLength: 40 }), (prior, liks) => finiteSum1(binPosterior(prior, liks))), mathRuns);
  });
  it('bin posteriors survive likelihoods that underflow to zero', () => {
    // Forty near-zero likelihoods multiply below the smallest double; the posterior must not turn into NaN.
    const tiny = Array.from({ length: 40 }, () => [1e-12, 1e-12, 1e-12, 1e-12, 1e-12]);
    const post = binPosterior(normalize([1, 1, 1, 1, 1]), tiny);
    expect(post.every(Number.isFinite)).toBe(true);
  });
  it('explicit leans and stated bins give finite likelihoods', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 100 }), (lean) => leanLik(lean).every((x) => Number.isFinite(x) && x > 0)), mathRuns);
    fc.assert(fc.property(fc.integer({ min: -2, max: 2 }), prob, (bin, c) => statedBinLik(bin, c).every((x) => Number.isFinite(x) && x >= 0)), mathRuns);
  });
  it('categorical and multi posteriors stay in range', () => {
    const poles = ['p0', 'p1', 'p2', 'p3', 'p4'];
    const rec = (v: number[]) => Object.fromEntries(poles.map((p, i) => [p, v[i] as number]));
    fc.assert(fc.property(dist(5), fc.array(posVec(5), { maxLength: 20 }), (prior, liks) => finiteSum1(Object.values(catPosterior(rec(prior), liks.map(rec))))), mathRuns);
    fc.assert(
      fc.property(fc.array(prob, { minLength: 5, maxLength: 5 }), fc.array(fc.record({ pole: fc.constantFrom(...poles), selected: fc.boolean() }), { maxLength: 30 }), (prior, obs) =>
        Object.values(multiPosterior(rec(prior), obs)).every((x) => Number.isFinite(x) && x >= 0 && x <= 1)),
      mathRuns,
    );
  });
});

describe('information and clarity', () => {
  it('binary EIG is between 0 and the prior entropy', () => {
    fc.assert(fc.property(dist(5), (p) => {
      const e = eigBinary(p);
      return e >= 0 && e <= entropy(p) + 1e-12;
    }), mathRuns);
  });
  it('categorical and multi EIG are non-negative and bounded', () => {
    const poles = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'];
    fc.assert(fc.property(dist(6), fc.subarray(poles, { minLength: 1, maxLength: 4 }), (v, shown) => {
      const p = Object.fromEntries(poles.map((id, i) => [id, v[i] as number]));
      const e = eigCategorical(p, shown);
      return Number.isFinite(e) && e >= 0 && e <= entropy(v) + 1e-9;
    }), mathRuns);
    fc.assert(fc.property(fc.array(prob, { minLength: 6, maxLength: 6 }), fc.subarray(poles, { minLength: 1, maxLength: 4 }), (v, shown) => {
      const e = eigMulti(Object.fromEntries(poles.map((id, i) => [id, v[i] as number])), shown);
      return Number.isFinite(e) && e >= 0 && e <= Math.log(2) + 1e-12;
    }), mathRuns);
  });
  it('every clarity measure is in [0, 1]', () => {
    const inUnit = (x: number) => Number.isFinite(x) && x >= 0 && x <= 1;
    fc.assert(fc.property(fc.integer({ min: 1, max: 25 }).chain((n) => dist(n)), (p) => inUnit(entropyClarity(p))), mathRuns);
    fc.assert(fc.property(fc.array(prob, { maxLength: 25 }), (ps) => inUnit(bernoulliClarity(ps))), mathRuns);
    fc.assert(fc.property(fc.constantFrom('open', 'decided', 'flexible', 'na' as const), dist(5), (status, p) => {
      const c = axisClarity({ status, dist: p });
      return inUnit(c) && (status !== 'decided' || c >= ENGINE.decidedClarityFloor);
    }), mathRuns);
    fc.assert(fc.property(fc.array(fc.record({ clarity: prob, weight: fc.double({ min: 0, max: 10, noNaN: true }) }), { maxLength: 30 }), (items) => inUnit(weightedClarity(items))), mathRuns);
  });
});

describe('three-valued gating', () => {
  const flagNames = ['has_combat', 'has_stealth', 'has_avatar', 'is_strategy'] as const;
  const tri = fc.constantFrom(true, false, undefined);
  const expr: fc.Arbitrary<Expr> = fc.letrec<{ e: Expr }>((tie) => ({
    e: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      fc.constantFrom(...flagNames).map((f) => ({ flag: f }) as Expr),
      fc.array(tie('e'), { minLength: 1, maxLength: 3 }).map((xs) => ({ all: xs })),
      fc.array(tie('e'), { minLength: 1, maxLength: 3 }).map((xs) => ({ any: xs })),
      tie('e').map((x) => ({ not: x })),
    ),
  })).e;
  const ctxOf = (vals: (boolean | undefined)[]): GateContext => ({ flags: Object.fromEntries(flagNames.map((f, i) => [f, vals[i]])), axis: () => undefined });
  const neg = (v: boolean | undefined) => (v === undefined ? undefined : !v);

  it('double negation and De Morgan hold in Kleene logic', () => {
    fc.assert(fc.property(expr, expr, fc.array(tri, { minLength: 4, maxLength: 4 }), (a, b, vals) => {
      const ctx = ctxOf(vals);
      expect(evalExpr({ not: { not: a } }, ctx)).toBe(evalExpr(a, ctx));
      expect(evalExpr({ not: { all: [a, b] } }, ctx)).toBe(evalExpr({ any: [{ not: a }, { not: b }] }, ctx));
      expect(evalExpr({ not: a }, ctx)).toBe(neg(evalExpr(a, ctx)));
    }), mathRuns);
  });
  it('learning a flag never flips a decided result (monotone in information)', () => {
    fc.assert(fc.property(expr, fc.array(tri, { minLength: 4, maxLength: 4 }), fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }), (e, vals, fill) => {
      const before = evalExpr(e, ctxOf(vals));
      const after = evalExpr(e, ctxOf(vals.map((v, i) => v ?? fill[i])));
      return before === undefined || before === after;
    }), mathRuns);
  });
});

/** A random answer to a rendered question, including the edge choices. */
const answerFor = (pick: number, choicePick: number, lean: number | undefined, q: ReturnType<typeof nextQuestions>[number]) => {
  const keys = q.options.map((o) => o.key);
  if (q.multi) {
    const selected = keys.filter((_, i) => (pick >> i) & 1);
    return choicePick % 7 === 0 ? { choice: (['no_pref', 'skip', 'na'] as Choice[])[pick % 3] as Choice } : { choice: 'neither' as Choice, selected };
  }
  const choices: Choice[] = [...keys, ...CHOICES.filter((c) => !['a', 'b', 'c', 'd'].includes(c))];
  const choice = choices[choicePick % choices.length] as Choice;
  return { choice, lean: q.format === 'comparison' && keys.length === 2 && choice === 'blend' ? lean : undefined };
};

const sessionArb = fc.record({
  seed: fc.integer({ min: 1, max: 1_000_000 }),
  rounds: fc.array(fc.record({ count: fc.integer({ min: 1, max: 4 }), picks: fc.array(fc.tuple(fc.nat(15), fc.nat(50), fc.option(fc.integer({ min: 0, max: 100 }), { nil: undefined })), { minLength: 4, maxLength: 4 }), undo: fc.boolean() }), { minLength: 1, maxLength: 18 }),
});

function play(input: { seed: number; rounds: { count: number; picks: [number, number, number | undefined][]; undo: boolean }[] }) {
  const at = '2026-12-01T00:00:00.000Z';
  const events: SessionEvent[] = [{ type: 'start', at, sessionId: `prop-${input.seed}`, seed: input.seed }];
  let issued = 0;
  for (const r of input.rounds) {
    const state = foldSession(k, events);
    const qs = nextQuestions(k, state, { count: r.count, issued, deterministic: true });
    issued += qs.length;
    qs.forEach((q, i) => {
      const [pick, cp, lean] = r.picks[i] ?? [0, 0, undefined];
      const ans = answerFor(pick, cp, lean, q);
      events.push({ type: 'answer', at, question: q, ...ans });
    });
    // An occasional undo of the last answer exercises the event stack.
    if (r.undo && events.length > 2) events.push({ type: 'undo', at });
  }
  return { events, issued };
}

describe('random sessions', () => {
  it('fold, clarity, export and brief hold their invariants for any answer sequence', () => {
    fc.assert(fc.property(sessionArb, (input) => {
      const { events, issued } = play(input);
      const s = foldSession(k, events);
      // Replay is deterministic.
      const again = foldSession(k, events);
      expect(again.questionCount).toBe(s.questionCount);
      expect([...again.axes.values()].map((a) => a.clarity)).toEqual([...s.axes.values()].map((a) => a.clarity));
      // Every axis state is well formed.
      for (const a of s.axes.values()) {
        expect(a.clarity, a.axis.id).toBeGreaterThanOrEqual(0);
        expect(a.clarity, a.axis.id).toBeLessThanOrEqual(1);
        if (a.dist) expect(finiteSum1(a.dist), a.axis.id).toBe(true);
        if (a.poleDist) expect(finiteSum1(Object.values(a.poleDist)), a.axis.id).toBe(true);
        for (const v of Object.values(a.inclusion ?? {})) expect(v >= 0 && v <= 1).toBe(true);
      }
      expect(finiteSum1(s.archetypePost)).toBe(true);
      const sum = claritySummary(k, s);
      expect(sum.overall).toBeGreaterThanOrEqual(0);
      expect(sum.overall).toBeLessThanOrEqual(1);
      expect(sum.core.settled).toBeLessThanOrEqual(sum.core.total);
      if (s.questionCount >= ENGINE.maxQuestions) expect(sum.stop.recommended).toBe(true);
      // The next round never repeats an axis and never offers a ruled-out one.
      const next = nextQuestions(k, s, { count: 4, issued, deterministic: true });
      expect(new Set(next.map((q) => q.axis)).size).toBe(next.length);
      for (const q of next) if (q.axis !== 'systems.checklist') expect(s.axes.get(q.axis)?.applicable).not.toBe(false);
      // Export round-trips and the brief renders without forbidden characters.
      const back = parseSessionExport(k, JSON.parse(JSON.stringify(buildSessionExport(k, events, issued))));
      expect(foldSession(k, back.events).questionCount).toBe(s.questionCount);
      const md = renderBriefMarkdown(buildBrief(k, s));
      expect(findForbiddenChars(md, 'brief')).toEqual([]);
    }), sessionRuns);
  }, scale > 1 ? 6 * 60 * 60 * 1000 : undefined);
});

/** Mutations of a valid export: imports either succeed and replay, or fail with a clear message, never a crash. */
describe('import fuzzing', () => {
  const base = (() => {
    const { events, issued } = play({ seed: 4242, rounds: Array.from({ length: 6 }, () => ({ count: 4, picks: [[1, 0, undefined], [2, 1, undefined], [3, 2, 50], [0, 3, undefined]], undo: false })) });
    return JSON.parse(JSON.stringify(buildSessionExport(k, events, issued))) as Record<string, unknown>;
  })();
  const junk = fc.oneof(fc.constant(null), fc.constant(undefined), fc.string({ maxLength: 8 }), fc.double(), fc.integer(), fc.boolean(), fc.constant([]), fc.constant({}), fc.constant('\u0000'), fc.constant(1e308), fc.constant(-1));

  /** Replaces the value at a random path inside the export (or deletes it). */
  const mutate = (obj: unknown, path: number[], value: unknown, del: boolean): unknown => {
    if (!path.length || obj === null || typeof obj !== 'object') return del ? undefined : value;
    const keys = Object.keys(obj);
    if (!keys.length) return obj;
    const key = keys[(path[0] as number) % keys.length] as string;
    const copy: Record<string, unknown> = Array.isArray(obj) ? ([...obj] as unknown as Record<string, unknown>) : { ...(obj as Record<string, unknown>) };
    const inner = mutate(copy[key], path.slice(1), value, del);
    if (inner === undefined && del && !Array.isArray(obj)) delete copy[key];
    else copy[key] = inner;
    return copy;
  };

  it('never throws anything but a validation or replay error', () => {
    fc.assert(fc.property(fc.array(fc.nat(60), { minLength: 1, maxLength: 7 }), junk, fc.boolean(), (path, value, del) => {
      const raw = mutate(base, path, value, del);
      try {
        const r = parseSessionExport(k, raw);
        foldSession(k, r.events);
      } catch (e) {
        expect(e).toBeInstanceOf(Error);
        expect((e as Error).message).toMatch(/^(not a game-design-versus session|the session does not replay)/);
      }
    }), { numRuns: 400 * scale });
  }, scale > 1 ? 6 * 60 * 60 * 1000 : undefined);
});
