import { describe, expect, test } from 'bun:test';
import {
  SUITS,
  canAutoComplete,
  canMoveToFoundation,
  canPlaceOnColumn,
  cardsAt,
  drawFromStock,
  findCard,
  flipTopCard,
  isValidMove,
  isWon,
  makeDeck,
  moveToFoundation,
  moveToTableau,
  newGame,
  nextFoundationMove,
  shuffle,
  type Card,
  type GameState,
} from '../core/solitaire.js';
import { mulberry32 } from './helpers/app';

const deck = makeDeck();
/** Look up a card by label, e.g. c('K♥') or c('10♠'). Face up unless `down`. */
function c(label: string, down = false): Card {
  const card = deck.find((x) => x.displayString === label);
  if (!card) throw new Error(`no card ${label}`);
  return { ...card, isFlipped: !down };
}

function emptyState(): GameState {
  return {
    stock: [],
    waste: [],
    foundations: { spade: [], heart: [], club: [], diamond: [] },
    tableau: [[], [], [], [], [], [], []],
    moveCount: 0,
  };
}

const allIds = (s: GameState) =>
  [...s.stock, ...s.waste, ...s.tableau.flat(), ...SUITS.flatMap((x) => s.foundations[x])].map((x) => x.id);

describe('deck', () => {
  test('has 52 unique face-down cards, 13 per suit', () => {
    expect(deck).toHaveLength(52);
    expect(new Set(deck.map((x) => x.id)).size).toBe(52);
    expect(deck.every((x) => !x.isFlipped)).toBe(true);
    for (const suit of SUITS) expect(deck.filter((x) => x.suitName === suit)).toHaveLength(13);
  });

  test('hearts and diamonds are red, spades and clubs black', () => {
    expect(c('A♥').suitColor).toBe('red');
    expect(c('A♦').suitColor).toBe('red');
    expect(c('A♠').suitColor).toBe('black');
    expect(c('A♣').suitColor).toBe('black');
  });

  test('card ids and labels', () => {
    expect(c('K♥').id).toBe('card-c12s1');
    expect(c('10♠')).toMatchObject({ cardNumber: 9, cardString: '10', suitName: 'spade' });
  });

  test('shuffle is a permutation and is driven by the random source', () => {
    const a = shuffle(makeDeck(), mulberry32(1)).map((x) => x.id);
    const b = shuffle(makeDeck(), mulberry32(1)).map((x) => x.id);
    const other = shuffle(makeDeck(), mulberry32(2)).map((x) => x.id);
    expect(a).toEqual(b);
    expect(a).not.toEqual(other);
    expect([...a].sort()).toEqual(deck.map((x) => x.id).sort());
  });
});

describe('newGame', () => {
  const state = newGame({ random: mulberry32(7) });

  test('deals 1..7 cards per column with only the top card face up', () => {
    state.tableau.forEach((column, i) => {
      expect(column).toHaveLength(i + 1);
      column.forEach((card, row) => expect(card.isFlipped).toBe(row === i));
    });
  });

  test('puts the other 24 cards face down in the stock', () => {
    expect(state.stock).toHaveLength(24);
    expect(state.stock.every((x) => !x.isFlipped)).toBe(true);
    expect(state.waste).toEqual([]);
    expect(state.moveCount).toBe(0);
    expect(new Set(allIds(state)).size).toBe(52);
  });

  test('state is plain JSON', () => {
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });
});

describe('rules', () => {
  test('isValidMove: one rank lower, opposite color, onto a face-up card', () => {
    expect(isValidMove(c('9♥'), c('10♠'))).toBe(true);
    expect(isValidMove(c('9♠'), c('10♦'))).toBe(true);
    expect(isValidMove(c('9♥'), c('10♦'))).toBe(false); // same color
    expect(isValidMove(c('8♥'), c('10♠'))).toBe(false); // not adjacent
    expect(isValidMove(c('10♠'), c('9♥'))).toBe(false); // wrong direction
    expect(isValidMove(c('9♥'), c('10♠', true))).toBe(false); // face down
    expect(isValidMove(undefined, c('10♠'))).toBe(false);
  });

  test('canPlaceOnColumn: empty columns take only kings', () => {
    expect(canPlaceOnColumn(c('K♠'), [])).toBe(true);
    expect(canPlaceOnColumn(c('Q♠'), [])).toBe(false);
    expect(canPlaceOnColumn(c('Q♥'), [c('K♠')])).toBe(true);
  });

  test('canMoveToFoundation: next rank for the suit', () => {
    const s = emptyState();
    expect(canMoveToFoundation(s, c('A♠'))).toBe(true);
    expect(canMoveToFoundation(s, c('2♠'))).toBe(false);
    s.foundations.spade.push(c('A♠'));
    expect(canMoveToFoundation(s, c('2♠'))).toBe(true);
    expect(canMoveToFoundation(s, c('2♥'))).toBe(false);
  });
});

