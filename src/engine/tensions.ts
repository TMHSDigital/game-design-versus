import type { Knowledge } from './data';
import { evalExpr, type GateContext } from './gating';
import type { Synergy, Tension } from './ontology';

/** Tension rules whose condition is definitely true (undetermined rules do not fire). */
export function evaluateTensions(k: Knowledge, ctx: GateContext): Tension[] {
  return k.tensions.filter((t) => evalExpr(t.when, ctx) === true);
}

/** Synergy rules whose condition is definitely true. */
export function evaluateSynergies(k: Knowledge, ctx: GateContext): Synergy[] {
  return k.synergies.filter((s) => evalExpr(s.when, ctx) === true);
}
