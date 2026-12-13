# Robust and comprehensive: five steps

Requested 2026-12-13: make game-design-versus far more robust and comprehensive, across the engine, the ontology, the
library, the brief and the demo and agent experience.

## Constraint

Interview length stays as it is: stop recommended from 48 questions, always from 60. A fuller ontology must not make
interviews longer; it leans on gating and better question selection instead.

## Approaches considered

- Grow everything at once, then tune. Rejected: data growth hides scoring and gating regressions.
- Library first. Rejected: new axes would need a second round of comparisons.
- Engine harness, then ontology, library, brief, demo (chosen). Each step makes the next safer: the harness catches
  what new data breaks, the library covers the final ontology once, and the brief draws on both.

## Steps

1. Tougher engine. Property tests (fast-check) on the math, gating, whole sessions and imports; an ideal user for
   every archetype must converge within 36 questions with its archetype in the top 3 and nothing irrelevant asked;
   hybrid users keep headroom under 48; a performance budget per step; a nightly deep sweep.
2. Deeper ontology. Find genres and design areas the ontology misses, add gated axes and modules, grow archetypes
   toward 80 and tension rules toward 70. Every new module sits behind a gate or flag so unrelated games never see it.
   The step 1 tests are the acceptance bar.
3. Bigger library. Verify hidden candidates, cover every new axis, raise the floor per bipolar axis to 6 comparisons,
   push toward the 1000 stretch target.
4. Richer brief. Design pillars, a core loop outline, scope and risk estimates, comparable titles with why each fits,
   and a prototyping plan for open questions.
5. Demo and agent experience. Accessibility, mobile, resume, and tighter prompts and skills.

Each step lands on main with `npm run check` green and the bundle rebuilt.

## Step 1 baseline (measured before the step 2 changes)

- Ideal users: 48 of 48 archetypes converge (22 to 35 questions, own archetype first) after two fixes.
- Hybrids, seeds 1 to 40: module mix median 40, core settled 38/40 at median 36; axis mix median 48, core settled
  34/40 at median 40. Phase split roughly 18 to 19 frame and gate questions, 12 to 16 core, 10 detail.

## Step 2 result

- 183 axes in 30 modules, 85 archetypes, 72 tensions. New modules: collection, relationships, creation.
- All 85 archetypes converge for an ideal user (own archetype in the top 3 within 36 questions, nothing irrelevant).
- Hybrids, seeds 1 to 40: module mix median 44, max 48, core settled 40/40; axis mix median 44, max 48, core settled
  39/40. Frame and gate questions about 16 to 17. Selection fixes that paid for the growth: phase-aware top-3 draw,
  presence gates only through the checklist while it applies, and gates wait for the questions that decide them.
- 36 bipolar axes are below 4 comparisons (the new ones have none yet): step 3.
