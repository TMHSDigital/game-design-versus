# Changelog

## 0.1.0 (unreleased)

- MCP server (`@modelcontextprotocol/server` 2.4.0, stdio via `serveStdio`) with tools `versus_start`, `versus_next`,
  `versus_answer`, `versus_ask`, `versus_set`, `versus_status`, `versus_undo`, `versus_list`, `versus_brief` and
  `versus_catalog`, five resources and three prompts.
- Ontology: 154 axes in 27 modules, every spec axis id kept.
- Added axis property `keep` (rank axes keep their top N) and pole property `noExemplar` (frame.engine "undecided"
  is exempt from pole coverage).
- Multi axes may carry up to 25 poles (genre.family has 18 and genre.form 25 as specified); categorical and rank
  axes keep the 3 to 12 limit.
- 48 archetypes and 35 tension rules.
- Engine: event-sourced sessions with undo, three-valued gating, bin posteriors, archetype posterior, EIG question
  selection with seeded top-3 picks, Elo comparable titles and the GDD seed brief.
- Calibration (see README "Calibration notes"): decaying uniform prior share, decided-axis clarity floor, rule-based
  archetype profile completion.
- Comparison library authored by parallel agents with per-option sources; unverified items are hidden by default.
- Claude Code plugin with `versus` and `versus-brief` skills and the `tmhs-digital` marketplace.
- Website at https://tmhsdigital.github.io/game-design-versus/ with a playable in-browser interview that runs the
  same engine and verified library (`src/web/demo.ts`), deployed by `.github/workflows/pages.yml`.
- "Not sure / don't know these games" answer (`unsure`) on every game comparison: nothing is recorded, those games
  are avoided, the topic returns in plain words, and an axis answered "not sure" twice is set aside as an open
  question.
- Brief-ready stop rule: the interview ends once frame, gates and core axes are settled. Summaries report
  `core.settled` of `core.total` and `coreReady`; with frame and gates settled the stop is recommended at
  `softQuestions` (48), and from 60 questions the stop is always recommended (the user can keep refining).
- `versus_brief` refuses to replace an existing file unless `overwrite: true` is passed.
- `versus_reply` records the user's answer to a tension probe (`response`, optional `stance`: accepted, mitigated or
  will_change). The brief's Risks section shows the reply instead of the probe, the decision log keeps it, and
  `versus_answer` does not raise an answered tension again.
- `versus_revise` changes an earlier answer without undoing later rounds: a `retract` event takes back every answer,
  set and constraint on one axis (the decision log keeps them, marked revised) and optionally records the new
  position. It reports modules the change unlocked or skipped, and `versus_undo` takes it back.
- The demo's brief screen offers "Download session (.json)", and `versus_import { path | snapshot }` continues that
  file in the MCP server under a new session id. The log is validated and replayed before it is saved; a different
  library size or unknown axes come back as warnings.
- The demo shows the sources of each library comparison under the option cards, and a "Report this comparison" link
  opens a GitHub issue prefilled with the comparison id.
- `versus_list` takes `limit` (default 20) and `query` (title or session id) and replays only the sessions it
  returns. `versus_delete` archives a session to `GDV_HOME/archive/` instead of erasing it.
- `npm run coverage` lists the unverified candidate ids under each thin bipolar axis; `docs/library-brief.md` explains
  that verifying one is the quickest way to help.
- A module is reported skipped once every gate in it is settled with its flags false (for example `combat.presence =
  none` with `stealth.presence` also none) and its other axes are ruled out: summaries show it skipped and `versus_answer` and `versus_revise` list it in
  `skippedModules`. Before, the gate axis inside the module kept it active.
- `versus_import` and demo restore reject an answer whose choice or selected keys are not among its question's options.
- The service rejects a non-finite or out-of-range `confidence` (outside 0 to 1, on `versus_set` and `versus_revise`)
  and `lean` (outside 0 to 100, on `versus_answer`) even without the MCP schemas, and `versus_import` refuses session
  files over 20 MB.
- The demo validates a saved session against the session schema when it restores it, so a damaged one fails at once
  instead of breaking later in the interview.
- Multi and rank axes no longer report a clarity a hair below 0 near an even split.
- MCP tool input schemas live in `src/tools/inputs.ts` (`TOOL_INPUTS`). A seeded session explorer
  (`test/engine/explore.ts`) and targeted edge-case tests (`test/engine/edges.test.ts`) cover undo, revise, reply,
  import and store edge cases.
