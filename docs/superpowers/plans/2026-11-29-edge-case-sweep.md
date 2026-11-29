# Edge-case Sweep Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Find and fix edge-case bugs in the session engine and service layer with a seeded random session explorer
and targeted boundary tests.

**Architecture:** A test-only explorer (`test/engine/explore.ts`) drives the real service functions in
`src/service.ts` against a temp `GDV_HOME`, taking random valid and invalid actions and checking ten invariants after
each step. Targeted tests (`test/engine/edges.test.ts`) cover boundaries random play rarely reaches. The bugs found
are fixed one commit each.

**Tech Stack:** TypeScript, vitest 4, zod 4, the engine's own `mulberry32`/`hashSeed` PRNG (`src/engine/prng.ts`).

**Spec:** `docs/superpowers/specs/2026-11-29-edge-case-sweep-design.md`

## Global Constraints

- No new runtime dependency; no new dev dependency unless manual trimming proves painful (then fast-check).
- No emojis and no em dashes anywhere, including test names and error messages.
- After any change under `src/`, run `npm run build`. The committed bundle `plugins/game-design-versus/server/index.js` must match, or CI fails.
- Commit straight to `main`, one focused commit per task or per bug fix, staged by path. End each message with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. `git pull --rebase origin main` then `git push origin main`.
- `npm run check` must pass before every commit. The explorer must add no more than about 20 s to the CI run and must
  be deterministic.
- Tests that touch the store set `GDV_HOME` to a `mkdtempSync` dir in `beforeAll` and restore it in `afterAll`
  (pattern: `test/engine/store-brief.test.ts:17-26`).
- 60 questions is a soft stop: `next` keeps returning questions past 60; only `stopRecommended` is forced true.
- Never weaken an existing assertion or snapshot to make a new test pass.

## Review Focus

1. **A partly rejected `versus_answer` batch.** The valid answers must be recorded and the invalid ones must leave no
   event. Pinned by explorer invariant 3 and the edges test `partial answer batch records only valid answers` (Task 5).
2. **Pending questions after undo or revise.** `undo` clears `pending`, but `revise` does not. Answering a question
   issued before a revise that gated its module off must not throw. Pinned by the edges test
   `answering a pending question whose module a revise gated off` (Task 5).
3. **Import of a log with `undo` events and a trailing `retract`.** It must replay to the same state. Pinned by
   invariant 6, since the explorer exports after undo and revise steps (Task 4).
4. **NaN reaching the math.** A `confidence` or `lean` of NaN or Infinity must be rejected before it reaches
   `evidenceFromValue`. Pinned by Task 1 tests.
5. **Whitespace-only or 10,000-character pitch and title.** These must flow into the brief without breaking
   Markdown or showing `undefined`. Pinned by the edges test `extreme pitch text renders in the brief` (Task 5).

---

### Task 1: Service-level number and size validation

**Files:**
- Modify: `src/service.ts` (`setFact`, `revise`, `answer`, `importSession`)
- Create: `test/engine/edges.test.ts` (Task 5 grows this file)
- Rebuild: `plugins/game-design-versus/server/index.js`

**Interfaces:**
- Produces: `export const MAX_IMPORT_BYTES = 20 * 1024 * 1024` in `src/service.ts`. Error message shapes:
  - `confidence must be a number from 0 to 1`
  - `<questionId>: lean must be a number from 0 to 100`
  - `session file is larger than 20 MB`

- [ ] **Step 1: Write the failing tests** in `test/engine/edges.test.ts` under `describe('service input validation')`.
  Use the temp `GDV_HOME` setup and `const k = knowledge()`.

```ts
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
  const [q] = svc.next(k, id, 1).questions; // pick a question whose axis is binary; loop next/skip until one is
  const r = svc.answer(k, id, [{ questionId: q.questionId, choice: 'a', lean: 150 }]);
  expect(r.recorded).toBe(0);
  expect(r.errors[0]).toContain('lean must be a number from 0 to 100');
});
it('rejects a session file larger than 20 MB', () => {
  const big = '{"events":[' + ' '.repeat(MAX_IMPORT_BYTES) + ']}';
  expect(() => svc.importSession(k, { snapshot: big })).toThrow('session file is larger than 20 MB');
  // and the same through `path` with the file written to the temp dir
});
```

