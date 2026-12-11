/**
 * Daily Deals: the deal files, dealing a deck, and the Daily mode of the page.
 */
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dealDeck, drawFromStock, makeDeck } from '../core/solitaire.js';
import { loadApp } from './helpers/app';

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const DEALS_DIR = join(import.meta.dir, '..', 'deals');
const firstDeal = JSON.parse(readFileSync(join(DEALS_DIR, '2026.json'), 'utf8')).deals[0];
const daily = (overrides = {}) => ({ ...firstDeal, ...overrides });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const codeOf = (id: string) => {
  const [, rank, suit] = id.match(/^card-c(\d+)s(\d)$/)!;
  return 'A23456789TJQK'[Number(rank)] + 'SHCD'[Number(suit)];
};

describe('dealing a deck', () => {
  test('deals column by column, then the stock in draw order', () => {
    const deck: string = firstDeal.deck;
    const codes = deck.match(/../g)!;
    const state = dealDeck(deck);
    expect(state.tableau[0].map((c) => codeOf(c.id))).toEqual([codes[0]]);
    expect(state.tableau[1].map((c) => codeOf(c.id))).toEqual([codes[1], codes[2]]);
    expect(state.tableau[6].map((c) => codeOf(c.id))).toEqual(codes.slice(21, 28));
    state.tableau.forEach((column, i) => column.forEach((c, row) => expect(c.isFlipped).toBe(row === i)));
    const drawn = [];
    for (let i = 0; i < 24; i++) drawn.push(codeOf((drawFromStock(state) as any).cards[0].id));
    expect(drawn).toEqual(codes.slice(28));
    expect(state.drawCount).toBe(1);
  });

  test('refuses a deck that is not one of each card', () => {
    expect(() => dealDeck(firstDeal.deck.slice(2) + 'AS')).toThrow();
    expect(() => dealDeck('XX' + firstDeal.deck.slice(2))).toThrow('Not a card');
  });

  test('every deal file is a run of days with a real deck each', () => {
    const files = readdirSync(DEALS_DIR).filter((f) => f.endsWith('.json')).sort();
    expect(files.length).toBeGreaterThan(0);
    const decks = new Set<string>();
    let previous = '';
    for (const name of files) {
      const file = JSON.parse(readFileSync(join(DEALS_DIR, name), 'utf8'));
      expect(`${file.year}.json`).toBe(name);
      for (const deal of file.deals) {
        if (previous) {
          const next = new Date(`${previous}T12:00:00Z`);
          next.setUTCDate(next.getUTCDate() + 1);
          expect(deal.date).toBe(next.toISOString().slice(0, 10));
        }
        previous = deal.date;
        expect(dealDeck(deal.deck).stock).toHaveLength(24);
        decks.add(deal.deck);
      }
    }
    expect(decks.size).toBeGreaterThan(365 * 20); // and none repeat
  });
});

describe('loading the deal', () => {
  test("finds the date's deal in its year's file", async () => {
    const { loadDailyDeal } = await import('../web/daily.js');
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      return new Response(readFileSync(join(DEALS_DIR, url.replace('/deals/', ''))));
    }) as any;
    expect(await loadDailyDeal(firstDeal.date, fetchImpl)).toEqual(firstDeal);
    expect(urls).toEqual(['/deals/2026.json']);
    expect(await loadDailyDeal('2026-12-09', fetchImpl)).toBeNull(); // before the first deal
  });

  test('no file or no network means no deal', async () => {
    const { loadDailyDeal } = await import('../web/daily.js');
    expect(await loadDailyDeal('2026-12-10', (async () => new Response('', { status: 404 })) as any)).toBeNull();
    expect(await loadDailyDeal('2026-12-10', (async () => { throw new TypeError('offline'); }) as any)).toBeNull();
  });

  test("today's date is the player's local date", async () => {
    const { localDateKey } = await import('../web/daily.js');
    expect(localDateKey(new Date(2027, 0, 1, 0, 0, 1))).toBe('2027-01-01');
    expect(localDateKey(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31');
  });
});