describe('drawFromStock', () => {
  test('moves the top stock card face up onto the waste', () => {
    const s = emptyState();
    s.stock = [c('A♠', true), c('2♠', true)];
    expect(drawFromStock(s)).toEqual({ type: 'draw', cards: [c('2♠')] });
    expect(s.waste.map((x) => x.displayString)).toEqual(['2♠']);
    expect(s.waste[0].isFlipped).toBe(true);
  });

  test('recycles the waste into the stock in the original order once empty', () => {
    const s = newGame({ random: mulberry32(3) });
    const order: string[] = [];
    for (let i = 0; i < 24; i++) order.push((drawFromStock(s) as any).cards[0].id);
    expect(drawFromStock(s)).toEqual({ type: 'recycle' });
    expect(s.waste).toEqual([]);
    expect(s.stock.every((x) => !x.isFlipped)).toBe(true);
    const again: string[] = [];
    for (let i = 0; i < 24; i++) again.push((drawFromStock(s) as any).cards[0].id);
    expect(again).toEqual(order);
  });

  test('draw 3 turns over three cards, the last on top', () => {
    const s = emptyState();
    s.drawCount = 3;
    s.stock = ['A♠', '2♠', '3♠', '4♠', '5♠'].map((l) => c(l, true));
    expect(drawFromStock(s)).toEqual({ type: 'draw', cards: [c('5♠'), c('4♠'), c('3♠')] });
    expect(s.waste.map((x) => x.displayString)).toEqual(['5♠', '4♠', '3♠']);
    expect(s.waste.every((x) => x.isFlipped)).toBe(true);
    // Only two left: both come over.
    expect(drawFromStock(s)).toEqual({ type: 'draw', cards: [c('2♠'), c('A♠')] });
    expect(s.stock).toEqual([]);
  });

  test('draw 3 goes through the whole stock in the same order every pass', () => {
    const s = newGame({ random: mulberry32(3), drawCount: 3 });
    expect(s.drawCount).toBe(3);
    const pass = () => {
      const tops: string[] = [];
      let r;
      while ((r = drawFromStock(s)) && r.type === 'draw') tops.push(s.waste.at(-1)!.id);
      return tops;
    };
    const first = pass();
    expect(first).toHaveLength(8); // 24 cards, 3 at a time
    expect(s.waste).toEqual([]); // the 9th draw recycled
    expect(pass()).toEqual(first);
  });

  test('a game dealt without a draw count is draw 1', () => {
    expect(newGame({ random: mulberry32(3) }).drawCount).toBe(1);
    const s = emptyState();
    s.stock = [c('A♠', true), c('2♠', true)];
    drawFromStock(s);
    expect(s.waste).toHaveLength(1);
  });

  test('returns null when both stock and waste are empty', () => {
    expect(drawFromStock(emptyState())).toBeNull();
  });

  test('does not count as a move', () => {
    const s = newGame({ random: mulberry32(3) });
    drawFromStock(s);
    expect(s.moveCount).toBe(0);
  });
});

describe('flipTopCard', () => {
  test('turns over a face-down top card', () => {
    const s = emptyState();
    s.tableau[0] = [c('5♠', true)];
    expect(flipTopCard(s, 0)?.displayString).toBe('5♠');
    expect(s.tableau[0][0].isFlipped).toBe(true);
    expect(s.moveCount).toBe(0);
  });

  test('does nothing to a face-up card or an empty column', () => {
    const s = emptyState();
    s.tableau[0] = [c('5♠')];
    expect(flipTopCard(s, 0)).toBeNull();
    expect(flipTopCard(s, 1)).toBeNull();
    expect(flipTopCard(s, 99)).toBeNull();
  });
});

