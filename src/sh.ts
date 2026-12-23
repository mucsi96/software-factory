import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';

export type Result = { code: number; stdout: string; stderr: string };

export const run = (cmd: string, args: readonly string[], cwd: string, env: Record<string, string> = {}): Result => {
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, ...env },
  });
  return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? String(r.error ?? '') };
};

export const must = (cmd: string, args: readonly string[], cwd: string, env: Record<string, string> = {}): string => {
  const r = run(cmd, args, cwd, env);
  if (r.code !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed (${r.code}) in ${cwd}\n${r.stderr || r.stdout}`);
  }
  return r.stdout.trim();
};

export const runLogged = (
  cmd: string,
  args: readonly string[],
  cwd: string,
  logFile: string,
  timeoutMs: number,
  onLine: (line: string) => void = () => {},
): Promise<{ code: number; timedOut: boolean }> =>
  new Promise((resolve) => {
    const log = createWriteStream(logFile, { flags: 'a' });
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(log);
    child.stderr.pipe(log);
    createInterface({ input: child.stdout }).on('line', onLine);
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 30_000).unref();
    }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      log.end();
      resolve({ code: code ?? 1, timedOut: signal !== null });
    });
  });

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