- [ ] **Step 2: Run** `npx vitest run test/engine/edges.test.ts`. Expected: these 3 tests FAIL.
- [ ] **Step 3: Implement.**
  - Add a private `checkConfidence(c: number | undefined)` and call it at the top of `setFact` and `revise` (when
    defined).
  - In `answer`, push the lean error and `continue` when `a.lean !== undefined && !(Number.isFinite(a.lean) && a.lean >= 0 && a.lean <= 100)`.
  - In `importSession`:
    - with `path`, check the size with `statSync(p).size > MAX_IMPORT_BYTES` before reading;
    - with a string `snapshot`, check `Buffer.byteLength(raw) > MAX_IMPORT_BYTES`;
    - with an object snapshot, check `JSON.stringify` length.
- [ ] **Step 4: Run** `npx vitest run test/engine/edges.test.ts`. Expected: PASS.
- [ ] **Step 5: Run** `npm run check`. Expected: all green (it rebuilds the bundle).
- [ ] **Step 6: Commit** `src/service.ts`, `test/engine/edges.test.ts` and the bundle, with the subject "Validate confidence, lean and import size in the service layer".

### Task 2: Demo restore validates the snapshot schema

**Files:**
- Modify: `src/web/demo.ts:97-103` (`VersusDemo.restore`)
- Test: `test/web/demo.test.ts`
- Rebuild: bundle (only if `npm run build` changes it; the site bundle builds in CI)

**Interfaces:**
- Consumes: `parseSessionExport(k, raw): { events; issued; warnings }` from `src/engine/transfer.ts`. It accepts the
  bare `{ events, issued }` snapshot.
- Produces: `restore` throws `Error` whose message starts with `not a saved demo session`, both for the existing
  first-event case and for any schema or replay failure.

- [ ] **Step 1: Write the failing test** `restore rejects a snapshot with a malformed event` in `test/web/demo.test.ts`:
  take a valid snapshot after `play(d, 3)`, delete `question` from its first `answer` event, and
  `expect(() => VersusDemo.restore(k, snap)).toThrow(/^not a saved demo session/)`. Also cover `issued: -1`, which
  must not throw: restore clamps it to 0 as the constructor does today. So strip `issued` before calling
  `parseSessionExport`, or pass `Math.max(0, issued|0)`.
- [ ] **Step 2: Run** `npx vitest run test/web/demo.test.ts`. Expected: the new test FAILS (it currently fails later or not at all).
- [ ] **Step 3: Implement.** Keep the existing first-event guard and its message. Then call
  `parseSessionExport(k, { events: snap.events, issued: <sanitized> })` in a try/catch and rethrow as
  `not a saved demo session: <inner message>`. Drop the bare `foldSession` call, because `parseSessionExport` replays.
- [ ] **Step 4: Run** `npx vitest run test/web/demo.test.ts`. Expected: PASS, including the existing assertion at line 125.
- [ ] **Step 5: Run** `npm run check`, then commit `src/web/demo.ts`, `test/web/demo.test.ts` (and the bundle if it changed) with the subject "Validate demo snapshots against the session schema on restore".

### Task 3: Export the tool input schemas

The explorer has to run schema-level invalid input through the same zod schemas the MCP tools use. Today they are
inline in `registerTools`.

**Files:**
- Create: `src/tools/inputs.ts`
- Modify: `src/tools/index.ts` (each `inputSchema:` literal becomes `inputSchema: TOOL_INPUTS.<name>`)
- Rebuild: bundle

**Interfaces:**
- Produces: `export const TOOL_INPUTS` in `src/tools/inputs.ts`, an object keyed by full tool name (`versus_start`,
  `versus_next`, `versus_answer`, `versus_ask`, `versus_set`, `versus_revise`, `versus_reply`, `versus_status`,
  `versus_undo`, `versus_list`, `versus_brief`, `versus_catalog`, `versus_import`, `versus_delete`). Each value is the
  existing `z.object(...)`, moved unchanged together with its `.describe()` text. Also
  `export type ToolName = keyof typeof TOOL_INPUTS`.

