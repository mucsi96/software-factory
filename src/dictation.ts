import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import type { Factory } from './config.ts';
import { runWithin } from './sh.ts';

const MODEL = 'ggml-large-v3-turbo-q5_0.bin';
/** Finds the speech in a recording. Without it, Whisper invents words for silence. */
const VOICE_MODEL = 'ggml-silero-v6.2.0.bin';

/** More threads didn't make it faster. */
const THREADS = Math.min(8, availableParallelism());

const modelFile = (factory: Factory, name: string): string => join(factory.root, 'whisper', name);

/** The names of the programs and models that a transcription needs and this machine doesn't have. */
export const missingForDictation = async (factory: Factory): Promise<string[]> => {
  const starts = async (program: string, version: string): Promise<boolean> => (await runWithin(program, [version], factory.dir, 10_000)).code === 0;
  const [ffmpeg, whisper] = await Promise.all([starts('ffmpeg', '-version'), starts('whisper-cli', '--version')]);
  return [
    ...(ffmpeg ? [] : ['ffmpeg']),
    ...(whisper ? [] : ['whisper-cli']),
    ...[MODEL, VOICE_MODEL].filter((name) => !existsSync(modelFile(factory, name))),
  ];
};

/** What was said, empty if nothing was, or why there is no text, in words for the owner. */
export type Transcription = { text: string } | { failed: string };

const transcribeNow = async (factory: Factory, recording: Buffer, timeoutMs: number): Promise<Transcription> => {
  const deadline = Date.now() + timeoutMs;
  const dir = join(factory.root, 'dictation');
  /** Runs one of the programs in the time that is left. The details of a failure are only for the terminal. */
  const step = async (program: string, args: string[], failed: string): Promise<{ output: string } | { failed: string }> => {
    const { code, stdout, stderr, timedOut } = await runWithin(program, args, dir, Math.max(1, deadline - Date.now()));
    if (timedOut) return { failed: 'The transcription took too long.' };
    if (code === 0) return { output: stdout };
    console.warn(`[dictation] ${program} failed (${code}). ${stderr.trim().slice(-500)}`.trim());
    return { failed };
  };
  try {
    // What a killed factory left.
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    // A file and not a pipe, because MP4 can't be read from one.
    writeFileSync(join(dir, 'recording'), recording);
    // The protocols keep a crafted file from opening addresses, `-t` limits what a small one can expand to.
    const converted = await step(
      'ffmpeg',
      ['-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file', '-i', 'recording', '-t', '200', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', 'speech.wav'],
      "The recording can't be read.",
    );
    if ('failed' in converted) return converted;
    const heard = await step(
      'whisper-cli',
      ['-m', modelFile(factory, MODEL), '-f', 'speech.wav', '-l', 'auto', '-nt', '-np', '-t', String(THREADS), '--vad', '-vm', modelFile(factory, VOICE_MODEL)],
      'The transcription failed.',
    );
    if ('failed' in heard) return heard;
    const text = heard.output.replace(/\s+/g, ' ').trim();
    // For some noises, Whisper writes only a punctuation mark.
    return { text: /[\p{L}\p{N}]/u.test(text) ? text : '' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

let previous: Promise<unknown> = Promise.resolve();

/**
 * Writes down what is said in a recording, in the language that was spoken. One at a time, because each takes many of the
 * processors that the agents need too; `timeoutMs` counts from its own start. Both the recording and what is made of it are deleted afterwards.
 */
export const transcribe = (factory: Factory, recording: Buffer, timeoutMs = 4 * 60_000): Promise<Transcription> => {
  const transcription = previous.then(() => transcribeNow(factory, recording, timeoutMs)).catch((e: unknown): Transcription => {
    console.warn(`[dictation] ${e instanceof Error ? e.message : String(e)}`);
    return { failed: 'The transcription failed.' };
  });
  previous = transcription;
  return transcription;
};
