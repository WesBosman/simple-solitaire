/**
 * Test harness for the web UI.
 *
 * Loads index.html + the game script into a happy-dom document (registered as
 * globals by the calling test file) with a seeded Math.random and stubbed
 * network calls, then exposes helpers to drive the game like a player would.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..', '..');
const bodyHtml = readFileSync(join(root, 'index.html'), 'utf8')
  .match(/<body>([\s\S]*)<\/body>/)![1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

export const SUITS = ['spade', 'heart', 'club', 'diamond'] as const;
export const RED_SUITS = new Set([1, 3]);
export const COLUMN_IDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'].map(
  (n) => `column-${n}`,
);
export const FOUNDATION_IDS = {
  spade: 'completed-spades',
  heart: 'completed-hearts',
  club: 'completed-clubs',
  diamond: 'completed-diamonds',
} as const;

/** Deterministic PRNG so every deal in a test is reproducible. */
export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Parse a card element id such as `card-c12s1` (king of hearts). */
export function parseCardId(id: string) {
  const m = id.match(/^card-c(\d+)s(\d)$/);
  if (!m) throw new Error(`not a card id: ${id}`);
  const rank = Number(m[1]);
  const suit = Number(m[2]);
  return { rank, suit, suitName: SUITS[suit], isRed: RED_SUITS.has(suit) };
}

export function canStack(movingId: string, targetId: string) {
  const a = parseCardId(movingId);
  const b = parseCardId(targetId);
  return b.rank - a.rank === 1 && a.isRed !== b.isRed;
}

export type App = Awaited<ReturnType<typeof loadApp>>;

/** Listeners the previous game added to window/document, removed before the next boot. */
let leakedListeners: [EventTarget, string, any, any][] = [];

/** What the fake server reports, set by tests before loadApp. */
let serverTotal = 0;
let fetchFails = false;
export function setServer(opts: { total?: number; offline?: boolean }) {
  serverTotal = opts.total ?? 0;
  fetchFails = opts.offline ?? false;
}

type StartOptions = {
  state?: unknown;
  settings?: unknown;
  /** Keep what the previous game saved in localStorage, as a reload would. */
  keepStorage?: boolean;
  autoCompleteDelay?: number;
  now?: () => number;
  clockTickMs?: number;
  onPlayAgain?: () => void;
  daily?: { date: string; number: number; difficulty: string; deck: string; moves: number };
  onOpenDaily?: () => void;
  onLeaveDaily?: () => void;
};
let previousGame: { destroy(): void } | null = null;