- [ ] **Step 1: Move** every `inputSchema` object into `TOOL_INPUTS`, byte for byte, along with the shared `sessionId` schema.
- [ ] **Step 2: Run** `npm run check`. Expected: green. `test/mcp/stdio.test.ts` proves the tool list and schemas are unchanged.
- [ ] **Step 3: Add** a test `TOOL_INPUTS covers every registered tool` in `test/mcp/stdio.test.ts`: the sorted
  `Object.keys(TOOL_INPUTS)` equals the sorted tool names the server lists.
- [ ] **Step 4: Run** `npm run check`, then commit with the subject "Move MCP tool input schemas into src/tools/inputs.ts".

### Task 4: Session explorer

**Files:**
- Create: `test/engine/explore.ts` (generator, runner, invariants; no `it` calls)
- Create: `test/engine/explore.test.ts`

**Interfaces:**
- Consumes:
  - `TOOL_INPUTS` (Task 3);
  - everything in `src/service.ts`;
  - `foldSession`, `claritySummary` and `effectiveEvents` from `src/engine/session.ts`;
  - `mulberry32` and `hashSeed` from `src/engine/prng.ts`;
  - `loadSession` from `src/store/fs-store.ts`.
- Produces:
  - `type Action = { tool: ToolName; input: unknown; expect: 'valid' | 'schema-invalid' | 'service-invalid' | 'either' }`
  - `function generateAction(k: Knowledge, rand: () => number, ctx: ExploreContext): Action`. Here `ExploreContext`
    holds `{ sessionId: string; pending: Question[]; exportedSnapshot?: unknown }`.
  - `function runExplore(k: Knowledge, seed: number, steps: number): { ok: true } | { ok: false; seed: number; step: number; invariant: string; detail: string; actions: Action[] }`
  - `function project(k: Knowledge, s: SessionState): Projection`. `Projection` is a plain JSON value:
    - `axes`: sorted `[id, { status, applicable, dist, poleDist, selected }]` with numbers rounded to 1e-9;
    - `modules`: sorted `[id, status]` from `claritySummary`;
    - `tensions`: sorted ids;
    - `replies`: sorted `[id, response, stance]`;
    - `questionCount`.

**Action generation** follows the table in spec Part A. For `schema-invalid` actions the runner calls
`TOOL_INPUTS[tool].safeParse(input)` and requires `success === false`; it never calls the service. For every other
action the runner parses with the schema first (it must succeed), then calls the service function.
`versus_import` runs on the session's own export (`buildSessionExport` from the session file's events and
`issued`), then the explorer continues on the new id. `versus_brief` is called without `outPath`.

**Invariants**, checked after each action (numbering as in the spec):

1. Nothing throws except `Error` with a non-empty message.
2. The session reloads and folds.
3. A rejection leaves `events` deep-equal to before; a partial `answer` adds exactly `recorded` events.
4. After `undo` with `n = r.undone`, `project(fold(events))` equals `project(fold(effectiveEvents(before).slice(0, -n)))`.
5. A `revise` immediately followed by `undo` equals the projection before the revise.
6. `project` of the imported session equals the source projection; their `buildBrief` JSON is equal after deleting
   `title`, `sessionId` and timestamp fields.
7. Every `dist`, `poleDist` and `archetypePost` is finite, at least 0 and sums to 1 within 1e-9. Every clarity is in
   [0, 1]. `core.settled <= core.total`.
8. `next` returns at most `clamp(count, 1, 4)` questions, none on an axis whose module is `skipped`. If
   `questionCount >= 60` then `stopRecommended` is true.
9. The markdown and JSON brief contain none of `undefined`, `NaN`, `[object Object]` or U+2014. For emoji, reuse
   `findForbiddenChars` from `src/engine/validate.ts`.
10. `list({ query: id })` includes the session, and its `questionCount` matches the fold.

