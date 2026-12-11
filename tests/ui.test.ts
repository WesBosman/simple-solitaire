/**
 * Behavioral tests for the web UI: they drive the page through DOM events the
 * way a player would, and assert on what ends up in the DOM / sent to the API.
 */
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { makeDeck } from '../core/solitaire.js';
import { canStack, findSeed, loadApp, parseCardId, setServer, type App } from './helpers/app';

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const COLUMNS = [0, 1, 2, 3, 4, 5, 6];

/** All (from, to) column pairs where the top card of `from` can go on `to`. */
function tableauMoves(app: App) {
  const moves: { from: number; to: number }[] = [];
  for (const from of COLUMNS) {
    for (const to of COLUMNS) {
      if (from !== to && canStack(app.topOfColumn(from).id, app.topOfColumn(to).id)) {
        moves.push({ from, to });
      }
    }
  }
  return moves;
}

describe('initial deal', () => {
  test('deals 1..7 cards into the seven columns with only the last card face up', async () => {
    const app = await loadApp(1);
    for (const i of COLUMNS) {
      const cards = app.column(i);
      expect(cards).toHaveLength(i + 1);
      cards.forEach((el, row) => expect(app.isFaceUp(el)).toBe(row === i));
    }
  });

  test('foundations and waste start empty', async () => {
    const app = await loadApp(1);
    expect(app.wasteTop()).toBeNull();
    for (const suit of ['spade', 'heart', 'club', 'diamond'] as const) {
      expect(app.foundationTop(suit)).toBeNull();
    }
  });

  test('different seeds produce different deals', async () => {
    const deal = (app: App) => COLUMNS.flatMap((i) => app.columnIds(i)).join();
    const a = deal(await loadApp(1));
    const b = deal(await loadApp(2));
    expect(a).not.toBe(b);
  });

  test('starts a game session with the API', async () => {
    const app = await loadApp(1);
    expect(app.fetchCalls).toEqual(['/api/games', '/api/stats']);
  });
});

describe('stock and waste', () => {
  test('drawing deals the 24 remaining cards one at a time, then recycles', async () => {
    const app = await loadApp(3);
    const tableau = new Set(COLUMNS.flatMap((i) => app.columnIds(i)));

    const drawn: string[] = [];
    for (let i = 0; i < 24; i++) {
      app.clickDeck();
      const top = app.wasteTop()!;
      expect(app.isFaceUp(top)).toBe(true);
      drawn.push(top.id);
    }
    expect(new Set(drawn).size).toBe(24);
    for (const id of drawn) expect(tableau.has(id)).toBe(false);

    // Stock is empty: the next click turns the waste back over.
    app.clickDeck();
    expect(app.wasteTop()).toBeNull();

    // And the stock deals again in the same order.
    app.clickDeck();
    expect(app.wasteTop()!.id).toBe(drawn[0]);
    app.clickDeck();
    expect(app.wasteTop()!.id).toBe(drawn[1]);
  });
});

