/**
 * Daily Deals: one deal a day, the same for everyone, starting at midnight
 * where the player is. The deals come from the simple-solitaire-solver repo,
 * which proves each one winnable (Draw 1), and are served as
 * /deals/YYYY.json. Results stay in this browser.
 */
import { readJSON, writeJSON } from './storage.js';

/**
 * @typedef DailyDeal
 * @property {string} date        YYYY-MM-DD, the player's local date
 * @property {number} number      Daily Deal #1, #2, ...
 * @property {'easy' | 'medium' | 'hard'} difficulty
 * @property {string} deck        52 two-character card codes; see dealDeck in core/solitaire.js
 * @property {number} moves       moves in the solver's win: a par to beat
 */

/** @typedef {{ won: boolean, elapsedMs?: number, moves?: number, tries?: number }} DailyResult */

const RESULTS_KEY = 'dailyResults';

/** Today's date where the player is, as YYYY-MM-DD. */
export function localDateKey(date = new Date()) {
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The deal for a date, or null if there isn't one (or it can't be loaded).
 * @param {string} date  YYYY-MM-DD
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<DailyDeal | null>}
 */
export async function loadDailyDeal(date, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`/deals/${date.slice(0, 4)}.json`);
    if (!res.ok) return null;
    const file = await res.json();
    const deal = file?.deals?.find((/** @type {DailyDeal} */ d) => d.date === date);
    return deal && typeof deal.deck === 'string' ? deal : null;
  } catch {
    return null;
  }
}

/** @returns {Record<string, DailyResult>} by date */
export function loadDailyResults() {
  const saved = readJSON(RESULTS_KEY);
  return saved && typeof saved === 'object' ? /** @type {any} */ (saved) : {};
}

/** The player made a move in this date's deal: it counts as played. */
export function recordDailyPlayed(/** @type {string} */ date) {
  const results = loadDailyResults();
  if (results[date]) return;
  results[date] = { won: false };
  writeJSON(RESULTS_KEY, results);
}

/**
 * The player won this date's deal. Only the first win counts; playing it
 * again afterwards doesn't change the result.
 * @param {string} date
 * @param {{ elapsedMs: number, moves: number, tries?: number }} result
 */
export function recordDailyWin(date, { elapsedMs, moves, tries = 1 }) {
  const results = loadDailyResults();
  if (results[date]?.won) return;
  results[date] = { won: true, elapsedMs, moves, tries };
  writeJSON(RESULTS_KEY, results);
}

/** The first win of this date's deal, if there is one. */
export function dailyWin(/** @type {string} */ date) {
  const result = loadDailyResults()[date];
  return result?.won ? result : null;
}

/** YYYY-MM-DD for the day before. */
function previousDay(/** @type {string} */ date) {
  const [y, m, d] = date.split('-').map(Number);
  return localDateKey(new Date(y, m - 1, d - 1));
}

/**
 * The Daily numbers in the same shape as the normal game's statistics. A
 * streak is days in a row won; today not being won yet doesn't break it.
 * @param {Record<string, DailyResult>} results
 * @param {string} today
 * @returns {import('./stats.js').GameRecord}
 */
export function dailyRecord(results, today) {
  const dates = Object.keys(results).sort();
  const wins = dates.filter((d) => results[d].won);
  let bestStreak = 0;
  let run = 0;
  let previous = '';
  for (const date of wins) {
    run = previous && previousDay(date) === previous ? run + 1 : 1;
    bestStreak = Math.max(bestStreak, run);
    previous = date;
  }
  let currentStreak = 0;
  let day = results[today]?.won ? today : previousDay(today);
  while (results[day]?.won) {
    currentStreak++;
    day = previousDay(day);
  }
  const times = wins.map((d) => results[d].elapsedMs).filter((t) => Number.isFinite(t));
  const moves = wins.map((d) => results[d].moves).filter((m) => Number.isFinite(m));
  return {
    played: dates.length,
    won: wins.length,
    currentStreak,
    bestStreak,
    bestTimeMs: times.length > 0 ? Math.min(.../** @type {number[]} */ (times)) : null,
    fewestMoves: moves.length > 0 ? Math.min(.../** @type {number[]} */ (moves)) : null,
  };
}

/** "Medium" */
export const difficultyLabel = (/** @type {string} */ d) => d.charAt(0).toUpperCase() + d.slice(1);
