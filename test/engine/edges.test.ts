import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { knowledge } from '../../src/engine/data';
import { isBinary } from '../../src/engine/ontology';
import { loadSession, listSessions } from '../../src/store/fs-store';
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