- [ ] **Step 1: Write `explore.test.ts`.**
  - Read `runs = Number(process.env.GDV_EXPLORE_RUNS ?? 150)` and `seedEnv = process.env.GDV_EXPLORE_SEED`.
  - For the fixed seeds 1..runs (or only `seedEnv`), run `runExplore(k, seed, 5 + (hash % 76))`. When
    `GDV_EXPLORE_RUNS` is set, use fresh seeds from `Date.now()`.
  - On failure, `expect.fail` with a message holding the seed, the step, the invariant, the detail and
    `JSON.stringify(actions)`.
- [ ] **Step 2: Implement `explore.ts`**, then run `npx vitest run test/engine/explore.test.ts`. Expected: it runs to
  completion. Failures are expected at this point. Record each distinct failure (seed, invariant, minimal action
  list) in `.claude-reports/tmp/explore-failures.md`; that folder is git-ignored.
- [ ] **Step 3: Time it.** Run `npx vitest run test/engine/explore.test.ts --reporter=verbose` and check the duration.
  If it takes more than 15 s locally, lower the default `runs` until it is under 15 s (Windows CI is slower).
- [ ] **Step 4: Prove the harness can catch bugs.** Temporarily break `undo` in `src/service.ts` (push one fewer
  `undo` event) and confirm invariant 4 fails with a replayable report. Revert the change.
- [ ] **Step 5: Commit** the harness. Wrap each currently failing seed in its own `it.fails(...)` with a comment
  naming the failure, so `npm run check` stays green. Run `npm run check`, then commit with the subject "Add seeded session explorer for service-layer invariants".

### Task 5: Targeted edge-case tests

**Files:**
- Modify: `test/engine/edges.test.ts`
- Modify: `test/web/demo.test.ts` (only the demo edge cases)

**Interfaces:**
- Consumes: the service functions, `parseSessionExport`, `listSessions`, `archiveSession`, `sessionsDir`,
  `archiveDir`, `ENGINE.maxQuestions`.

Write each test from spec Part B, plus the two Review Focus items above. When a test fails because of a real bug, mark it
`it.fails` and add it to `.claude-reports/tmp/explore-failures.md`. Do not fix bugs in this task. These expectations
are pinned here:

- [ ] **Step 1: Pitch and start tests.**
  - `extreme pitch text renders in the brief`: whitespace pitch, 10,000-char pitch, non-ASCII title. The brief
    markdown contains the title, and no `undefined`.
  - `knownGames outside the library start fine`.
  - `contradictory constraints are rejected or recorded, never thrown as a TypeError`: an unknown team throws the
    existing `unknown team` error.
- [ ] **Step 2: Extreme session tests.**
  - Run 30 questions answered all `unsure`, all `skip`, then all `no_pref`. Each brief renders, and `status` works.
  - `every module gated off`: `set` each `*.presence` gate axis to its "none" pole, using `versus_catalog` to find
    them. Then `next(4)` returns only questions on still-applicable axes, and `brief` renders.
  - `past 60 questions`: answer with the first option until `questionCount` is 62. `stopRecommended` stays true from
    60, and `next`, `answer` and `brief` keep working.
- [ ] **Step 3: Undo tests.**
  - On a fresh session, `undo` throws `nothing to undo`.
  - `steps: 999` undoes exactly the undoable count.
  - `round: true` after a `set` undoes 1.
  - `undo walks back into imported history`: import, then undo, removes the last event from before the import.
- [ ] **Step 4: Revise tests.**
  - Revise the same axis twice, then undo twice: the state equals the state before both.
  - `revise that gates off its own module` reports that module in `skippedModules`.
  - `reply survives a revise that removes its tension`: the log keeps the reply, and the brief risks do not list it.
  - `answering a pending question whose module a revise gated off`: either recorded or rejected with an error, but
    never thrown.
- [ ] **Step 5: Reply tests.**
  - `second reply to the same tension replaces the first in the brief`: the last reply wins, which matches the
    `tensionReplies` Map and repeated `set`.
  - Reply then undo removes the reply.
