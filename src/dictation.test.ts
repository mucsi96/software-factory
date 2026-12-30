import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { availableParallelism, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { Factory } from './config.ts';
import { loadFactory } from './config.ts';
import { transcribe } from './dictation.ts';
import { sleep } from './sh.ts';
import { uiServer } from './ui.ts';

const TOKEN = 'secret';
const MODELS = ['ggml-large-v3-turbo-q5_0.bin', 'ggml-silero-v6.2.0.bin'];

type Program = 'ffmpeg' | 'whisper-cli';
type Dashboard = {
  factory: Factory;
  /** Asks what is missing, or sends a recording. */
  dictation: (recording?: string | Buffer, headers?: Record<string, string>) => Promise<Response>;
  call: (path: string, init?: RequestInit) => Promise<Response>;
  install: (program: Program) => void;
  installModels: () => void;
  /** What a program prints; without it, `whisper-cli` prints the content of the recording. */
  prints: (program: Program, output: string) => void;
  exits: (program: Program, code: number) => void;
  /** Makes `whisper-cli` wait until `hold(false)`. */
  hold: (on?: boolean) => void;
  /** The arguments of every start that wasn't a question for the version. */
  ran: () => string[][];
  pid: () => number;
  /** Whether anything of a recording is on the disk. */
  kept: () => boolean;
};

/** Runs `fn` against a dashboard with a fake `ffmpeg` and `whisper-cli`. With `bare`, nothing is installed and the PATH has nothing else. */
const withDictation = async (fn: (d: Dashboard) => Promise<void>, bare = false): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-dictation-'));
  writeFileSync(join(dir, 'factory.json'), JSON.stringify({ workDir: 'work' }));
  const factory = loadFactory(join(dir, 'factory.json'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  mkdirSync(factory.root);
  const install = (program: Program): void => {
    const own = program === 'ffmpeg' ? "[ -e \"$dir/ffmpeg-code\" ] || cp recording speech.wav" : 'cat "$dir/whisper-cli-output" 2>/dev/null || cat speech.wav';
    writeFileSync(
      join(bin, program),
      `#!/bin/bash
dir='${dir}'
case "$1" in -version|--version) exit 0 ;; esac
printf '%s\\0' ${program} "$@" >> "$dir/ran"; printf '\\1' >> "$dir/ran"
echo $$ > "$dir/pid"
if [ ${program} = whisper-cli ]; then for _ in {1..400}; do [ -e "$dir/hold" ] || break; sleep 0.05; done; fi
${own}
if [ -e "$dir/${program}-code" ]; then echo "$dir is broken" >&2; exit "$(cat "$dir/${program}-code")"; fi
`,
    );
    chmodSync(join(bin, program), 0o755);
  };
  const installModels = (): void => {
    mkdirSync(join(factory.root, 'whisper'));
    MODELS.forEach((name) => writeFileSync(join(factory.root, 'whisper', name), ''));
  };
  if (!bare) {
    install('ffmpeg');
    install('whisper-cli');
    installModels();
  }
  const before = process.env.PATH;
  process.env.PATH = bare ? bin : `${bin}${delimiter}${before}`;
  const server = uiServer(factory, TOKEN);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const call = (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, init);
  try {
    await fn({
      factory,
      call,
      dictation: (recording, headers = { 'x-factory': '1', 'x-factory-token': TOKEN }) =>
        call('/api/dictation', recording === undefined ? { headers } : { method: 'POST', headers, body: recording as BodyInit }),
      install,
      installModels,
      prints: (program, output) => writeFileSync(join(dir, `${program}-output`), output),
      exits: (program, code) => writeFileSync(join(dir, `${program}-code`), String(code)),
      hold: (on = true) => (on ? writeFileSync(join(dir, 'hold'), '') : rmSync(join(dir, 'hold'))),
      ran: () => (existsSync(join(dir, 'ran')) ? readFileSync(join(dir, 'ran'), 'utf8').split('\x01').slice(0, -1).map((args) => args.split('\0').slice(0, -1)) : []),
      pid: () => Number(readFileSync(join(dir, 'pid'), 'utf8')),
      kept: () => existsSync(join(factory.root, 'dictation')),
    });
  } finally {
    process.env.PATH = before;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true });
  }
};

const until = async (what: () => boolean): Promise<void> => {
  const deadline = Date.now() + 10_000;
  while (!what()) {
    assert.ok(Date.now() < deadline, 'waited too long');
    await sleep(20);
  }
};
const programs = (d: Dashboard): string[] => d.ran().map(([program]) => program);

test('a recording becomes text in the spoken language, and nothing of it is kept', () =>
  withDictation(async (d) => {
    d.prints('whisper-cli', '\n Besucher können Filme suchen.\n Und  bewerten.\n');
    const r = await d.dictation('audio');
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { text: 'Besucher können Filme suchen. Und bewerten.' });
    const models = MODELS.map((name) => join(d.factory.root, 'whisper', name));
    assert.deepEqual(d.ran(), [
      ['ffmpeg', '-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file', '-i', 'recording', '-t', '200', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', 'speech.wav'],
      // No `--translate`.
      ['whisper-cli', '-m', models[0], '-f', 'speech.wav', '-l', 'auto', '-nt', '-np', '-t', String(Math.min(8, availableParallelism())), '--vad', '-vm', models[1]],
    ]);
    assert.equal(d.kept(), false);
  }));