export async function loadApp(seed: number, options: StartOptions = {}) {
  previousGame?.destroy();
  previousGame = null;
  for (const [target, type, fn, opts] of leakedListeners) target.removeEventListener(type, fn, opts);
  leakedListeners = [];
  if (!options.keepStorage) localStorage.clear();
  document.body.innerHTML = bodyHtml;

  const beacons: { url: string; payload: any }[] = [];
  const fetchCalls: string[] = [];
  (globalThis as any).fetch = async (url: string) => {
    fetchCalls.push(url);
    if (fetchFails) throw new TypeError('network down');
    const body = url === '/api/stats' ? { total: serverTotal, won: 3, avgMoves: 120 } : { id: 42 };
    return new Response(JSON.stringify(body), { status: url === '/api/stats' ? 200 : 201 });
  };
  (navigator as any).sendBeacon = (url: string, blob: Blob) => {
    beacons.push({ url, payload: blob });
    return true;
  };
  // happy-dom does no layout, so tell the drag code what is under the pointer.
  let elementUnderPointer: Element | null = null;
  (document as any).elementFromPoint = () => elementUnderPointer;

  const realRandom = Math.random;
  const realAdds = [window, document].map((target) => {
    const add = target.addEventListener;
    target.addEventListener = function (type: string, fn: any, opts?: any) {
      leakedListeners.push([target, type, fn, opts]);
      return add.call(this, type, fn, opts);
    } as any;
    return [target, add] as const;
  });
  Math.random = mulberry32(seed);
  try {
    await bootGame(options);
  } finally {
    Math.random = realRandom;
    for (const [target, add] of realAdds) target.addEventListener = add;
  }
  // let startGameSession's fetch resolve
  await new Promise((r) => setTimeout(r, 0));

  const $ = (id: string) => document.getElementById(id)!;
  const cardEls = (container: Element) =>
    Array.from(container.querySelectorAll('.card')) as HTMLElement[];

  const app = {
    fetchCalls,
    beacons,
    async beaconPayloads() {
      return Promise.all(beacons.map(async (b) => ({ url: b.url, ...JSON.parse(await b.payload.text()) })));
    },
    column(i: number) {
      return cardEls($(COLUMN_IDS[i]));
    },
    columnIds(i: number) {
      return app.column(i).map((el) => el.id);
    },
    topOfColumn(i: number) {
      const cards = app.column(i);
      return cards[cards.length - 1];
    },
    wasteTop() {
      const cards = cardEls($('flipped-deck'));
      return cards[cards.length - 1] ?? null;
    },
    foundationTop(suit: keyof typeof FOUNDATION_IDS) {
      const cards = cardEls($(FOUNDATION_IDS[suit]));
      return cards[cards.length - 1] ?? null;
    },
    isFaceUp(el: Element) {
      return el.classList.contains('flipped');
    },
    clickDeck() {
      $('deck').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    },
    click(el: Element) {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    },
    doubleClick(el: Element) {
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    },
    /** Drag `el` (and every card stacked on it) and drop it on `target`. */
    drag(el: Element, target: Element | null) {
      const opts = { bubbles: true, cancelable: true, pointerId: 1, button: 0, isPrimary: true };
      el.dispatchEvent(new PointerEvent('pointerdown', { ...opts, clientX: 10, clientY: 10 }));
      elementUnderPointer = target;
      document.dispatchEvent(new PointerEvent('pointermove', { ...opts, clientX: 80, clientY: 120 }));
      document.dispatchEvent(new PointerEvent('pointerup', { ...opts, clientX: 80, clientY: 120 }));
      elementUnderPointer = null;
    },
    columnEl(i: number) {
      return $(COLUMN_IDS[i]);
    },
    foundationEl(suit: keyof typeof FOUNDATION_IDS) {
      return $(FOUNDATION_IDS[suit]);
    },
    gamesPlayed() {
      return $('games-played').textContent;
    },
    winBanner() {
      return document.querySelector('.win-banner') as HTMLElement | null;
    },
    gameTime() {
      return $('game-time').textContent;
    },
    unload() {
      window.dispatchEvent(new Event('beforeunload'));
    },
    undoButton() {
      return $('undo') as HTMLButtonElement;
    },
    undo() {
      app.undoButton().click();
    },
    pressKey(key: string, mods: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean } = {}) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods }));
    },
    clickNewGame() {
      ($('new-game') as HTMLButtonElement).click();
    },
    newGameConfirm() {
      const el = $('new-game-confirm');
      return el.hidden ? null : el;
    },
    confirmNewGame() {
      ($('confirm-new-game') as HTMLButtonElement).click();
    },
    keepPlaying() {
      ($('cancel-new-game') as HTMLButtonElement).click();
    },
    wasteCards() {
      return cardEls($('flipped-deck'));
    },
    openSettings() {
      ($('open-settings') as HTMLButtonElement).click();
    },
    settingsPanel() {
      const el = $('settings');
      return el.hidden ? null : el;
    },
    closeSettings() {
      ($('settings-done') as HTMLButtonElement).click();
    },
    /** Click a choice in the Settings panel, e.g. ('drawCount', '3'). */
    choose(setting: string, value: string) {
      const button = document.querySelector(`button[data-setting="${setting}"][data-value="${value}"]`) as HTMLButtonElement;
      button.click();
    },
    isChosen(setting: string, value: string) {
      const button = document.querySelector(`button[data-setting="${setting}"][data-value="${value}"]`)!;
      return button.getAttribute('aria-pressed') === 'true';
    },
    drawNote() {
      return $('draw-note').textContent;
    },
    openStats() {
      ($('open-stats') as HTMLButtonElement).click();
    },
    statsPanel() {
      const el = $('stats');
      return el.hidden ? null : el;
    },
    showStatsFor(mode: 1 | 3 | 'daily') {
      (document.querySelector(`button[data-stats-mode="${mode}"]`) as HTMLButtonElement).click();
    },
    /** The Statistics panel's numbers, e.g. { Played: '2', 'Win rate': '50%' }. */
    statsShown() {
      return Object.fromEntries(
        Array.from(document.querySelectorAll('#stats-grid .stat-tile')).map((tile) => [
          tile.querySelector('.stat-label')!.textContent,
          tile.querySelector('.stat-value')!.textContent,
        ]),
      );
    },
    dailyButton() {
      return $('daily') as HTMLButtonElement;
    },
    dailyInfo() {
      const el = $('daily-info');
      return el.hidden ? null : el.textContent;
    },
    restartButton() {
      return $('restart') as HTMLButtonElement;
    },
    newGameShown() {
      return document.body.dataset.mode !== 'daily';
    },
    stockIsEmpty() {
      return $('deck').querySelector('.deck-card') === null;
    },
  };
  return app;
}

/** Find the first seed (from `start`) whose freshly dealt game satisfies `predicate`. */
export async function findSeed(predicate: (app: App) => boolean, start = 1, limit = 2000) {
  for (let seed = start; seed < start + limit; seed++) {
    const app = await loadApp(seed);
    if (predicate(app)) return { seed, app: await loadApp(seed) };
  }
  throw new Error('no seed matched predicate');
}

/** Boot the game against the current document. */
async function bootGame(options: StartOptions) {
  const { startGame } = await import('../../web/ui.js');
  previousGame = startGame(options as any);
}
