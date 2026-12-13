/**
 * Pitch hints: plain keyword matching of the pitch (and named games) against the ontology, so the interviewer can
 * confirm facts with versus_set before the first question. No language model is involved and nothing is recorded:
 * the agent checks each hint against what the user meant.
 */
import type { Knowledge } from './data';

export type PitchHint = { axis: string; value: string | string[]; because: string; confidence: number };
export type PitchArchetype = { archetype: string; label: string; because: string };

/** Extra phrasings per pole, beyond the pole id and label, which always match. */
const ALIASES: Record<string, Record<string, string[]>> = {
  'genre.family': {
    rpg: ['role-playing', 'role playing', 'jrpg', 'crpg', 'arpg'], strategy: ['4x', 'rts', 'tactics', 'wargame'],
    simulation: ['sim', 'simulator'], platformer: ['platforming', 'metroidvania'], shooter: ['fps', 'shoot em up', 'shmup', 'twin-stick'],
    card: ['deckbuilder', 'deck-builder', 'deckbuilding', 'ccg', 'tcg'], horror: ['scary'], narrative: ['story-driven', 'visual novel', 'interactive fiction'],
    idle: ['incremental', 'clicker'], party: ['party game'], racing: ['racer', 'kart'], survival: ['survival'], sandbox: ['sandbox'],
  },
  'genre.form': {
    roguelike: ['roguelike'], roguelite: ['roguelite', 'rogue-lite'], soulslike: ['soulslike', 'souls-like'], metroidvania: ['metroidvania'],
    immersive_sim: ['immersive sim'], open_world: ['open world', 'open-world'], extraction: ['extraction shooter', 'extraction'],
    battle_royale: ['battle royale'], moba: ['moba'], mmo: ['mmo', 'mmorpg'], x4: ['4x'], grand_strategy: ['grand strategy'], rts: ['rts', 'real-time strategy'],
    tactics: ['tactics', 'turn-based tactics'], colony_sim: ['colony sim', 'colony'], city_builder: ['city builder', 'city-builder'], tycoon: ['tycoon'],
    deckbuilder: ['deckbuilder', 'deck-builder', 'deckbuilding'], cozy: ['cozy', 'cosy', 'wholesome'], visual_novel: ['visual novel'],
    walking_sim: ['walking sim', 'walking simulator'], auto_battler: ['auto battler', 'auto-battler', 'autobattler'],
    survivors_like: ['survivors-like', 'survivorslike', 'bullet heaven'], tower_defense: ['tower defense', 'tower defence'], sandbox_builder: ['sandbox builder'],
  },
  'frame.platform': {
    pc: ['pc', 'steam', 'windows', 'desktop'], console: ['console', 'playstation', 'ps5', 'xbox', 'switch'], handheld: ['handheld', 'switch', 'steam deck'],
    mobile: ['mobile', 'ios', 'android', 'phone', 'phones'], vr: ['vr', 'virtual reality', 'quest'], web: ['browser', 'web game', 'html5'],
  },
  'frame.players': {
    solo: ['single-player', 'singleplayer', 'single player'], local_coop: ['couch co-op', 'local co-op', 'split-screen co-op'],
    local_versus: ['couch versus', 'local multiplayer', 'local pvp'], online_coop: ['online co-op', 'online coop'],
    online_competitive: ['pvp', 'competitive multiplayer', 'esports', 'ranked'], mmo: ['mmo', 'mmorpg', 'massively multiplayer'],
  },
  'frame.dimension': { d2: ['2d', 'pixel art', 'side-scrolling', 'side scrolling'], d3: ['3d'], d25: ['2.5d', 'isometric'] },
};