test('what a killed factory left of a recording is deleted with the next one', () =>
  withDictation(async (d) => {
    mkdirSync(join(d.factory.root, 'dictation'));
    writeFileSync(join(d.factory.root, 'dictation/old'), 'audio');
    assert.deepEqual(await (await d.dictation('Search films.')).json(), { text: 'Search films.' });
    assert.equal(d.kept(), false);
  }));

test('silence and noise give an empty text', () =>
  withDictation(async (d) => {
    for (const output of ['', ' .\n', ' \n\t\n']) {
      d.prints('whisper-cli', output);
      const r = await d.dictation('audio');
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { text: '' }, JSON.stringify(output));
    }
    d.prints('whisper-cli', ' 7\n');
    assert.deepEqual(await (await d.dictation('audio')).json(), { text: '7' });
  }));

test('recordings are transcribed one after the other, and other requests are answered meanwhile', () =>
  withDictation(async (d) => {
    d.hold();
    const first = d.dictation('Search films.');
    await until(() => programs(d).includes('whisper-cli'));
    const second = d.dictation('Rate films.');
    assert.equal((await d.call('/api/projects')).status, 200);
    // Long enough for the second one to start if it didn't wait.
    await sleep(300);
    assert.deepEqual(programs(d), ['ffmpeg', 'whisper-cli']);
    d.hold(false);
    assert.deepEqual(await (await first).json(), { text: 'Search films.' });
    assert.deepEqual(await (await second).json(), { text: 'Rate films.' });
    assert.deepEqual(programs(d), ['ffmpeg', 'whisper-cli', 'ffmpeg', 'whisper-cli']);
    assert.equal(d.kept(), false);
  }));

test('what is missing is named, and an installation counts at once', () =>
  withDictation(async (d) => {
    const missing = async () => {
      const r = await d.dictation();
      assert.equal(r.status, 200);
      return ((await r.json()) as { missing: string[] }).missing;
    };
    assert.deepEqual(await missing(), ['ffmpeg', 'whisper-cli', ...MODELS]);
    d.install('ffmpeg');
    assert.deepEqual(await missing(), ['whisper-cli', ...MODELS]);
    d.install('whisper-cli');
    d.installModels();
    assert.deepEqual(await missing(), []);
    assert.deepEqual(d.ran(), []);
  }, true));

test('a failure is answered with a reason without details, and the next recording works', () =>
  withDictation(async (d) => {
    const failure = async () => {
      const r = await d.dictation('no audio');
      assert.equal(d.kept(), false);
      return [r.status, await r.text()];
    };
    d.exits('ffmpeg', 183);
    assert.deepEqual(await failure(), [500, "The recording can't be read."]);
    assert.deepEqual(programs(d), ['ffmpeg']);
    rmSync(join(d.factory.dir, 'ffmpeg-code'));
    d.exits('whisper-cli', 3);
    assert.deepEqual(await failure(), [500, 'The transcription failed.']);
    rmSync(join(d.factory.dir, 'whisper-cli-code'));
    assert.deepEqual(await (await d.dictation('Search films.')).json(), { text: 'Search films.' });
  }));

test('a recording that cannot be stored is a failure too, without its path', () =>
  withDictation(async (d) => {
    rmSync(d.factory.root, { recursive: true });
    writeFileSync(d.factory.root, '');
    const r = await d.dictation('audio');
    assert.deepEqual([r.status, await r.text()], [500, 'The transcription failed.']);
    assert.deepEqual(d.ran(), []);
  }));

test('a transcription that takes too long is ended', () =>
  withDictation(async (d) => {
    d.hold();
    assert.deepEqual(await transcribe(d.factory, Buffer.from('audio'), 1000), { failed: 'The transcription took too long.' });
    assert.deepEqual(programs(d), ['ffmpeg', 'whisper-cli']);
    assert.throws(() => process.kill(d.pid(), 0), { code: 'ESRCH' });
    assert.equal(d.kept(), false);
  }));

test('a recording may have 16 MB, other requests still 64 KB', () =>
  withDictation(async (d) => {
    const MB = 1024 * 1024;
    const r = await d.dictation(Buffer.alloc(17 * MB));
    assert.deepEqual([r.status, await r.text()], [413, 'The recording is too long.']);
    assert.deepEqual(d.ran(), []);
    d.prints('whisper-cli', 'Search films.');
    assert.equal((await d.dictation(Buffer.alloc(16 * MB))).status, 200);
    const values = await d.call('/api/projects', { method: 'POST', headers: { 'x-factory': '1', 'x-factory-token': TOKEN }, body: JSON.stringify({ goal: 'x'.repeat(65 * 1024) }) });
    assert.equal(values.status, 413);
  }));

test('dictating needs the access token', () =>
  withDictation(async (d) => {
    for (const recording of [undefined, 'audio']) {
      assert.equal((await d.dictation(recording, { 'x-factory': '1' })).status, 401);
      assert.equal((await d.dictation(recording, { 'x-factory': '1', 'x-factory-token': 'wrong' })).status, 401);
      assert.equal((await d.dictation(recording, { 'x-factory-token': TOKEN })).status, 403);
    }
    assert.deepEqual(d.ran(), []);
    assert.equal(d.kept(), false);
  }));