describe('playing the Daily Deal', () => {
  test("deals today's deck as Draw 1, says which deal it is, and hides New game", async () => {
    const settings = { drawCount: 3, drawPile: 'left', theme: 'felt', cardBack: 'classic' };
    const app = await loadApp(1, { daily: daily(), settings });
    const codes = firstDeal.deck.match(/../g);
    expect(app.column(0).map((el) => codeOf(el.id))).toEqual([codes[0]]);
    app.clickDeck();
    expect(app.wasteCards()).toHaveLength(1);
    expect(codeOf(app.wasteTop()!.id)).toBe(codes[28]);
    expect(app.dailyInfo()).toBe(`Daily Deal #1 · Medium · Par ${firstDeal.moves} moves`);
    expect(app.dailyButton().textContent).toBe('My game');
    expect(app.newGameShown()).toBe(false);
    app.openSettings();
    expect(app.drawNote()).toContain('Daily Deals are always Draw 1');
  });

  test('the normal game shows a Daily button and no Daily line', async () => {
    let opened = 0;
    const app = await loadApp(1, { onOpenDaily: () => opened++ });
    expect(app.dailyButton().textContent).toBe('Daily');
    expect(app.dailyInfo()).toBeNull();
    expect(app.newGameShown()).toBe(true);
    app.dailyButton().click();
    expect(opened).toBe(1);
  });

  test('your own game and the Daily are saved apart', async () => {
    // A move in your own game, then off to the Daily.
    let app = await loadApp(3, { onOpenDaily: () => {} });
    app.clickDeck();
    const ownWaste = app.wasteTop()!.id;
    app.dailyButton().click();

    // Two draws in the Daily, then back.
    app = await loadApp(4, { keepStorage: true, daily: daily(), onLeaveDaily: () => {} });
    app.clickDeck();
    app.clickDeck();
    const dailyWaste = app.wasteTop()!.id;
    app.dailyButton().click();

    app = await loadApp(5, { keepStorage: true });
    expect(app.wasteTop()!.id).toBe(ownWaste);
    app = await loadApp(6, { keepStorage: true, daily: daily() });
    expect(app.wasteTop()!.id).toBe(dailyWaste);
    app.undo();
    app.undo();
    expect(app.wasteTop()).toBeNull();
  });

  test("yesterday's unfinished Daily is not picked up today", async () => {
    let app = await loadApp(1, { daily: daily() });
    app.clickDeck();
    app.unload();
    const tomorrow = JSON.parse(readFileSync(join(DEALS_DIR, '2026.json'), 'utf8')).deals[1];
    app = await loadApp(1, { keepStorage: true, daily: tomorrow });
    expect(app.wasteTop()).toBeNull();
    expect(app.column(0).map((el) => codeOf(el.id))).toEqual([tomorrow.deck.slice(0, 2)]);
  });

  test('winning counts once in the Daily statistics, not in Draw 1', async () => {
    const card = (label: string, faceUp = true) => ({ ...makeDeck().find((x) => x.displayString === label)!, isFlipped: faceUp });
    const run = (labels: string) => labels.split(' ').map((l) => card(l));
    const almostDone = {
      stock: [], waste: [], foundations: { spade: [], heart: [], club: [], diamond: [] },
      tableau: [
        run('K♠ Q♥ J♠ 10♥ 9♠ 8♥ 7♠ 6♥ 5♠ 4♥ 3♠ 2♥ A♠'),
        run('K♥ Q♠ J♥ 10♠ 9♥ 8♠ 7♥ 6♠ 5♥ 4♠ 3♥ 2♠ A♥'),
        run('K♣ Q♦ J♣ 10♦ 9♣ 8♦ 7♣ 6♦ 5♣ 4♦ 3♣ 2♦ A♣'),
        [...run('K♦ Q♣ J♦ 10♣ 9♦ 8♣ 7♦ 6♣ 5♦ 4♣ 3♦ 2♣'), card('A♦', false)],
        [], [], [],
      ],
      moveCount: 70,
      drawCount: 1,
    };
    // Today's Daily, nearly finished, as if picked up after a reload.
    const save = () => localStorage.setItem('savedDaily', JSON.stringify({
      tag: firstDeal.date, state: almostDone, history: [almostDone], elapsedMs: 125_000, gameId: 7,
    }));
    localStorage.clear();
    save();
    let left = 0;
    let app = await loadApp(1, { keepStorage: true, daily: daily(), autoCompleteDelay: 1, now: () => 0, onLeaveDaily: () => left++ });
    app.click(app.topOfColumn(3)); // the last face-down card: it finishes itself
    for (let waited = 0; !app.winBanner() && waited < 3000; waited += 20) await sleep(20);
    const banner = app.winBanner()!;
    expect(banner.querySelector('.win-summary')!.textContent).toBe('Daily Deal #1 · 2:05 · 122 moves');
    expect(banner.querySelector('button')!.textContent).toBe('Back to my game');
    (banner.querySelector('button') as HTMLButtonElement).click();
    expect(left).toBe(1);
    expect(app.dailyInfo()).toContain('Solved in 2:05');
    expect(localStorage.getItem('savedDaily')).toBeNull();

    // Win it again: still one win, with the first time.
    save();
    app = await loadApp(1, { keepStorage: true, daily: daily(), autoCompleteDelay: 1, now: () => 0 });
    app.click(app.topOfColumn(3));
    for (let waited = 0; !app.winBanner() && waited < 3000; waited += 20) await sleep(20);

    app.openStats();
    expect(app.statsShown()).toMatchObject({ Played: '1', Won: '1', 'Best time': '2:05', 'Fewest moves': '122' });
    app.showStatsFor(1);
    expect(app.statsShown()).toMatchObject({ Played: '0', Won: '0' });
  });

  test('if the deal will not load, your own game starts with a note', async () => {
    const { startDailyGame } = await import('../web/ui.js');
    await loadApp(1);
    const game = await startDailyGame({ today: '2026-12-10', fetchImpl: (async () => new Response('', { status: 404 })) as any });
    expect(document.getElementById('daily-info')!.textContent).toContain("couldn't be loaded");
    expect(document.body.dataset.mode).toBe('game');
    game.destroy();
  });
});

