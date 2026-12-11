/**
 * The game in progress, kept in localStorage so a reload or a closed tab
 * picks up where the player left off, as the iPhone app does. The player's
 * own game and the Daily Deal are saved separately, so playing one never
 * loses the other.
 */
import { readJSON, writeJSON } from './storage.js';

/** Undo steps kept in a save; older ones are dropped to stay well under the quota. */
export const SAVED_UNDO_STEPS = 200;

/**
 * @typedef SavedGame
 * @property {import('../core/solitaire.js').GameState} state
 * @property {import('../core/solitaire.js').GameState[]} history  for Undo, oldest first
 * @property {number} elapsedMs
 * @property {number | null} gameId  the server's id for the game
 * @property {number} [tries]  Daily only: which attempt at the day's deal
 */

/** @typedef {{ load(): SavedGame | null, save(game: SavedGame): void, clear(): void }} GameStore */

/**
 * A place to keep one game.
 * @param {string} key  localStorage key
 * @param {string} [tag]  e.g. the Daily Deal's date: a save with another tag is ignored
 * @returns {GameStore}
 */
export function gameStore(key, tag) {
  return {
    load() {
      const saved = /** @type {any} */ (readJSON(key));
      const valid =
        saved &&
        typeof saved === 'object' &&
        (tag === undefined || saved.tag === tag) &&
        saved.state &&
        Array.isArray(saved.state.tableau) &&
        saved.state.tableau.length === 7 &&
        Array.isArray(saved.state.stock) &&
        Array.isArray(saved.state.waste) &&
        saved.state.foundations &&
        Array.isArray(saved.history);
      if (!valid) return null;
      return {
        state: saved.state,
        history: saved.history,
        elapsedMs: Number.isFinite(saved.elapsedMs) ? saved.elapsedMs : 0,
        gameId: Number.isInteger(saved.gameId) ? saved.gameId : null,
        tries: Number.isInteger(saved.tries) && saved.tries > 0 ? saved.tries : 1,
      };
    },
    save(game) {
      writeJSON(key, { ...game, tag, history: game.history.slice(-SAVED_UNDO_STEPS) });
    },
    clear() {
      writeJSON(key, undefined);
    },
  };
}

/** The player's own game. */
export const savedGame = gameStore('savedGame');

/** Today's Daily Deal, if it's the one for `date`. */
export const savedDailyGame = (/** @type {string} */ date) => gameStore('savedDaily', date);
