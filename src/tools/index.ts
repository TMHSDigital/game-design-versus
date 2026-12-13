import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { Knowledge } from '../engine/data';
import * as svc from '../service';
import { TOOL_INPUTS } from './inputs';

const askOption = z.looseObject({ label: z.string(), description: z.string(), preview: z.string().optional() });
const QuestionOut = z.looseObject({
  questionId: z.string(),
  axis: z.string(),
  module: z.string(),
  format: z.enum(['comparison', 'poles']),
  comparisonId: z.string().optional(),
  prompt: z.string(),
  askUserQuestion: z.looseObject({ question: z.string(), header: z.string().max(12), multiSelect: z.boolean(), options: z.array(askOption).min(2).max(4) }),
  moreOptions: z.array(askOption).optional(),
  answerMap: z.record(z.string(), z.string()),
});
const Summary = z.looseObject({
  sessionId: z.string(),
  questionCount: z.number(),
  overallClarity: z.number(),
  stopRecommended: z.boolean(),
  stopReasons: z.array(z.string()),
  core: z.looseObject({ settled: z.number(), total: z.number() }),
  coreReady: z.boolean(),
  modules: z.array(z.looseObject({ module: z.string(), clarity: z.number(), status: z.string() })),
  topArchetypes: z.array(z.looseObject({ id: z.string(), label: z.string(), p: z.number() })),
  settled: z.array(z.string()),
  tensions: z.array(z.looseObject({ id: z.string(), severity: z.string(), message: z.string(), probe: z.string() })),
});

