/**
 * Klondike solitaire rules engine.
 *
 * Pure game logic: no DOM, no network, no timers. Game state is a plain,
 * JSON-serializable object, so it can be saved, restored, or driven by any
 * front end (the web page in this repo, or a native app).
 *
 * Every action takes the state, validates the move, applies it in place and
 * returns a description of what happened, or `null` if the move is illegal.
 *
 * Piles (and "top" means the last element of each array):
 *   stock       face-down draw pile
 *   waste       cards drawn from the stock, face up
 *   foundations one pile per suit, built up from ace to king
 *   tableau     seven columns, built down in alternating colors
 */

/** @typedef {'spade' | 'heart' | 'club' | 'diamond'} SuitName */
/** @typedef {'red' | 'black'} SuitColor */

/**
 * @typedef Card
 * @property {string} id               Stable id, e.g. `card-c12s1` (king of hearts)
 * @property {SuitName} suitName
 * @property {number} suitNumber       0 spade, 1 heart, 2 club, 3 diamond
 * @property {string} suitString       The suit symbol, e.g. ♥
 * @property {SuitColor} suitColor
 * @property {number} cardNumber       Rank, 0 (ace) to 12 (king)
 * @property {string} cardString       Rank label, e.g. A, 10, K
 * @property {string} displayString    e.g. K♥
 * @property {boolean} isFlipped       true when face up
 */

/**
 * @typedef GameState
 * @property {Card[]} stock
 * @property {Card[]} waste
 * @property {Record<SuitName, Card[]>} foundations
 * @property {Card[][]} tableau
 * @property {number} moveCount        Moves of cards to the tableau or a foundation
 * @property {DrawCount} [drawCount]   Cards turned over per draw; 1 if missing
 */

/** @typedef {1 | 3} DrawCount */

/**
 * Where a card is. `index` is its position in the column, 0 = bottom.
 * @typedef {{ pile: 'stock' } | { pile: 'waste' } | { pile: 'foundation', suit: SuitName } | { pile: 'tableau', column: number, index: number }} Location
 */

/** @typedef {{ pile: 'waste' } | { pile: 'tableau', column: number, index?: number }} Source */

/** @readonly @enum {number} */
export const suitNumber = Object.freeze({ spade: 0, heart: 1, club: 2, diamond: 3 });

/** @readonly @enum {string} */
export const suitString = Object.freeze({
  spade: '♠',
  heart: '♥',
  club: '♣',
  diamond: '♦',
});

/** @readonly @enum {string} */
export const suitColor = Object.freeze({ red: 'red', black: 'black' });

/** @type {readonly SuitName[]} */
export const SUITS = Object.freeze(['spade', 'heart', 'club', 'diamond']);

/** @readonly @enum {number} */
export const cardNumber = Object.freeze({
  ace: 0, two: 1, three: 2, four: 3, five: 4, six: 5, seven: 6,
  eight: 7, nine: 8, ten: 9, jack: 10, queen: 11, king: 12,
});

const RANK_LABELS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export const TABLEAU_COLUMNS = 7;

/**
 * Create a full, ordered, face-down deck of 52 cards.
 * @returns {Card[]}
 */
export function makeDeck() {
  const deck = [];
  for (const suit of SUITS) {
    const suitNum = suitNumber[suit];
    const color = suit === 'heart' || suit === 'diamond' ? suitColor.red : suitColor.black;
    for (let rank = 0; rank < RANK_LABELS.length; rank++) {
      deck.push({
        id: `card-c${rank}s${suitNum}`,
        suitName: suit,
        suitNumber: suitNum,
        suitString: suitString[suit],
        suitColor: color,
        cardNumber: rank,
        cardString: RANK_LABELS[rank],
        displayString: `${RANK_LABELS[rank]}${suitString[suit]}`,
        isFlipped: false,
      });
    }
  }
  return deck;
}

/**
 * Fisher–Yates shuffle, in place.
 * @template T
 * @param {T[]} cards
 * @param {() => number} [random] returns a number in [0, 1), like Math.random
 * @returns {T[]}
 */
