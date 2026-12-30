import { existsSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { CostMeta, Price } from './costs.ts';
import { recordSession, usd } from './costs.ts';
import { run, runLogged, sleep } from './sh.ts';
import type { Slots } from './slots.ts';
import { journal, journalPause, projectOf } from './state.ts';

export type Verdict = {
  verdict: 'pass' | 'fail';
  summary: string;
  findings: { severity: 'blocker' | 'major' | 'minor'; file?: string; line?: number; issue: string; fix?: string }[];
};

export type AgentRun = {
  agent: string;
  prompt: string;
  cwd: string;
  title: string;
  model: string | null;
  timeoutMinutes: number;
  retries: number;
  archive: boolean;
  logs: string;
  /** The project's state file; waiting for a free session, the quota or disk space is journaled next to it. */
  state: string;
  slots: Slots;
  meta: CostMeta;
  costs: { ledger: string; quota: string; pricing: Record<string, Price>; chainGapMinutes: number };
};

type RunEvent = {
  type: string;
  part?: { tool?: string; text?: string; state?: { status?: string; input?: Record<string, unknown> } };
  error?: { message?: string };
};

const oneLine = (s: string, max: number): string => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export type AgentAction = { at: number; kind: 'tool' | 'text' | 'error'; tool?: string; failed?: boolean; text: string };

/** One agent action from an `opencode run --format json` event line, or null for bookkeeping events. */
export const parseEvent = (line: string, max = 400): AgentAction | null => {
  try {
    const e = JSON.parse(line) as RunEvent & { timestamp?: number };
    const at = e.timestamp ?? 0;
    if (e.type === 'text' && e.part?.text) return { at, kind: 'text', text: oneLine(e.part.text, max) };
    if (e.type === 'error') return { at, kind: 'error', text: oneLine(e.error?.message ?? 'unknown', max) };
    if (e.type === 'tool_use' && e.part?.tool) {
      const input = e.part.state?.input ?? {};
      const detail = input.command ?? input.path ?? input.pattern ?? input.description ?? input.id ?? input.url ?? '';
      return { at, kind: 'tool', tool: e.part.tool, failed: e.part.state?.status === 'error', text: oneLine(String(detail), max) };
    }
    return null;
  } catch {
    return null;
  }
};

/** A short, human-readable line per agent action, so a long session visibly makes progress. */
export const describeEvent = (line: string): string | null => {
  const a = parseEvent(line, 160);
  if (!a) return null;
  if (a.kind === 'error') return `error: ${a.text}`;
  if (a.kind === 'tool') return `${a.tool}${a.failed ? ' (failed)' : ''}: ${a.text.length > 140 ? `${a.text.slice(0, 139)}…` : a.text}`;
  return a.text;
};

/** The session that wrote these `opencode run --format json` event lines. */
export const sessionIdIn = (events: string): string | null => {
  const first = events.split('\n').find((l) => l.startsWith('{'));
  try {
    return first ? ((JSON.parse(first) as { sessionID?: string }).sessionID ?? null) : null;
  } catch {
    return null;
  }
};

const sessionIdFrom = (log: string): string | null => (existsSync(log) ? sessionIdIn(readFileSync(log, 'utf8')) : null);

/**
 * A session that was killed or crashed can leave the checkout's test pod running. Every session
 * starts without one, using the project's own teardown (it stops only this checkout's pod).
 */
export const stopTestPod = (cwd: string): void => {
  const script = join(cwd, 'scripts/pod_down.sh');
  if (existsSync(script)) run('bash', [script], cwd);
};

/**
 * Runs an agent session and returns the log of the attempt that finished. Every attempt is a new,
 * independent OpenCode session (`opencode run` without --session/--continue/--fork): fresh context,
 * one prompt, no memory of earlier stages beyond what is in the repository. It takes one of the
 * factory's session slots and gives it back when it ends, so the wait before a retry holds none.
 */
export const runAgent = async (spec: AgentRun): Promise<string> => {
  mkdirSync(spec.logs, { recursive: true });
  const args = [
    'run',
    '--agent', spec.agent,
    '--auto',
    '--format', 'json',
    '--title', spec.title,
    ...(spec.archive ? ['--archived'] : []),
    ...(spec.model ? ['--model', spec.model] : []),
    spec.prompt,
  ];
  const session = async () => {
    stopTestPod(spec.cwd);
    const started = Date.now();
    const log = join(spec.logs, `${new Date().toISOString().replaceAll(':', '-')}-${spec.agent}.jsonl`);
    const project = projectOf(spec.state);
    const label = `${project} ${spec.agent.replace(/^factory-/, '')}`;
    console.log(`[${project}] ${spec.agent} started (log: ${log})`);
    const { code, timedOut } = await runLogged('opencode', args, spec.cwd, log, spec.timeoutMinutes * 60_000, (line) => {
      const text = describeEvent(line);
      if (text) console.log(`  [${label}] ${text}`);
    });
    const sessionID = sessionIdFrom(log);
    if (sessionID) {
      const cost = recordSession(spec.costs, spec.cwd, spec.costs.pricing, { sessionID, agent: spec.agent, title: spec.title, meta: spec.meta, chainGapMinutes: spec.costs.chainGapMinutes, durationMs: Date.now() - started });
      console.log(`[${project}] ${spec.agent} ${sessionID}: ${usd(cost.apiCost)} API-equivalent (${cost.sessions.length} sessions)`);
    }
    return { code, timedOut, log };
  };
  const attempt = async (n: number): Promise<string> => {
    const { code, timedOut, log } = await spec.slots(session, {
      queued: () => journal(spec.state, 'session-queued', { agent: spec.agent }),
      paused: (pause) => journalPause(spec.state, pause),
      started: () => journal(spec.state, 'session-started', { agent: spec.agent }),
    });
    if (code === 0) {
      return log;
    }
    if (timedOut || n >= spec.retries) {
      throw new Error(`opencode agent ${spec.agent} ${timedOut ? 'timed out' : `exited with ${code}`}; log: ${log}`);
    }
    await sleep(2 ** n * 60_000);
    return attempt(n + 1);
  };
  return attempt(0);
};

export const verdictPath = (out: string): string => join(out, 'verdict.json');

export const clearVerdict = (out: string): void => rmSync(verdictPath(out), { force: true });

/** The last ```json block with a "verdict" key in the agent's messages, if the verdict file is missing. */
export const verdictFromMessages = (log: string): string | null => {
  const texts = existsSync(log)
    ? readFileSync(log, 'utf8')
        .split('\n')
        .flatMap((l) => {
          try {
            const e = JSON.parse(l) as RunEvent;
            return e.type === 'text' && e.part?.text ? [e.part.text] : [];
          } catch {
            return [];
          }
        })
    : [];
  const blocks = texts.flatMap((t) => [...t.matchAll(/```(?:json)?\s*\n(\{[\s\S]*?\})\s*\n```/g)].map((m) => m[1]));
  return blocks.filter((b) => b.includes('"verdict"')).at(-1) ?? null;
};

export const readVerdict = (out: string, gate: string, log: string | null = null): Verdict => {
  const file = verdictPath(out);
  const raw = existsSync(file) ? readFileSync(file, 'utf8') : log ? verdictFromMessages(log) : null;
  if (!raw) {
    return { verdict: 'fail', summary: `Gate ${gate} wrote no verdict.`, findings: [] };
  }
  try {
    const v = JSON.parse(raw) as Verdict;
    const blockers = v.findings.filter((f) => f.severity !== 'minor');
    return v.verdict === 'pass' && blockers.length === 0 ? v : { ...v, verdict: 'fail' };
  } catch (e) {
    return { verdict: 'fail', summary: `Gate ${gate} wrote an unreadable verdict: ${String(e)}`, findings: [] };
  }
};

export const formatVerdict = (gate: string, v: Verdict): string =>
  [
    `#### Gate \`${gate}\`: ${v.verdict.toUpperCase()}`,
    v.summary,
    ...v.findings.map(
      (f) => `- **${f.severity}**${f.file ? ` \`${f.file}${f.line ? `:${f.line}` : ''}\`` : ''}: ${f.issue}${f.fix ? ` Fix: ${f.fix}` : ''}`,
    ),
  ].join('\n');
