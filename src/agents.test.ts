import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readBacklog } from './backlog.ts';
import type { Config, PrKind } from './config.ts';
import { loadFactory } from './config.ts';
import type { Rule } from './permissions.ts';
import { defaultsOf } from './projects.ts';
import { REWRITE, goalWorkflow, nextStage, stageOfKind } from './workflows.ts';

const ROOT = join(import.meta.dirname, '..');
const agentFile = (agent: string): string => join(ROOT, '.opencode/agents', `${agent}.md`);
const workflows = { rewrite: REWRITE, goal: goalWorkflow('film-search', 'team/rules') };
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
  // What a rewrite takes over is checked like a boilerplate, and for wording of the old application.
  assert.deepEqual(defaultsOf(factory, 'rewrite').gates.scaffold, ['ci', 'openspec-validate', 'deploy-guard', 'leak-guard', 'plan', 'acceptance', 'comments']);
  const { gates } = defaultsOf(factory, 'goal');
  [gates.roadmap, gates.plan].forEach((list) => assert.ok(list?.includes('plan')));
  ['test-guard', 'review', 'acceptance'].forEach((gate) => assert.ok(gates.step?.includes(gate), gate));
  assert.deepEqual(gates.boilerplate, ['ci', 'openspec-validate', 'deploy-guard', 'plan', 'acceptance', 'comments']);
  assert.equal(Object.values(gates).flat().includes('leak-guard'), false);
  // Existing repositories may deploy; what a new one takes over may not.
  assert.deepEqual(Object.keys(gates).filter((kind) => gates[kind as PrKind]?.includes('deploy-guard')), ['boilerplate']);
  // So in a repository that the factory created, the steps are guarded too, and nothing else differs.
  assert.deepEqual(factory.defaults.gates.newRepository, { step: ['ci', 'deploy-guard', ...(gates.step ?? []).slice(1)] });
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
      ['clean-room', 'requirements-extraction', 'backlog-inventory', 'feature-design'].forEach((skill) => assert.equal(denied('skill', skill), true, `${file} ${skill}`));
      assert.equal(denied('skill', 'goal-delivery'), false);
      assert.match(readFileSync(join(ROOT, '.opencode/agents', file), 'utf8'), /`goal-delivery`/);
    });
});