describe('moveToTableau', () => {
  test('moves a single card onto a valid target', () => {
    const s = emptyState();
    s.tableau[0] = [c('3♣', true), c('9♥')];
    s.tableau[1] = [c('10♠')];
    const result = moveToTableau(s, { pile: 'tableau', column: 0 }, 1);
    expect(result).toMatchObject({ type: 'tableau', to: 1 });
    expect(s.tableau[1].map((x) => x.displayString)).toEqual(['10♠', '9♥']);
    expect(s.tableau[0].map((x) => x.displayString)).toEqual(['3♣']);
    expect(s.tableau[0][0].isFlipped).toBe(false); // not flipped automatically
    expect(s.moveCount).toBe(1);
  });

  test('moves a whole run when picked up from the middle', () => {
    const s = emptyState();
    s.tableau[0] = [c('2♦', true), c('9♥'), c('8♠'), c('7♦')];
    s.tableau[1] = [c('10♣')];
    moveToTableau(s, { pile: 'tableau', column: 0, index: 1 }, 1);
    expect(s.tableau[1].map((x) => x.displayString)).toEqual(['10♣', '9♥', '8♠', '7♦']);
    expect(s.tableau[0]).toHaveLength(1);
  });

  test('moves the top waste card', () => {
    const s = emptyState();
    s.waste = [c('4♠'), c('9♥')];
    s.tableau[2] = [c('10♠')];
    expect(moveToTableau(s, { pile: 'waste' }, 2)).not.toBeNull();
    expect(s.waste.map((x) => x.displayString)).toEqual(['4♠']);
    expect(s.tableau[2].at(-1)!.displayString).toBe('9♥');
  });

  test('moves a king into an empty column', () => {
    const s = emptyState();
    s.tableau[0] = [c('K♥'), c('Q♠')];
    expect(moveToTableau(s, { pile: 'tableau', column: 0, index: 0 }, 3)).not.toBeNull();
    expect(s.tableau[3].map((x) => x.displayString)).toEqual(['K♥', 'Q♠']);
  });

  test('rejects illegal moves without changing state', () => {
    const s = emptyState();
    s.tableau[0] = [c('9♥', true), c('9♦')];
    s.tableau[1] = [c('10♦')];
    s.tableau[2] = [c('10♠', true)];
    const before = JSON.stringify(s);
    expect(moveToTableau(s, { pile: 'tableau', column: 0 }, 1)).toBeNull(); // same color
    expect(moveToTableau(s, { pile: 'tableau', column: 0, index: 0 }, 2)).toBeNull(); // picking up face-down card
    expect(moveToTableau(s, { pile: 'tableau', column: 0 }, 3)).toBeNull(); // non-king to empty
    expect(moveToTableau(s, { pile: 'tableau', column: 0 }, 0)).toBeNull(); // onto itself
    expect(moveToTableau(s, { pile: 'tableau', column: 0 }, 7)).toBeNull(); // no such column
    expect(moveToTableau(s, { pile: 'waste' }, 1)).toBeNull(); // empty waste
    expect(JSON.stringify(s)).toBe(before);
  });

  test('cannot drop onto a face-down card', () => {
    const s = emptyState();
    s.tableau[0] = [c('9♥')];
    s.tableau[1] = [c('10♠', true)];
    expect(moveToTableau(s, { pile: 'tableau', column: 0 }, 1)).toBeNull();
  });
});

describe('moveToFoundation', () => {
  test('moves aces then the next ranks up', () => {
    const s = emptyState();
    s.tableau[0] = [c('2♥'), c('A♥')];
    expect(moveToFoundation(s, { pile: 'tableau', column: 0 })).toMatchObject({ type: 'foundation', suit: 'heart' });
    expect(moveToFoundation(s, { pile: 'tableau', column: 0 })).not.toBeNull();
    expect(s.foundations.heart.map((x) => x.displayString)).toEqual(['A♥', '2♥']);
    expect(s.tableau[0]).toEqual([]);
    expect(s.moveCount).toBe(2);
  });

  test('moves from the waste', () => {
    const s = emptyState();
    s.waste = [c('A♣')];
    expect(moveToFoundation(s, { pile: 'waste' })).not.toBeNull();
    expect(s.waste).toEqual([]);
  });

  test('only takes the top card of a column', () => {
    const s = emptyState();
    s.tableau[0] = [c('A♠'), c('K♥')];
    expect(moveToFoundation(s, { pile: 'tableau', column: 0, index: 0 })).toBeNull();
    expect(moveToFoundation(s, { pile: 'tableau', column: 0 })).toBeNull();
    expect(s.moveCount).toBe(0);
  });

  test('rejects out-of-order cards', () => {
    const s = emptyState();
    s.tableau[0] = [c('2♠')];
    expect(moveToFoundation(s, { pile: 'tableau', column: 0 })).toBeNull();
  });
});

