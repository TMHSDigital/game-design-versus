# Comparison library authoring brief

Use this guide to add a comparison or verify an existing one in `src/data/comparisons/`.

## What a comparison is

Each comparison puts 2 (sometimes 3) real games head to head on ONE design axis. The user picks the
game whose approach to THIS axis fits the game they are designing.

Quality bar (Sid Meier's "interesting decisions"):
- Neither pole may be obviously better. Both games must be well-regarded for how they handle this axis.
- Each answer must change what gets built.
- Each option's `how` describes how that game handles THIS axis only, not the game in general.
  Bad: "An open world fantasy RPG with dragons." Good: "Swings play animations; damage comes from weapon stats, perks and skill."

## Schema (src/engine/ontology.ts, ComparisonSchema)

Example from [combat.json](../src/data/comparisons/combat.json)

```json
{
  "id": "cmp.combat.sim.halfsword-skyrim",
  "axis": "combat.sim",
  "options": [
    { "pole": "physics", "game": "Half Sword", "year": 2026, "how": "Weapons are physical objects steered by the mouse on active-ragdoll bodies; momentum, edge contact and armor coverage decide damage" },
    { "pole": "animated", "game": "The Elder Scrolls V: Skyrim", "year": 2011, "how": "Swings play animations, hits register on contact, damage comes from weapon stats, perks and skill" }
  ],
  "tags": { "genres": ["action", "rpg"], "platforms": ["pc", "console"], "era": "2010s", "indie": true },
  "sources": [
    { "url": "https://store.steampowered.com/app/2397300/Half_Sword/", "note": "Half Sword: Steam confirms physics-based combat, weapons wielded with the mouse, injuries tied to weapon and armor. Early Access began Jan 30 2026, not 2025." },
    { "url": "https://en.uesp.net/wiki/Skyrim:Combat", "note": "The Elder Scrolls V: Skyrim: weapon damage scales with skill level and perks such as Armsman" }
  ],
  "verification": { "status": "verified", "checkedAt": "2026-11-23", "by": "seed" }
}
```

Rules:
- `id`: `cmp.<axis id>.<slug>`, slug is lowercase letters, digits and hyphens, usually `gamea-gameb`. Unique.
- `axis`: an axis id from src/data/axes.json. Read that file for pole ids, labels and summaries.
- `options[].pole`: a pole id of that axis. Bipolar axes: one option on each pole is REQUIRED; a 3rd option may
  sit on either pole or on the special pole `blend` (a genuine middle ground). Categorical axes: each option on a
  DIFFERENT pole.
- `how`: 160 characters or fewer, concrete and mechanical, about this axis only.
- `year`: original release year of that game (early access start is fine if that is how it is known).
- `game`: the canonical title. Disambiguate remakes with the year, for example "Resident Evil 4 (2005)".
- `tags.genres`: genre.family pole ids that describe the games in the comparison (union). Valid: action, rpg,
  strategy, simulation, survival, puzzle, platformer, fighting, racing, sports, horror, narrative, shooter, sandbox,
  card, rhythm, idle, party.
- `tags.platforms`: frame.platform pole ids where these games shipped (union): pc, console, handheld, mobile, vr, web.
- `tags.era`: era of the OLDEST game in the comparison: pre2000 (< 2000), 2000s, 2010s, 2020s.
- `tags.indie`: true if ANY option is an indie game (independent studio, not owned by a major publisher).
- `sources`: at least one URL PER OPTION, each confirming the specific mechanic. Allowed: Steam store page or
  official site; official wiki or a wiki.gg or fandom wiki (also UESP, Bulbapedia-style community wikis);
  reputable reviews (PC Gamer, IGN, Eurogamer, Game Developer, Rock Paper Shotgun, GameSpot, Polygon); GDC talks.
  Put the game name at the start of each `note`.
- Set `verification.status` to `"verified"` only after you confirm every option's mechanic against its source.
  Otherwise use `"unverified"`. The server hides unverified items by default.
- Record the date you checked the sources in `checkedAt` (YYYY-MM-DD). The example uses `"seed"` for `by`
  because it came from the seed list. Check the allowed values in `ComparisonSchema` and ask a maintainer if
  none fits your contribution.
- Optional `note` (string) for cautions, e.g. "patented: do not clone literally".
- Never invent mechanics. If unsure, search. If still unsure, mark unverified or drop it.
- No em dash characters (U+2014) and no emoji anywhere. Use commas, colons or parentheses instead.

## Library-wide targets your file contributes to

- At least 4 comparisons per bipolar axis (aim for 6). Every pole of every categorical axis covered at least once.
  Gate axes (kind "gate") and multi or rank axes need no comparisons.
- Mix: at least 30% indie, and each era bucket at least 10%. Deliberately include pre2000 and 2000s classics
  (roughly 20% each), not only recent games.
- At least 25 comparisons per genre family across the library. The minority families are card, rhythm, idle,
  party, sports, racing, fighting, puzzle, horror and platformer: wherever a game from those families truthfully
  illustrates your axis (for example Beat Saber on art.palette or Cookie Clicker on frame.session), use it.
- Spread: no game may appear in more than 12 comparisons library-wide. Within a file use any single game at most
  2 times (seed items excepted). Treat these as nearly used up and avoid them in new comparisons: Skyrim,
  Dark Souls, Elden Ring, Minecraft, Fortnite, Celeste, Breath of the Wild, XCOM 2, Hades, Stardew Valley, RimWorld,
  Valheim, Escape from Tarkov, Destiny 2, Genshin Impact, Overwatch 2, Apex Legends, World of Warcraft, EVE Online,
  Hollow Knight, any Resident Evil, Slay the Spire, Factorio, Half-Life 2, Sekiro, Civilization VI.
  Span AAA, AA, indie, classic and recent games, all platforms including mobile and VR.

## Adding a comparison

1. Run `npm run coverage` to find gaps. Look up the axis and its poles in `src/data/axes.json` and check for
   existing comparisons in `src/data/comparisons/`.
2. Check each option against the sources listed above. For Steam, cite the game page
   (`https://store.steampowered.com/app/<id>/`). Do not cite Wikipedia.
3. Add the comparison to the JSON array for the relevant module. Keep each `how` as specific as the source allows.
4. Run `npm run validate:data` and `npm run coverage` from the repository root. Check the report for the
   affected axis and mention any unverified options in your pull request.

## Quickest way to help: verify a thin-axis candidate

`npm run coverage` lists, under each thin bipolar axis, the ids of its unverified comparisons. Verifying one of
those is usually faster than writing a new item: check every option against its source (fix or replace the source if
it does not support the `how` text), then set `verification.status` to "verified" with today's `checkedAt`. Run
`npm run validate:data` and `npm run coverage` again; the axis drops off the list once it has 4 verified items.
