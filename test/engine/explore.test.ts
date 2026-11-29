import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { knowledge } from '../../src/engine/data';
import { hashSeed } from '../../src/engine/prng';
import { runExplore } from './explore';

// GDV_EXPLORE_RUNS=5000 runs a deep sweep with fresh seeds; GDV_EXPLORE_SEED=<n> replays one seed.
const k = knowledge();
const deep = process.env.GDV_EXPLORE_RUNS !== undefined;
const runs = Number(process.env.GDV_EXPLORE_RUNS ?? 8);
const only = process.env.GDV_EXPLORE_SEED;
const base = deep ? Date.now() % 1_000_000_000 : 0;
const seeds = only !== undefined ? [Number(only)] : Array.from({ length: runs }, (_, i) => base + i + 1);
/** Seeds that still fail on a known bug; each names the failure and is fixed in its own commit. */
const KNOWN: Record<number, string> = {};

let home: string;
let prev: string | undefined;
beforeAll(() => {
  prev = process.env.GDV_HOME;
  home = mkdtempSync(join(tmpdir(), 'gdv-explore-'));
  process.env.GDV_HOME = home;
});
afterAll(() => {
  if (prev === undefined) delete process.env.GDV_HOME;
  else process.env.GDV_HOME = prev;
  rmSync(home, { recursive: true, force: true });
});

const stepsFor = (seed: number) => 5 + (hashSeed(seed, 3, 5) % 36);
/** Each seed gets its own GDV_HOME so versus_list only reads that run's sessions. */
const explore = (seed: number) => {
  const dir = join(home, `s${seed}`);
  mkdirSync(dir, { recursive: true });
  process.env.GDV_HOME = dir;
  return runExplore(k, seed, stepsFor(seed));
};

describe('session explorer', () => {
  it(`keeps every invariant over ${seeds.length} random sessions`, () => {
    // One report per distinct failure (invariant plus the start of its detail), so a common bug does not hide others.
    const failures = new Map<string, string>();
    for (const seed of seeds) {
      if (KNOWN[seed] && only === undefined) continue;
      const r = explore(seed);
      if (r.ok) continue;
      const key = `${r.invariant}: ${r.detail.replace(/[0-9.e-]+/g, '#').slice(0, 60)}`;
      if (!failures.has(key)) failures.set(key, `seed ${r.seed} step ${r.step} [${r.invariant}] ${r.detail}\nactions: ${JSON.stringify(r.actions)}`);
      if (failures.size >= 8) break;
    }
    if (failures.size) expect.fail([...failures.values()].join('\n\n'));
  }, deep ? 6 * 60 * 60 * 1000 : undefined); // a deep sweep may run for hours; CI keeps the default timeout

  for (const [seed, why] of Object.entries(KNOWN)) {
    it.fails(`known failure, seed ${seed}: ${why}`, () => {
      const r = explore(Number(seed));
      expect(r.ok).toBe(true);
    });
  }
});
