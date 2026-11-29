import { z } from 'zod';
import { CHOICES, TENSION_STANCES } from '../engine/session';

const sessionId = z.string().describe('Session id returned by versus_start');

/** Input schemas of every MCP tool, shared by registerTools and the tests that probe invalid input. */
export const TOOL_INPUTS = {
  versus_start: z.object({
    title: z.string().optional().describe('Working title of the game'),
    pitch: z.string().optional().describe('The user pitch in their own words'),
    knownGames: z.array(z.string()).optional().describe('Games the user knows well; comparisons featuring them are preferred'),
    seed: z.number().int().optional().describe('PRNG seed for reproducible question order'),
    constraints: z
      .object({
        platform: z.array(z.string()).optional().describe('frame.platform pole ids: pc, console, handheld, mobile, vr, web'),
        team: z.string().optional().describe('frame.team pole id: solo, small, medium, large'),
        timeline: z.string().optional().describe('frame.timeline pole id: jam, months, years, long'),
      })
      .optional(),
  }),
  versus_next: z.object({ sessionId, count: z.number().int().min(1).max(4).optional().describe('How many questions, 1 to 4') }),
  versus_answer: z.object({
    sessionId,
    answers: z
      .array(
        z.object({
          questionId: z.string(),
          choice: z.enum(CHOICES),
          lean: z.number().min(0).max(100).optional().describe('0 = strongly the first pole, 100 = strongly the second'),
          note: z.string().optional().describe('Free text, for example what the user typed under Other'),
          selected: z.array(z.string()).optional().describe('For multiSelect questions: option keys (a-d), pole ids or labels'),
        }),
      )
      .min(1),
  }),
  versus_ask: z.object({
    sessionId,
    axis: z.string().optional().describe('Existing axis id, for example combat.sim'),
    customAxis: z.object({ id: z.string().describe('custom.<slug>'), label: z.string(), poleA: z.string(), poleB: z.string() }).optional(),
    options: z.array(z.object({ game: z.string(), how: z.string().describe('How this game handles this axis, 160 characters or fewer'), pole: z.string().optional().describe('A, B or blend. A custom axis also accepts its poleA or poleB text.'), year: z.number().int().optional() })).min(2).max(3),
  }),
  versus_set: z.object({
    sessionId,
    axis: z.string(),
    value: z.union([z.number(), z.string(), z.array(z.string())]),
    confidence: z.number().min(0).max(1).describe('How sure the user was, 0 to 1'),
    source: z.literal('user_statement').optional(),
  }),
  versus_revise: z.object({
    sessionId,
    axis: z.string().describe('Axis id, for example combat.sim; a custom.<slug> axis can only be reopened'),
    value: z.union([z.number(), z.string(), z.array(z.string())]).optional().describe('The new position, as in versus_set; omit to reopen the axis'),
    confidence: z.number().min(0).max(1).optional().describe('How sure the user is of the new position, 0 to 1. Default 0.9'),
  }),
  versus_reply: z.object({
    sessionId,
    tensionId: z.string().describe('Tension id, for example solo_team_mmo'),
    response: z.string().min(1).describe('The user reply in a sentence or two'),
    stance: z.enum(TENSION_STANCES).optional(),
  }),
  versus_status: z.object({ sessionId }),
  versus_undo: z.object({
    sessionId,
    round: z.boolean().optional().describe('Undo all answers recorded by the last versus_answer call'),
    steps: z.number().int().min(1).max(10).optional().describe('Undo this many events, 1 to 10 (ignored when round is true)'),
  }),
  versus_list: z.object({
    limit: z.number().int().min(1).max(200).optional().describe('How many sessions to return, default 20'),
    query: z.string().optional().describe('Case-insensitive text to find in the title or session id'),
  }),
  versus_delete: z.object({ sessionId }),
  versus_import: z.object({
    path: z.string().optional().describe('Path to the exported .json file'),
    snapshot: z.union([z.string(), z.record(z.string(), z.unknown())]).optional().describe('The exported file contents, as an object or a JSON string'),
  }),
  versus_brief: z.object({
    sessionId,
    format: z.enum(['markdown', 'json']).optional().describe('Default markdown'),
    outPath: z.string().optional().describe('Optional file path to write, for example docs/design/my-game-brief.md'),
    overwrite: z.boolean().optional().describe('Replace outPath if it already exists. Default false: the call fails instead.'),
  }),
  versus_catalog: z.object({
    module: z.string().optional(),
    axis: z.string().optional(),
    game: z.string().optional(),
    query: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
};

export type ToolName = keyof typeof TOOL_INPUTS;
