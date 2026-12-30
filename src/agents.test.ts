import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Config, PrKind } from './config.ts';
import { loadFactory } from './config.ts';
import type { Rule } from './permissions.ts';
import { defaultsOf } from './projects.ts';
import { REWRITE, goalWorkflow, stageOfKind } from './workflows.ts';

const ROOT = join(import.meta.dirname, '..');
const agentFile = (agent: string): string => join(ROOT, '.opencode/agents', `${agent}.md`);
const workflows = { rewrite: REWRITE, goal: goalWorkflow('film-search') };
const factory = loadFactory(join(ROOT, 'factory.json'));

const RULE = /^ {2}- \{ action: "?(\w+|\*)"?, resource: "?(.*?)"?, effect: (allow|deny) \}$/;

const rulesOf = (agent: string): Rule[] => {
  const [, header] = readFileSync(agentFile(agent), 'utf8').split('---\n');
  const lines = header.split('permissions:\n')[1]?.trimEnd().split('\n') ?? [];
  return lines.map((line): Rule => {
    const m = RULE.exec(line);
    assert.ok(m, `${agent}: ${line}`);
    return { action: m[1], resource: m[2], effect: m[3] as Rule['effect'] };
  });
};

/** Whether the agent's own permissions deny it. Like OpenCode: whole-value wildcards, the last match wins. */
const deniedTo = (agent: string) => {
  const rules = rulesOf(agent);
  const matches = (pattern: string, value: string): boolean =>
    new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replace(/ \.\*$/, '( .*)?')}$`, 's').test(value);
  return (action: string, resource: string): boolean => rules.filter((r) => r.action === action && matches(r.resource, resource)).at(-1)?.effect === 'deny';
};

/** Works for no project, but names a new one (see naming.ts). */
const NAMING = 'factory-project-id';

test('every agent named by a workflow or one of its gates exists, and no factory agent is left over', () => {
  const named = Object.values(workflows).flatMap((w) => [
    ...[...w.bootstrap, ...w.item].flatMap((s) => [s.agent, s.fixAgent]),
    ...Object.values(w.gateAgents).map((g) => g?.agent ?? ''),
  ]);
  named.forEach((agent) => assert.ok(existsSync(agentFile(agent)), agent));
  assert.deepEqual([...new Set([...named, NAMING])].sort(), readdirSync(join(ROOT, '.opencode/agents')).map((f) => f.replace(/\.md$/, '')).sort());
});

test('factory.json has gates for every kind of pull request of a workflow, all of them known, with ci first and comments last', () => {
  const scripts = readdirSync(join(ROOT, 'gates')).map((f) => f.replace(/\.sh$/, ''));
  (Object.keys(workflows) as Config['workflow'][]).forEach((name) => {
    const workflow = workflows[name];
    const { gates, pauseAfter = [] } = defaultsOf(factory, name);
    assert.deepEqual(Object.keys(gates).sort(), [...workflow.bootstrap, ...workflow.item].map((s) => s.kind).sort());
    Object.entries(gates).forEach(([kind, list]) => {
      assert.ok(stageOfKind(workflow, kind as PrKind));
      assert.deepEqual([list[0], list.at(-1)], ['ci', 'comments'], `${name} ${kind}`);
      list.slice(1, -1).forEach((gate) => assert.ok(gate === 'openspec-validate' || scripts.includes(gate) || workflow.gateAgents[gate], `${name} ${kind}: ${gate}`));
    });
    pauseAfter.forEach((id) => assert.ok(workflow.bootstrap.some((s) => s.id === id), id));
  });
  const { gates } = defaultsOf(factory, 'goal');
  [gates.roadmap, gates.plan].forEach((list) => assert.ok(list?.includes('plan')));
  ['test-guard', 'review', 'acceptance'].forEach((gate) => assert.ok(gates.step?.includes(gate), gate));
  assert.equal(Object.values(gates).flat().some((gate) => gate === 'leak-guard' || gate === 'deploy-guard'), false);
});

test('gate agents can write their verdict, but not edit, push or comment', () => {
  const gates = Object.values(workflows).flatMap((w) => Object.values(w.gateAgents).map((g) => g?.agent ?? ''));
  assert.equal(gates.length, 7);
  gates.forEach((agent) => {
    const denied = deniedTo(agent);
    ['src/app.ts', 'openspec/roadmaps/film-search.md', '/work/factory-film/README.md'].forEach((file) => assert.equal(denied('edit', file), true, `${agent} ${file}`));
    assert.equal(denied('edit', '.factory/out/verdict.json'), false, agent);
    [
      'git commit -m x', 'git push', 'git push origin HEAD', 'git switch main', 'git reset --hard', 'gh pr create --base x', 'gh pr comment 1 --body x', 'gh pr review 1 --approve',
      'gh pr edit 1 --title x', 'gh pr close 1', 'gh issue create', 'gh api graphql -f query=x',
    ].forEach((command) => assert.equal(denied('shell', command), true, `${agent}: ${command}`));
    ['git diff origin/main...HEAD', 'git log', 'git merge-base HEAD origin/main', 'gh pr view 1', 'gh pr diff 1', 'npm test'].forEach((command) =>
      assert.equal(denied('shell', command), false, `${agent}: ${command}`),
    );
  });
  // The goal gates don't even get at the REST API, where a comment is one request too.
  gates.filter((agent) => agent.startsWith('factory-goal-')).forEach((agent) => assert.equal(deniedTo(agent)('shell', 'gh api repos/o/r/issues/1/comments -f body=x'), true, agent));
});

test("goal agents work with the goal-delivery skill, and never with a rewrite's", () => {
  assert.ok(existsSync(join(ROOT, '.opencode/skills/goal-delivery/SKILL.md')));
  readdirSync(join(ROOT, '.opencode/agents'))
    .filter((file) => file.startsWith('factory-goal-'))
    .forEach((file) => {
      const denied = deniedTo(file.replace(/\.md$/, ''));
      ['clean-room', 'requirements-extraction', 'backlog-inventory', 'feature-design', 'target-scaffold'].forEach((skill) => assert.equal(denied('skill', skill), true, `${file} ${skill}`));
      assert.equal(denied('skill', 'goal-delivery'), false);
      assert.match(readFileSync(join(ROOT, '.opencode/agents', file), 'utf8'), /`goal-delivery`/);
    });
});

test("the agent that names a new project can't use any tool", () => assert.deepEqual(rulesOf(NAMING), [{ action: '*', resource: '*', effect: 'deny' }]));
