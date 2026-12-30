import { execFile, spawn, spawnSync } from 'node:child_process';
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

/** Its `cause` is only what the command said. */
const failure = (cmd: string, args: readonly string[], cwd: string, code: unknown, output: string): Error =>
  new Error(`${cmd} ${args.join(' ')} failed (${code}) in ${cwd}\n${output}`, { cause: output });

export const must = (cmd: string, args: readonly string[], cwd: string, env: Record<string, string> = {}): string => {
  const r = run(cmd, args, cwd, env);
  if (r.code !== 0) {
    throw failure(cmd, args, cwd, r.code, r.stderr || r.stdout);
  }
  return r.stdout.trim();
};

/** `must` for commands that take minutes: the process keeps doing other work meanwhile. */
export const mustAsync = (cmd: string, args: readonly string[], cwd: string): Promise<string> =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
      error ? reject(failure(cmd, args, cwd, error.code ?? error.signal, stderr || stdout || error.message)) : resolve(stdout.trim()),
    ),
  );

/**
 * `run` without blocking, for at most `timeoutMs`. It never rejects: like with `run`, a command that couldn't start or
 * was ended has a code other than 0. The command gets no input.
 */
export const runWithin = (cmd: string, args: readonly string[], cwd: string, timeoutMs: number): Promise<Result & { timedOut: boolean }> =>
  new Promise((resolve) => {
    let timedOut = false;
    try {
      const child = execFile(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
        timers.forEach(clearTimeout);
        // Not `error.message` for a command that ran: it repeats the arguments.
        const why = typeof error?.code === 'string' ? error.message : '';
        resolve({ code: !error ? 0 : typeof error.code === 'number' ? error.code : 1, stdout, stderr: stderr || why, timedOut });
      });
      const end = (signal: NodeJS.Signals) => () => {
        timedOut = true;
        child.kill(signal);
        // Something it started can still hold them open, which would keep the callback waiting.
        child.stdout?.destroy();
        child.stderr?.destroy();
      };
      const timers = [setTimeout(end('SIGTERM'), timeoutMs), setTimeout(end('SIGKILL'), timeoutMs + 5000)];
      child.stdin?.end();
    } catch {
      // An argument no command can get, such as one with a null character.
      resolve({ code: 1, stdout: '', stderr: '', timedOut });
    }
  });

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
    // Not ended by the first of the two that closes: the other can still write.
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    createInterface({ input: child.stdout }).on('line', onLine);
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 30_000).unref();
    }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      // Only once the log is on disk, because the caller reads it right away.
      log.end(() => resolve({ code: code ?? 1, timedOut: signal !== null }));
    });
  });

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