describe('restarting the Daily Deal', () => {
  const board = (app: any) => [0, 1, 2, 3, 4, 5, 6].map((i) => app.column(i).map((el: Element) => `${el.id}${app.isFaceUp(el) ? '+' : '-'}`));

  test('deals the same cards again, moves from zero, clock still running, as try 2', async () => {
    let t = 0;
    let app = await loadApp(1, { daily: daily(), now: () => t, clockTickMs: 5 });
    const fresh = board(app);
    expect(app.restartButton().disabled).toBe(true); // nothing to restart yet
    app.clickDeck();
    app.clickDeck();
    t = 30_000;
    expect(app.restartButton().disabled).toBe(false);

    app.restartButton().click();
    expect(document.getElementById('new-game-confirm-title')!.textContent).toBe("Start today's deal again?");
    app.keepPlaying();
    expect(app.wasteCards()).toHaveLength(1); // cancelled: nothing changed

    app.restartButton().click();
    app.confirmNewGame();
    expect(app.newGameConfirm()).toBeNull();
    expect(board(app)).toEqual(fresh);
    expect(app.wasteTop()).toBeNull();
    expect(app.undoButton().disabled).toBe(true);
    expect(app.restartButton().disabled).toBe(true);
    expect(app.dailyInfo()).toContain('Try 2');
    await sleep(20);
    expect(app.gameTime()).toBe('0:30');

    // A reload carries on with try 2 and the time so far, before any move.
    t = 40_000;
    app.unload();
    app = await loadApp(1, { keepStorage: true, daily: daily(), now: () => 0, clockTickMs: 5 });
    expect(app.dailyInfo()).toContain('Try 2');
    expect(board(app)).toEqual(fresh);
    await sleep(20);
    expect(app.gameTime()).toBe('0:40');
  });

  test('a win after restarting says which try it was', async () => {
    const card = (label: string, faceUp = true) => ({ ...makeDeck().find((x) => x.displayString === label)!, isFlipped: faceUp });
    const run = (labels: string) => labels.split(' ').map((l) => card(l));
    const almostDone = {
      stock: [], waste: [], foundations: { spade: [], heart: [], club: [], diamond: [] },
      tableau: [
        run('K♠ Q♥ J♠ 10♥ 9♠ 8♥ 7♠ 6♥ 5♠ 4♥ 3♠ 2♥ A♠'),
        run('K♥ Q♠ J♥ 10♠ 9♥ 8♠ 7♥ 6♠ 5♥ 4♠ 3♥ 2♠ A♥'),
        run('K♣ Q♦ J♣ 10♦ 9♣ 8♦ 7♣ 6♦ 5♣ 4♦ 3♣ 2♦ A♣'),
        [...run('K♦ Q♣ J♦ 10♣ 9♦ 8♣ 7♦ 6♣ 5♦ 4♣ 3♦ 2♣'), card('A♦', false)],
        [], [], [],
      ],
      moveCount: 30, drawCount: 1,
    };
    localStorage.clear();
    localStorage.setItem('savedDaily', JSON.stringify({
      tag: firstDeal.date, state: almostDone, history: [almostDone], elapsedMs: 60_000, gameId: 7, tries: 3,
    }));
    const app = await loadApp(1, { keepStorage: true, daily: daily(), autoCompleteDelay: 1, now: () => 0 });
    app.click(app.topOfColumn(3));
    for (let waited = 0; !app.winBanner() && waited < 3000; waited += 20) await sleep(20);
    expect(app.winBanner()!.querySelector('.win-summary')!.textContent).toBe('Daily Deal #1 \u00b7 Solved on try 3 \u00b7 1:00 \u00b7 82 moves');
    expect(app.restartButton().disabled).toBe(true);
    const { loadDailyResults } = await import('../web/daily.js');
    expect(loadDailyResults()[firstDeal.date]).toEqual({ won: true, elapsedMs: 60_000, moves: 82, tries: 3 });
  });

  test('your own game has New game, not Restart', async () => {
    const app = await loadApp(1);
    expect(app.newGameShown()).toBe(true);
    expect(document.body.dataset.mode).toBe('game');
    app.clickDeck();
    app.clickNewGame();
    expect(document.getElementById('new-game-confirm-title')!.textContent).toBe('Start a new game?');
  });
});

describe('Daily statistics', () => {
  test('a streak is days in a row won, and today not being won yet does not break it', async () => {
    const { dailyRecord } = await import('../web/daily.js');
    const won = (moves: number) => ({ won: true, elapsedMs: moves * 1000, moves });
    const results = {
      '2026-12-01': won(100),
      '2026-12-02': won(90),
      '2026-12-03': won(95),
      '2026-12-05': { won: false },
      '2026-12-06': won(80),
      '2026-12-07': won(85),
    };
    expect(dailyRecord(results, '2026-12-08')).toEqual({
      played: 6, won: 5, currentStreak: 2, bestStreak: 3, bestTimeMs: 80_000, fewestMoves: 80,
    });
    expect(dailyRecord(results, '2026-12-09').currentStreak).toBe(0);
    // Across a month end.
    expect(dailyRecord({ '2026-11-30': won(1), '2026-12-01': won(1) }, '2026-12-01').bestStreak).toBe(2);
  });
});
