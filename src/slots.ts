/** Told about a session only if it has to wait: when it joins the queue, and when its turn comes. */
type Waiting = { queued: () => void; started: () => void };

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
