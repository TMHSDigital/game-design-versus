# Edge-case sweep: design

Date: 2026-11-29. Project 1 of 2. Project 2, a quality-of-life feature batch, gets its own design after this one ships.

## Intent

The owner wants game-design-versus to be more comprehensive, with edge cases covered. The project ships 14 MCP
tools, a browser demo and an event-sourced engine. New tools landed quickly (`versus_reply`, `versus_revise`,
`versus_import`, `versus_delete`), and each was tested on its own happy path and a few error cases. Nobody has
tested how they combine: undo after a revise, a reply to a tension that a later revise removes, an import of a
session that was revised, a round full of "not sure", and so on.

This project finds those failures by machine instead of by guessing, then fixes them. It comes before the QoL batch
because two planned features (changing an earlier answer in the demo, loading a session file into the demo) sit on
exactly the code this sweep tests.

## Goals

1. **A randomized session explorer.** A seeded test plays many sessions through the service layer (the same
   functions the MCP tools call). It mixes every kind of action, valid and invalid, and checks invariants after
   every step. A failure prints the seed and the action list so it replays exactly.
2. **Targeted edge-case tests** for the boundaries listed below. Random play rarely reaches these.
3. **Fix every real bug the sweep finds**, each with a regression test. A bug too large to fix in this project is
   filed as a GitHub issue instead.
4. **Clear errors, never crashes or corrupt state.** Every bad input returns a readable error, and the session file
   on disk stays loadable and unchanged by the rejected part.

## Non-goals

- New user-facing features. Those belong to project 2.
- Retuning engine calibration: question choice, clarity weights, stop thresholds. The sweep checks that the numbers
  are valid, not that they are good.
- Library content (thin axes, verifying comparisons).
- Browser or UI testing of the demo. The demo's engine wrapper (`src/web/demo.ts`) is covered; its DOM is not.
- Concurrency between two processes writing the same session. Writes are atomic renames, so the last writer wins.
  That is accepted, and documenting it is enough.

## Anti-goals

- A suite so slow or flaky that people skip `npm run check`. The CI run must be deterministic and add no more than
  about 20 seconds.
- Weakening existing assertions or snapshots to make the explorer pass.
- A new runtime dependency. A dev dependency is allowed only if hand-rolled code would clearly be worse (see
  Approaches).

## Constraints

- Every change under `src/` needs `npm run build` so the committed bundle stays fresh; CI fails otherwise.
- No emojis and no em dashes, including in test names and error messages.
- Work goes straight to `main`: one focused commit per bug fix, plus commits for the harness and the targeted tests.
- CI runs Node 20, 22 and 24 on Ubuntu and Windows, so paths and temp directories must be portable.
- Tests set `GDV_HOME` to a temp directory, following `test/engine/store-brief.test.ts`.

## Approaches considered

1. **Hand-rolled seeded explorer (picked).** Use the engine's own `mulberry32`/`hashSeed` PRNG, a small action
   generator, and invariant checks after each step. There is no new dependency, the style matches
   `runHybrid` in `src/engine/simulate.ts`, and a seed replays exactly. Shrinking is manual: the failure report gives
   the action list, and the test is easy to trim by hand.
2. **fast-check property testing.** You get automatic shrinking to a minimal failing sequence, and model-based
   testing (`fc.commands`) fits this problem well. The cost is a new dev dependency, plus a second style of
   randomness next to the engine's PRNG. Worth it only if manual trimming turns out painful, so it stays a fallback.
3. **Only hand-written edge-case tests.** This is cheap and readable, but it covers only the combinations someone
   thinks of, which is the gap this project exists to close.

## Design

### Part A: session explorer (`test/engine/explore.test.ts`, helpers in `test/engine/explore.ts`)

Each run creates a session with `startSession`, then takes N random actions (N between 5 and 80) through the
service functions in `src/service.ts`. Action mix, weighted toward realistic play:

| Action | Variants |
| --- | --- |
| `next` | count 1 to 4; sometimes 0 or 5 (invalid) |
| `answer` | a valid option, `blend`, `unsure`, `no_pref`, `neither` with a note, `skip`, a multi `selected` subset or `[]`, a lean 0 to 100; invalid: an unknown questionId, an already answered id, a key that is not an option, `blend` on a categorical axis, `selected` on a single-choice question; several answers in one call, some valid and some not |
| `set` | a valid value for a random axis; invalid: an unknown axis, a pole not on the axis, the wrong type; confidence at the edges (0, 1) |
| `ask` | an existing axis, or a `customAxis` |
| `revise` | an axis with history, with or without a new value; invalid: an unknown axis, an axis with nothing recorded, a value on a custom axis |
| `reply` | an active tension, with each stance; invalid: an inactive tension, an empty response |
| `undo` | steps 1 to 3, `round: true`, more steps than there are events |
| `export/import` | export the log, import it, then continue on the imported id |
| `brief` | markdown and json, in memory (no `outPath`) |

The service writes through the real fs store into the temp `GDV_HOME`.

**Invariants checked after every action:**

1. No action throws an uncaught exception. Invalid input comes back as a thrown `Error` with a message, or in an
   `errors` array, matching what that tool already does.
2. The session file still loads, and `foldSession` on its events does not throw.
3. **Rejection leaves no trace.** If an action is fully rejected, the event log is byte-identical to before. A
   partly rejected `answer` adds events only for its valid answers.
4. **Undo is exact.** Folding the log after `undo` gives the same state as folding the log with those events
   removed. This is compared on a normalized projection of `SessionState`: axis values and applicability, module
   status, tensions, tension replies, question count.
5. **Revise then undo restores.** A `revise` followed by `undo` (1 step) returns the projected state from before the
   revise.
6. **Import round trip.** Importing an export gives the same projected state and the same JSON brief, apart from
   the session id, title and timestamps.
7. **Numbers are valid.** Every posterior is finite, non-negative and sums to 1 (tolerance 1e-9); clarity, overall
   and per module, lies in [0, 1]; `core.settled <= core.total`.
8. **Gating is respected.** `next` never returns a question on an axis whose module is `skipped`, and never returns
   more than `clamp(count, 1, 4)` questions. From `ENGINE.maxQuestions` (60) on, `stopRecommended` is always true
   (60 is a soft stop: the user may keep refining, and `next` still returns questions).
9. **The brief renders cleanly.** Markdown and JSON briefs render without throwing and never contain `undefined`,
   `NaN`, `[object Object]`, an em dash or an emoji.
10. `status` and `list` agree with the session: `list({query: id})` finds it, and its question count matches.

**Run counts and replay:**

- CI runs 150 sessions with fixed seeds 1 to 150. Budget about 20 seconds; lower the count if it is slower on the
  Windows runners.
- `GDV_EXPLORE_RUNS=5000 npm test -- explore` runs a deep local sweep with fresh seeds. `GDV_EXPLORE_SEED=1234`
  replays one seed.
- On failure the test prints the seed, the index of the failing step, the invariant that broke, and the full action
  list as JSON, so the bug can become a hand-written regression test.

### Part B: targeted edge-case tests (`test/engine/edges.test.ts`)

Boundaries that random play rarely reaches:

- **Pitch and start:** empty or whitespace-only pitch; a very long pitch (10,000 chars); non-ASCII title and pitch;
  `knownGames` naming games not in the library; contradictory `constraints`.
- **Extreme sessions:**
  - every answer `unsure`;
  - every answer `skip`;
  - every answer `no_pref`;
  - every module gated off via `versus_set` (`combat.presence=none`, `econ.presence=none`, and so on), then
    `next` and `brief`;
  - running to the 60-question cap, then calling `next` and `answer` again.
- **Undo edges:** undo on a fresh session (only the start event); undo with `steps` greater than the event count;
  `round: true` when the last events were `set` (no batch); undo past an import boundary.