/** Presence gates: phrases that say the system is in the game, and phrases that say it is not. */
const PRESENCE: Record<string, { core: string[]; none: string[] }> = {
  'combat.presence': { core: ['combat', 'fighting', 'fights', 'shooter', 'battles', 'hack and slash', 'boss fights'], none: ['no combat', 'non-violent', 'nonviolent', 'pacifist', 'without combat'] },
  'stealth.presence': { core: ['stealth', 'sneak', 'sneaking'], none: ['no stealth'] },
  'move.vehicles': { core: ['vehicles', 'driving', 'cars', 'racing'], none: ['no vehicles'] },
  'prog.presence': { core: ['progression', 'level up', 'leveling', 'skill tree', 'rpg'], none: ['no progression'] },
  'econ.presence': { core: ['economy', 'trading', 'merchant', 'shops'], none: ['no economy'] },
  'craft.presence': { core: ['crafting', 'craft'], none: ['no crafting'] },
  'build.presence': { core: ['base building', 'base-building', 'building', 'city builder', 'construction'], none: ['no building'] },
  'surv.presence': { core: ['survival', 'hunger', 'thirst'], none: ['no survival'] },
  'mgmt.presence': { core: ['management', 'tycoon', 'manage a', 'run a', 'colony'], none: ['no management'] },
  'narr.presence': { core: ['story', 'narrative', 'story-driven', 'dialogue'], none: ['no story', 'storyless'] },
  'collect.presence': { core: ['creature collector', 'creature collecting', 'monster collecting', 'monster taming', 'taming', 'tame', 'collect creatures', 'catch monsters', 'recruit'], none: [] },
  'social.presence': { core: ['romance', 'dating', 'relationships', 'friendship', 'social sim', 'social links'], none: [] },
  'ugc.presence': { core: ['level editor', 'level maker', 'user-generated', 'user generated', 'ugc', 'mod tools', 'creation tools', 'make and share', 'build and share'], none: [] },
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole-phrase match, case-insensitive, so "sim" does not match "simple" and "rts" does not match "parts". */
const has = (text: string, phrase: string) => new RegExp(`(^|[^a-z0-9])${escape(phrase.toLowerCase())}($|[^a-z0-9])`).test(text);

export function pitchHints(k: Knowledge, pitch: string | undefined, knownGames: string[] = []): { facts: PitchHint[]; archetypes: PitchArchetype[] } {
  const text = (pitch ?? '').toLowerCase();
  const facts: PitchHint[] = [];
  if (text.trim()) {
    for (const [axisId, aliases] of Object.entries(ALIASES)) {
      const a = k.axisById.get(axisId);
      if (!a) continue;
      const hits: string[] = [];
      const why: string[] = [];
      for (const p of a.poles) {
        const phrases = [...new Set([p.id.replace(/_/g, ' '), p.label, ...(aliases[p.id] ?? [])].map((x) => x.toLowerCase()))];
        const found = phrases.find((ph) => ph.length > 1 && has(text, ph));
        if (found) {
          hits.push(p.id);
          why.push(`"${found}"`);
        }
      }
      if (!hits.length) continue;
      const single = a.kind === 'categorical';
      // A single-choice axis with several matches is ambiguous: leave it to the interview.
      if (single && hits.length > 1) continue;
      facts.push({ axis: axisId, value: single ? (hits[0] as string) : hits, because: `the pitch says ${why.join(', ')}`, confidence: 0.7 });
    }
    for (const [axisId, words] of Object.entries(PRESENCE)) {
      const a = k.axisById.get(axisId);
      const [absent, present] = a?.poles ?? [];
      if (!absent || !present) continue;
      const no = words.none.find((w) => has(text, w));
      const yes = no ? undefined : words.core.find((w) => has(text, w));
      if (no) facts.push({ axis: axisId, value: absent.id, because: `the pitch says "${no}"`, confidence: 0.8 });
      else if (yes) facts.push({ axis: axisId, value: present.id, because: `the pitch says "${yes}"`, confidence: 0.7 });
    }
  }
  // Named games that exemplify an archetype: context for the agent, not a fact to record.
  const archetypes: PitchArchetype[] = [];
  const named = [text, ...knownGames.map((g) => g.toLowerCase())];
  for (const a of k.archetypes) {
    const game = a.exemplars.find((g) => named.some((t) => has(t, g.toLowerCase())));
    if (game) archetypes.push({ archetype: a.id, label: a.label, because: `mentions ${game}` });
  }
  return { facts, archetypes: archetypes.slice(0, 5) };
}
