/**
 * The game in progress, kept in localStorage so a reload or a closed tab
 * picks up where the player left off, as the iPhone app does.
 */
import { readJSON, writeJSON } from './storage.js';

const KEY = 'savedGame';
/** Undo steps kept in a save; older ones are dropped to stay well under the quota. */
export const SAVED_UNDO_STEPS = 200;

/**
 * @typedef SavedGame
 * @property {import('../core/solitaire.js').GameState} state
 * @property {import('../core/solitaire.js').GameState[]} history  for Undo, oldest first
 * @property {number} elapsedMs
 * @property {number | null} gameId  the server's id for the game
 */

/** @returns {SavedGame | null} */
export function loadSavedGame() {
  const saved = /** @type {any} */ (readJSON(KEY));
  const valid =
    saved &&
    typeof saved === 'object' &&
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
  };
}

/** @param {SavedGame} game */
export function saveGame(game) {
  writeJSON(KEY, { ...game, history: game.history.slice(-SAVED_UNDO_STEPS) });
}

export function clearSavedGame() {
  writeJSON(KEY, undefined);
}