describe('moving cards between columns', () => {
  test('a valid drop moves the card and exposes a face-down card that can be flipped', async () => {
    const { app } = await findSeed((a) => tableauMoves(a).some((m) => m.from > 0));
    const { from, to } = tableauMoves(app).find((m) => m.from > 0)!;
    const moving = app.topOfColumn(from).id;
    const fromBefore = app.columnIds(from);
    const toBefore = app.columnIds(to);

    const elementsBefore = [...app.column(from), ...app.column(to)];

    app.drag(app.topOfColumn(from), app.columnEl(to));

    expect(app.columnIds(to)).toEqual([...toBefore, moving]);
    expect(app.columnIds(from)).toEqual(fromBefore.slice(0, -1));
    // Cards are moved, not rebuilt: every element is still the same object.
    const elementsAfter = [...app.column(from), ...app.column(to)];
    expect(elementsBefore.every((el) => elementsAfter.includes(el))).toBe(true);
    expect(app.topOfColumn(to).classList.contains('dragging')).toBe(false);
    expect(app.topOfColumn(to).style.position).toBe('');

    // The newly exposed card is still face down until clicked.
    const exposed = app.topOfColumn(from);
    expect(app.isFaceUp(exposed)).toBe(false);
    app.click(exposed);
    expect(app.isFaceUp(app.topOfColumn(from))).toBe(true);
    expect(app.topOfColumn(from).id).toBe(exposed.id);
  });

  test('clicking a face-down card that is not on top does nothing', async () => {
    const app = await loadApp(1);
    const buried = app.column(6)[0];
    app.click(buried);
    expect(app.isFaceUp(app.column(6)[0])).toBe(false);
  });

  test('an invalid drop returns the card to its column', async () => {
    const app = await loadApp(1);
    const pair = COLUMNS.flatMap((from) => COLUMNS.map((to) => ({ from, to }))).find(
      ({ from, to }) => from !== to && !canStack(app.topOfColumn(from).id, app.topOfColumn(to).id),
    )!;
    const fromBefore = app.columnIds(pair.from);
    const toBefore = app.columnIds(pair.to);

    app.drag(app.topOfColumn(pair.from), app.columnEl(pair.to));

    expect(app.columnIds(pair.from)).toEqual(fromBefore);
    expect(app.columnIds(pair.to)).toEqual(toBefore);
    expect(document.querySelector('.drag-ghost')).toBeNull();
  });

  test('dropping onto nothing returns the card to its column', async () => {
    const app = await loadApp(1);
    const before = app.columnIds(3);
    app.drag(app.topOfColumn(3), null);
    expect(app.columnIds(3)).toEqual(before);
    expect(app.isFaceUp(app.topOfColumn(3))).toBe(true);
  });

  test('only a king can be dropped into an empty column', async () => {
    // Need: column 1's single card can move somewhere, and a king sits on top of another column.
    const { app } = await findSeed((a) => {
      const canEmpty = COLUMNS.some((to) => to > 0 && canStack(a.topOfColumn(0).id, a.topOfColumn(to).id));
      const hasKing = COLUMNS.some((i) => i > 0 && parseCardId(a.topOfColumn(i).id).rank === 12);
      const hasNonKing = COLUMNS.some((i) => i > 0 && parseCardId(a.topOfColumn(i).id).rank !== 12);
      return canEmpty && hasKing && hasNonKing;
    });
    const to = COLUMNS.find((t) => t > 0 && canStack(app.topOfColumn(0).id, app.topOfColumn(t).id))!;
    app.drag(app.topOfColumn(0), app.columnEl(to));
    expect(app.column(0)).toHaveLength(0);

    const nonKingCol = COLUMNS.find((i) => i > 0 && parseCardId(app.topOfColumn(i).id).rank !== 12)!;
    const nonKing = app.topOfColumn(nonKingCol).id;
    app.drag(app.topOfColumn(nonKingCol), app.columnEl(0));
    expect(app.column(0)).toHaveLength(0);
    expect(app.topOfColumn(nonKingCol).id).toBe(nonKing);

    const kingCol = COLUMNS.find((i) => i > 0 && parseCardId(app.topOfColumn(i).id).rank === 12)!;
    const king = app.topOfColumn(kingCol).id;
    app.drag(app.topOfColumn(kingCol), app.columnEl(0));
    expect(app.columnIds(0)).toEqual([king]);
  });

  test('dragging a card moves every card stacked on top of it', async () => {
    // Build a two-card run, then move the run onto a third column.
    const { app } = await findSeed((a) =>
      tableauMoves(a).some(({ from, to }) =>
        COLUMNS.some((dest) => dest !== to && dest !== from && canStack(a.topOfColumn(to).id, a.topOfColumn(dest).id)),
      ),
    );
    const { from, to } = tableauMoves(app).find(({ from, to }) =>
      COLUMNS.some((dest) => dest !== to && dest !== from && canStack(app.topOfColumn(to).id, app.topOfColumn(dest).id)),
    )!;
    const dest = COLUMNS.find(
      (d) => d !== to && d !== from && canStack(app.topOfColumn(to).id, app.topOfColumn(d).id),
    )!;
    app.drag(app.topOfColumn(from), app.columnEl(to));
    const run = app.columnIds(to).slice(-2);
    const destBefore = app.columnIds(dest);

    app.drag(app.column(to).at(-2)!, app.columnEl(dest));

    expect(app.columnIds(dest)).toEqual([...destBefore, ...run]);
    expect(app.columnIds(to)).not.toContain(run[0]);
    expect(app.columnIds(to)).not.toContain(run[1]);
  });

  test('a card can be dragged from the waste onto a column, revealing the previous waste card', async () => {
    const playable = (a: App) => COLUMNS.find((i) => canStack(a.wasteTop()!.id, a.topOfColumn(i).id));
    const { app } = await findSeed((a) => {
      a.clickDeck();
      a.clickDeck();
      return playable(a) !== undefined;
    });
    app.clickDeck();
    const first = app.wasteTop()!.id;
    app.clickDeck();
    const second = app.wasteTop()!.id;
    const to = playable(app)!;

    app.drag(app.wasteTop()!, app.columnEl(to));

    expect(app.topOfColumn(to).id).toBe(second);
    expect(app.wasteTop()!.id).toBe(first);
  });
});

