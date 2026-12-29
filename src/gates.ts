import { join } from 'node:path';
import type { Config, Paths, PrKind } from './config.ts';
import type { Pr } from './github.ts';
import { waitForChecks } from './github.ts';
import { commentsGate } from './comments.ts';
import { exposeLegacy } from './git.ts';
import { clearVerdict, formatVerdict, readVerdict, runAgent } from './opencode.ts';
import { itemOf } from './pr.ts';
import { run } from './sh.ts';
import type { Slots } from './slots.ts';
import { journal } from './state.ts';
import type { GateAgent } from './workflows.ts';
import { gateRules, workflowOf } from './workflows.ts';

export type GateResult = { gate: string; pass: boolean; report: string };

const SCRIPT_GATES = new Set(['deploy-guard', 'test-guard', 'leak-guard']);

/** Script gates run outside any agent session, so leak-guard may read the sealed legacy checkout for its identifier hints. */
const scriptGate = (gate: string, pr: Pr, config: Config, paths: Paths): GateResult => {
  exposeLegacy(paths, false);
  // A goal's repository has any layout, and its changes may remove tests along with the behavior they test.
  const options = gate === 'test-guard' && config.workflow === 'goal' ? ['--report-deleted'] : [];
  const r = run('bash', [join(paths.gates, `${gate}.sh`), ...options, paths.target, `origin/${pr.baseRefName}`, paths.legacySealed], paths.target);
  const output = `${r.stdout}\n${r.stderr}`.trim().slice(-6000);
  return {
    gate,
    pass: r.code === 0,
    report: `#### Gate \`${gate}\`: ${r.code === 0 ? 'PASS' : 'FAIL'}\n\n\`\`\`\n${output || '(no output)'}\n\`\`\``,
  };
};

const agentGate = async (gate: string, { agent, legacy }: GateAgent, kind: PrKind, pr: Pr, config: Config, paths: Paths, slots: Slots): Promise<GateResult> => {
  clearVerdict(paths.out);
  exposeLegacy(paths, legacy);
  const log = await runAgent({
    agent,
    cwd: paths.target,
    title: `factory gate ${gate} #${pr.number}`,
    model: config.models.gate,
    timeoutMinutes: config.budget.sessionTimeoutMinutes,
    retries: config.budget.maxAgentRetries,
    archive: config.opencode.archiveSessions,
    logs: paths.logs,
    state: paths.state,
    slots,
    meta: { stage: `gate:${gate}`, item: itemOf(pr.title), pr: pr.number },
    costs: { ledger: paths.costs, quota: paths.quota, pricing: config.pricing ?? {}, chainGapMinutes: config.quota?.chainGapMinutes ?? 90 },
    prompt: [
      `Gate the ${kind} pull request #${pr.number} "${pr.title}" (${pr.url}).`,
      `Its branch \`${pr.headRefName}\` is checked out; the base is \`origin/${pr.baseRefName}\`.`,
      'Write your verdict to `.factory/out/verdict.json` as the factory-gate skill says, then stop.',
      ...gateRules(config),
    ].join('\n'),
  });
  const verdict = readVerdict(paths.out, gate, log);
  return { gate, pass: verdict.verdict === 'pass', report: formatVerdict(gate, verdict) };
};

export const runGate = async (gate: string, kind: PrKind, pr: Pr, config: Config, paths: Paths, slots: Slots): Promise<GateResult> => {
  if (gate === 'ci') {
    const r = await waitForChecks(config.target.repo, pr.number, paths.target, config.ci);
    return { gate, pass: r.pass, report: `#### Gate \`ci\`: ${r.pass ? 'PASS' : 'FAIL'}\n${r.findings}` };
  }
  if (gate === 'comments') {
    return { gate, ...commentsGate(config.target.repo, pr, paths.target) };
  }
  if (gate === 'openspec-validate') {
    const r = run('openspec', ['validate', '--all', '--strict', '--no-interactive'], paths.target);
    return { gate, pass: r.code === 0, report: `#### Gate \`openspec-validate\`: ${r.code === 0 ? 'PASS' : 'FAIL'}\n\n\`\`\`\n${(r.stdout + r.stderr).slice(-4000)}\n\`\`\`` };
  }
  if (SCRIPT_GATES.has(gate)) {
    return scriptGate(gate, pr, config, paths);
  }
  const agent = workflowOf(config).gateAgents[gate];
  if (agent) {
    return agentGate(gate, agent, kind, pr, config, paths, slots);
  }
  throw new Error(`Unknown gate ${gate}`);
};

/** The gates a pull request of this kind must pass. Without a list nothing would guard its merge, so that is an error. */
export const gatesOf = (config: Config, kind: PrKind): string[] => {
  const gates = config.gates[kind];
  if (!gates) throw new Error(`No gates are configured for ${kind} pull requests of the workflow \`${config.workflow}\` (\`gates\` in factory.json).`);
  return gates;
};

export const runGates = async (kind: PrKind, pr: Pr, config: Config, paths: Paths, slots: Slots): Promise<GateResult[]> =>
  gatesOf(config, kind).reduce<Promise<GateResult[]>>(async (accP, gate) => {
    const acc = await accP;
    if (acc.some((r) => !r.pass)) {
      return acc;
    }
    // Journaled one by one so the dashboard shows which gate runs (CI can take long without any agent running).
    journal(paths.state, 'gate-started', { pr: pr.number, gate });
    const result = await runGate(gate, kind, pr, config, paths, slots);
    journal(paths.state, 'gate-finished', { pr: pr.number, gate, pass: result.pass });
    return [...acc, result];
  }, Promise.resolve([]));
