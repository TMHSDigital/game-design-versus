/**
 * Convergence and headroom: every archetype in the library must be reachable by an ideal user within the question
 * budget, hybrid users must leave headroom under the recommended length, and one interview step must stay fast.
 * These guard the ontology as it grows: a new module that is not gated, or an archetype the engine cannot tell apart
 * from its neighbors, fails here.
 */
import { describe, expect, it } from 'vitest';
import { knowledge } from '../../src/engine/data';
import { runHybrid, runPersona } from '../../src/engine/simulate';
import { foldSession, type SessionEvent } from '../../src/engine/session';
import { nextQuestions } from '../../src/engine/selection';
import { ENGINE } from '../../src/engine/config';

const k = knowledge();

describe('every archetype converges', () => {
  for (const a of k.archetypes) {
    it(`${a.id}: brief ready within 36 questions, nothing irrelevant asked, ranked in the top 3`, () => {
      const r = runPersona(k, { id: a.id, label: a.label, archetype: a.id, pitchAxes: ['frame.platform', 'frame.players', 'genre.family'] }, { maxQuestions: ENGINE.maxQuestions });
      expect(r.stopReasons).toEqual([]);
      expect(r.coreReady).toBe(true);
      expect(r.questions).toBeLessThanOrEqual(36);
      expect(r.irrelevantAsked).toEqual([]);
      expect(r.matchRank).toBeGreaterThanOrEqual(1);
      expect(r.matchRank).toBeLessThanOrEqual(3);
    });
  }
});

describe('hybrid headroom', () => {
  const median = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)] as number;
  for (const mix of ['module', 'axis'] as const) {
    it(`${mix} mix: 30 hybrid users settle the core with room to spare`, () => {
      const rs = Array.from({ length: 30 }, (_, i) => runHybrid(k, { seed: 500 + i, mix }));
      for (const r of rs) {
        expect(r.stopRecommended).toBe(true);
        expect(r.stopReasons.some((x) => x.startsWith(`reached ${ENGINE.maxQuestions}`))).toBe(false);
        expect(r.questions).toBeLessThanOrEqual(ENGINE.softQuestions + 4);
      }
      expect(median(rs.map((r) => r.questions))).toBeLessThanOrEqual(46);
      // Core settled for at least 85% of users, at a median of 42 questions or fewer.
      const settled = rs.filter((r) => r.coreAt >= 0);
      expect(settled.length).toBeGreaterThanOrEqual(Math.ceil(rs.length * 0.85));
      expect(median(settled.map((r) => r.coreAt))).toBeLessThanOrEqual(42);
    });
  }
});

describe('performance', () => {
  it('folds a full-length session and picks the next round quickly', () => {
    // Play a 60-question session, then time the two calls every interview round makes.
    const r = runHybrid(k, { seed: 77, maxQuestions: ENGINE.maxQuestions, pBlend: 0.5 });
    expect(r.questions).toBeGreaterThan(30);
    const at = '2026-12-01T00:00:00.000Z';
    const events: SessionEvent[] = [{ type: 'start', at, sessionId: 'perf', seed: 1 }];
    let issued = 0;
    for (let i = 0; i < 15; i++) {
      const qs = nextQuestions(k, foldSession(k, events), { count: 4, issued, deterministic: true });
      issued += qs.length;
      for (const q of qs) events.push({ type: 'answer', at, question: q, choice: q.multi ? 'neither' : 'a', selected: q.multi ? ['a'] : undefined });
    }
    const t0 = performance.now();
    const state = foldSession(k, events);
    const t1 = performance.now();
    nextQuestions(k, state, { count: 4, issued, deterministic: true });
    const t2 = performance.now();
    // Generous budgets for slow CI runners; locally both take a fraction of this.
    expect(t1 - t0).toBeLessThan(500);
    expect(t2 - t1).toBeLessThan(1500);
  });
});
