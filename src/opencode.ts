import { existsSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { runLogged, sleep } from './sh.ts';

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
};

export const runAgent = async (spec: AgentRun): Promise<void> => {
  mkdirSync(spec.logs, { recursive: true });
  const log = join(spec.logs, `${new Date().toISOString().replaceAll(':', '-')}-${spec.agent}.log`);
  const args = [
    'run',
    '--agent', spec.agent,
    '--auto',
    '--title', spec.title,
    ...(spec.archive ? ['--archived'] : []),
    ...(spec.model ? ['--model', spec.model] : []),
    spec.prompt,
  ];
  const attempt = async (n: number): Promise<void> => {
    const { code, timedOut } = await runLogged('opencode', args, spec.cwd, log, spec.timeoutMinutes * 60_000);
    if (code === 0) {
      return;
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

export const readVerdict = (out: string, gate: string): Verdict => {
  const file = verdictPath(out);
  if (!existsSync(file)) {
    return { verdict: 'fail', summary: `Gate ${gate} wrote no verdict.`, findings: [] };
  }
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as Verdict;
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