describe('queries', () => {
  test('findCard locates cards in every pile', () => {
    const s = emptyState();
    s.stock = [c('A♠', true)];
    s.waste = [c('2♠')];
    s.tableau[4] = [c('3♠', true), c('4♠')];
    s.foundations.heart = [c('A♥')];
    expect(findCard(s, c('A♠').id)).toEqual({ pile: 'stock' });
    expect(findCard(s, c('2♠').id)).toEqual({ pile: 'waste' });
    expect(findCard(s, c('4♠').id)).toEqual({ pile: 'tableau', column: 4, index: 1 });
    expect(findCard(s, c('A♥').id)).toEqual({ pile: 'foundation', suit: 'heart' });
    expect(findCard(s, c('K♦').id)).toBeNull();
  });

  test('cardsAt returns what would be picked up', () => {
    const s = emptyState();
    s.waste = [c('2♠'), c('3♦')];
    s.tableau[0] = [c('9♣', true), c('8♥'), c('7♠')];
    expect(cardsAt(s, { pile: 'waste' }).map((x) => x.displayString)).toEqual(['3♦']);
    expect(cardsAt(s, { pile: 'tableau', column: 0, index: 1 }).map((x) => x.displayString)).toEqual(['8♥', '7♠']);
    expect(cardsAt(s, { pile: 'tableau', column: 0 }).map((x) => x.displayString)).toEqual(['7♠']);
    expect(cardsAt(s, { pile: 'tableau', column: 0, index: 0 })).toEqual([]); // face down
    expect(cardsAt(s, { pile: 'tableau', column: 1 })).toEqual([]);
  });
});

describe('end of game', () => {
  /** A state with everything face up in the tableau, ready to finish. */
  function readyToFinish() {
    const s = emptyState();
    // Each column is a valid descending run of alternating colors.
    s.tableau[0] = ['K♠', 'Q♥', 'J♠', '10♥', '9♠', '8♥', '7♠', '6♥', '5♠', '4♥', '3♠', '2♥', 'A♠'].map((x) => c(x));
    s.tableau[1] = ['K♥', 'Q♠', 'J♥', '10♠', '9♥', '8♠', '7♥', '6♠', '5♥', '4♠', '3♥', '2♠', 'A♥'].map((x) => c(x));
    s.tableau[2] = ['K♣', 'Q♦', 'J♣', '10♦', '9♣', '8♦', '7♣', '6♦', '5♣', '4♦', '3♣', '2♦', 'A♣'].map((x) => c(x));
    s.tableau[3] = ['K♦', 'Q♣', 'J♦', '10♣', '9♦', '8♣', '7♦', '6♣', '5♦', '4♣', '3♦', '2♣', 'A♦'].map((x) => c(x));
    return s;
  }

  test('canAutoComplete needs an empty stock and waste and no face-down cards', () => {
    const s = readyToFinish();
    expect(canAutoComplete(s)).toBe(true);
    s.tableau[0][0].isFlipped = false;
    expect(canAutoComplete(s)).toBe(false);
    s.tableau[0][0].isFlipped = true;
    s.waste.push(s.tableau[0].pop()!);
    expect(canAutoComplete(s)).toBe(false);
  });

  test('repeatedly applying nextFoundationMove wins the game', () => {
    const s = readyToFinish();
    expect(isWon(s)).toBe(false);
    let move;
    let moves = 0;
    while ((move = nextFoundationMove(s))) {
      expect(moveToFoundation(s, move.from)?.card.id).toBe(move.card.id);
      moves++;
    }
    expect(moves).toBe(52);
    expect(isWon(s)).toBe(true);
    expect(s.tableau.every((col) => col.length === 0)).toBe(true);
  });

  test('nextFoundationMove only offers top cards, lowest rank first', () => {
    const s = emptyState();
    s.tableau[0] = [c('A♠'), c('2♥')]; // A♠ is covered
    s.tableau[1] = [c('A♥')];
    s.waste = [c('A♦')];
    expect(nextFoundationMove(s)?.card.displayString).toBe('A♥');
    moveToFoundation(s, { pile: 'tableau', column: 1 });
    expect(nextFoundationMove(s)?.card.displayString).toBe('2♥');
  });

  test('nextFoundationMove falls back to the waste', () => {
    const s = emptyState();
    s.waste = [c('A♦')];
    expect(nextFoundationMove(s)?.from).toEqual({ pile: 'waste' });
  });
});