describe('foundations', () => {
  test('double-clicking an ace moves it to its foundation', async () => {
    const { app } = await findSeed((a) => aceOnTop(a) !== undefined);
    const col = aceOnTop(app)!;
    const ace = app.topOfColumn(col).id;
    const before = app.columnIds(col);

    app.doubleClick(app.topOfColumn(col));

    expect(app.foundationTop(parseCardId(ace).suitName)!.id).toBe(ace);
    expect(app.columnIds(col)).toEqual(before.slice(0, -1));
  });

  test('double-clicking a card that is not next for its foundation does nothing', async () => {
    const { app } = await findSeed((a) => parseCardId(a.topOfColumn(6).id).rank > 0);
    const before = app.columnIds(6);
    app.doubleClick(app.topOfColumn(6));
    expect(app.columnIds(6)).toEqual(before);
    expect(app.foundationTop(parseCardId(before.at(-1)!).suitName)).toBeNull();
  });

  test('a card drawn to the waste can be double-clicked onto its foundation', async () => {
    const { app } = await findSeed((a) => {
      a.clickDeck();
      a.clickDeck();
      return parseCardId(a.wasteTop()!.id).rank === 0;
    });
    app.clickDeck();
    const first = app.wasteTop()!.id;
    app.clickDeck();
    const ace = app.wasteTop()!.id;

    app.doubleClick(app.wasteTop()!);

    expect(app.foundationTop(parseCardId(ace).suitName)!.id).toBe(ace);
    expect(app.wasteTop()!.id).toBe(first);
  });

  test('an ace dragged onto any foundation goes to its own suit\'s pile', async () => {
    const { app } = await findSeed((a) => aceOnTop(a) !== undefined);
    const col = aceOnTop(app)!;
    const ace = app.topOfColumn(col).id;
    const suit = parseCardId(ace).suitName;
    const other = (['spade', 'heart', 'club', 'diamond'] as const).find((s) => s !== suit)!;
    const before = app.columnIds(col);

    app.drag(app.topOfColumn(col), app.foundationEl(other));

    expect(app.foundationTop(suit)!.id).toBe(ace);
    expect(app.foundationTop(other)).toBeNull();
    expect(app.columnIds(col)).toEqual(before.slice(0, -1));
    expect(document.querySelector('.drag-ghost')).toBeNull();
    // It's a move like any other: Undo puts the ace back.
    app.undo();
    expect(app.columnIds(col)).toEqual(before);
    expect(app.foundationTop(suit)).toBeNull();
  });

  test('a card that is not next for its pile goes back when dropped on a foundation', async () => {
    const { app } = await findSeed((a) => parseCardId(a.topOfColumn(6).id).rank > 0);
    const before = app.columnIds(6);
    const card = parseCardId(before.at(-1)!);
    app.drag(app.topOfColumn(6), app.foundationEl(card.suitName));
    expect(app.columnIds(6)).toEqual(before);
    expect(app.foundationTop(card.suitName)).toBeNull();
    expect(app.undoButton().disabled).toBe(true); // nothing happened
  });

  test('a stack of cards cannot be dropped on a foundation', async () => {
    // Build a two-card stack, then try to drag it home by its lower card.
    const { app } = await findSeed((a) => tableauMoves(a).length > 0);
    const { from, to } = tableauMoves(app)[0];
    app.drag(app.topOfColumn(from), app.topOfColumn(to));
    const stack = app.columnIds(to);
    const lower = app.column(to)[stack.length - 2];
    app.drag(lower, app.foundationEl('spade'));
    expect(app.columnIds(to)).toEqual(stack);
  });

  test('foundations build up in rank order: ace then two', async () => {
    // Find a deal with an ace on top and the two of the same suit on top of another column.
    const twoAfterAce = (a: App) => {
      const col = aceOnTop(a);
      if (col === undefined) return undefined;
      const suit = parseCardId(a.topOfColumn(col).id).suit;
      const two = COLUMNS.find((i) => {
        const c = parseCardId(a.topOfColumn(i).id);
        return c.rank === 1 && c.suit === suit;
      });
      return two === undefined ? undefined : { col, two };
    };
    const { app } = await findSeed((a) => twoAfterAce(a) !== undefined);
    const { col, two } = twoAfterAce(app)!;
    const twoId = app.topOfColumn(two).id;

    app.doubleClick(app.topOfColumn(two));
    expect(app.topOfColumn(two).id).toBe(twoId); // two before ace: rejected

    app.doubleClick(app.topOfColumn(col));
    const aceEl = app.foundationTop(parseCardId(twoId).suitName)!;
    app.doubleClick(app.topOfColumn(two));
    expect(app.foundationTop(parseCardId(twoId).suitName)!.id).toBe(twoId);
    // The ace's element is left in place, not rebuilt (rebuilding made iOS Safari flash it).
    expect(aceEl.isConnected).toBe(true);
    expect(app.foundationEl(parseCardId(twoId).suitName).querySelector('.card')).toBe(aceEl);
    const foundation = app.foundationEl(parseCardId(twoId).suitName);

    // The ace stays drawn under the two, so the pile never looks empty while
    // the two slides in.
    const drawn = Array.from(foundation.querySelectorAll('.card')).map((el) => el.id);
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toBe(twoId);
    expect(parseCardId(drawn[0])).toMatchObject({ rank: 0, suit: parseCardId(twoId).suit });
  });
});

