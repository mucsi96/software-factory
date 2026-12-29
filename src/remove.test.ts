import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { Factory, Project } from './config.ts';
import { loadFactory } from './config.ts';
import { projectIds, projectOfRepo, projectPaths, saveProject } from './projects.ts';
import type { Removal } from './remove.ts';
import { removalPlan, removeProject } from './remove.ts';

const rewrite = (id: string): Project => ({
  workflow: 'rewrite',
  target: { repo: `o/${id}`, branch: 'rewrite' },
  product: { name: id, title: id, summary: 'an app' },
  legacy: { repo: `o/${id}`, ref: 'main' },
  template: { repo: 'o/template', ref: 'main' },
});

const put = (file: string, content = basename(file)): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
};

/** A work directory whose projects have everything a project can have, and a `gh` and `git` that record that they were called. */
const withProjects = async (ids: string[], fn: (w: { factory: Factory; called: string }) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-remove-'));
  put(join(dir, 'factory.json'), JSON.stringify({ workDir: 'work' }));
  const factory = loadFactory(join(dir, 'factory.json'));
  ids.forEach((id) => {
    saveProject(factory, id, rewrite(id));
    const p = projectPaths(factory, id);
    [p.state, p.checkpoints, p.costs, join(p.work, 'journal.jsonl'), join(p.work, 'runtime.json'), join(p.work, 'opencode.jsonc'), join(p.logs, 'a.jsonl'), join(p.work, 'archive/earlier/costs.jsonl')].forEach((file) => put(file));
    [join(p.target, '.git/HEAD'), join(p.target, 'server/target/cache'), join(p.template, '.git/HEAD'), join(p.out, 'verdict.json')].forEach((file) => put(file));
    [join(p.legacySealed, '.git/HEAD'), join(p.legacySealed, 'BACKLOG-SOURCES.md'), join(`${p.target}.partial`, '.git/HEAD')].forEach((file) => put(file));
    put(join(p.target, 'scripts/pod_down.sh'), `echo "$PWD" >> '${join(dir, 'pods')}'\n`);
  });
  const called = join(dir, 'called');
  ['gh', 'git'].forEach((name) => {
    put(join(dir, 'bin', name), `#!/bin/bash\necho "${name} $*" >> '${called}'\n`);
    chmodSync(join(dir, 'bin', name), 0o755);
  });
  const before = process.env.PATH;
  process.env.PATH = `${join(dir, 'bin')}:${before}`;
  try {
    await fn({ factory, called });
  } finally {
    process.env.PATH = before;
    rmSync(dir, { recursive: true, force: true });
  }
};

const archiveOf = (removal: Removal): string => {
  assert.ok('archive' in removal, JSON.stringify(removal));
  assert.equal(removal.leftover, null);
  return removal.archive;
};

/** Every file below a directory, with its content. */
const files = (dir: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .sort()
      .map((file) => [file.slice(dir.length + 1), readFileSync(file, 'utf8')]),
  );

test('a removed project leaves its history in the archive, no clones, and GitHub and the other projects alone', () =>
  withProjects(['a', 'b'], async ({ factory, called }) => {
    const other = files(projectPaths(factory, 'b').work);
    const { work, target } = projectPaths(factory, 'a');
    const archive = archiveOf(await removeProject(factory, 'a', 'a', false));

    assert.equal(dirname(archive), join(factory.root, 'archive'));
    assert.match(basename(archive), /^a-\d{4}-/);
    assert.deepEqual(Object.keys(files(archive)).sort(), [
      'BACKLOG-SOURCES.md', 'archive/earlier/costs.jsonl', 'checkpoints.json', 'costs.jsonl', 'journal.jsonl', 'logs/a.jsonl', 'out/verdict.json', 'project.json', 'runtime.json', 'state.json',
    ].sort());
    assert.deepEqual(readdirSync(archive).filter((name) => /factory-|legacy|opencode/.test(name)), []);
    assert.equal(existsSync(work), false);
    assert.deepEqual(projectIds(factory), ['b']);
    assert.deepEqual(files(projectPaths(factory, 'b').work), other);
    assert.equal(existsSync(called), false, 'neither git nor gh is needed');
    // Its test pod was stopped where the pod's name comes from.
    assert.equal(readFileSync(join(factory.dir, 'pods'), 'utf8'), `${target}\n`);
  }));

test("a project isn't removed without its exact ID, or while it is worked on", () =>
  withProjects(['a', 'b'], async ({ factory }) => {
    const before = files(factory.root);
    for (const typed of ['', 'b', 'A', 'a ', 'rewrite']) {
      assert.deepEqual(await removeProject(factory, 'a', typed, false), { refused: "Not confirmed: type the project's ID `a` to remove it." }, typed);
    }
    const busy = await removeProject(factory, 'a', 'a', true);
    assert.match('refused' in busy ? busy.refused : '', /Pause it first/);
    assert.match(removalPlan(factory, 'a', true).blocker ?? '', /Pause it first/);
    assert.equal(removalPlan(factory, 'a', false).blocker, null);
    assert.deepEqual(files(factory.root), before);

    // What another factory process does isn't known here.
    writeFileSync(factory.lock, String(process.ppid));
    const elsewhere = await removeProject(factory, 'a', 'a', false);
    assert.match('refused' in elsewhere ? elsewhere.refused : '', new RegExp(`pid ${process.ppid}`));
    assert.equal(existsSync(projectPaths(factory, 'a').work), true);
    writeFileSync(factory.lock, String(process.pid));
    archiveOf(await removeProject(factory, 'a', 'a', false));
  }));

test('the ID and the repository can be used again, and every removal has its own archive', () =>
  withProjects(['a'], async ({ factory }) => {
    const first = archiveOf(await removeProject(factory, 'a', 'a', false));
    assert.equal(projectOfRepo(factory, 'o/a', 'new'), null);
    // Never cloned: there is only its description.
    saveProject(factory, 'a', rewrite('a'));
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = archiveOf(await removeProject(factory, 'a', 'a', false));
    assert.notEqual(second, first);
    assert.deepEqual(Object.keys(files(second)), ['project.json']);
    assert.ok('costs.jsonl' in files(first));
  }));

test('the private map is kept from the exposed legacy checkout too, and an unusable project can be removed', () =>
  withProjects(['a'], async ({ factory }) => {
    const { work, legacy, legacySealed } = projectPaths(factory, 'a');
    rmSync(legacySealed, { recursive: true });
    put(join(legacy, 'BACKLOG-SOURCES.md'), 'exposed');
    writeFileSync(join(work, 'project.json'), '{');
    const kept = files(archiveOf(await removeProject(factory, 'a', 'a', false)));
    assert.equal(kept['BACKLOG-SOURCES.exposed.md'], 'exposed');
    assert.equal(kept['project.json'], '{');
  }));

test('clones that cannot be deleted are reported; the project is removed and its history kept', { skip: process.getuid?.() === 0 }, () =>
  withProjects(['a'], async ({ factory }) => {
    const locked = join(projectPaths(factory, 'a').target, 'server/target');
    chmodSync(locked, 0o500);
    const removal = await removeProject(factory, 'a', 'a', false);
    assert.ok('archive' in removal);
    try {
      assert.match(String(removal.leftover), /EACCES/);
      assert.deepEqual(projectIds(factory), []);
      assert.equal(existsSync(join(removal.archive, 'costs.jsonl')), true);
      assert.equal(existsSync(join(removal.archive, '.legacy-sealed')), false);
    } finally {
      chmodSync(join(removal.archive, 'factory-a/server/target'), 0o700);
    }
  }));