- [ ] **Step 6: Import tests.** Each case throws an error starting `not a game-design-versus session` or
  `session file is larger`, and `listSessions().length` is unchanged:
  - non-JSON;
  - the wrong `format`;
  - `version: 2`;
  - `events: []`;
  - an `answer` as the first event;
  - two `start` events;
  - an unknown event type;
  - an answer key that is not in its question (expect a replay error or a clear rejection);
  - `issued: -1` and `issued: 1.5`;
  - 20 MB;
  - an event carrying `"__proto__": {"polluted": true}`: afterwards `({} as any).polluted` is `undefined`, whether
    the import succeeds or not.
- [ ] **Step 7: Store tests.**
  - `list skips a corrupted session file`: write `{bad` into `sessionsDir()`; `list` still returns the others.
  - A `schemaVersion: 99` file is skipped by `list`, and `loadSession` throws `newer than this server supports`.
  - The ids `../x`, `ABCD` and `abc` throw `invalid session id`.
  - `archive when the archive copy exists` throws `already exists`, and the session stays listed.
  - `partial answer batch records only valid answers`.
- [ ] **Step 8: Catalog and list tests.**
  - `list({limit: 0})` returns `[]` with the right `total`. `limit: -1` and `limit: 1e9` must not throw.
  - `catalog({query: '.*('})` does not throw (plain substring match).
  - `list` with an empty `GDV_HOME` returns `{ sessions: [], total: 0 }`.
- [ ] **Step 9: Run** `npm run check`. Expected: green, with the known failures marked `it.fails`. Commit `test/engine/edges.test.ts` and `test/web/demo.test.ts` with the subject "Add targeted edge-case tests for sessions, import and store".

### Task 6: Fix the recorded failures

Repeat for each entry in `.claude-reports/tmp/explore-failures.md`, most severe first: crashes and corrupt state,
then wrong state, then cosmetic.

- [ ] **Step 1:** Turn the failure into a plain regression test in `edges.test.ts` with the trimmed action list,
  and remove its `it.fails` marker. Confirm it fails.
- [ ] **Step 2:** Fix the root cause in `src/`. When more than one behavior is reasonable, pick the one closest to
  existing behavior and state it in the commit body.
- [ ] **Step 3:** Run `npm run check`. Expected: green, and the explorer seed that found it now passes.
- [ ] **Step 4:** Commit the fix, its test and the bundle with a subject that names the behavior (for example "Keep pending questions answerable after a revise").
  Add a CHANGELOG line if users can see the change.
- [ ] **Step 5:** A failure that needs a redesign or is out of scope (calibration, UI) is filed as a GitHub issue
  with the seed and action list, using `gh issue create --repo TMHSDigital/game-design-versus`. Its `it.fails`
  marker stays, with the issue number in a comment.

Done when no `it.fails` remains except those linked to filed issues, and
`GDV_EXPLORE_RUNS=3000 npx vitest run test/engine/explore.test.ts` passes locally.

### Task 7: Documentation

**Files:**
- Modify: `README.md` (Stopping row at line 96, Development section, and a note under the session storage section)
- Modify: `CHANGELOG.md:25-27` and new bullets

- [ ] **Step 1: README Stopping row.** Replace "60 is a hard cap" with: "From 60 questions the stop is always
  recommended, but the user can keep refining."
- [ ] **Step 2: CHANGELOG.** Replace "and 60 questions is the hard cap" with "and from 60 questions the stop is
  always recommended". Add bullets for:
  - the confidence, lean and 20 MB import limits;
  - demo restore validation;
  - the explorer;
  - each user-visible fix from Task 6.
- [ ] **Step 3: README Development.** Add one line: `GDV_EXPLORE_RUNS=5000 npx vitest run test/engine/explore.test.ts`
  runs a deep random sweep, and `GDV_EXPLORE_SEED=<n>` replays one seed.
- [ ] **Step 4: README storage note.** Two processes writing the same session: the last write wins (writes are
  atomic renames).
- [ ] **Step 5: Check** for em dashes with `grep -c $'2014' README.md CHANGELOG.md` (expect 0 for both), run
  `npm run check`, then commit with the subject "Document the soft stop, input limits and explorer".