describe('game session', () => {
  test('leaving the page reports a loss with the number of moves made', async () => {
    const { app } = await findSeed((a) => tableauMoves(a).length > 0);
    const { from, to } = tableauMoves(app)[0];
    app.drag(app.topOfColumn(from), app.columnEl(to));

    // Invalid moves, draws and flips are not counted.
    app.drag(app.topOfColumn(to), app.columnEl(from));
    app.clickDeck();

    app.unload();
    expect(await app.beaconPayloads()).toEqual([{ url: '/api/games/42/end', won: false, moveCount: 1 }]);
  });

  test('moves to a foundation are counted', async () => {
    const { app } = await findSeed((a) => aceOnTop(a) !== undefined);
    app.doubleClick(app.topOfColumn(aceOnTop(app)!));
    app.unload();
    expect((await app.beaconPayloads())[0].moveCount).toBe(1);
  });
});

describe('finishing a game', () => {
  const card = (label: string, faceUp = true) => ({
    ...makeDeck().find((x) => x.displayString === label)!,
    isFlipped: faceUp,
  });
  const run = (labels: string) => labels.split(' ').map((l) => card(l));
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** All 52 cards in four face-up runs, except A♦ face down on top of column 4. */
  function almostDone() {
    return {
      stock: [],
      waste: [],
      foundations: { spade: [], heart: [], club: [], diamond: [] },
      tableau: [
        run('K♠ Q♥ J♠ 10♥ 9♠ 8♥ 7♠ 6♥ 5♠ 4♥ 3♠ 2♥ A♠'),
        run('K♥ Q♠ J♥ 10♠ 9♥ 8♠ 7♥ 6♠ 5♥ 4♠ 3♥ 2♠ A♥'),
        run('K♣ Q♦ J♣ 10♦ 9♣ 8♦ 7♣ 6♦ 5♣ 4♦ 3♣ 2♦ A♣'),
        [...run('K♦ Q♣ J♦ 10♣ 9♦ 8♣ 7♦ 6♣ 5♦ 4♣ 3♦ 2♣'), card('A♦', false)],
        [],
        [],
        [],
      ],
      moveCount: 10,
    };
  }

  test('flipping the last face-down card auto-completes the game and reports a win', async () => {
    let t = 0;
    let playAgain = 0;
    const app = await loadApp(1, {
      state: almostDone(),
      autoCompleteDelay: 1,
      now: () => t,
      clockTickMs: 5,
      onPlayAgain: () => playAgain++,
    });
    app.doubleClick(app.topOfColumn(0)); // A♠ up at 0:00: the clock starts with the first move
    t = 95_000;
    expect(app.winBanner()).toBeNull();
    app.click(app.topOfColumn(3));

    for (let waited = 0; app.beacons.length === 0 && waited < 3000; waited += 20) await sleep(20);

    // The clock stops when the game is won.
    t = 500_000;
    await sleep(20);
    expect(app.gameTime()).toBe('1:35');

    for (const suit of ['spade', 'heart', 'club', 'diamond'] as const) {
      expect(parseCardId(app.foundationTop(suit)!.id)).toMatchObject({ rank: 12, suitName: suit });
    }
    for (const i of COLUMNS) expect(app.column(i)).toHaveLength(0);
    // A won game can't be undone.
    expect(app.undoButton().disabled).toBe(true);
    app.undo();
    expect(app.column(0)).toHaveLength(0);

    const payloads = await app.beaconPayloads();
    expect(payloads).toEqual([{ url: '/api/games/42/end', won: true, moveCount: 62 }]);

    // A won game is not reported again as a loss when the page closes.
    app.unload();
    expect(app.beacons).toHaveLength(1);

    // The celebration banner shows the final time and moves, and offers a new game.
    for (let waited = 0; !app.winBanner() && waited < 2000; waited += 20) await sleep(20);
    const banner = app.winBanner()!;
    expect(banner.querySelector('h2')!.textContent).toBe('You won!');
    expect(banner.querySelector('.win-summary')!.textContent).toBe('1:35 \u00b7 62 moves');
    expect(document.querySelectorAll('.win-banner')).toHaveLength(1);
    (banner.querySelector('button') as HTMLButtonElement).click();
    expect(playAgain).toBe(1);
  });

  test('auto-complete does not start while cards are still face down', async () => {
    const state = almostDone();
    // Move the face-down A♦ into its own column, so A♠ can be played while it stays hidden.
    state.tableau[3].pop();
    state.tableau[4] = [card('A♦', false)];
    const app = await loadApp(1, { state, autoCompleteDelay: 1 });
    app.doubleClick(app.topOfColumn(0)); // A♠ to foundation
    await sleep(300);
    expect(app.foundationTop('spade')!.id).toBe(card('A♠').id);
    expect(app.foundationTop('heart')).toBeNull();
    expect(app.winBanner()).toBeNull();
  });

  test('a win counts in the statistics and is not picked up again after a reload', async () => {
    let t = 0;
    const app = await loadApp(1, { state: almostDone(), autoCompleteDelay: 1, now: () => t });
    app.doubleClick(app.topOfColumn(0)); // A♠ up: a move, so the game is saved
    expect(localStorage.getItem('savedGame')).not.toBeNull();
    t = 65_000;
    app.click(app.topOfColumn(3)); // the last face-down card: it finishes itself
    for (let waited = 0; app.beacons.length === 0 && waited < 3000; waited += 20) await sleep(20);

    expect(localStorage.getItem('savedGame')).toBeNull();
    app.openStats();
    expect(app.statsShown()).toEqual({
      Played: '1', Won: '1', 'Win rate': '100%', 'Current streak': '1', 'Best streak': '1',
      'Best time': '1:05', 'Fewest moves': '62',
    });
  });
});

