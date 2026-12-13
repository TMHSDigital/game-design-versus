import { describe, expect, it } from 'vitest';
import { knowledge } from '../../src/engine/data';
import { foldSession, type SessionEvent } from '../../src/engine/session';
import { buildBrief, conventionStatus, renderBriefMarkdown } from '../../src/engine/brief';
import { PERSONAS, runPersona } from '../../src/engine/simulate';

const k = knowledge();
const at = '2026-12-13T00:00:00.000Z';
const start: SessionEvent = { type: 'start', at, sessionId: 'conv', seed: 1 };
const set = (axis: string, value: number | string | string[]): SessionEvent => ({ type: 'set', at, axis, value, confidence: 0.9, source: 'user_statement' });

describe('genre conventions', () => {
  it('cover every archetype with 4 to 6 entries', () => {
    for (const a of k.archetypes) {
      const n = k.conventions.get(a.id)?.length ?? 0;
      expect(n, a.id).toBeGreaterThanOrEqual(4);
      expect(n, a.id).toBeLessThanOrEqual(6);
    }
  });

  it('marks a linked convention kept, broken or open from the position', () => {
    expect(conventionStatus(foldSession(k, [start, set('loop.run', 'runs')]), 'loop.run', 'runs')).toBe('kept');
    expect(conventionStatus(foldSession(k, [start, set('loop.run', 'campaign')]), 'loop.run', 'runs')).toBe('broken');
    expect(conventionStatus(foldSession(k, [start, set('loop.run', 0)]), 'loop.run', 'runs')).toBe('open');
    expect(conventionStatus(foldSession(k, [start]), 'loop.run', 'runs')).toBe('open');
    // A single-choice axis: the selected pole keeps it, another decided pole breaks it.
    expect(conventionStatus(foldSession(k, [start, set('cam.view', 'top_down')]), 'cam.view', 'top_down')).toBe('kept');
    expect(conventionStatus(foldSession(k, [start, set('cam.view', 'first_person')]), 'cam.view', 'top_down')).toBe('broken');
  });

  it('counts a convention in a module the user ruled out as broken', () => {
    const s = foldSession(k, [start, set('combat.presence', 'none')]);
    expect(conventionStatus(s, 'combat.range', 'melee')).toBe('broken');
  });

  it('appear in the brief for the closest archetype, broken ones first', () => {
    const r = runPersona(k, PERSONAS.find((p) => p.archetype === 'roguelike_deckbuilder')!);
    const b = buildBrief(k, r.state);
    expect(b.conventions[0]?.archetype).toBe('roguelike_deckbuilder');
    expect(b.conventions[0]?.items.length).toBeGreaterThanOrEqual(4);
    const md = renderBriefMarkdown(b);
    expect(md).toContain('What players of roguelike deckbuilder games expect');
    // The ideal persona keeps its genre's linked conventions.
    expect(b.conventions[0]?.items.filter((i) => i.status === 'broken')).toEqual([]);
  });
});
