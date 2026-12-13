import { describe, expect, it } from 'vitest';
import { knowledge } from '../../src/engine/data';
import { foldSession, type SessionEvent } from '../../src/engine/session';
import { buildBrief, renderBriefMarkdown } from '../../src/engine/brief';

const k = knowledge();
const at = '2026-12-13T00:00:00.000Z';
const set = (axis: string, value: number | string | string[]): SessionEvent => ({ type: 'set', at, axis, value, confidence: 0.9, source: 'user_statement' });
const fold = (...events: SessionEvent[]) => foldSession(k, [{ type: 'start', at, sessionId: 'syn', seed: 1 }, ...events]);

describe('synergies', () => {
  it('has at least 30 rules with unique ids', () => {
    expect(k.synergies.length).toBeGreaterThanOrEqual(30);
    expect(new Set(k.synergies.map((s) => s.id)).size).toBe(k.synergies.length);
  });

  it('fire only when every condition is decided true', () => {
    const ids = (s: ReturnType<typeof fold>) => s.synergies.map((x) => x.id);
    expect(ids(fold(set('combat.resource', 'stamina')))).not.toContain('stamina_and_commitment');
    expect(ids(fold(set('combat.presence', 'core'), set('combat.resource', 'stamina'), set('combat.commitment', 'committed')))).toContain('stamina_and_commitment');
    expect(ids(fold(set('combat.presence', 'core'), set('combat.resource', 'stamina'), set('combat.commitment', 'cancel')))).not.toContain('stamina_and_commitment');
  });

  it('appear in the brief under the pillars, with their games', () => {
    const b = buildBrief(k, fold(set('loop.time', 'turns'), set('combat.presence', 'core'), set('combat.info', 'perfect')));
    expect(b.synergies.map((s) => s.message)).toEqual(expect.arrayContaining([expect.stringMatching(/^Perfect information with turns/)]));
    const md = renderBriefMarkdown(b);
    expect(md).toContain('**What reinforces what**');
    expect(md).toContain('Into the Breach');
    expect(md.indexOf('What reinforces what')).toBeLessThan(md.indexOf('## 5. Core loop'));
  });
});