describe('header', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  function fakeTime() {
    let t = 1_000_000;
    return { now: () => t, advance: (ms: number) => (t += ms) };
  }
  function setHidden(hidden: boolean) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }

  test('shows the total games played by everyone, from the server', async () => {
    setServer({ total: 12345 });
    const app = await loadApp(1);
    await sleep(0);
    expect(app.gamesPlayed()).toBe('12,345');
    // The game is registered before the total is fetched, so it is included.
    expect(app.fetchCalls).toEqual(['/api/games', '/api/stats']);
    setServer({});
  });

  test('shows a placeholder when the server cannot be reached', async () => {
    setServer({ offline: true });
    const app = await loadApp(1);
    await sleep(0);
    expect(app.gamesPlayed()).toBe('\u2013');
    setServer({});
  });

  test('the clock waits for the first move', async () => {
    const time = fakeTime();
    const app = await loadApp(1, { now: time.now, clockTickMs: 5 });
    time.advance(60_000); // looking at the deal
    await sleep(20);
    expect(app.gameTime()).toBe('0:00');
    app.clickDeck();
    time.advance(5_000);
    await sleep(20);
    expect(app.gameTime()).toBe('0:05');
  });

  test('picking up a card starts the clock, even if it goes back', async () => {
    const time = fakeTime();
    const app = await loadApp(1, { now: time.now, clockTickMs: 5 });
    app.drag(app.topOfColumn(0), null);
    time.advance(7_000);
    await sleep(20);
    expect(app.gameTime()).toBe('0:07');
  });

  test('a page hidden before the first move does not start the clock', async () => {
    const time = fakeTime();
    const app = await loadApp(1, { now: time.now, clockTickMs: 5 });
    setHidden(true);
    setHidden(false);
    time.advance(30_000);
    await sleep(20);
    expect(app.gameTime()).toBe('0:00');
  });

  test('shows the time spent on the current game', async () => {
    const time = fakeTime();
    const app = await loadApp(1, { now: time.now, clockTickMs: 5 });
    app.clickDeck();
    expect(app.gameTime()).toBe('0:00');
    time.advance(83_000);
    await sleep(20);
    expect(app.gameTime()).toBe('1:23');
  });

  test('the clock pauses while the page is hidden', async () => {
    const time = fakeTime();
    const app = await loadApp(1, { now: time.now, clockTickMs: 5 });
    app.clickDeck();
    time.advance(10_000);
    setHidden(true);
    time.advance(5 * 60_000); // app in the background
    setHidden(false);
    time.advance(2000);
    await sleep(20);
    expect(app.gameTime()).toBe('0:12');
  });

  test('a new game starts the clock from zero', async () => {
    const time = fakeTime();
    const first = await loadApp(1, { now: time.now, clockTickMs: 5 });
    first.clickDeck();
    time.advance(30_000);
    const app = await loadApp(2, { now: time.now, clockTickMs: 5 });
    await sleep(20);
    expect(app.gameTime()).toBe('0:00');
  });
});

