import { join } from 'node:path';
import type { Config, Paths, PrKind } from './config.ts';
import type { Pr } from './github.ts';
import { waitForChecks } from './github.ts';
import { commentsGate } from './comments.ts';
import { clearVerdict, formatVerdict, readVerdict, runAgent } from './opencode.ts';
import { itemOf } from './pr.ts';
import { run } from './sh.ts';

export type GateResult = { gate: string; pass: boolean; report: string };

const AGENT_GATES: Record<string, string> = {
  spec: 'factory-spec-gate',
  review: 'factory-review-gate',
  parity: 'factory-parity-gate',
};

const SCRIPT_GATES = new Set(['deploy-guard', 'test-guard']);

const scriptGate = (gate: string, pr: Pr, config: Config, paths: Paths): GateResult => {
  const r = run('bash', [join(paths.gates, `${gate}.sh`), paths.target, `origin/${pr.baseRefName}`], paths.target);
  const output = `${r.stdout}\n${r.stderr}`.trim().slice(-6000);
  return {
    gate,
    pass: r.code === 0,
    report: `#### Gate \`${gate}\`: ${r.code === 0 ? 'PASS' : 'FAIL'}\n\n\`\`\`\n${output || '(no output)'}\n\`\`\``,
  };
};

const agentGate = async (gate: string, kind: PrKind, pr: Pr, config: Config, paths: Paths): Promise<GateResult> => {
  clearVerdict(paths.out);
  const log = await runAgent({
    agent: AGENT_GATES[gate],
    cwd: paths.target,
    title: `factory gate ${gate} #${pr.number}`,
    model: config.models.gate,
    timeoutMinutes: config.budget.sessionTimeoutMinutes,
    retries: config.budget.maxAgentRetries,
    archive: config.opencode.archiveSessions,
    logs: paths.logs,
    meta: { stage: `gate:${gate}`, item: itemOf(pr.title), pr: pr.number },
    costs: { ledger: paths.costs, pricing: config.pricing ?? {}, chainGapMinutes: config.quota?.chainGapMinutes ?? 90 },
    prompt: [
      `Gate the ${kind} pull request #${pr.number} "${pr.title}" (${pr.url}).`,
      `Its branch \`${pr.headRefName}\` is checked out; the base is \`origin/${pr.baseRefName}\`.`,
      'Write your verdict to `.factory/out/verdict.json` as the factory-gate skill says, then stop.',
    ].join('\n'),
  });
  const verdict = readVerdict(paths.out, gate, log);
  return { gate, pass: verdict.verdict === 'pass', report: formatVerdict(gate, verdict) };
};

export const runGate = async (gate: string, kind: PrKind, pr: Pr, config: Config, paths: Paths): Promise<GateResult> => {
  if (gate === 'ci') {
    const r = await waitForChecks(config.target.repo, pr.number, paths.target, config.ci);
    return { gate, pass: r.pass, report: `#### Gate \`ci\`: ${r.pass ? 'PASS' : 'FAIL'}\n${r.findings}` };
  }
  if (gate === 'comments') {
    const r = await commentsGate(config.target.repo, pr, paths.target, {
      waitFor: config.comments?.waitFor ?? [],
      waitMinutes: config.comments?.waitMinutes ?? 20,
      pollSeconds: config.ci.pollSeconds,
    });
    return { gate, ...r };
  }
  if (gate === 'openspec-validate') {
    const r = run('openspec', ['validate', '--all', '--strict', '--no-interactive'], paths.target);
    return { gate, pass: r.code === 0, report: `#### Gate \`openspec-validate\`: ${r.code === 0 ? 'PASS' : 'FAIL'}\n\n\`\`\`\n${(r.stdout + r.stderr).slice(-4000)}\n\`\`\`` };
  }
  if (SCRIPT_GATES.has(gate)) {
    return scriptGate(gate, pr, config, paths);
  }
  if (gate in AGENT_GATES) {
    return agentGate(gate, kind, pr, config, paths);
  }
  throw new Error(`Unknown gate ${gate}`);
};

export const runGates = async (kind: PrKind, pr: Pr, config: Config, paths: Paths): Promise<GateResult[]> =>
  config.gates[kind].reduce<Promise<GateResult[]>>(async (accP, gate) => {
    const acc = await accP;
    if (acc.some((r) => !r.pass)) {
      return acc;
    }
    return [...acc, await runGate(gate, kind, pr, config, paths)];
  }, Promise.resolve([]));
