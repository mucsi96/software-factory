import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { GoalConfig, Paths } from './config.ts';
import { hasBranch, repoInfo } from './github.ts';
import { run } from './sh.ts';
import type { State } from './state.ts';
import { journal, saveState } from './state.ts';

const readme = (id: string): string => `# ${id}

The software factory created this repository.
`;

/** A pull request without checks fails its `ci` gate, so there is one from the beginning. It is true for any content and needs no toolchain. */
const CHECK = `# Created by the software factory. The project's own build and tests replace the step below.
name: Check

on:
  pull_request:

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@v5
      - name: No markers of an unresolved merge conflict
        run: |
          code=0
          git grep -nE '^(<<<<<<<|>>>>>>>)( |$)' || code=$?
          case $code in
            0) echo 'These lines are left from a merge conflict.'; exit 1 ;;
            1) echo 'No file has markers of a merge conflict.' ;;
            *) exit "$code" ;;
          esac
`;

/** Like `must`, but its error is only what the command said: the owner reads it on the dashboard. */
const ask = (cmd: string, args: readonly string[], cwd: string): void => {
  const r = run(cmd, args, cwd);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `${cmd} ${args[0]} failed (${r.code})`);
};

const pushFirstCommit = ({ id, target, baseBranch }: GoalConfig, { work }: Paths): void => {
  const dir = join(work, 'new-repository');
  rmSync(dir, { recursive: true, force: true });
  try {
    // With gh, so that the remote has the protocol and login gh is set up with.
    ask('gh', ['repo', 'clone', target.repo, dir, '--', '--quiet'], work);
    // The branch of an empty clone is named after a setting of the account or of this machine.
    ask('git', ['symbolic-ref', 'HEAD', `refs/heads/${baseBranch}`], dir);
    Object.entries({ 'README.md': readme(id), '.github/workflows/check.yml': CHECK }).forEach(([file, content]) => {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), content);
    });
    ask('git', ['add', '--all'], dir);
    ask('git', ['commit', '--quiet', '-m', 'chore: start the repository with a README and a check'], dir);
    // The first branch of an empty repository becomes its default branch.
    ask('git', ['push', '--quiet', 'origin', baseBranch], dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const create = (config: GoalConfig, paths: Paths, state: State): void => {
  const { repo } = config.target;
  const save = (repository: State['repository']): void => {
    state.repository = repository;
    saveState(paths.state, state);
  };
  // After a rename GitHub still answers to the old name, which is free nevertheless.
  const exists = repoInfo(repo, paths.work)?.full_name.toLowerCase() === repo.toLowerCase();
  if (exists && state.repository !== 'creating') {
    throw new Error("it exists already and isn't the factory's. Rename or delete that repository, or remove this project and add it again");
  }
  if (!exists) {
    // Before the request, because GitHub may do it although its answer gets lost.
    save('creating');
    ask('gh', ['repo', 'create', repo, '--private'], paths.work);
  }
  if (!hasBranch(repo, config.baseBranch, paths.work)) pushFirstCommit(config, paths);
  save('created');
  journal(paths.state, 'repository-created', { repo });
};

/** Whether the factory still has to create the project's repository, or to finish that. */
export const isToBeCreated = (config: GoalConfig, state: State): boolean => config.newRepository === true && state.repository !== 'created';

/**
 * Creates the project's private repository with its first commit. Every step can be repeated, so after an
 * error the next call continues where this one stopped. The error is one line for the owner.
 */
export const createRepository = (config: GoalConfig, paths: Paths, state: State): void => {
  try {
    create(config, paths, state);
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    throw new Error(`The repository ${config.target.repo} can't be created: ${reason.replace(/\s*\n\s*/g, ' ')}`);
  }
};
