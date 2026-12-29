import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Factory, Project } from './config.ts';
import { stopTestPod } from './opencode.ts';
import { projectIds, projectPaths, saveProject } from './projects.ts';

/**
 * Before projects had their own directories, work/ held the files of the one rewrite in
 * factory.json. The first start moves them to work/projects/<id>/.
 *
 * `archive` and `runtime.json` go first: the new layout may use these names in work/ too, so there
 * they are old only while one of the others is still in its old place.
 */
const SHARED_NAMES = ['archive', 'runtime.json'];
const OLD_NAMES = ['state.json', 'checkpoints.json', 'journal.jsonl', 'costs.jsonl', 'logs', '.legacy-sealed', 'target'];
/** The old firewall. As a parent configuration it would bind every project's sessions, so it is deleted. */
const OLD_FIREWALL = 'opencode.jsonc';

/** Whether work/ still has files in their old places, also after an interrupted import. */
export const hasOldLayout = (factory: Factory): boolean => [...OLD_NAMES, OLD_FIREWALL].some((name) => existsSync(join(factory.root, name)));

/**
 * Turns the rewrite in factory.json into a project: moves an existing installation, or creates the
 * project on the very first start. Does nothing afterwards. Call it only while holding the lock.
 * Every move is an atomic rename, so after an interruption the next call moves what is left.
 */
export const importInstallation = (factory: Factory, rename: (from: string, to: string) => void = renameSync): void => {
  const old = hasOldLayout(factory);
  if (!old && existsSync(factory.projects)) return;
  const { product, legacy, template, target } = factory.former;
  if (!product || !legacy || !template || !target) {
    if (!old) return;
    throw new Error(
      `${factory.root} still has the files of an earlier version, but factory.json no longer describes their project. Put \`product\`, \`legacy\`, \`template\` and \`target\` back into factory.json (see its git history) and start again. Nothing was moved.`,
    );
  }

  const id = product.name;
  const paths = projectPaths(factory, id);
  const moves = [...SHARED_NAMES, ...OLD_NAMES]
    .map((name) => ({ from: join(factory.root, name), to: name === 'target' ? paths.target : join(paths.work, name) }))
    .filter(({ from }) => existsSync(from));
  const clash = moves.find(({ to }) => existsSync(to));
  if (clash) {
    throw new Error(`Can't import ${clash.from}: ${clash.to} exists too. Keep the one you need, move the other away, and start again. Nothing was moved.`);
  }

  if (!projectIds(factory).includes(id)) {
    const project: Project = { workflow: 'rewrite', target, product, legacy, template };
    saveProject(factory, id, project);
  }
  if (!old) return;
  console.log(`[factory] importing the existing installation as project ${id} (${paths.work})`);
  // The pod is named after the checkout's directory: after the move, nothing would find it anymore.
  stopTestPod(join(factory.root, 'target'));
  mkdirSync(paths.work, { recursive: true });
  moves.forEach(({ from, to }) => rename(from, to));
  rmSync(join(factory.root, OLD_FIREWALL), { force: true });
};