- **Revise edges:** revise the same axis twice in a row, then undo twice; revise an axis whose module the revise
  itself gates off; revise after a reply to a tension the revise removes (the reply should stay in the log and drop
  out of the brief's risks).
- **Reply edges:** reply twice to the same tension (decide: the last reply wins, or reject; see "Left to the
  builder"); reply, then undo.
- **Import, malformed files** (each must be rejected with a clear error, and nothing written):
  - not JSON;
  - the wrong `format`;
  - `version: 2`;
  - no events;
  - a first event that is not `start`;
  - two `start` events;
  - an unknown event type;
  - an `answer` whose option key is not in its question;
  - a negative or float `issued`;
  - a 20 MB file;
  - a prototype-pollution key (`__proto__`) in an event.
- **Store edges:** a corrupted JSON session file in `sessions/` (`list` skips it and other sessions still list);
  a file with `schemaVersion` newer than supported; a session id that fails `ID_RE` (`../x`, uppercase, 3 chars);
  `versus_delete` when an archive copy of that id already exists.
- **Catalog and list:** `limit` 0, negative and huge; a `query` with regex metacharacters (`.*(`); an empty
  `GDV_HOME`.
- **Demo wrapper (`src/web/demo.ts`):** restore from a tampered snapshot in localStorage form (missing fields, a
  wrong first event). It should fall back to a fresh start, not throw.

### Part C: fixing what the sweep finds

- Each real bug gets one commit on `main` with a regression test (usually the trimmed explorer case moved into
  `edges.test.ts`), rebuilt bundle and `npm run check` passing.
- When the fix is a behavior decision with more than one reasonable answer, pick the one that matches the nearest
  existing behavior, and note the choice in the commit message and the CHANGELOG.
- A bug that needs a redesign, or is out of scope (calibration, UI), is filed as an issue with the replay seed.

## Decided

- Approach 1 (hand-rolled seeded explorer), no new dependency. fast-check is the fallback only if manual trimming
  proves painful.
- The sweep comes before the QoL batch.
- The explorer drives the service layer, not the MCP stdio transport. Transport is already covered by
  `test/mcp/stdio.test.ts`, and the service layer is about 100x faster.
- Concurrent writers are out of scope; last writer wins is documented.
- **60 questions is a soft stop, not a hard cap** (owner's decision). The code already behaves this way;
  `README.md` (Stopping row) and `CHANGELOG.md` are reworded so they no longer promise a hard cap.

## Calls made after the builder check

- **Where invalid input is rejected.** The MCP zod schemas stay the first line. The service layer also has to be
  safe on its own, because the demo calls the engine without zod. The service rejects a non-finite or
  out-of-range `confidence` (outside [0, 1]) and `lean` (outside [0, 100]) with a clear error. `next` keeps clamping
  `count` to 1 to 4; that is documented behavior, not an error. The explorer generates both kinds of bad input:
  - schema-level: parsed through the tool's zod input schema first, where a schema rejection counts as "rejected";
  - service-level: passed straight to the service.

  Invariant 8 becomes "never more than `clamp(count, 1, 4)` questions". Confidence 0 and 1 are valid edge values.
- **Demo restore.** `VersusDemo.restore` keeps throwing a clear error on a bad snapshot; the existing assertion in
  `test/web/demo.test.ts` stays, and the fresh-start fallback stays in `site/demo.ts`. Restore additionally
  validates the events with the same schema `parseSessionExport` uses, so a malformed event fails at restore
  instead of later in `next` or `brief`.
- **Undo across an import.** Allowed. An import continues the same interview under a new id, so undo walks back
  into the imported history. One test covers it; no new event type.

## Left to the builder

- The exact action weights and the shape of the projected state used for comparison.
- Whether a second reply to the same tension replaces the first or is rejected. Pick whichever matches how `set`
  treats a repeated fact, and record the choice.
- The 20 MB import limit: if there is no size limit today, add one in `importSession` (path) and in the tool's
  `snapshot` input.
- Splitting the work into commits: harness first (it may fail at first, so land it with known failures marked
  `it.fails` or fix them in the same series), then targeted tests, then fixes.
- Whether to add a README "Development" line about `GDV_EXPLORE_RUNS`.