function aceOnTop(a: App) {
  return COLUMNS.find((i) => parseCardId(a.topOfColumn(i).id).rank === 0);
}

describe('undo', () => {
  /** Every card's id and face, pile by pile: enough to tell two boards apart. */
  const board = (app: App) => ({
    columns: COLUMNS.map((i) => app.column(i).map((el) => `${el.id}${app.isFaceUp(el) ? '+' : '-'}`)),
    waste: app.wasteTop()?.id ?? null,
    foundations: (['spade', 'heart', 'club', 'diamond'] as const).map((s) => app.foundationTop(s)?.id ?? null),
  });

  test('is off until the player makes a move', async () => {
    const app = await loadApp(1);
    expect(app.undoButton().disabled).toBe(true);
    app.clickDeck();
    expect(app.undoButton().disabled).toBe(false);
  });

  test('puts a drawn card back on the stock', async () => {
    const app = await loadApp(3);
    app.clickDeck();
    const first = app.wasteTop()!.id;
    app.clickDeck();
    app.undo();
    expect(app.wasteTop()!.id).toBe(first);
    app.undo();
    expect(app.wasteTop()).toBeNull();
    expect(app.undoButton().disabled).toBe(true);

    // The stock deals the same cards again.
    app.clickDeck();
    expect(app.wasteTop()!.id).toBe(first);
  });

  test('takes back a move between columns, then the flip after it', async () => {
    const { app } = await findSeed((a) => tableauMoves(a).some((m) => m.from > 0));
    const { from, to } = tableauMoves(app).find((m) => m.from > 0)!;
    const start = board(app);

    app.drag(app.topOfColumn(from), app.columnEl(to));
    const afterMove = board(app);
    app.click(app.topOfColumn(from)); // turn over the card underneath
    expect(app.isFaceUp(app.topOfColumn(from))).toBe(true);

    app.undo();
    expect(board(app)).toEqual(afterMove);
    app.undo();
    expect(board(app)).toEqual(start);
  });

  test('takes a card back off its foundation', async () => {
    const { app } = await findSeed((a) => COLUMNS.some((i) => parseCardId(a.topOfColumn(i).id).rank === 0));
    const col = COLUMNS.find((i) => parseCardId(app.topOfColumn(i).id).rank === 0)!;
    const ace = app.topOfColumn(col).id;
    const start = board(app);

    app.doubleClick(app.topOfColumn(col));
    expect(app.foundationTop(parseCardId(ace).suitName)!.id).toBe(ace);

    app.undo();
    expect(board(app)).toEqual(start);
    expect(app.topOfColumn(col).id).toBe(ace);
  });

  test('a move that is not allowed leaves nothing to undo', async () => {
    const app = await loadApp(1);
    app.click(app.column(6)[0]); // a buried face-down card
    app.doubleClick(app.topOfColumn(6)); // not an ace (seed 1)
    expect(app.undoButton().disabled).toBe(true);
  });

  test('Cmd+Z and Ctrl+Z undo too', async () => {
    const app = await loadApp(3);
    app.clickDeck();
    app.clickDeck();
    app.pressKey('z', { metaKey: true });
    app.pressKey('z', { ctrlKey: true });
    expect(app.wasteTop()).toBeNull();
  });
});

describe('new game', () => {
  test('deals straight away before any move', async () => {
    let dealt = 0;
    const app = await loadApp(1, { onPlayAgain: () => dealt++ });
    app.clickNewGame();
    expect(dealt).toBe(1);
    expect(app.newGameConfirm()).toBeNull();
  });

  test('asks first once a game is under way', async () => {
    let dealt = 0;
    const app = await loadApp(1, { onPlayAgain: () => dealt++ });
    app.clickDeck();

    app.clickNewGame();
    expect(app.newGameConfirm()).not.toBeNull();
    app.keepPlaying();
    expect(app.newGameConfirm()).toBeNull();
    expect(dealt).toBe(0);

    app.clickNewGame();
    app.pressKey('Escape');
    expect(app.newGameConfirm()).toBeNull();

    app.clickNewGame();
    app.confirmNewGame();
    expect(dealt).toBe(1);
    expect(app.newGameConfirm()).toBeNull();
  });
});

describe('links', () => {
  test('the toolbar links to the iPhone app and the rules, support and privacy pages', async () => {
    await loadApp(1);
    const links = Array.from(document.querySelectorAll('.site-links a')).map((a) => a.getAttribute('href'));
    expect(links).toEqual(['https://apps.apple.com/app/id6842259140', '/rules', '/support', '/privacy']);
  });
});

