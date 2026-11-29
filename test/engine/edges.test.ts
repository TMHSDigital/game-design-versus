import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { knowledge } from '../../src/engine/data';
import { isBinary } from '../../src/engine/ontology';
import { ENGINE } from '../../src/engine/config';
import { claritySummary, effectiveEvents, foldSession } from '../../src/engine/session';
import { buildSessionExport } from '../../src/engine/transfer';
import { loadSession, listSessions, sessionsDir, archiveDir } from '../../src/store/fs-store';
import { project } from './explore';
import * as svc from '../../src/service';

const k = knowledge();
let home: string;
let prev: string | undefined;

beforeAll(() => {
  prev = process.env.GDV_HOME;
  home = mkdtempSync(join(tmpdir(), 'gdv-edges-'));
  process.env.GDV_HOME = home;
});
afterAll(() => {
  if (prev === undefined) delete process.env.GDV_HOME;
  else process.env.GDV_HOME = prev;
  rmSync(home, { recursive: true, force: true });
});

const binaryAxis = () => {
  const a = k.axes.find((x) => isBinary(x));
  if (!a) throw new Error('no binary axis');
  return a;
};

describe('service input validation', () => {
  it('rejects non-finite or out-of-range confidence on set and revise', () => {
    const id = svc.startSession(k, { seed: 1 }).sessionId;
    for (const c of [NaN, Infinity, -0.1, 1.5]) {
      expect(() => svc.setFact(k, id, { axis: 'frame.platform', value: ['pc'], confidence: c })).toThrow('confidence must be a number from 0 to 1');
    }
    svc.setFact(k, id, { axis: 'frame.platform', value: ['pc'], confidence: 0 });
    svc.setFact(k, id, { axis: 'frame.platform', value: ['pc'], confidence: 1 });
    expect(() => svc.revise(k, id, { axis: 'frame.platform', value: ['pc'], confidence: NaN })).toThrow('confidence must be a number from 0 to 1');
    expect(loadSession(id).events.filter((e) => e.type === 'retract')).toHaveLength(0);
  });

  it('rejects a lean outside 0 to 100 without recording that answer', () => {
    const id = svc.startSession(k, { seed: 2 }).sessionId;
    const a = binaryAxis();
    const { questionId } = svc.ask(k, id, { axis: a.id, options: [{ game: 'Game A', how: 'one way' }, { game: 'Game B', how: 'the other' }] });
    for (const lean of [150, -1, NaN]) {
      const r = svc.answer(k, id, [{ questionId, choice: 'a', lean }]);
      expect(r.recorded).toBe(0);
      expect(r.errors[0]).toContain('lean must be a number from 0 to 100');
    }
    expect(loadSession(id).events).toHaveLength(1);
    expect(svc.answer(k, id, [{ questionId, choice: 'a', lean: 100 }]).recorded).toBe(1);
  });

  it('rejects a session file larger than 20 MB', () => {
    const big = '{"events":[' + ' '.repeat(svc.MAX_IMPORT_BYTES) + ']}';
    const before = listSessions().length;
    expect(() => svc.importSession(k, { snapshot: big })).toThrow('session file is larger than 20 MB');
    const p = join(home, 'big.json');
    writeFileSync(p, big);
    expect(() => svc.importSession(k, { path: p })).toThrow('session file is larger than 20 MB');
    expect(listSessions().length).toBe(before);
  });
});

// ---- Targeted edge cases (spec Part B) ----

