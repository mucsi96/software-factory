import { join } from 'node:path';
import type { Config, Paths, PrKind } from './config.ts';
import type { Pr } from './github.ts';
import { waitForChecks } from './github.ts';
import { commentsGate } from './comments.ts';
import { exposeLegacy } from './git.ts';
import { clearVerdict, formatVerdict, readVerdict, runAgent } from './opencode.ts';
import { itemOf } from './pr.ts';
import { run } from './sh.ts';
import { journal } from './state.ts';

export type GateResult = { gate: string; pass: boolean; report: string };

/**
 * Agent gates. Only the requirements gate sees the legacy application (it checks that the specs
 * capture its behavior completely and nothing of its implementation); every other gate judges the
 * new application against the specs and the project skills alone.
 */
const AGENT_GATES: Record<string, { agent: string; legacy: boolean }> = {
  requirements: { agent: 'factory-requirements-gate', legacy: true },
  plan: { agent: 'factory-plan-gate', legacy: false },
  review: { agent: 'factory-review-gate', legacy: false },
  acceptance: { agent: 'factory-acceptance-gate', legacy: false },
};

const SCRIPT_GATES = new Set(['deploy-guard', 'test-guard', 'leak-guard']);

/** Script gates run outside any agent session, so leak-guard may read the sealed legacy checkout for its identifier hints. */
const scriptGate = (gate: string, pr: Pr, config: Config, paths: Paths): GateResult => {
  exposeLegacy(paths, false);
  const r = run('bash', [join(paths.gates, `${gate}.sh`), paths.target, `origin/${pr.baseRefName}`, paths.legacySealed], paths.target);
  const output = `${r.stdout}\n${r.stderr}`.trim().slice(-6000);
  return {
    gate,
    pass: r.code === 0,
    report: `#### Gate \`${gate}\`: ${r.code === 0 ? 'PASS' : 'FAIL'}\n\n\`\`\`\n${output || '(no output)'}\n\`\`\``,
  };
};

const agentGate = async (gate: string, kind: PrKind, pr: Pr, config: Config, paths: Paths): Promise<GateResult> => {
  clearVerdict(paths.out);
  exposeLegacy(paths, AGENT_GATES[gate].legacy);
  const log = await runAgent({
    agent: AGENT_GATES[gate].agent,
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
    // Journaled one by one so the dashboard shows which gate runs (CI can take long without any agent running).
    journal(paths.state, 'gate-started', { pr: pr.number, gate });
    const result = await runGate(gate, kind, pr, config, paths);
    journal(paths.state, 'gate-finished', { pr: pr.number, gate, pass: result.pass });
    return [...acc, result];
  }, Promise.resolve([]));