- Engine hardening: property tests with fast-check (posterior math, EIG and clarity bounds, Kleene gating laws,
  random whole sessions with undo, export round trips and 400 mutated session imports), a convergence test that runs
  an ideal user for every archetype and bounds hybrid users (median 46 questions, core settled for 85% by question
  42), a performance budget for one interview step, and a nightly `Deep sweep` workflow.
- Fixed: the genre family "simulation" no longer implies a management layer, so milsims, flight sims and sim racers
  are not asked management questions.
- The systems checklist fills with gates whose module surely applies first; a gate whose module may not apply
  (vehicles before the user said whether there is an avatar) joins only when fewer than 2 sure gates are open.
- Fixed: multi-select information gain could go a hair below zero near certain inclusion.
- Ontology: 183 axes in 30 modules (was 154 in 27). New gated modules Collection (catching, taming and recruiting),
  Relationships (affinity, romance, social time) and Player creation (editors, sharing, creator rewards), each behind
  a presence gate in the systems checklist, and new axes for racing, sports, rhythm, fighting, card, party, horror,
  puzzle and strategy games. 85 archetypes (was 48), among them creature collector, life sim, social RPG, looter
  shooter, tactical shooter, character action, auto battler, tower defense, sports management, detective, co-op and
  asymmetric horror, traditional roguelike, wargame and gacha RPG. 72 tension rules (was 35).
- Selection: the top-3 random pick draws only from the best phase, so a lone frame or gate question no longer loses
  to detail questions round after round (one simulated user hit the 60-question cap this way). While the systems
  checklist can settle presence gates, they are not also asked one by one. A gate whose module may not apply waits
  while a question that decides it can still be asked. With the larger ontology, simulated hybrid users settle the
  core more often (79 of 80, was 72) with fewer frame and gate questions (16 to 17, was 18 to 19), and none goes past 48.
- Library: 962 verified comparisons (was 653) across 979 games, from 1009 written. Every axis of the new modules
  and genre axes is covered, most of the 128 unverified candidates were checked (verified, corrected or swapped for a game whose
  mechanic a source confirms), and 2020s games rose to 13.4%. Thin bipolar axes (under 4) fell from 10 to 2; 20 axes
  are still under the new aim of 6.
- Brief: each pillar states what it commits the build to and what it rules out; the core loop adds act, reward,
  invest and return beats; each comparable title says why it is listed; scope sizes every module to build (S, M or L
  with cost drivers) against what the team and timeline carry and gives a verdict (fits, tight or over). New sections:
  a prototype plan (greybox experiments for up to three open design questions plus a spike per unanswered risk) and
  next steps. Frame questions go to next steps rather than prototypes. The decision log is now section 14.
- `versus_start` returns `pitchHints`: facts the pitch seems to state (genre, form, platform, players, dimension and
  presence gates such as "no combat", "creature collector" or "level editor"), each with the phrase that matched, plus
  archetypes whose exemplar games the pitch or known games name. Matching is whole-phrase keyword matching, so the
  agent confirms each hint before recording it; nothing is recorded automatically. Skills, prompts and AGENTS.md use
  them, and show the scope verdict and prototype plan when the brief is ready.
- Demo: keyboard play (1 to 4 pick or toggle, Enter continues a checklist, U don't know, S skip, Z undo), with a key
  hint that hides on touch screens.
- Genre conventions (#32): `src/data/conventions.json` holds 509 conventions, 4 to 6 per archetype for all 85, each
  with the games that set the expectation and, for 308 of them, the axis and pole it corresponds to. The brief's genre
  section lists them for the closest archetype (and the second when it holds 20% or more), marked kept, broken
  (only when the user decided otherwise or ruled the module out) or undecided. Data validation checks coverage, ids,
  axes and poles.
- Synergies (#35): `src/data/synergies.json` holds 33 rules for combinations of positions known to reinforce each
  other, each with the games that prove it, in the tension rule format. They count positions the user decided and
  ones the evidence makes confident (0.7 clarity), and the brief lists them under the pillars as "What reinforces
  what". In simulation 71 of 85 archetypes get at least one.
- Library (#34): 983 verified comparisons. Every bipolar axis has at least 4 verified (ui.diegesis and audio.music were
  at 3); 11 axes are at 5, one short of the aim of 6. Unverifiable candidates were swapped for games a fetched
  source confirms, and two items whose sources only implied an absence went back to unverified.
- The brief collapses whitespace and line breaks in the title and pitch, so a blank or multi-line title no longer breaks
  the Markdown heading; a blank pitch leaves out the "Original pitch" sentence.
