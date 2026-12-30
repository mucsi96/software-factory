import type { Factory, Project } from './config.ts';
import { recordSession } from './costs.ts';
import { parseEvent, sessionIdIn } from './opencode.ts';
import { isId, projectPaths } from './projects.ts';
import { runWithin } from './sh.ts';

const AGENT = 'factory-project-id';
const TITLE = 'factory project ID';

/** IDs become part of branch, directory and pod names. The number after a taken one comes on top. */
const MAX_LENGTH = 30;

/** A proposed ID, and the session that has to be recorded for it. */
export type Naming = { id: string; sessionID: string | null; durationMs: number };

const question = (project: Project): string =>
  project.workflow === 'goal'
    ? `Goal:\n${project.goal}`
    : `Name: ${project.product.name}\nTitle: ${project.product.title}\nSummary: ${project.product.summary}`;

/**
 * Asks the model for the ID of a new project, or OpenCode's default model without one. The owner waits for the answer
 * at the form, so the session takes no slot and doesn't wait for the quota or disk space. Throws if there is no usable
 * answer; nothing is cut out of a wrong one, because that would be a guess.
 */
export const askForId = async (factory: Factory, project: Project, model: string | null, timeoutMs = 60_000): Promise<Naming> => {
  const started = Date.now();
  const args = [
    'run',
    '--agent', AGENT,
    '--format', 'json',
    '--title', TITLE,
    ...(factory.defaults.opencode.archiveSessions ? ['--archived'] : []),
    ...(model ? ['--model', model] : []),
    question(project),
  ];
  const { code, stdout, stderr, timedOut } = await runWithin('opencode', args, factory.dir, timeoutMs);
  const fail = (reason: string): never => {
    throw new Error(`No ID could be generated: ${reason}`);
  };
  if (timedOut) return fail(`the model didn't answer within ${timeoutMs / 1000} seconds.`);
  const last = stdout.split('\n').map((line) => parseEvent(line)).filter((e) => e?.kind === 'text' || e?.kind === 'error').at(-1);
  if (last?.kind === 'error') return fail(last.text);
  if (code !== 0) return fail(`\`opencode\` failed (${code}). ${stderr.trim().slice(0, 200)}`.trim());
  if (!last) return fail('the model gave no answer.');
  if (isId(last.text) || last.text.length > MAX_LENGTH) return fail(`the model answered "${last.text.slice(0, 100)}", which isn't a short name like film-search.`);
  return { id: last.text, sessionID: sessionIdIn(stdout), durationMs: Date.now() - started };
};

/** The name itself, or with the first number from 2 on that makes it free. */
export const firstFree = (name: string, taken: (name: string) => boolean): string => {
  let n = 1;
  const numbered = (): string => (n === 1 ? name : `${name}-${n}`);
  while (taken(numbered())) n += 1;
  return numbered();
};

/** Records what the ID cost as the first run of the project it was for. */
export const recordNaming = (factory: Factory, id: string, { sessionID, durationMs }: Naming): void => {
  if (!sessionID) return;
  const { costs, quota } = projectPaths(factory, id);
  const { pricing = {}, quota: { chainGapMinutes } = { chainGapMinutes: 90 } } = factory.defaults;
  recordSession({ ledger: costs, quota }, factory.dir, pricing, { sessionID, agent: AGENT, title: TITLE, meta: { stage: 'id', item: null, pr: null }, chainGapMinutes, durationMs });
};