type Result = { content: { type: 'text'; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

function ok(text: string, data: object): Result {
  return { content: [{ type: 'text', text }], structuredContent: JSON.parse(JSON.stringify(data)) as Record<string, unknown> };
}
function fail(e: unknown): Result {
  const msg = e instanceof Error ? e.message : String(e);
  console.error(`[gdv] tool error: ${msg}`);
  return { content: [{ type: 'text', text: `Error: ${msg}` }], isError: true };
}
function guard<A>(fn: (a: A) => Result): (a: A) => Result {
  return (a: A) => {
    try {
      return fn(a);
    } catch (e) {
      return fail(e);
    }
  };
}

function summaryText(s: svc.SessionSummary): string {
  return [
    `Session ${s.sessionId}${s.title ? ` (${s.title})` : ''}: ${s.questionCount} questions, ${s.core.settled} of ${s.core.total} core decisions settled, overall clarity ${s.overallClarity}.`,
    `Closest archetypes: ${s.topArchetypes.map((a) => `${a.label} ${Math.round(a.p * 100)}%`).join(', ')}.`,
    s.settled.length ? `Settled: ${s.settled.slice(0, 6).join('; ')}.` : 'Nothing settled yet.',
    s.stopRecommended
      ? `Stop recommended: the brief is ready${s.stopReasons.length ? ` (${s.stopReasons.join('; ')})` : ''}. The user may keep going to refine details.`
      : `Keep going: ${s.stopReasons.join('; ')}.`,
  ].join('\n');
}

export function registerTools(server: McpServer, k: Knowledge): void {

  server.registerTool(
    'versus_start',
    {
      title: 'Start a design interview',
      description: 'Start a new this-or-that game design session. Returns a session summary plus pitchHints: facts the pitch seems to state (axis, value, because) found by keyword matching, and archetypes whose exemplar games it names. Nothing is recorded: confirm each hint fits what the user meant, record it with versus_set, then loop versus_next and versus_answer.',
      inputSchema: TOOL_INPUTS.versus_start,
      outputSchema: Summary,
    },
    guard((a) => {
      const s = svc.startSession(k, a);
      const h = s.pitchHints;
      const hints = [
        ...h.facts.map((f) => `- versus_set ${f.axis} = ${JSON.stringify(f.value)} (confidence ${f.confidence}): ${f.because}`),
        ...h.archetypes.map((x) => `- close to ${x.label}: ${x.because}`),
      ];
      return ok(hints.length ? `${summaryText(s)}\nPitch hints (confirm before recording):\n${hints.join('\n')}` : summaryText(s), s);
    }),
  );

  server.registerTool(
    'versus_next',
    {
      title: 'Next questions',
      description: 'Get up to 4 next questions, each from a different module. Render each askUserQuestion object verbatim with AskUserQuestion, then map the chosen label through answerMap and call versus_answer. moreOptions lists answers that did not fit the 4-option limit (for example Blend of both); they still map through answerMap when the user types them. Unanswered questions from the previous versus_next call expire; questions from versus_ask stay answerable.',
      inputSchema: TOOL_INPUTS.versus_next,
      outputSchema: z.looseObject({ questions: z.array(QuestionOut), summary: Summary }),
      annotations: { readOnlyHint: false },
    },
    guard((a) => {
      const r = svc.next(k, a.sessionId, a.count ?? 1);
      const text = r.questions.length
        ? r.questions.map((q, i) => `${i + 1}. [${q.questionId}] ${q.prompt}\n${[...q.askUserQuestion.options, ...(q.moreOptions ?? [])].map((o) => `   - ${o.label}: ${o.description}`).join('\n')}`).join('\n')
        : 'No questions left. Call versus_brief.';
      return ok(text, r);
    }),
  );

  server.registerTool(
    'versus_answer',
    {
      title: 'Record answers',
      description: 'Record answers to questions from versus_next or versus_ask. choice a/b/c/d picks an option; blend, neither (with note for Other text), no_pref, na (not in my game), unsure (the user does not know the games or cannot judge yet; the topic returns later in plain words) or skip. lean 0-100 refines a binary answer (0 = first pole). For multiSelect questions pass selected option keys.',
      inputSchema: TOOL_INPUTS.versus_answer,
      outputSchema: z.looseObject({
        recorded: z.number(),
        errors: z.array(z.string()),
        overallClarity: z.looseObject({ before: z.number(), after: z.number() }),
        moduleDeltas: z.array(z.looseObject({ module: z.string(), before: z.number(), after: z.number() })),
        unlockedModules: z.array(z.string()),
        skippedModules: z.array(z.string()),
        tensions: z.array(z.looseObject({ id: z.string(), severity: z.string(), message: z.string(), probe: z.string() })),
        followUpHints: z.array(z.string()),
        stopRecommended: z.boolean(),
        stopReasons: z.array(z.string()),
        core: z.looseObject({ settled: z.number(), total: z.number() }),
      }),
    },
    guard((a) => {
      const r = svc.answer(k, a.sessionId, a.answers);
      const lines = [`Recorded ${r.recorded} answer(s). Core decisions settled: ${r.core.settled} of ${r.core.total}. Clarity ${r.overallClarity.before} -> ${r.overallClarity.after}.`];
      if (r.unlockedModules.length) lines.push(`Unlocked: ${r.unlockedModules.join(', ')}.`);
      if (r.skippedModules.length) lines.push(`Skipped: ${r.skippedModules.join(', ')}.`);
      for (const t of r.tensions) lines.push(`Tension (${t.severity}): ${t.message} Probe: ${t.probe}`);
      for (const e of r.errors) lines.push(`Error: ${e}`);
      if (r.stopRecommended) lines.push(`Stop recommended: the brief is ready${r.stopReasons.length ? ` (${r.stopReasons.join('; ')})` : ''}. Offer to write it; the user may keep going.`);
      return ok(lines.join('\n'), r);
    }),
  );

  server.registerTool(
    'versus_ask',
    {
      title: 'Improvise a comparison',
      description: 'Register a comparison the agent improvised (marked unverified) on an existing axis or a new custom axis, and get a questionId to ask it. Use when the user explains a nuance the library does not cover.',
      inputSchema: TOOL_INPUTS.versus_ask,
      outputSchema: z.looseObject({ questionId: z.string(), question: QuestionOut }),
    },
    guard((a) => {
      const r = svc.ask(k, a.sessionId, a);
      return ok(`Registered ${r.questionId}: ${r.question.prompt}`, r);
    }),
  );

  server.registerTool(
    'versus_set',
    {
      title: 'Record a stated fact',
      description: 'Record something the user volunteered, without asking a question. value is a bin -2..2 (negative = first pole) or a pole id for binary axes, a pole id for categorical axes, or an array of pole ids for multi and rank axes.',
      inputSchema: TOOL_INPUTS.versus_set,
      outputSchema: z.looseObject({ axis: z.string(), status: z.string(), position: z.string(), clarity: z.number(), summary: Summary }),
    },
    guard((a) => {
      const r = svc.setFact(k, a.sessionId, a);
      return ok(`${r.axis}: ${r.position} (${r.status}, clarity ${r.clarity}).`, r);
    }),
  );

  server.registerTool(
    'versus_revise',
    {
      title: 'Revise an earlier answer',
      description: 'Change what the user said about one axis, however many rounds ago, without undoing later rounds. Every earlier answer, set and constraint on that axis is taken back (the decision log keeps them, marked revised). With value (same forms as versus_set) the axis takes that position; without value it is open again and versus_next can ask it. Reports modules the change unlocked or skipped. versus_undo takes a revise back.',
      inputSchema: TOOL_INPUTS.versus_revise,
      outputSchema: z.looseObject({ axis: z.string(), status: z.string(), position: z.string(), revised: z.number(), unlockedModules: z.array(z.string()), skippedModules: z.array(z.string()), summary: Summary }),
    },
    guard((a) => {
      const r = svc.revise(k, a.sessionId, a);
      const lines = [`${r.axis}: ${r.position} (${r.status}); ${r.revised} earlier ${r.revised === 1 ? 'entry' : 'entries'} marked revised.`];
      if (r.unlockedModules.length) lines.push(`Unlocked: ${r.unlockedModules.join(', ')}.`);
      if (r.skippedModules.length) lines.push(`Skipped: ${r.skippedModules.join(', ')}.`);
      return ok(lines.join('\n'), r);
    }),
  );

  server.registerTool(
    'versus_reply',
    {
      title: 'Record a tension probe reply',
      description: 'Record how the user answered the probe of an active tension (from versus_answer or the summary tensions). The brief shows the reply under that risk instead of the probe, and the tension is not raised again. stance: accepted (keep the risk), mitigated (keep it with a plan) or will_change (the design will change).',
      inputSchema: TOOL_INPUTS.versus_reply,
      outputSchema: z.looseObject({ tensionId: z.string(), response: z.string(), stance: z.string().optional(), summary: Summary }),
    },
    guard((a) => {
      const r = svc.reply(k, a.sessionId, a);
      return ok(`Recorded the reply to ${r.tensionId}${r.stance ? ` (${r.stance})` : ''}.`, r);
    }),
  );

  server.registerTool(
    'versus_status',
    {
      title: 'Session status',
      description: 'Current clarity per module, settled decisions, tensions, top archetypes and comparable titles.',
      inputSchema: TOOL_INPUTS.versus_status,
      outputSchema: Summary,
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    guard((a) => {
      const r = svc.status(k, a.sessionId);
      return ok(summaryText(r), r);
    }),
  );

  server.registerTool(
    'versus_undo',
    {
      title: 'Undo last event',
      description: 'Undo the last answer, set or skip. Pass round: true to undo every answer of the last versus_answer call (the usual meaning of "go back"), or steps to undo several events. Returns how many events were undone. Pending questions are cleared; call versus_next again.',
      inputSchema: TOOL_INPUTS.versus_undo,
      outputSchema: Summary,
    },
    guard((a) => {
      const r = svc.undo(k, a.sessionId, { round: a.round, steps: a.steps });
      return ok(`Undone ${r.undone} ${r.undone === 1 ? 'event' : 'events'}. ${summaryText(r)}`, r);
    }),
  );

  server.registerTool(
    'versus_list',
    {
      title: 'List sessions',
      description: 'List saved design sessions, most recent first: the 20 most recent by default. query filters by title or session id. Archived sessions (versus_delete) are not listed.',
      inputSchema: TOOL_INPUTS.versus_list,
      outputSchema: z.looseObject({ sessions: z.array(z.looseObject({ sessionId: z.string(), updatedAt: z.string(), questionCount: z.number(), overallClarity: z.number() })), total: z.number() }),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    guard((a) => {
      const r = svc.list(k, a);
      const lines = r.sessions.map((s) => `${s.sessionId} ${s.title ?? ''} (${s.questionCount} q, clarity ${s.overallClarity}, ${s.updatedAt})`);
      if (r.total > r.sessions.length) lines.push(`${r.total - r.sessions.length} more; raise limit or narrow with query.`);
      return ok(lines.length ? lines.join('\n') : a.query ? `No sessions match "${a.query}".` : 'No sessions yet.', r);
    }),
  );

  server.registerTool(
    'versus_delete',
    {
      title: 'Archive a session',
      description: 'Remove a finished or abandoned session from versus_list by moving its file to the archive folder next to the sessions folder. Nothing is erased: moving the file back restores it. Confirm with the user first.',
      inputSchema: TOOL_INPUTS.versus_delete,
      outputSchema: z.looseObject({ sessionId: z.string(), archivedTo: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    guard((a) => {
      const r = svc.archive(a.sessionId);
      return ok(`Archived ${r.sessionId}${r.title ? ` (${r.title})` : ''} to ${r.archivedTo}.`, r);
    }),
  );

  server.registerTool(
    'versus_import',
    {
      title: 'Import a session',
      description: 'Continue a session exported from the browser demo ("Download session (.json)") or another machine. Pass the file path (relative paths resolve against the server working directory) or the file contents as snapshot. The log is validated and replayed before it is saved under a new session id; then continue with versus_next.',
      inputSchema: TOOL_INPUTS.versus_import,
      outputSchema: Summary.extend({ importedFrom: z.string(), warnings: z.array(z.string()) }),
    },
    guard((a) => {
      const r = svc.importSession(k, a);
      return ok([`Imported ${r.importedFrom} as a new session.`, ...r.warnings.map((w) => `Warning: ${w}`), summaryText(r)].join('\n'), r);
    }),
  );

  server.registerTool(
    'versus_brief',
    {
      title: 'Generate the GDD seed brief',
      description: 'Generate the GDD seed brief as Markdown or JSON. With outPath, also write it to disk (relative paths resolve against the server working directory); an existing file is only replaced with overwrite: true.',
      inputSchema: TOOL_INPUTS.versus_brief,
      outputSchema: z.looseObject({ brief: z.looseObject({ title: z.string(), pitch: z.string() }), markdown: z.string(), savedTo: z.string().optional() }),
      annotations: { idempotentHint: true },
    },
    guard((a) => {
      const format = a.format ?? 'markdown';
      const r = svc.brief(k, a.sessionId, format, a.outPath, a.overwrite);
      const text = (format === 'json' ? JSON.stringify(r.brief, null, 2) : r.markdown) + (r.savedTo ? `\n\nSaved to ${r.savedTo}` : '');
      return ok(text, r);
    }),
  );

  server.registerTool(
    'versus_catalog',
    {
      title: 'Browse the library',
      description: 'Browse axes and the comparison library by module, axis, game or free-text query.',
      inputSchema: TOOL_INPUTS.versus_catalog,
      outputSchema: z.looseObject({ axes: z.array(z.looseObject({ id: z.string() })), comparisons: z.array(z.looseObject({ id: z.string() })), totalComparisons: z.number() }),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    guard((a) => {
      const r = svc.catalog(k, a);
      const text = [
        `${r.axes.length} axes, ${r.comparisons.length} comparisons shown (library ${r.totalComparisons}).`,
        ...r.axes.slice(0, 40).map((x) => `- ${x.id} (${x.kind}): ${x.poles.map((p) => p.label).join(' | ')} [${x.comparisons}]`),
        ...r.comparisons.slice(0, 40).map((c) => `- ${c.id}: ${c.options.map((o) => `${o.game} (${o.pole})`).join(' vs ')}`),
      ].join('\n');
      return ok(text, r);
    }),
  );
}
