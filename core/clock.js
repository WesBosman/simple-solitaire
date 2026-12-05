/**
 * A pausable game clock. Pure logic: it reads time from the `now` function it
 * is given and never sets timers itself, so any front end can drive it.
 */

/**
 * @param {{ now?: () => number, elapsedMs?: number }} [options]
 *   `now` returns milliseconds, like Date.now. `elapsedMs` is time already
 *   spent, for a game picked up again.
 */
export function createGameClock({ now = Date.now, elapsedMs = 0 } = {}) {
  /** Time banked from earlier running periods. */
  let banked = elapsedMs;
  /** When the current running period began, or null while paused/stopped. */
  /** @type {number | null} */
  let runningSince = null;
  let stopped = false;

  return {
    /** Start or resume timing. Does nothing once stopped. */
    start() {
      if (!stopped && runningSince === null) runningSince = now();
    },
    /** Pause timing; `start` resumes it. */
    pause() {
      if (runningSince !== null) {
        banked += now() - runningSince;
        runningSince = null;
      }
    },
    /** Stop for good, e.g. when the game is won. */
    stop() {
      this.pause();
      stopped = true;
    },
    get isRunning() {
      return runningSince !== null;
    },
    /** Total time spent running, in milliseconds. */
    get elapsedMs() {
      return banked + (runningSince === null ? 0 : now() - runningSince);
    },
  };
}

/**
 * Format a duration as m:ss, or h:mm:ss from an hour up.
 * @param {number} ms
 */
export function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