describe('settings', () => {
  test('open from the toolbar and close with Done or Escape', async () => {
    const app = await loadApp(1);
    expect(app.settingsPanel()).toBeNull();
    app.openSettings();
    expect(app.settingsPanel()).not.toBeNull();
    expect(app.isChosen('drawCount', '1')).toBe(true);
    expect(app.isChosen('drawPile', 'left')).toBe(true);
    expect(app.isChosen('theme', 'felt')).toBe(true);
    expect(app.isChosen('cardBack', 'classic')).toBe(true);
    app.closeSettings();
    expect(app.settingsPanel()).toBeNull();
    app.openSettings();
    app.pressKey('Escape');
    expect(app.settingsPanel()).toBeNull();
  });

  test('table, card back and draw pile side show on the page straight away', async () => {
    const app = await loadApp(1);
    app.openSettings();
    app.choose('theme', 'midnight');
    app.choose('cardBack', 'rays');
    app.choose('drawPile', 'right');
    expect(document.body.dataset).toMatchObject({ theme: 'midnight', cardBack: 'rays', drawPile: 'right' });
    expect(app.isChosen('theme', 'midnight')).toBe(true);
    expect(app.isChosen('theme', 'felt')).toBe(false);
  });

  test('are remembered by the browser', async () => {
    let app = await loadApp(1);
    app.openSettings();
    app.choose('drawCount', '3');
    app.choose('cardBack', 'dots');

    app = await loadApp(2, { keepStorage: true });
    expect(document.body.dataset.cardBack).toBe('dots');
    app.openSettings();
    expect(app.isChosen('drawCount', '3')).toBe(true);
    app.clickDeck();
    expect(app.wasteCards()).toHaveLength(3);
  });

  test('a damaged save falls back to the defaults', async () => {
    localStorage.setItem('settings', '{"theme":"neon","drawCount":7');
    const { loadSettings } = await import('../web/settings.js');
    expect(loadSettings()).toEqual({ drawCount: 1, drawPile: 'left', theme: 'felt', cardBack: 'classic' });
    localStorage.setItem('settings', JSON.stringify({ theme: 'neon', cardBack: 'lattice' }));
    expect(loadSettings()).toMatchObject({ theme: 'felt', cardBack: 'lattice' });
  });
});

describe('draw 3', () => {
  const draw3 = { drawCount: 3, drawPile: 'left', theme: 'felt', cardBack: 'classic' };

  test('turns over three cards at a time, fanned, and goes through the stock in 8 draws', async () => {
    const app = await loadApp(3, { settings: draw3 });
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) {
      app.clickDeck();
      const shown = app.wasteCards();
      expect(shown).toHaveLength(3);
      expect(shown.map((el) => el.style.getPropertyValue('--fan'))).toEqual(['0', '1', '2']);
      shown.forEach((el) => seen.add(el.id));
    }
    expect(seen.size).toBe(24);
    expect(app.stockIsEmpty()).toBe(true);
    app.clickDeck(); // turn the waste back over
    expect(app.wasteCards()).toHaveLength(0);
  });

  test('only the top card of the fan can be played', async () => {
    // A deal whose first draw puts an ace under the top card.
    let app: App | undefined;
    for (let seed = 1; !app; seed++) {
      const candidate = await loadApp(seed, { settings: { ...draw3 } });
      candidate.clickDeck();
      if (parseCardId(candidate.wasteCards()[1].id).rank === 0) app = candidate;
    }
    const [, ace, top] = app.wasteCards();
    app.doubleClick(ace);
    expect(app.foundationTop(parseCardId(ace.id).suitName)).toBeNull();
    app.drag(ace, app.columnEl(0));
    expect(app.wasteCards().map((el) => el.id)).toContain(ace.id);
    expect(app.wasteCards().at(-1)!.id).toBe(top.id);
  });

  test('undo puts all three cards back', async () => {
    const app = await loadApp(3, { settings: draw3 });
    app.clickDeck();
    app.clickDeck();
    const afterOne = app.wasteCards().map((el) => el.id);
    app.clickDeck();
    app.undo();
    expect(app.wasteCards().map((el) => el.id)).toEqual(afterOne);
  });

  test('choosing it before the first move changes this game; after, the next one', async () => {
    let app = await loadApp(3);
    app.openSettings();
    app.choose('drawCount', '3');
    expect(app.drawNote()).toBe('Turn over three cards at a time; only the top one can be played.');
    app.closeSettings();
    app.clickDeck();
    expect(app.wasteCards()).toHaveLength(3);

    app = await loadApp(3);
    app.clickDeck(); // the game is under way
    app.openSettings();
    app.choose('drawCount', '3');
    expect(app.drawNote()).toBe('Your next game will draw 3 cards at a time.');
    app.closeSettings();
    app.clickDeck();
    expect(app.wasteCards()).toHaveLength(1);
  });
});