type Q = { questionId: string; multi: boolean };
/** Plays up to `n` questions, answering each with `choice` (multi-select questions get an empty selection). */
function play(id: string, n: number, choice: 'a' | 'unsure' | 'skip' | 'no_pref'): number {
  let asked = 0;
  while (asked < n) {
    const qs = svc.next(k, id, 4).questions as Q[];
    if (!qs.length) break;
    svc.answer(k, id, qs.map((q) => (q.multi ? { questionId: q.questionId, choice: 'neither' as const, selected: [] } : { questionId: q.questionId, choice })));
    asked += qs.length;
  }
  return asked;
}
const fresh = (input: Parameters<typeof svc.startSession>[1] = {}) => svc.startSession(k, { seed: 11, ...input }).sessionId;
const stateOf = (id: string) => foldSession(k, loadSession(id).events);
const noBadText = (md: string) => {
  for (const bad of ['undefined', 'NaN', '[object Object]']) expect(md).not.toContain(bad);
};

describe('pitch and start', () => {
  it('extreme pitch text renders in the brief', () => {
    for (const [title, pitch] of [['Jeu a l ete, natsu 夏', '   '], ['Long one', 'x'.repeat(10000)]] as const) {
      const id = fresh({ title, pitch });
      play(id, 4, 'a');
      const md = svc.brief(k, id, 'markdown').markdown;
      expect(md).toContain(title);
      noBadText(md);
    }
  });
  it('a blank or multi-line title and a blank pitch keep the brief Markdown intact', () => {
    for (const title of ['   ', '', 'Line one\nLine two']) {
      const id = fresh({ title, pitch: '  \n ' });
      play(id, 4, 'a');
      const md = svc.brief(k, id, 'markdown').markdown;
      expect(md.split('\n')[0]).toMatch(/^# \S/);
      expect(md).not.toMatch(/^ {4}\S/m);
      expect(md).not.toContain('Original pitch: .');
      noBadText(md);
    }
  });
  it('knownGames outside the library start fine', () => {
    const id = fresh({ knownGames: ['A Game Nobody Has Heard Of'] });
    expect(svc.next(k, id, 4).questions.length).toBeGreaterThan(0);
  });
  it('contradictory constraints are rejected or recorded, never thrown as a TypeError', () => {
    expect(() => fresh({ constraints: { team: 'nope' } })).toThrow('unknown team');
    const id = fresh({ constraints: { platform: ['pc', 'mobile'], team: 'solo', timeline: 'jam' } });
    expect(svc.status(k, id).sessionId).toBe(id);
  });
});

describe('extreme sessions', () => {
  for (const choice of ['unsure', 'skip', 'no_pref'] as const) {
    it(`30 questions answered all ${choice} still brief`, () => {
      const id = fresh();
      play(id, 30, choice);
      expect(svc.status(k, id).sessionId).toBe(id);
      noBadText(svc.brief(k, id, 'markdown').markdown);
    });
  }
  it('every module gated off still asks only applicable axes and briefs', () => {
    const id = fresh();
    for (const a of k.axes.filter((x) => x.id.endsWith('.presence'))) svc.setFact(k, id, { axis: a.id, value: 'none', confidence: 1 });
    const skipped = new Set(claritySummary(k, stateOf(id)).modules.filter((m) => m.status === 'skipped').map((m) => m.module));
    expect(skipped.size).toBeGreaterThan(3);
    const qs = svc.next(k, id, 4).questions;
    expect(qs.filter((q) => skipped.has(q.module))).toEqual([]);
    noBadText(svc.brief(k, id, 'markdown').markdown);
  });
  it('keeps working past 60 questions with the stop recommended', () => {
    const id = fresh();
    play(id, 64, 'a');
    const s = stateOf(id);
    expect(s.questionCount).toBeGreaterThanOrEqual(ENGINE.maxQuestions);
    expect(claritySummary(k, s).stop.recommended).toBe(true);
    expect(() => svc.next(k, id, 1)).not.toThrow();
    noBadText(svc.brief(k, id, 'markdown').markdown);
  });
});

describe('undo edges', () => {
  it('refuses to undo a fresh session', () => {
    expect(() => svc.undo(k, fresh(), {})).toThrow('nothing to undo');
  });
  it('clamps steps to what can be undone', () => {
    const id = fresh();
    svc.setFact(k, id, { axis: 'frame.platform', value: ['pc'], confidence: 0.8 });
    svc.setFact(k, id, { axis: 'frame.team', value: 'solo', confidence: 0.8 });
    expect(svc.undo(k, id, { steps: 999 }).undone).toBe(2);
    expect(effectiveEvents(loadSession(id).events)).toHaveLength(1);
  });
  it('round after a set undoes just that set', () => {
    const id = fresh();
    play(id, 4, 'a');
    svc.setFact(k, id, { axis: 'frame.team', value: 'solo', confidence: 0.8 });
    expect(svc.undo(k, id, { round: true }).undone).toBe(1);
  });
  it('undo walks back into imported history', () => {
    const id = fresh();
    svc.setFact(k, id, { axis: 'frame.team', value: 'solo', confidence: 0.8 });
    const f = loadSession(id);
    const imported = svc.importSession(k, { snapshot: buildSessionExport(k, f.events, f.issued) }).sessionId;
    expect(svc.undo(k, imported, {}).undone).toBe(1);
    expect(effectiveEvents(loadSession(imported).events)).toHaveLength(1);
  });
});

describe('revise edges', () => {
  it('two revisions of one axis undo back to the start', () => {
    const id = fresh();
    svc.setFact(k, id, { axis: 'frame.platform', value: ['pc'], confidence: 0.8 });
    const p0 = project(k, stateOf(id));
    svc.revise(k, id, { axis: 'frame.platform', value: ['console'] });
    svc.revise(k, id, { axis: 'frame.platform', value: ['mobile'] });
    svc.undo(k, id, {});
    svc.undo(k, id, {});
    expect(project(k, stateOf(id))).toEqual(p0);
  });
  it('a revise that gates off its own module reports it skipped', () => {
    const id = fresh();
    svc.setFact(k, id, { axis: 'combat.presence', value: 'core', confidence: 0.9 });
    svc.setFact(k, id, { axis: 'stealth.presence', value: 'none', confidence: 0.9 });
    expect(svc.revise(k, id, { axis: 'combat.presence', value: 'none' }).skippedModules).toContain('combat');
    expect(svc.revise(k, id, { axis: 'combat.presence', value: 'core' }).unlockedModules).toContain('combat');
  });
  it('a gate decided to a present pole never skips its module', () => {
    const naAll = (id: string, axes: string[]) => {
      for (const axis of axes) {
        const { questionId } = svc.ask(k, id, { axis, options: k.axisById.get(axis)!.poles.slice(0, 2).map((p) => ({ game: p.label, how: p.label, pole: p.id })) });
        svc.answer(k, id, [{ questionId, choice: 'na' }]);
      }
    };
    const cam = fresh();
    svc.setFact(k, cam, { axis: 'ctl.embodiment', value: 'avatar', confidence: 0.9 });
    naAll(cam, k.axes.filter((a) => a.module === 'camera_controls' && a.kind !== 'gate').map((a) => a.id));
    expect(claritySummary(k, stateOf(cam)).modules.find((m) => m.module === 'camera_controls')?.status).not.toBe('skipped');
    const fight = fresh();
    svc.setFact(k, fight, { axis: 'combat.presence', value: 'none', confidence: 0.9 });
    svc.setFact(k, fight, { axis: 'stealth.presence', value: 'core', confidence: 0.9 });
    naAll(fight, ['stealth.model', 'stealth.failure']);
    expect(claritySummary(k, stateOf(fight)).modules.find((m) => m.module === 'combat')?.status).not.toBe('skipped');
    expect(svc.brief(k, fight, 'markdown').markdown).not.toContain('No combat module');
  });
  it('a module with one gate still open stays active', () => {
    const id = fresh();
    svc.setFact(k, id, { axis: 'combat.presence', value: 'none', confidence: 0.9 });
    const combat = claritySummary(k, stateOf(id)).modules.find((m) => m.module === 'combat');
    expect(combat?.status).not.toBe('skipped');
  });
  it('a reply survives a revise that removes its tension, but leaves the risks', () => {
    const id = fresh();
    svc.setFact(k, id, { axis: 'frame.team', value: 'solo', confidence: 1 });
    svc.setFact(k, id, { axis: 'frame.players', value: 'mmo', confidence: 1 });
    expect(stateOf(id).tensions.map((t) => t.id)).toContain('solo_team_mmo');
    svc.reply(k, id, { tensionId: 'solo_team_mmo', response: 'We will scope it down', stance: 'mitigated' });
    svc.revise(k, id, { axis: 'frame.players', value: 'solo' });
    expect(loadSession(id).events.some((e) => e.type === 'tension_reply')).toBe(true);
    expect(stateOf(id).tensions.map((t) => t.id)).not.toContain('solo_team_mmo');
    expect(JSON.stringify(svc.brief(k, id, 'json').brief.risks)).not.toContain('We will scope it down');
  });
  it('answering a pending question whose module a revise gated off', () => {
    const id = fresh();
    svc.setFact(k, id, { axis: 'combat.presence', value: 'core', confidence: 0.9 });
    const { questionId } = svc.ask(k, id, { axis: 'combat.sim', options: [{ game: 'Half Sword', how: 'physics' }, { game: 'Skyrim', how: 'animations' }] });
    svc.revise(k, id, { axis: 'combat.presence', value: 'none' });
    const r = svc.answer(k, id, [{ questionId, choice: 'a' }]);
    expect(r.recorded + r.errors.length).toBe(1);
  });
});

describe('reply edges', () => {
  const withTension = () => {
    const id = fresh();
    svc.setFact(k, id, { axis: 'frame.team', value: 'solo', confidence: 1 });
    svc.setFact(k, id, { axis: 'frame.players', value: 'mmo', confidence: 1 });
    return id;
  };
  it('a second reply to the same tension replaces the first in the brief', () => {
    const id = withTension();
    svc.reply(k, id, { tensionId: 'solo_team_mmo', response: 'First answer' });
    svc.reply(k, id, { tensionId: 'solo_team_mmo', response: 'Second answer', stance: 'accepted' });
    const risks = JSON.stringify(svc.brief(k, id, 'json').brief.risks);
    expect(risks).toContain('Second answer');
    expect(risks).not.toContain('First answer');
  });
  it('undo removes a reply', () => {
    const id = withTension();
    svc.reply(k, id, { tensionId: 'solo_team_mmo', response: 'Fine' });
    svc.undo(k, id, {});
    expect(stateOf(id).tensionReplies.size).toBe(0);
  });
});

describe('import of malformed files', () => {
  const valid = () => {
    const id = fresh();
    play(id, 4, 'a');
    const f = loadSession(id);
    return JSON.parse(JSON.stringify(buildSessionExport(k, f.events, f.issued)));
  };
  const rejects = (raw: unknown, msg = 'not a game-design-versus session') => {
    const before = listSessions().length;
    expect(() => svc.importSession(k, { snapshot: raw })).toThrow(msg);
    expect(listSessions().length).toBe(before);
  };
  it('rejects non-JSON', () => rejects('{not json'));
  it('rejects the wrong format', () => rejects({ ...valid(), format: 'something/else' }));
  it('rejects version 2', () => rejects({ ...valid(), version: 2 }));
  it('rejects an empty log', () => rejects({ ...valid(), events: [] }));
  it('rejects a log that does not begin with start', () => {
    const v = valid();
    rejects({ ...v, events: v.events.slice(1) });
  });
  it('rejects two start events', () => {
    const v = valid();
    rejects({ ...v, events: [v.events[0], ...v.events] });
  });
  it('rejects an unknown event type', () => {
    const v = valid();
    rejects({ ...v, events: [...v.events, { type: 'teleport', at: 'now' }] });
  });
  it('rejects an answer whose key is not in its question', () => {
    const v = valid();
    const ans = v.events.find((e: { type: string; question?: { multi: boolean } }) => e.type === 'answer' && !e.question?.multi);
    ans.question.options = ans.question.options.filter((o: { key: string }) => o.key !== 'd');
    ans.choice = 'd';
    rejects(v);
  });
  it('rejects a negative or fractional counter', () => {
    rejects({ ...valid(), issued: -1 });
    rejects({ ...valid(), issued: 1.5 });
  });
  it('does not pollute Object.prototype through __proto__ keys', () => {
    const v = valid();
    const text = JSON.stringify(v).replace('"type":"start"', '"type":"start","__proto__":{"polluted":true}');
    try {
      svc.importSession(k, { snapshot: text });
    } catch {
      // rejecting it is fine too
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('store edges', () => {
  it('list skips a corrupted session file', () => {
    const id = fresh();
    writeFileSync(join(sessionsDir(), 'gdv-corrupt-0001.json'), '{bad');
    expect(svc.list(k, { query: id }).sessions.map((s) => s.sessionId)).toContain(id);
  });
  it('skips a file from a newer schema and says why on load', () => {
    const f = loadSession(fresh());
    writeFileSync(join(sessionsDir(), 'gdv-future-0001.json'), JSON.stringify({ ...f, id: 'gdv-future-0001', schemaVersion: 99 }));
    expect(() => loadSession('gdv-future-0001')).toThrow('newer than this server supports');
    expect(svc.list(k, { query: 'gdv-future-0001' }).sessions).toEqual([]);
  });
  it('rejects malformed session ids', () => {
    for (const bad of ['../x', 'ABCD', 'abc']) expect(() => svc.status(k, bad)).toThrow('invalid session id');
  });
  it('refuses to archive over an existing archive copy and keeps the session listed', () => {
    const id = fresh();
    mkdirSync(archiveDir(), { recursive: true });
    writeFileSync(join(archiveDir(), `${id}.json`), '{}');
    expect(() => svc.archive(id)).toThrow('already exists');
    expect(svc.list(k, { query: id }).sessions).toHaveLength(1);
  });
  it('partial answer batch records only valid answers', () => {
    const id = fresh();
    const [q] = svc.next(k, id, 1).questions as Q[];
    if (!q) throw new Error('no question');
    const before = loadSession(id).events.length;
    const first = q.multi ? { questionId: q.questionId, choice: 'neither' as const, selected: [] } : { questionId: q.questionId, choice: 'a' as const };
    const r = svc.answer(k, id, [first, { questionId: `${id}:q999`, choice: 'a' }]);
    expect(r.recorded).toBe(1);
    expect(r.errors).toHaveLength(1);
    expect(loadSession(id).events.length).toBe(before + 1);
  });
});

describe('catalog and list limits', () => {
  it('handles odd limits without throwing', () => {
    fresh();
    const all = svc.list(k, {});
    expect(svc.list(k, { limit: 0 }).sessions).toEqual([]);
    expect(svc.list(k, { limit: 0 }).total).toBe(all.total);
    expect(() => svc.list(k, { limit: -1 })).not.toThrow();
    expect(svc.list(k, { limit: 1e9 }).sessions.length).toBe(all.total);
  });
  it('treats regex characters in a catalog query as plain text', () => {
    expect(() => svc.catalog(k, { query: '.*(' })).not.toThrow();
  });
  it('lists nothing in an empty GDV_HOME', () => {
    const was = process.env.GDV_HOME;
    const empty = mkdtempSync(join(tmpdir(), 'gdv-empty-'));
    process.env.GDV_HOME = empty;
    try {
      expect(svc.list(k, {})).toEqual({ sessions: [], total: 0 });
    } finally {
      rmSync(empty, { recursive: true, force: true });
      process.env.GDV_HOME = was;
    }
  });
});
