import { sleep } from './sh.ts';

/** Why nothing may start now, and for how long. An open-ended pause has no known end: after `ms` it is checked again. */
export type Pause = { ms: number; reason: string; openEnded?: boolean };

/** Told about a session only if it has to wait: when it joins the queue or is paused, and when it starts after that. */
type Waiting = { queued: () => void; paused: (pause: Pause) => void; started: () => void };

/** Runs one agent session as soon as fewer than the allowed number are running. */
export type Slots = <T>(session: () => Promise<T>, waiting: Waiting) => Promise<T>;

/**
 * The limit on parallel agent sessions, shared by all projects of the process. Sessions start in
 * the order they asked, and one that fails gives its slot back like any other.
 */
export const sessionSlots = (limit: number): Slots => {
  const queue: (() => void)[] = [];
  let free = limit;
  // A slot goes straight to the first in the queue, so a newcomer can't take it in between.
  const release = (): void => {
    const next = queue.shift();
    if (next) next();
    else free += 1;
  };
  return async (session, { queued, started }) => {
    const waits = free === 0;
    if (waits) {
      queued();
      await new Promise<void>((resolve) => queue.push(resolve));
    } else {
      free -= 1;
    }
    try {
      if (waits) started();
      return await session();
    } finally {
      release();
    }
  };
};

/** Waits out a pause. An open-ended one is reported once, however often it is checked until it ends. */
export const waitOut = async (pause: Pause, pauseNow: () => Pause | null, paused: (pause: Pause) => void): Promise<void> => {
  paused(pause);
  let current: Pause | null = pause;
  while (current) {
    await sleep(current.ms);
    const next: Pause | null = current.openEnded ? pauseNow() : null;
    current = next?.openEnded ? next : null;
  }
};

/**
 * Slots that also wait while `pauseNow` gives a reason. It is asked when a session gets its slot,
 * because the reason can come up while it queues. The wait itself holds no slot.
 */
export const pausingSlots = (slots: Slots, pauseNow: () => Pause | null): Slots => {
  const turn = async <T>(session: () => Promise<T>, waiting: Waiting, resumed: boolean): Promise<T> => {
    let waited = resumed;
    const result = await slots(
      async () => {
        const pause = pauseNow();
        if (pause) return { pause };
        if (waited) waiting.started();
        return { value: await session() };
      },
      { ...waiting, started: () => { waited = true; } },
    );
    if ('value' in result) return result.value as T;
    await waitOut(result.pause, pauseNow, waiting.paused);
    return turn(session, waiting, true);
  };
  return (session, waiting) => turn(session, waiting, false);
};