describe('picking up a game after a reload', () => {
  const board = (app: App) => COLUMNS.map((i) => app.column(i).map((el) => `${el.id}${app.isFaceUp(el) ? '+' : '-'}`));

  test('carries on with the same cards, time and undo, without counting a new game', async () => {
    let t = 0;
    let app = await loadApp(3, { now: () => t });
    app.clickDeck();
    app.clickDeck();
    const waste = app.wasteTop()!.id;
    const before = board(app);
    t = 42_000;
    app.unload(); // the page closes: the time is saved

    app = await loadApp(99, { keepStorage: true, now: () => 0, clockTickMs: 5 });
    expect(board(app)).toEqual(before);
    expect(app.wasteTop()!.id).toBe(waste);
    await new Promise((r) => setTimeout(r, 20));
    expect(app.gameTime()).toBe('0:42');
    expect(app.fetchCalls).toEqual(['/api/stats']); // not POST /api/games again

    // Undo still reaches back before the reload.
    app.undo();
    app.undo();
    expect(app.wasteTop()).toBeNull();
    expect(app.undoButton().disabled).toBe(true);
  });

  test('a game with no moves is not kept', async () => {
    const first = board(await loadApp(3));
    const app = await loadApp(4, { keepStorage: true });
    expect(board(app)).not.toEqual(first);
  });

  test('keeps its own draw mode when the setting has changed since', async () => {
    let app = await loadApp(3);
    app.clickDeck(); // a Draw 1 game under way
    app.openSettings();
    app.choose('drawCount', '3');
    app = await loadApp(5, { keepStorage: true });
    app.clickDeck();
    expect(app.wasteCards()).toHaveLength(1);
  });

  test('a damaged save is ignored', async () => {
    localStorage.setItem('savedGame', '{"state": {"tableau": "nope"}');
    const app = await loadApp(3, { keepStorage: true });
    expect(app.column(6)).toHaveLength(7);
    localStorage.setItem('savedGame', JSON.stringify({ state: { tableau: [] }, history: [] }));
    const again = await loadApp(3, { keepStorage: true });
    expect(again.column(6)).toHaveLength(7);
  });
});

describe('statistics', () => {
  test('starting a new game part-way through counts as a loss and drops the saved game', async () => {
    let app = await loadApp(3, { onPlayAgain: () => {} });
    app.clickDeck();
    app.clickNewGame();
    app.confirmNewGame();
    expect(localStorage.getItem('savedGame')).toBeNull();

    app = await loadApp(4, { keepStorage: true });
    app.openStats();
    expect(app.statsShown()).toMatchObject({ Played: '1', Won: '0', 'Win rate': '0%', 'Best time': '\u2013' });
  });

  test('a new game before any move does not count', async () => {
    let app = await loadApp(3, { onPlayAgain: () => {} });
    app.clickNewGame();
    app = await loadApp(4, { keepStorage: true });
    app.openStats();
    expect(app.statsShown()).toMatchObject({ Played: '0', 'Win rate': '\u2013' });
  });

  test('Draw 1 and Draw 3 are counted apart, opening on the current mode', async () => {
    const { recordResult } = await import('../web/stats.js');
    const app = await loadApp(3, { settings: { drawCount: 3, drawPile: 'left', theme: 'felt', cardBack: 'classic' } });
    recordResult(3, { won: true, elapsedMs: 300_000, moves: 120 });
    recordResult(3, { won: true, elapsedMs: 200_000, moves: 140 });
    recordResult(3, { won: false, elapsedMs: 10_000, moves: 5 });
    recordResult(1, { won: true, elapsedMs: 100_000, moves: 90 });

    app.openStats();
    expect(app.statsShown()).toEqual({
      Played: '3', Won: '2', 'Win rate': '67%', 'Current streak': '0', 'Best streak': '2',
      'Best time': '3:20', 'Fewest moves': '120',
    });
    app.showStatsFor(1);
    expect(app.statsShown()).toMatchObject({ Played: '1', Won: '1', 'Best time': '1:40' });
    app.pressKey('Escape');
    expect(app.statsPanel()).toBeNull();
  });

  test('a damaged record starts from zero', async () => {
    localStorage.setItem('stats', '{"1": {"played": "lots", "won": -4}, "3": 7}');
    const { loadStats, emptyRecord } = await import('../web/stats.js');
    expect(loadStats()).toEqual({ 1: emptyRecord(), 3: emptyRecord() });
  });
});
