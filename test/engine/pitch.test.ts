import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { knowledge } from '../../src/engine/data';
import { pitchHints } from '../../src/engine/pitch';
import * as svc from '../../src/service';

const k = knowledge();
let home: string;
let prev: string | undefined;
beforeAll(() => {
  prev = process.env.GDV_HOME;
  home = mkdtempSync(join(tmpdir(), 'gdv-pitch-'));
  process.env.GDV_HOME = home;
});
afterAll(() => {
  if (prev === undefined) delete process.env.GDV_HOME;
  else process.env.GDV_HOME = prev;
  rmSync(home, { recursive: true, force: true });
});

const factFor = (pitch: string, axis: string) => pitchHints(k, pitch).facts.find((f) => f.axis === axis)?.value;

describe('pitch hints', () => {
  it('finds systems, platforms and forms a pitch states', () => {
    const p = 'A cozy creature collector for Switch and PC with romance and a level editor. No combat.';
    expect(factFor(p, 'collect.presence')).toBe('core');
    expect(factFor(p, 'social.presence')).toBe('core');
    expect(factFor(p, 'ugc.presence')).toBe('core');
    expect(factFor(p, 'combat.presence')).toBe('none');
    expect(factFor(p, 'frame.platform')).toEqual(expect.arrayContaining(['pc', 'console', 'handheld']));
    expect(factFor(p, 'genre.form')).toEqual(['cozy']);
  });

  it('matches whole phrases only', () => {
    const facts = pitchHints(k, 'A simple game about spare parts and webs').facts;
    expect(facts.map((f) => f.axis)).toEqual([]);
  });

  it('leaves an ambiguous single-choice axis to the interview', () => {
    expect(factFor('2D sprites in a 3D world', 'frame.dimension')).toBeUndefined();
    expect(factFor('Pixel art platformer', 'frame.dimension')).toBe('d2');
  });

  it('names archetypes whose exemplar games appear in the pitch or known games', () => {
    const r = pitchHints(k, 'Like Stardew Valley but in space', ['Vampire Survivors']);
    expect(r.archetypes.map((a) => a.archetype)).toEqual(expect.arrayContaining(['cozy_farming', 'survivors_like']));
  });

  it('every hint is a value versus_set accepts', () => {
    const pitch = 'An online co-op roguelite deckbuilder RPG shooter for mobile, VR and browser with crafting, base building, survival, ' +
      'stealth, driving, an economy, a story, management, taming, dating and user-generated levels; also an MMO, a 4X, a tycoon and a battle royale.';
    const id = svc.startSession(k, { pitch }).sessionId;
    const hints = pitchHints(k, pitch).facts;
    expect(hints.length).toBeGreaterThan(15);
    for (const h of hints) expect(() => svc.setFact(k, id, { axis: h.axis, value: h.value, confidence: h.confidence })).not.toThrow();
  });

  it('comes back from startSession', () => {
    const s = svc.startSession(k, { pitch: 'A tower defense game on phones' });
    expect(s.pitchHints.facts.map((f) => f.axis)).toEqual(expect.arrayContaining(['genre.form', 'frame.platform']));
  });
});