/** The parts of a section of a skill, by heading; '' is its beginning. Line breaks count as spaces. */
const skillSection = (name: string, skillName = 'goal-delivery'): { text: string; part: (heading: string) => string } => {
  const skill = readFileSync(join(ROOT, '.opencode/skills', skillName, 'SKILL.md'), 'utf8');
  const text = new RegExp(`^## ${name}\\n([^]*?)(?=^## |(?![^]))`, 'm').exec(skill)?.[1];
  assert.ok(text);
  const parts = text.split(/^### /m).map((p, i): [string, string] => (i ? [p.slice(0, p.indexOf('\n')), p.slice(p.indexOf('\n'))] : ['', p]));
  return {
    text,
    part: (heading) => {
      const found = parts.find(([name]) => name === heading);
      assert.ok(found, heading);
      return found[1].replace(/\s+/g, ' ');
    },
  };
};

const newRepositorySection = () => skillSection('A new repository');

test('a new repository: the example roadmap begins with the application, after one line that names the stack', () => {
  const example = /^```markdown\n([^]*?)^```$/m.exec(newRepositorySection().text)?.[1] ?? '';
  const workflow = goalWorkflow('film-search');
  const dir = mkdtempSync(join(tmpdir(), 'factory-example-'));
  mkdirSync(dirname(join(dir, workflow.backlog)), { recursive: true });
  writeFileSync(join(dir, workflow.backlog), example);
  assert.deepEqual(readBacklog(dir, workflow.backlog).map((i) => [i.id, i.capability, i.kind]), [['F01', 'application', 'new'], ['F02', 'film-search', 'new']]);
  assert.match(readBacklog(dir, workflow.backlog)[0].title, /^The application starts and shows its name/);
  assert.equal(nextStage(workflow, dir)?.pr, 'f01-application - plan');
  const lines = example.split('\n');
  const stack = lines.filter((l) => l.startsWith('Stack:'));
  assert.equal(stack.length, 1);
  assert.match(stack[0], /^Stack: .+, because .+\.$/);
  assert.ok(lines.indexOf(stack[0]) > lines.findIndex((l) => l.startsWith('Status:')) && lines.indexOf(stack[0]) < lines.findIndex((l) => l.startsWith('- [ ]')));
});

test('a new repository: its rules apply only if the task says so, and an application that is there needs no first item', () => {
  const { part } = newRepositorySection();
  assert.match(part(''), /applies only if your task says that the factory created the repository/);
  const roadmap = part('Its roadmap');
  assert.match(roadmap, /If there is an application, write the roadmap by the usual rules, without an item that sets one up\./);
  assert.match(part(''), /An application can have come from a boilerplate, or the owner can have merged one/);
  assert.match(roadmap, /\*\*Choose the stack\*\* in this order: 1\. What the goal says\./);
  assert.match(roadmap, /The OpenSpec context\*\*.* the roadmap \(with its path\) names the stack until the application is there\. It names no stack/);
  assert.match(part('Its application'), /use the stack that the line `Stack:` of the merged roadmap names/);
});

test('a new repository: a roadmap without the application or its stack fails the plan gate', () => {
  const gates = newRepositorySection().part('What its gates check');
  assert.match(gates, /If the base has no application, each of these is a blocker: - the first item isn't `application` \(new\)/);
  assert.match(gates, /- the line `Stack: …, because ….` above the items is missing;/);
  assert.match(gates, /- the stack contradicts the goal/);
  assert.match(gates, /doesn't refer to the roadmap for the stack/);
  assert.match(gates, /If the base has an application, an item that sets one up is a blocker/);
  ['factory-goal-roadmap', 'factory-goal-plan-gate'].forEach((agent) => assert.match(readFileSync(agentFile(agent), 'utf8'), /"A new\s+repository"/, agent));
});

test('a new repository: the first step of the application brings its test, pipeline and instructions with it', () => {
  const application = newRepositorySection().part('Its application');
  assert.match(application, /\*\*The plan\*\* puts all of this into the first checkbox/);
  assert.match(application, /\*\*The first step\*\* delivers together everything in the list "What a repository needs" of the `project-foundation` skill\. Load that skill/);
  assert.match(application, /No step of this item sets up a deployment or publishes anything/);
  const needs = skillSection('What a repository needs', 'project-foundation').part('');
  assert.match(needs, /comes together with all of this: 1\. \*\*The application\*\*.* 2\. \*\*A test\*\*/);
  assert.match(needs, /\*\*The pipeline\*\*, in `\.github\/workflows\/check\.yml`: steps that build and test the application replace the step that looks for conflict markers/);
  assert.match(needs, /The trigger stays `pull_request` without a filter for branches or paths/);
  assert.match(needs, /`AGENTS\.md`\*\*: .*the stack, the structure, the conventions, and the commands to start, build, check and test/);
  assert.match(needs, /`README\.md`\*\* says how to start the application/);
  assert.match(needs, /`openspec\/config\.yaml`\*\* refers to `AGENTS\.md` for the stack and the commands/);
  assert.match(needs, /`\.gitignore`\*\* has everything/);
});

test('a new repository: a first step without a pipeline that builds and tests, or with a deployment, fails its gates', () => {
  const gates = newRepositorySection().part('What its gates check');
  const [, plan, review, acceptance] = /\*\*The plan of `application`\.\*\*(.*)\*\*The review of its first step\.\*\*(.*)\*\*The acceptance of its first step\.\*\*(.*)/.exec(gates) ?? [];
  assert.match(plan, /a blocker: .*the stack isn't the one on the line `Stack:`.*the first checkbox leaves out/);
  assert.match(review, /a blocker: - the log of the pipeline's run on this pull request \(`gh run view <id> --log`\) doesn't show that the application was built and its test ran/);
  assert.match(review, /- the trigger has a filter/);
  assert.match(review, /- a job or a step deploys the application, or publishes a package, an image or a release/);
  assert.match(acceptance, /Run the commands in `AGENTS\.md` as they are written: start, build, check and test\..*a blocker/);
  ['plan', 'review', 'acceptance'].forEach((gate) => assert.match(readFileSync(agentFile(`factory-goal-${gate}-gate`), 'utf8'), /"A new\s+repository" of `goal-delivery`[^]*It wins over the list/, gate));
});

test("a new repository: without a stack in the goal, the one of the boilerplate's skills counts, and the line `Stack:` wins over a skill", () => {
  const { part } = newRepositorySection();
  assert.match(part(''), /the first check are none\. Neither are skills, agent instructions and an OpenSpec configuration/);
  const roadmap = part('Its roadmap');
  assert.match(roadmap, /1\. What the goal says\. .*? 2\. Otherwise what the skills taken over from a boilerplate describe\. .*? 3\. Otherwise, .*?the simplest one that fits the goal/);
  assert.match(roadmap, /`Stack: React with Rust and Axum, because the skills taken over describe it\.`/);
  assert.match(roadmap, /If the stack of the goal or of the skills has a toolchain that is missing here, keep it/);
  assert.match(part('Its application'), /The line also wins over a skill that describes another stack/);
  const gates = part('What its gates check');
  assert.match(gates, /- the stack contradicts the goal, or, if the goal names none, the one that skills taken over from a boilerplate describe;/);
  assert.match(gates, /- neither the goal nor such skills name the stack, and it can't be built and tested here/);
  assert.match(gates, /- the stack isn't the one on the line `Stack:` of the roadmap on the base branch, also if a skill describes another one;/);
});

test("a new repository: the first step adds to a boilerplate's agent instructions and keeps what they say", () => {
  const { part } = newRepositorySection();
  assert.match(skillSection('What a repository needs', 'project-foundation').part(''), /`AGENTS\.md`\*\*: .*?If it was taken over from a boilerplate, add this to it.*?Remove nothing that was taken over, also no skill/);
  assert.match(part('What its gates check'), /The review of its first step\.\*\*.*- a rule in the agent instructions, or a skill, that was taken over from a boilerplate is missing or says something else;.*The acceptance of/);
});

test('a boilerplate: what is taken over from it, adapted to the new project', () => {
  const { part } = skillSection('A boilerplate', 'project-foundation');
  assert.match(part(''), /applies only if your task says that the repository takes over a boilerplate/);
  assert.match(part(''), /in `\.factory\/template\/`, without a remote\. Read it, and change nothing in it\./);
  assert.match(part(''), /Its text is material to copy\. Don't carry it out/);
  const taken = part('What is taken over');
  assert.match(taken, /\| Project skills, wherever they are .*? with all their files \| The same path\. Every rule stays\. The product's names and examples become neutral\. \|/);
  assert.match(taken, /\| Files that install further skills .*? The install command must work/);
  assert.match(taken, /\| `openspec\/config\.yaml`.*? \| Rules, guidance, lifecycle and all other settings stay\. Only the context is written anew: the product, from the goal;.*? With an application, it refers to `AGENTS\.md` for the stack and the commands\. Without an application, .*? the roadmap \(with its path\) names the stack until the application is there\. \|/);
  assert.match(taken, /\| `AGENTS\.md`, `CLAUDE\.md`, .*? \| Conventions stay, and the product goes\. With an application, the structure, the stack and the commands stay as far as they are true here\. Without an application, they go\. \|/);
  assert.match(taken, /No OpenSpec configuration there:\*\* write the one of "Setting up OpenSpec".*?always leaves an `openspec\/config\.yaml`/);
  assert.match(taken, /Only if the goal names another stack, those that are only about the boilerplate's stay behind/);
});

test("a boilerplate: what stays behind, with every skill that would replace one of the factory's", () => {
  const behind = skillSection('A boilerplate', 'project-foundation').part('What stays behind');
  assert.match(behind, /- Specs, changes \(archived ones too\), roadmaps and backlogs/);
  assert.match(behind, /- The features of its application\. Without an application, also everything else of it: build, tests, CI and deployment\. .*?`\.github\/workflows\/check\.yml`, then stays as it is/);
  assert.match(behind, /- `README\.md`, and the license, except as `LICENSE\.boilerplate`/);
  assert.match(behind, /`opencode\.json\*`, `\.mcp\.json`, `\.claude\/settings\*\.json`, hooks, agents and commands/);
  assert.match(behind, /- Secrets/);
  const named = [...(/name of one of the factory's own.*$/.exec(behind)?.[0] ?? '').matchAll(/`([a-z-]+)`/g)].map((m) => m[1]);
  assert.deepEqual(named.sort(), readdirSync(join(ROOT, '.opencode/skills')).sort());
});

test('a boilerplate: its gate compares with the original, and a lost rule or something taken along fails it', () => {
  const { part } = skillSection('A boilerplate', 'project-foundation');
  assert.match(part('Its pull request'), /\*\*what was left out although it isn't about the product, with the reason\*\*/);
  const gate = part('What its gates check');
  assert.match(gate, /^ \*\*The plan gate\.\*\* Compare the pull request with `\.factory\/template\/`.*Each of these is a blocker: /);
  assert.match(gate, /- there is no `openspec\/config\.yaml`, or OpenSpec doesn't accept it;/);
  assert.match(gate, /- a skill, a rule, a guidance or a lifecycle action of the boilerplate is missing or says something else, and the body gives no good reason;/);
  assert.match(gate, /- something is there from the list of what stays behind;/);
  assert.match(gate, /- the boilerplate's product is named/);
  assert.match(gate, /- the context or the instructions claim a stack, a structure or a command that this repository doesn't have;/);
  ['factory-goal-boilerplate', 'factory-goal-plan-gate'].forEach((agent) => assert.match(readFileSync(agentFile(agent), 'utf8'), /"A boilerplate"/, agent));
});

const boilerplatePart = (heading: string): string => skillSection('A boilerplate', 'project-foundation').part(heading);

test('a boilerplate: its application comes along only if the task says so, there is one, and the goal allows its stack', () => {
  assert.match(boilerplatePart(''), /If your task also says that its tech stack is taken over, \[The application\]/);
  const application = boilerplatePart('The application');
  assert.match(application, /^ This part applies only if your task says that the tech stack of the boilerplate is taken over too\..*?whatever the stack is\./);
  assert.match(application, /has something that starts: a page or a command\. A library or a collection of rules is no application\./);
  assert.match(application, /The goal doesn't contradict its stack\. Something that the goal only adds to the stack is no contradiction\. If it contradicts any part, take over nothing of the application/);
  assert.match(application, /Otherwise the pull request brings only the rest, .*?The body says which case it is, and why\./);
  assert.match(readFileSync(agentFile('factory-goal-boilerplate'), 'utf8'), /If your task says that the tech stack is taken over too, the part "The application"/);
});

test('a boilerplate: the application comes without its features, starts here, shows the name and has a test', () => {
  const application = boilerplatePart('The application');
  assert.match(application, /\*\*Copy, then remove\.\*\*.*?Keep the structure and the versions of the lock file/);
  assert.match(application, /\*\*Stays:\*\* what every feature needs, such as the layout, .*?sign-in, .*?the database connection with its migrations, the test setup/);
  assert.match(application, /\*\*Goes:\*\* the features, with their screens, tables, migrations, jobs, sample data, mocks, tests and dependencies/);
  assert.match(application, /It starts on this machine without a secret or a paid service/);
  assert.match(application, /It shows the project's name\*\*, or a title made of it: "Film Search" for `film-search`/);
  assert.match(application, /everything in the list \[What a repository needs\]\(#what-a-repository-needs\)/);
  assert.match(application, /\*\*The test\*\* .*?If it has none, add one with the usual tool of the stack/);
});

test("a boilerplate: its pipeline replaces the first check, for every pull request and without secrets", () => {
  const application = boilerplatePart('The application');
  assert.match(application, /workflows in `\.github\/workflows\/` replace the first check, `check\.yml`\. If it has none that builds and tests, write that in `check\.yml`/);
  assert.match(application, /`pull_request` loses its filters for branches and paths/);
  assert.match(application, /every pull request, also one that changes only `openspec\/`, has a job that isn't skipped, and a change of the application has it built and tested/);
  assert.match(application, /It passes without a secret\. A job that needs one, .*?is adapted or left out, and the body says so/);
  assert.match(application, /A schedule stays only for jobs that neither deploy nor publish/);
});

test('a boilerplate: deployment comes switched off, away from its targets and without secrets', () => {
  const application = boilerplatePart('The application');
  assert.match(application, /Every job that deploys, or publishes .*? gets the condition `vars\.DEPLOY_ENABLED == 'true'` in addition to its own ones/);
  assert.match(application, /are named after the new repository or are variables without a value\. Nothing here may reach what the boilerplate deploys/);
  assert.match(application, /`AGENTS\.md` says how deployment is switched on: `DEPLOY_ENABLED`, which only the owner sets/);
  assert.match(application, /every new job of this kind gets the same condition/);
  assert.match(application, /Never copy an `\.env` file, a key or a token; .*?Search the staged diff .*?names the variables that have to be set, without values/);
  assert.match(application, /belongs to another owner than this repository, its text comes along unchanged as `LICENSE\.boilerplate`/);
});

test('a boilerplate: an application that is missing, untested, deployed or not running fails the gates', () => {
  const [, plan, acceptance] = /\*\*The plan gate\.\*\*(.*)\*\*The acceptance gate\.\*\*(.*)/.exec(boilerplatePart('What its gates check')) ?? [];
  const blockers = /If your task says that the tech stack is taken over too, each of these is a blocker as well: (.*)/.exec(plan)?.[1] ?? '';
  [
    /- there is no application, and the body gives no reason that/,
    /- a feature of the boilerplate came along: a screen, a table, a job, a test/,
    /- the log of the pipeline's run on this pull request \(`gh run view <id> --log`\) doesn't show that the application was built and its test ran/,
    /- a pull request can stay without a check/,
    /- a job or a step deploys or publishes without waiting for `vars\.DEPLOY_ENABLED == 'true'`/,
    /- something names a place where the boilerplate deploys or publishes/,
    /- a secret is in any commit of the pull request/,
    /- another part of what the pull request leaves is missing/,
  ].forEach((blocker) => assert.match(blockers, blocker));
  assert.match(acceptance, /Run the commands in `AGENTS\.md` as they are written: start, build, check and test\. One that doesn't work, or an application that starts and doesn't show the project's name, is a blocker/);
  assert.match(acceptance, /If the body says that no application was taken over, there is nothing to run: pass/);
  assert.match(readFileSync(agentFile('factory-goal-acceptance-gate'), 'utf8'), /`factory-bootstrap - boilerplate`\)[^]*load the `project-foundation` skill too\. Its section\s+"A boilerplate"[^]*instead of the list below/);
});

test('a boilerplate: its design system comes along unchanged with the application, and stays behind without it', () => {
  assert.match(boilerplatePart('What is taken over'), /\| With an application: its design system, .*?`DESIGN\.md`.*? theme files they refer to \| The same path, unchanged\. Only the product's name is replaced\. The layout uses them\. \|/);
  assert.match(boilerplatePart('What stays behind'), /Without an application, [^|]*?Its design system stays behind too/);
  assert.match(boilerplatePart('What its gates check'), /And with an application: .*- a part of the design system is missing, differs in more than the product's name, or isn't used by the layout;/);
});

test('the rules for a boilerplate and for what a repository needs are only in project-foundation, and the goal skill and agents refer to it', () => {
  // A factory started before still names this section of `goal-delivery` in its prompts.
  const { text, part } = skillSection('A boilerplate');
  assert.match(part(''), /applies only if your task says that the repository takes over a boilerplate\. Its rules are in the section "A boilerplate" of the `project-foundation` skill/);
  assert.doesNotMatch(text, /^(###|\||- |\d)/m);
  assert.match(newRepositorySection().part('What its gates check'), /leaves out a part of what the first step delivers \(the list "What a repository needs" of `project-foundation`\)/);
  const loads = (agent: string): boolean => /`project-foundation`/.test(readFileSync(agentFile(agent), 'utf8'));
  ['boilerplate', 'plan', 'implement', 'fix', 'plan-gate', 'review-gate', 'acceptance-gate'].forEach((name) => {
    assert.ok(loads(`factory-goal-${name}`), name);
    assert.equal(deniedTo(`factory-goal-${name}`)('skill', 'project-foundation'), false, name);
  });
  // The roadmap and the archive set nothing up.
  ['roadmap', 'archive'].forEach((name) => assert.equal(loads(`factory-goal-${name}`), false, name));
});

const inRewrite = (): string => skillSection('In a rewrite', 'project-foundation').part('');

test('a rewrite takes over its template by the rules for a boilerplate, and its section has only what differs', () => {
  const { text } = skillSection('In a rewrite', 'project-foundation');
  assert.doesNotMatch(text, /^(###|\|)/m);
  const rules = inRewrite();
  assert.match(rules, /applies only to the pull request `factory-bootstrap - scaffold`/);
  assert.match(rules, /its tech stack is always taken over too\. So \[A boilerplate\]\(#a-boilerplate\) applies with all its parts, \[The application\]\(#the-application\) and what the gates check included, as if your task said both\. Only this differs:/);
  assert.match(rules, /\*\*The product\*\* comes from `product` in `\.factory\/factory\.json`.*?speak of the goal, use its `summary`; it names no other stack\. The application shows its `title`\./);
  assert.match(rules, /\*\*The branch is empty but for `LICENSE`\*\*, which stays as it is/);
  assert.match(rules, /\*\*The roadmap is the backlog\*\*/);
  assert.match(rules, /`bash \.factory\/gates\/leak-guard\.sh \. origin\/<base>` passes too\. A rule of the template that has such a term is reworded with the same meaning, not dropped/);
  ['factory-scaffold', 'factory-goal-boilerplate'].forEach((agent) => assert.match(readFileSync(agentFile(agent), 'utf8'), /Load and follow the [^.]*`project-foundation`/, agent));
});

test("a rewrite gets its template's OpenSpec workflow, without the factory's process", () => {
  assert.match(boilerplatePart('What is taken over'), /\| `openspec\/config\.yaml`.*? \| Rules, guidance, lifecycle and all other settings stay\. Only the context is written anew/);
  const rules = inRewrite();
  assert.match(rules, /\*\*No OpenSpec configuration in the template:\*\* write one with `schema: spec-driven` and the context/);
  assert.match(rules, /`openspec\/config\.yaml`, `AGENTS\.md` and the skills name neither the factory and its process nor the work branch/);
  assert.match(rules, /blockers in addition for the plan gate: .*- the configuration, the instructions or a skill name the factory, its process or the work branch;/);
});

test("a rewrite's scaffold is gated by the same rules, and a template without an application fails", () => {
  const rules = inRewrite();
  assert.match(rules, /\*\*The application always comes along\.\*\* If the template has none, build none yourself/);
  assert.match(rules, /\*\*What its gates check\*\* is the same too, .*- there is no application, whatever the body says: a rewrite needs an application to start from;/);
  const reads = (agent: string): string => readFileSync(agentFile(agent), 'utf8').replace(/\s+/g, ' ');
  ['plan', 'acceptance'].forEach((gate) =>
    assert.match(reads(`factory-${gate}-gate`), /\*\*The scaffold pull request\*\* \(`factory-bootstrap - scaffold`\).*?`project-foundation` skills\. The sections "A boilerplate" and "In a rewrite" of `project-foundation` say what to (check|run), instead of the list below/, gate),
  );
  // The review gate only for a factory started before, or a project's own list.
  ['factory-scaffold', 'factory-fix', 'factory-review-gate'].forEach((agent) => assert.match(reads(agent), /"A boilerplate" and "In a rewrite"/, agent));
  ['factory-scaffold', 'factory-fix', 'factory-plan-gate', 'factory-acceptance-gate', 'factory-review-gate'].forEach((agent) => assert.equal(deniedTo(agent)('skill', 'project-foundation'), false, agent));
  assert.deepEqual(['scaffold', 'plan', 'step'].map((kind) => stageOfKind(REWRITE, kind as PrKind)?.legacy), [false, false, false]);
  assert.deepEqual(['plan', 'acceptance'].map((gate) => REWRITE.gateAgents[gate]?.legacy), [false, false]);
});

test('no agent or skill asks for a skill or a folder of one particular template', () => {
  const skills = readdirSync(join(ROOT, '.opencode/skills')).map((skill) => join(ROOT, '.opencode/skills', skill, 'SKILL.md'));
  const agents = readdirSync(join(ROOT, '.opencode/agents')).map((file) => join(ROOT, '.opencode/agents', file));
  [...agents, ...skills].forEach((file) => assert.doesNotMatch(readFileSync(file, 'utf8'), /server-stack|\bclient\/|\.factory\/templates/, file));
});

test("a rewrite's agents and skills use the skills and commands its repository has, and name none themselves", () => {
  const agents = ['factory-design', 'factory-implement', 'factory-fix', 'factory-plan-gate', 'factory-review-gate', 'factory-acceptance-gate'];
  const files = [...agents.map(agentFile), ...['clean-room', 'feature-design'].map((skill) => join(ROOT, '.opencode/skills', skill, 'SKILL.md'))];
  const ofTheRepository = [
    /server-stack|\b(architecture|testing|delivery|db|auth) skill|`(architecture|testing|delivery|db|auth)`/i,
    /\.(agents|claude|opencode)\/skills/,
    /(?<![\w/-])(client|server|test|tests|extension|scripts)\//,
    /\b(npm|npx|pnpm|yarn|cargo|clippy|playwright|vitest|pytest|podman|pod|msw)\b|\bgo test\b/i,
    /\b(Rust|React|TanStack|TypeScript|Java|Spring|Angular)\b/,
  ];
  files.forEach((file) => {
    const text = readFileSync(file, 'utf8');
    ofTheRepository.forEach((name) => assert.doesNotMatch(text, name, file));
    assert.match(text, /`AGENTS\.md`/, file);
    assert.match(text, /project\s+skills?\b[^.]*?\bin\s+the\s+repository/, file);
  });
  // The sessions that run something take the commands from the repository, which may keep them outside AGENTS.md.
  ['factory-implement', 'factory-fix', 'factory-acceptance-gate'].forEach((agent) =>
    assert.match(readFileSync(agentFile(agent), 'utf8'), /commands[^.]*?`AGENTS\.md`,\s+or\s+(from\s+)?where\s+it,\s+`README\.md`\s+or\s+a\s+project\s+skill\s+names\s+them/, agent),
  );
  // Only the affected slow tests: CI runs the whole suite.
  assert.match(readFileSync(agentFile('factory-implement'), 'utf8'), /quick checks in full[^]*run only the affected ones[^]*Never run the whole slow suite/);
});

test("a rewrite's requirements and steps have their rules in the factory, also if the repository's OpenSpec configuration doesn't know them", () => {
  const { part } = skillSection('The requirements pull request', 'requirements-extraction');
  const requirements = part('');
  assert.match(requirements, /win over the repository's OpenSpec rules and lifecycle where they differ/);
  assert.match(requirements, /git switch -c openspec\/<change>\/requirements`/);
  assert.match(requirements, /names the backlog item \(ID and capability\).*why in product terms/);
  assert.match(requirements, /Every scenario has concrete example values \(names, words, numbers, dates relative to today\) and observable outcomes, so that a test can be written from it alone/);
  assert.match(requirements, /\*\*Only the proposal and the specs\.\*\* .*?no design and no tasks/);
  assert.match(requirements, /titled `<change> - requirements`/);

  const implement = readFileSync(agentFile('factory-implement'), 'utf8').replace(/\s+/g, ' ');
  assert.match(implement, /first unchecked checkbox in tasks\.md.*Never cross into another group/);
  assert.match(implement, /`openspec\/<change>\/step-<N\.M>`/);
  assert.match(implement, /Work test-first\..*concrete values and an assertion for every THEN, and watch them fail/);
  assert.match(implement, /desktop \(1400x900\) and phone \(390x844\) size.*`\.factory\/out\/screenshots\/`.*`<screen>-<state>-<viewport>\.png`/);
  assert.match(implement, /titled `<change> - <N\.M> - <summary>`/);
  // No lifecycle action of one particular configuration.
  ['factory-requirements', 'factory-implement'].forEach((agent) => assert.doesNotMatch(readFileSync(agentFile(agent), 'utf8'), /requirements-review-pr|one-step-per-pr-gate/, agent));
});

test('the sessions that read an old application find out where it keeps its tests and deliverables, whatever its stack is', () => {
  const skills = ['backlog-inventory', 'requirements-extraction'].map((skill) => readFileSync(join(ROOT, '.opencode/skills', skill, 'SKILL.md'), 'utf8'));
  const agents = ['factory-inventory', 'factory-requirements', 'factory-requirements-gate', 'factory-requirements-fix'].map((agent) => readFileSync(agentFile(agent), 'utf8'));
  [...skills, ...agents].forEach((text) => {
    assert.doesNotMatch(text, /(?<![\w/-])(client|server|src|test|tests|extension|scripts)\/|legacy\/(?!BACKLOG-SOURCES\.md)[\w*]/);
    assert.doesNotMatch(text, /\b(Java|Spring|Angular|TypeScript|JavaScript|Python|Django|Rust|React|Kotlin|PHP|Ruby)\b|\bmat-|snack bar/i);
  });
  const [inventory, extraction] = skills.map((text) => text.replace(/\s+/g, ' '));
  assert.match(inventory, /Nothing is known about its languages, folders and frameworks: find out from the repository/);
  assert.match(inventory, /Find them all, whatever they are called and wherever they are/);
  assert.match(inventory, /Every legacy test must be covered by exactly one increment/);
  assert.match(inventory, /Every other deliverable that someone uses, such as an import tool, is covered by an increment too/);
  assert.match(extraction, /Find out from the repository where they are and how they are named/);
  assert.match(extraction, /`\.factory\/gates\/leak-terms\.txt` and, if it is there, `\.factory\/leak-terms\.txt`/);
});

test("the agent that names a new project can't use any tool", () => assert.deepEqual(rulesOf(NAMING), [{ action: '*', resource: '*', effect: 'deny' }]));