export function shuffle(cards, random = Math.random) {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

/**
 * Shuffle and deal a new game: columns of 1..7 cards with only the last card
 * face up, and the remaining 24 cards in the stock.
 * @param {{ random?: () => number, drawCount?: DrawCount }} [options]
 * @returns {GameState}
 */
export function newGame({ random = Math.random, drawCount = 1 } = {}) {
  return dealFrom(shuffle(makeDeck(), random), drawCount);
}

const RANK_CODES = 'A23456789TJQK';
const SUIT_CODES = 'SHCD'; // spade, heart, club, diamond: the suitNumber order

/**
 * Deal a given deck, such as a Daily Deal. `deck` is 52 two-character codes,
 * rank then suit (`AS`, `TH`, `KD`), in the order the cards come off the pack:
 * 28 dealt column by column (1 to the first column, 2 to the second, ...), then
 * the stock in draw order. See the simple-solitaire-solver repo.
 * @param {string} deck
 * @param {DrawCount} [drawCount]
 * @returns {GameState}
 */
export function dealDeck(deck, drawCount = 1) {
  const all = makeDeck();
  const cards = [];
  for (let i = 0; i < deck.length; i += 2) {
    const rank = RANK_CODES.indexOf(deck[i]);
    const suit = SUIT_CODES.indexOf(deck[i + 1]);
    const card = rank === -1 || suit === -1 ? undefined : all[suit * 13 + rank];
    if (!card) throw new Error(`Not a card: "${deck.slice(i, i + 2)}"`);
    cards.push(card);
  }
  if (cards.length !== 52 || new Set(cards).size !== 52) throw new Error('A deck needs each of the 52 cards once');
  // Dealing takes cards off the end, so reverse the deck.
  return dealFrom(cards.reverse(), drawCount);
}

/**
 * Deal columns of 1..7 cards off the end of `stock`, only the last card of
 * each face up; what's left stays as the stock.
 * @param {Card[]} stock
 * @param {DrawCount} drawCount
 * @returns {GameState}
 */
function dealFrom(stock, drawCount) {
  const tableau = [];
  for (let col = 0; col < TABLEAU_COLUMNS; col++) {
    const column = [];
    for (let row = 0; row <= col; row++) {
      const card = /** @type {Card} */ (stock.pop());
      card.isFlipped = row === col;
      column.push(card);
    }
    tableau.push(column);
  }
  return {
    stock,
    waste: [],
    foundations: { spade: [], heart: [], club: [], diamond: [] },
    tableau,
    moveCount: 0,
    drawCount,
  };
}

/** @template T @param {T[]} pile @returns {T | undefined} */
const top = (pile) => pile[pile.length - 1];

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/**
 * Can `card` be placed on `target` in the tableau? Target must be face up,
 * one rank higher, and the opposite color.
 * @param {Card | undefined} card
 * @param {Card | undefined} target
 */
export function isValidMove(card, target) {
  if (!card || !target || !target.isFlipped) return false;
  return target.cardNumber - card.cardNumber === 1 && card.suitColor !== target.suitColor;
}

/**
 * Can `card` be placed on top of `column`? Empty columns only accept kings.
 * @param {Card} card
 * @param {Card[]} column
 */
export function canPlaceOnColumn(card, column) {
  if (column.length === 0) return card.cardNumber === cardNumber.king;
  return isValidMove(card, top(column));
}

/**
 * Is `card` the next card for its suit's foundation?
 * @param {GameState} state
 * @param {Card} card
 */
export function canMoveToFoundation(state, card) {
  return state.foundations[card.suitName].length === card.cardNumber;
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/**
 * Find a card by id.
 * @param {GameState} state
 * @param {string} cardId
 * @returns {Location | null}
 */
export function findCard(state, cardId) {
  for (let column = 0; column < state.tableau.length; column++) {
    const index = state.tableau[column].findIndex((c) => c.id === cardId);
    if (index !== -1) return { pile: 'tableau', column, index };
  }
  if (state.waste.some((c) => c.id === cardId)) return { pile: 'waste' };
  if (state.stock.some((c) => c.id === cardId)) return { pile: 'stock' };
  for (const suit of SUITS) {
    if (state.foundations[suit].some((c) => c.id === cardId)) return { pile: 'foundation', suit };
  }
  return null;
}

/**
 * The cards that would move if a player picked up from `source`: the waste's
 * top card, or a face-up card in a column plus every card stacked on it.
 * Returns an empty array if nothing can be picked up there.
 * @param {GameState} state
 * @param {Source} source
 * @returns {Card[]}
 */
export function cardsAt(state, source) {
  if (source.pile === 'waste') {
    const card = top(state.waste);
    return card ? [card] : [];
  }
  if (source.pile === 'tableau') {
    const column = state.tableau[source.column];
    if (!column) return [];
    const index = source.index ?? column.length - 1;
    const card = column[index];
    return card && card.isFlipped ? column.slice(index) : [];
  }
  return [];
}

/** @param {GameState} state */
export function isWon(state) {
  return SUITS.every((suit) => state.foundations[suit].length === 13);
}

/**
 * True once every card is face up and the stock and waste are empty: the
 * game can be finished by moving everything to the foundations.
 * @param {GameState} state
 */
export function canAutoComplete(state) {
  return (
    state.stock.length === 0 &&
    state.waste.length === 0 &&
    state.tableau.every((column) => column.every((c) => c.isFlipped))
  );
}

/**
 * The next card that should go to a foundation when auto-completing: the
 * lowest-ranked top card of a column that can legally move.
 * @param {GameState} state
 * @returns {{ card: Card, from: Source } | null}
 */
export function nextFoundationMove(state) {
  let best = null;
  state.tableau.forEach((column, i) => {
    const card = top(column);
    if (card && card.isFlipped && canMoveToFoundation(state, card)) {
      if (!best || card.cardNumber < best.card.cardNumber) {
        best = { card, from: { pile: 'tableau', column: i } };
      }
    }
  });
  const waste = top(state.waste);
  if (!best && waste && canMoveToFoundation(state, waste)) {
    best = { card: waste, from: { pile: 'waste' } };
  }
  return best;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Turn cards from the stock face up onto the waste: one in Draw 1, up to
 * three in Draw 3 (fewer when the stock runs low). If the stock is empty,
 * turn the waste back over to form a new stock (in the original order).
 * Only the waste's top card can be played.
 * @param {GameState} state
 * @returns {{ type: 'draw', cards: Card[] } | { type: 'recycle' } | null}
 *   `cards` in the order drawn, so the last is the new top of the waste.
 *   null when both stock and waste are empty.
 */
export function drawFromStock(state) {
  if (state.stock.length > 0) {
    const count = Math.min(state.drawCount ?? 1, state.stock.length);
    const cards = state.stock.splice(state.stock.length - count).reverse();
    for (const card of cards) card.isFlipped = true;
    state.waste.push(...cards);
    return { type: 'draw', cards };
  }
  if (state.waste.length === 0) return null;
  state.stock = state.waste.reverse();
  state.stock.forEach((c) => (c.isFlipped = false));
  state.waste = [];
  return { type: 'recycle' };
}

/**
 * Turn over the face-down card on top of a column.
 * @param {GameState} state
 * @param {number} column
 * @returns {Card | null}
 */
export function flipTopCard(state, column) {
  const card = top(state.tableau[column] ?? []);
  if (!card || card.isFlipped) return null;
  card.isFlipped = true;
  return card;
}

/**
 * Move a card (and any cards stacked on it) onto a tableau column.
 * @param {GameState} state
 * @param {Source} from
 * @param {number} toColumn
 * @returns {{ type: 'tableau', cards: Card[], from: Source, to: number } | null}
 */
export function moveToTableau(state, from, toColumn) {
  const target = state.tableau[toColumn];
  if (!target) return null;
  if (from.pile === 'tableau' && from.column === toColumn) return null;
  const cards = cardsAt(state, from);
  if (cards.length === 0 || !canPlaceOnColumn(cards[0], target)) return null;

  removeFromSource(state, from, cards.length);
  target.push(...cards);
  state.moveCount++;
  return { type: 'tableau', cards, from, to: toColumn };
}

/**
 * Move the top card of the waste or a column to its suit's foundation.
 * @param {GameState} state
 * @param {Source} from
 * @returns {{ type: 'foundation', card: Card, from: Source, suit: SuitName } | null}
 */
export function moveToFoundation(state, from) {
  const cards = cardsAt(state, from);
  // Only a single, top-of-pile card can go to a foundation.
  if (cards.length !== 1 || !canMoveToFoundation(state, cards[0])) return null;
  const [card] = cards;

  removeFromSource(state, from, 1);
  state.foundations[card.suitName].push(card);
  state.moveCount++;
  return { type: 'foundation', card, from, suit: card.suitName };
}

/**
 * @param {GameState} state
 * @param {Source} from
 * @param {number} count
 */
function removeFromSource(state, from, count) {
  const pile = from.pile === 'waste' ? state.waste : state.tableau[from.column];
  pile.splice(pile.length - count, count);
}
