/**
 * The player's own statistics, kept in this browser, one record per draw
 * mode. The same rules as the iPhone app: a game counts once the player has
 * made a move, and starting a new game before winning counts as a loss.
 * Closing or reloading the page doesn't: the game is still there when they
 * come back.
 */
import { formatElapsed } from '../core/clock.js';
import { dailyRecord, loadDailyResults, localDateKey } from './daily.js';
import { readJSON, writeJSON } from './storage.js';

const KEY = 'stats';

/**
 * @typedef GameRecord
 * @property {number} played
 * @property {number} won
 * @property {number} currentStreak
 * @property {number} bestStreak
 * @property {number | null} bestTimeMs   quickest win
 * @property {number | null} fewestMoves  win with the fewest moves
 */

/** @typedef {{ 1: GameRecord, 3: GameRecord }} Stats */

/** @returns {GameRecord} */
export function emptyRecord() {
  return { played: 0, won: 0, currentStreak: 0, bestStreak: 0, bestTimeMs: null, fewestMoves: null };
}

/** @returns {Stats} */
export function loadStats() {
  const saved = /** @type {any} */ (readJSON(KEY)) ?? {};
  /** @param {any} r @returns {GameRecord} */
  const record = (r) => {
    const out = emptyRecord();
    if (!r || typeof r !== 'object') return out;
    for (const key of /** @type {(keyof GameRecord)[]} */ (Object.keys(out))) {
      const value = r[key];
      if (Number.isFinite(value) && value >= 0) /** @type {any} */ (out)[key] = value;
    }
    return out;
  };
  return { 1: record(saved[1]), 3: record(saved[3]) };
}

/**
 * Count a finished game and save.
 * @param {1 | 3} drawCount
 * @param {{ won: boolean, elapsedMs: number, moves: number }} result
 * @returns {Stats}
 */
export function recordResult(drawCount, { won, elapsedMs, moves }) {
  const stats = loadStats();
  const r = stats[drawCount];
  r.played += 1;
  if (won) {
    r.won += 1;
    r.currentStreak += 1;
    r.bestStreak = Math.max(r.bestStreak, r.currentStreak);
    r.bestTimeMs = r.bestTimeMs === null ? elapsedMs : Math.min(r.bestTimeMs, elapsedMs);
    r.fewestMoves = r.fewestMoves === null ? moves : Math.min(r.fewestMoves, moves);
  } else {
    r.currentStreak = 0;
  }
  writeJSON(KEY, stats);
  return stats;
}

/**
 * The numbers shown for one draw mode, as label/value pairs.
 * @param {GameRecord} r
 */
export function statLines(r) {
  return [
    ['Played', String(r.played)],
    ['Won', String(r.won)],
    ['Win rate', r.played === 0 ? '–' : `${Math.round((r.won / r.played) * 100)}%`],
    ['Current streak', String(r.currentStreak)],
    ['Best streak', String(r.bestStreak)],
    ['Best time', r.bestTimeMs === null ? '–' : formatElapsed(r.bestTimeMs)],
    ['Fewest moves', r.fewestMoves === null ? '–' : String(r.fewestMoves)],
  ];
}

/** @typedef {1 | 3 | 'daily'} StatsMode */

/**
 * Wire up the Statistics panel in index.html: Draw 1, Draw 3 and Daily Deals.
 * @param {{ initialMode: () => StatsMode }} options  which tab to show first
 */
export function createStatsPanel({ initialMode }) {
  const panel = /** @type {HTMLElement} */ (document.getElementById('stats'));
  const grid = /** @type {HTMLElement} */ (document.getElementById('stats-grid'));
  const buttons = /** @type {HTMLButtonElement[]} */ (Array.from(panel.querySelectorAll('button[data-stats-mode]')));
  /** @type {StatsMode} */
  let mode = 1;
  const modeOf = (/** @type {HTMLButtonElement} */ b) =>
    /** @type {StatsMode} */ (b.dataset.statsMode === 'daily' ? 'daily' : Number(b.dataset.statsMode));

  function show() {
    for (const b of buttons) b.setAttribute('aria-pressed', String(modeOf(b) === mode));
    const record = mode === 'daily' ? dailyRecord(loadDailyResults(), localDateKey()) : loadStats()[mode];
    grid.replaceChildren(
      ...statLines(record).map(([label, value]) => {
        const tile = document.createElement('div');
        tile.className = 'stat-tile';
        const v = document.createElement('span');
        v.className = 'stat-value';
        v.textContent = value;
        const l = document.createElement('span');
        l.className = 'stat-label';
        l.textContent = label;
        tile.append(v, l);
        return tile;
      }),
    );
  }

  for (const b of buttons) {
    b.addEventListener('click', () => {
      mode = modeOf(b);
      show();
    });
  }
  const close = () => (panel.hidden = true);
  /** @type {HTMLElement} */ (document.getElementById('stats-done')).addEventListener('click', close);

  return {
    open() {
      mode = initialMode();
      show();
      panel.hidden = false;
    },
    close,
    get isOpen() {
      return !panel.hidden;
    },
  };
}
