/**
 * Records game sessions with the server (see server/index.ts).
 */
export function createSession() {
  /** @type {number | null} */
  let gameId = null;

  return {
    /** The server's id for this game, once it has one. */
    get id() {
      return gameId;
    },

    /**
     * Carry on recording a game the server already knows about, after a
     * reload, instead of counting it again.
     * @param {number} id
     */
    resume(id) {
      gameId = id;
    },

    async start() {
      try {
        const res = await fetch('/api/games', { method: 'POST' });
        if (res.ok) gameId = (await res.json()).id;
      } catch (_) {}
    },

    /**
     * Totals across every game recorded on the server, or null if unavailable.
     * @returns {Promise<{ total: number, won: number, avgMoves: number | null } | null>}
     */
    async stats() {
      try {
        const res = await fetch('/api/stats');
        return res.ok ? await res.json() : null;
      } catch (_) {
        return null;
      }
    },

    /**
     * @param {boolean} won
     * @param {number} moveCount
     */
    end(won, moveCount) {
      if (!gameId) return;
      const payload = JSON.stringify({ won, moveCount });
      navigator.sendBeacon(
        `/api/games/${gameId}/end`,
        new Blob([payload], { type: 'application/json' }),
      );
    },
  };
}
