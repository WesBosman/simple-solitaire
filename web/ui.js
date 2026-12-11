/**
 * Web front end: renders the game state from core/solitaire.js into the page
 * and turns clicks, taps and drags into engine actions. All game rules live
 * in the engine; this file only deals with the DOM.
 */
import {
  SUITS,
  canAutoComplete,
  dealDeck,
  drawFromStock,
  findCard,
  flipTopCard,
  isWon,
  moveToFoundation,
  moveToTableau,
  newGame,
  nextFoundationMove,
  suitColor,
  suitString,
} from '../core/solitaire.js';
import { createGameClock, formatElapsed } from '../core/clock.js';
import { celebrateWin } from './celebration.js';
import { dailyWin, difficultyLabel, loadDailyDeal, localDateKey, recordDailyPlayed, recordDailyWin } from './daily.js';
import { createSession } from './session.js';
import { applySettings, createSettingsPanel, loadSettings } from './settings.js';
import { savedDailyGame, savedGame } from './saved-game.js';
import { createStatsPanel, recordResult } from './stats.js';

/** @typedef {import('../core/solitaire.js').Card} Card */
/** @typedef {import('../core/solitaire.js').GameState} GameState */
/** @typedef {import('../core/solitaire.js').Source} Source */

const COLUMN_IDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'].map((n) => `column-${n}`);
const FOUNDATION_IDS = {
  heart: 'completed-hearts',
  spade: 'completed-spades',
  club: 'completed-clubs',
  diamond: 'completed-diamonds',
};
const STACK_OFFSET_PX = 30;
const DRAG_THRESHOLD_PX = 5;
const DOUBLE_TAP_MS = 300;
const AUTO_COMPLETE_DELAY_MS = 100;
const CLOCK_TICK_MS = 1000;
/** Let the last card land on its foundation before celebrating. */
const CELEBRATION_DELAY_MS = 400;

/**
 * Start a game in the current page.
 * @param {{
 *   random?: () => number,
 *   state?: GameState,
 *   settings?: import('./settings.js').Settings,
 *   session?: ReturnType<typeof createSession>,
 *   now?: () => number,
 *   autoCompleteDelay?: number,
 *   clockTickMs?: number,
 *   onPlayAgain?: () => void,
 *   daily?: import('./daily.js').DailyDeal,
 *   onOpenDaily?: () => void,
 *   onLeaveDaily?: () => void,
 * }} [options]
 *   `state` plays a given game. Without it the game saved in this browser
 *   carries on if there is one, otherwise a new one is dealt.
 *   `daily` plays that Daily Deal instead (always Draw 1), picking up the
 *   player's saved progress in it. It's saved apart from their own game.
 *   `onOpenDaily` and `onLeaveDaily` switch between the two (the Daily button).
 *   `settings` defaults to the ones saved in this browser.
 *   `now` is the time source for the game clock (ms, like Date.now).
 *   `autoCompleteDelay` is the pause in ms between cards when auto-completing.
 *   `clockTickMs` is how often the time display refreshes.
 *   `onPlayAgain` deals a new game: after a win, or from the New game button.
 */
export function startGame({
  random = Math.random,
  settings = loadSettings(),
  state,
  session = createSession(),
  now = Date.now,
  autoCompleteDelay = AUTO_COMPLETE_DELAY_MS,
  clockTickMs = CLOCK_TICK_MS,
  onPlayAgain = () => location.reload(),
  daily,
  onOpenDaily = () => location.assign('/?daily'),
  onLeaveDaily = () => location.assign('/'),
} = {}) {
  const store = daily ? savedDailyGame(daily.date) : savedGame;
  const resumed = state && !daily ? null : store.load();
  /** Daily only: which attempt at today's deal this is. Restart starts the next. */
  let tries = resumed?.tries ?? 1;
  state =
    resumed?.state ??
    (daily ? dealDeck(daily.deck, 1) : state) ??
    newGame({ random, drawCount: settings.drawCount });
  // After a Daily Deal, Play again goes back to the player's own game.
  if (daily) onPlayAgain = onLeaveDaily;
  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const game = $('game');
  const deckEl = $('deck');
  const wasteEl = $('flipped-deck');
  const columnEls = COLUMN_IDS.map($);
  const foundationEls = /** @type {Record<string, HTMLElement>} */ (
    Object.fromEntries(SUITS.map((s) => [s, $(FOUNDATION_IDS[s])]))
  );
  const gamesPlayedEl = $('games-played');
  const gameTimeEl = $('game-time');
  const undoButton = /** @type {HTMLButtonElement} */ ($('undo'));
  const newGameButton = $('new-game');
  const confirmEl = $('new-game-confirm');
  const dailyButton = $('daily');
  const dailyInfo = $('daily-info');
  const restartButton = /** @type {HTMLButtonElement} */ ($('restart'));

  applySettings(settings);
  document.body.dataset.mode = daily ? 'daily' : 'game';
  dailyButton.textContent = daily ? 'My game' : 'Daily';
  dailyButton.setAttribute('aria-label', daily ? 'Back to my game' : "Play today's Daily Deal");
  const showDailyInfo = () => {
    if (!daily) {
      dailyInfo.hidden = true;
      return;
    }
    const won = dailyWin(daily.date);
    const parts = [`Daily Deal #${daily.number}`, difficultyLabel(daily.difficulty), `Par ${daily.moves} moves`];
    if (tries > 1) parts.push(`Try ${tries}`);
    if (won) parts.push(`Solved in ${formatElapsed(won.elapsedMs ?? 0)}`);
    dailyInfo.textContent = parts.join(' \u00b7 ');
    dailyInfo.hidden = false;
  };
  showDailyInfo();
  for (const suit of SUITS) foundationEls[suit].style.color = suitColor[suit === 'heart' || suit === 'diamond' ? 'red' : 'black'];

  let finished = false;
  /** @type {{ stop(): void } | null} */
  let celebration = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let celebrationTimer;
  let autoCompleting = false;
  /** The state before each of the player's moves, newest last, for Undo. */
  /** @type {GameState[]} */
  const history = resumed?.history ?? [];

  // Start this game's session first so the total includes it. A game picked
  // up again after a reload is already counted.
  if (resumed?.gameId) session.resume(resumed.gameId);
  (resumed?.gameId ? Promise.resolve() : session.start())
    .then(() => session.stats())
    .then((stats) => {
      if (stats) gamesPlayedEl.textContent = stats.total.toLocaleString();
    });
  const onUnload = () => {
    persist();
    session.end(false, state.moveCount);
  };
  window.addEventListener('beforeunload', onUnload);

  // Header: games played by everyone (filled in above once the server
  // answers), and time spent on this game. As in the iPhone app the clock
  // starts with the player's first move (or a game picked up again), and it
  // only runs while the page is visible.
  const clock = createGameClock({ now, elapsedMs: resumed?.elapsedMs ?? 0 });
  let clockStarted = resumed !== null;
  const startClock = () => {
    if (clockStarted) return;
    clockStarted = true;
    if (!document.hidden) clock.start();
    renderClock();
  };
  const renderClock = () => (gameTimeEl.textContent = formatElapsed(clock.elapsedMs));
  const onVisibilityChange = () => {
    if (document.hidden) {
      clock.pause();
      persist();
    } else if (clockStarted) {
      clock.start();
    }
    renderClock();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  if (clockStarted && !document.hidden) clock.start();
  const clockTimer = setInterval(renderClock, clockTickMs);
  renderClock();

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  // Each card gets one element for the whole game, moved between piles rather
  // than rebuilt. Recreating the SVG cards on every move made iOS Safari blank
  // them for a frame, so piles are only ever changed at the top.
  /** @type {Map<string, HTMLElement>} */
  const cardElements = new Map();
  const div = (/** @type {string} */ className) => Object.assign(document.createElement('div'), { className });
  const deckBack = div('deck-card');
  const deckEmpty = div('empty');
  const wasteEmpty = div('empty');
  const suitLabels = Object.fromEntries(SUITS.map((suit) => [suit, document.createTextNode(suitString[suit])]));

  function elementFor(/** @type {Card} */ card) {
    let el = cardElements.get(card.id);
    if (!el) {
      const template = document.createElement('template');
      template.innerHTML = cardHtml(card).trim();
      el = /** @type {HTMLElement} */ (template.content.firstElementChild);
      cardElements.set(card.id, el);
    }
    const className = `card ${card.suitColor}${card.isFlipped ? ' flipped' : ''}`;
    if (el.className !== className) el.className = className; // also drops .dragging
    // Undo the positioning a drag or the Draw 3 fan gives cards; leave any
    // slide animation running.
    el.style.position = el.style.top = el.style.left = '';
    el.style.removeProperty('--fan');
    return el;
  }

  /** Make `container`'s children exactly `nodes`, leaving the unchanged bottom of the pile alone. */
  function setChildren(/** @type {Element} */ container, /** @type {Node[]} */ nodes) {
    const current = Array.from(container.childNodes);
    let same = 0;
    while (same < current.length && same < nodes.length && current[same] === nodes[same]) same++;
    for (const node of current.slice(same)) container.removeChild(node);
    for (const node of nodes.slice(same)) container.appendChild(node);
  }

  function renderFoundation(/** @type {import('../core/solitaire.js').SuitName} */ suit, /** @type {Card[]} */ cards) {
    setChildren(foundationEls[suit], [suitLabels[suit], ...cards.map(elementFor)]);
  }

  function render() {
    setChildren(deckEl, [state.stock.length > 0 ? deckBack : deckEmpty]);
    // Draw 3 shows the top three cards of the waste, fanned; Draw 1 the top one.
    const fanned = (state.drawCount ?? 1) === 3;
    const shown = state.waste.slice(fanned ? -3 : -1).map(elementFor);
    shown.forEach((el, i) => el.style.setProperty('--fan', String(i)));
    wasteEl.classList.toggle('fanned', fanned);
    setChildren(wasteEl, shown.length > 0 ? shown : [wasteEmpty]);
    state.tableau.forEach((column, i) => setChildren(columnEls[i], column.map(elementFor)));
    for (const suit of SUITS) renderFoundation(suit, state.foundations[suit]);
    undoButton.disabled = !canUndo();
    restartButton.disabled = history.length === 0 || finished || autoCompleting;
  }

  /** Re-render, sliding the given card from where it was drawn before. */
  function renderAnimated(/** @type {string} */ cardId) {
    slideFrom(cardId, document.getElementById(cardId)?.getBoundingClientRect());
  }

  /** Re-render, sliding the given card from `before` (a rect on screen) to its new place. */
  function slideFrom(/** @type {string} */ cardId, /** @type {DOMRect | undefined} */ before) {
    render();
    const el = document.getElementById(cardId);
    if (!before || !el) return;
    const after = el.getBoundingClientRect();
    el.style.zIndex = '10';
    el.style.transform = `translate(${before.left - after.left}px, ${before.top - after.top}px)`;
    el.offsetHeight; // force reflow so the transition starts from the old position
    el.style.transition = 'transform 0.3s ease-out';
    el.style.transform = 'translate(0, 0)';
    setTimeout(() => {
      el.style.transition = '';
      el.style.transform = '';
      el.style.zIndex = '';
    }, 300);
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  const canUndo = () => history.length > 0 && !finished && !autoCompleting;

  /**
   * Save the game in this browser so a reload carries on with it. A game with
   * no moves yet, or a finished one, isn't kept.
   */
  function persist() {
    // A restarted Daily is kept even before its first move: its time and tries carry on.
    if (finished || (history.length === 0 && tries === 1)) store.clear();
    else store.save({ state, history, elapsedMs: clock.elapsedMs, gameId: session.id ?? null, tries });
  }

  /** Leave this game for a new one; one under way counts as a loss. */
  function dealNewGame() {
    if (history.length > 0 && !finished && !daily) {
      recordResult(drawCount(), { won: false, elapsedMs: clock.elapsedMs, moves: state.moveCount });
    }
    finished = true; // nothing more to save or report for this game
    store.clear();
    window.removeEventListener('beforeunload', onUnload);
    session.end(false, state.moveCount);
    onPlayAgain();
  }

  const drawCount = () => /** @type {1 | 3} */ (state.drawCount ?? 1);

  /**
   * Run one of the player's moves, remembering the state before it so it can
   * be undone. `action` returns whether the move happened.
   * @param {() => unknown} action
   */
  function play(action) {
    const before = JSON.parse(JSON.stringify(state));
    const moved = action();
    if (moved) {
      startClock();
      history.push(before);
      if (daily && history.length === 1) recordDailyPlayed(daily.date);
      persist();
    }
    return moved;
  }

  /**
   * Daily only: deal today's cards again for another try. Moves start from
   * zero against par; the clock keeps running, so the time is the day's total.
   */
  function restartDaily() {
    if (!daily || finished || autoCompleting) return;
    Object.assign(state, dealDeck(daily.deck, 1));
    history.length = 0;
    tries++;
    render();
    persist();
    showDailyInfo();
  }

  function undo() {
    if (!canUndo()) return;
    const before = /** @type {GameState} */ (history.pop());
    // Keep the same state object: the caller and tests hold on to it.
    Object.assign(state, before);
    render();
    persist();
  }

  /** @returns {Source | null} where a card can be picked up from */
  function sourceOf(/** @type {string} */ cardId) {
    const loc = findCard(state, cardId);
    // Only the top card of the waste can be played.
    if (loc?.pile === 'waste') return state.waste.at(-1)?.id === cardId ? { pile: 'waste' } : null;
    if (loc?.pile === 'tableau') return { pile: 'tableau', column: loc.column, index: loc.index };
    return null;
  }

  function sendToFoundation(/** @type {string} */ cardId) {
    const from = sourceOf(cardId);
    if (!from || !play(() => moveToFoundation(state, from))) return;
    renderAnimated(cardId);
    afterMove();
  }

  function afterMove() {
    if (finished) return;
    if (isWon(state)) {
      finished = true;
      clock.stop();
      clearInterval(clockTimer);
      renderClock();
      window.removeEventListener('beforeunload', onUnload);
      session.end(true, state.moveCount);
      const result = { won: true, elapsedMs: clock.elapsedMs, moves: state.moveCount };
      if (daily) {
        recordDailyWin(daily.date, { ...result, tries });
        showDailyInfo();
      } else {
        recordResult(drawCount(), result);
      }
      store.clear();
      celebrationTimer = setTimeout(celebrate, CELEBRATION_DELAY_MS);
    } else if (canAutoComplete(state) && !autoCompleting) {
      autoComplete();
    }
    // Undo and Restart are off once the game is won or finishing itself.
    undoButton.disabled = !canUndo();
    restartButton.disabled = history.length === 0 || finished || autoCompleting;
  }

  function celebrate() {
    const foundations = /** @type {HTMLElement[]} */ (Array.from(game.querySelectorAll('.completed-column')))
      .map((el) => SUITS.find((suit) => foundationEls[suit] === el))
      .filter((suit) => suit !== undefined)
      .map((suit) => ({ suit, el: foundationEls[suit], cards: state.foundations[suit] }));
    celebration = celebrateWin({
      foundations,
      showFoundation: renderFoundation,
      summary: [
        ...(daily ? [`Daily Deal #${daily.number}`] : []),
        ...(daily && tries > 1 ? [`Solved on try ${tries}`] : []),
        formatElapsed(clock.elapsedMs),
        `${state.moveCount} moves`,
      ].join(' \u00b7 '),
      playAgainLabel: daily ? 'Back to my game' : 'Play again',
      onPlayAgain,
    });
  }

  async function autoComplete() {
    autoCompleting = true;
    let move;
    while ((move = nextFoundationMove(state))) {
      moveToFoundation(state, move.from);
      renderAnimated(move.card.id);
      await new Promise((resolve) => setTimeout(resolve, autoCompleteDelay));
    }
    autoCompleting = false;
    afterMove();
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  const cardFrom = (/** @type {Event} */ e) => /** @type {HTMLElement | null} */ (
    /** @type {Element} */ (e.target).closest?.('.card')
  );

  deckEl.addEventListener('click', () => {
    if (autoCompleting) return;
    play(() => drawFromStock(state));
    render();
  });

  // Click a face-down card on top of a column to turn it over.
  game.addEventListener('click', (e) => {
    const el = cardFrom(e);
    if (!el || el.classList.contains('flipped') || autoCompleting) return;
    const loc = findCard(state, el.id);
    if (loc?.pile !== 'tableau' || loc.index !== state.tableau[loc.column].length - 1) return;
    play(() => flipTopCard(state, loc.column));
    render();
    afterMove();
  });

  // Double-click (desktop) or double-tap (touch) sends a card to its foundation.
  game.addEventListener('dblclick', (e) => {
    const el = cardFrom(e);
    if (el?.classList.contains('flipped') && !autoCompleting) sendToFoundation(el.id);
  });

  let lastTap = { id: '', time: 0 };
  game.addEventListener(
    'touchend',
    (e) => {
      const el = cardFrom(e);
      if (!el?.classList.contains('flipped')) return;
      const now = Date.now();
      if (lastTap.id === el.id && now - lastTap.time < DOUBLE_TAP_MS) {
        e.preventDefault();
        lastTap = { id: '', time: 0 };
        if (!autoCompleting) sendToFoundation(el.id);
      } else {
        lastTap = { id: el.id, time: now };
      }
    },
    { passive: false },
  );

  // Drag a face-up card (and the cards on top of it) to another column.
  /**
   * `dropColumn` is the column under the pointer (-1 for none); `onFoundations`
   * is true over any of the four foundations, which all take any suit's card
   * and pass it to its own pile.
   * @type {null | { pointerId: number, cardId: string, from: Source, startX: number, startY: number, ghost: HTMLElement | null, originLeft: number, originTop: number, dropColumn: number, onFoundations: boolean }}
   */
  let drag = null;

  game.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const el = cardFrom(e);
    if (!el?.classList.contains('flipped') || autoCompleting) return;
    const from = sourceOf(el.id);
    if (!from) return;

    const rect = el.getBoundingClientRect();
    drag = {
      pointerId: e.pointerId,
      cardId: el.id,
      from,
      startX: e.clientX,
      startY: e.clientY,
      ghost: null,
      originLeft: rect.left,
      originTop: rect.top,
      dropColumn: -1,
      onFoundations: false,
    };
    el.setPointerCapture?.(e.pointerId);
    document.addEventListener('pointermove', onPointerMove, { passive: false });
    document.addEventListener('pointerup', onPointerUp, { passive: false });
    document.addEventListener('pointercancel', onPointerCancel, { passive: false });
    // Stop iOS from treating this as a scroll or zoom.
    e.preventDefault();
  });

  /** Lift the dragged cards into a floating container that follows the pointer. */
  function startDragging() {
    if (!drag) return;
    startClock(); // picking up a card counts, even if it goes back
    const ghost = document.createElement('div');
    ghost.className = 'drag-ghost';
    const sourceEl = /** @type {HTMLElement} */ (document.getElementById(drag.cardId)).parentElement;
    const siblings = Array.from(sourceEl?.children ?? []).filter((c) => c.classList.contains('card'));
    const stack = /** @type {HTMLElement[]} */ (siblings.slice(siblings.findIndex((c) => c.id === drag?.cardId)));
    stack.forEach((el, i) => {
      el.classList.add('dragging');
      el.style.position = 'absolute';
      el.style.top = `${i * STACK_OFFSET_PX}px`;
      el.style.left = '0';
      ghost.appendChild(el);
    });
    document.body.appendChild(ghost);
    drag.ghost = ghost;
  }

  function onPointerMove(/** @type {PointerEvent} */ e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.ghost) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      startDragging();
    }
    /** @type {HTMLElement} */ (drag.ghost).style.transform =
      `translate(${drag.originLeft + dx}px, ${drag.originTop + dy}px)`;

    const under = document.elementFromPoint(e.clientX, e.clientY);
    const column = under?.closest('.bottom-column');
    drag.dropColumn = column ? columnEls.indexOf(/** @type {HTMLElement} */ (column)) : -1;
    drag.onFoundations = Boolean(under?.closest('#completed-stacks'));
  }

  function onPointerUp(/** @type {PointerEvent} */ e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    endDrag(e, drag.ghost !== null && (drag.dropColumn !== -1 || drag.onFoundations));
  }

  function onPointerCancel(/** @type {PointerEvent} */ e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    endDrag(e, false);
  }

  function endDrag(/** @type {PointerEvent} */ e, /** @type {boolean} */ drop) {
    if (!drag) return;
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('pointercancel', onPointerCancel);
    const { ghost, from, dropColumn, onFoundations, cardId } = drag;
    drag = null;
    if (!ghost) return; // a tap, not a drag: leave the DOM alone so double-taps work

    // Dropped on a foundation: the card goes to its own suit's pile, whichever
    // one it landed on, sliding over from where it was let go.
    if (drop && onFoundations) {
      const droppedAt = document.getElementById(cardId)?.getBoundingClientRect();
      const moved = play(() => moveToFoundation(state, from));
      ghost.remove();
      if (moved) {
        slideFrom(cardId, droppedAt);
        afterMove();
      } else {
        render(); // not next for its pile, or more than one card: back where it came from
      }
      e.preventDefault();
      return;
    }

    const moved = drop && play(() => moveToTableau(state, from, dropColumn));
    ghost.remove();
    render(); // puts the cards in their new column, or back where they came from
    if (moved) afterMove();
    e.preventDefault();
  }

  // Toolbar: Undo, and New game, which asks first once a game is under way.
  undoButton.addEventListener('click', undo);
  const onKeyDown = (/** @type {KeyboardEvent} */ e) => {
    if (e.key === 'Escape' && (!confirmEl.hidden || settingsPanel.isOpen || statsPanel.isOpen)) {
      confirmEl.hidden = true;
      settingsPanel.close();
      statsPanel.close();
    } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
    }
  };
  document.addEventListener('keydown', onKeyDown);
  newGameButton.addEventListener('click', () => {
    if (history.length > 0 && !finished) confirmEl.hidden = false;
    else dealNewGame();
  });
  // In the Daily the same question asks about starting today's deal again.
  if (daily) {
    $('new-game-confirm-title').textContent = "Start today's deal again?";
    /** @type {HTMLElement} */ (confirmEl.querySelector('.confirm-detail')).textContent =
      'Same cards from the start. Your moves start again from zero; the clock keeps running.';
    $('confirm-new-game').textContent = 'Restart';
  }
  restartButton.addEventListener('click', () => {
    if (!restartButton.disabled) confirmEl.hidden = false;
  });
  $('confirm-new-game').addEventListener('click', () => {
    confirmEl.hidden = true;
    if (daily) restartDaily();
    else dealNewGame();
  });
  $('cancel-new-game').addEventListener('click', () => (confirmEl.hidden = true));

  // Daily: open today's deal, or go back to the player's own game. Either way
  // this game is saved first and is still there when they come back.
  dailyButton.addEventListener('click', () => {
    persist();
    window.removeEventListener('beforeunload', onUnload);
    session.end(false, state.moveCount);
    (daily ? onLeaveDaily : onOpenDaily)();
  });

  // Settings. A new Draw 1/3 choice applies straight away if the game hasn't
  // started, and otherwise from the next game, as in the iPhone app.
  const isUnderWay = () => history.length > 0 || finished;
  const settingsPanel = createSettingsPanel({
    settings,
    onChange(_, changed) {
      if (changed === 'drawCount' && !isUnderWay() && !daily) {
        state.drawCount = settings.drawCount;
        render();
      }
    },
    drawNote() {
      if (daily) return 'Daily Deals are always Draw 1. This setting is for your own games.';
      if ((state.drawCount ?? 1) !== settings.drawCount) {
        return `Your next game will draw ${settings.drawCount === 1 ? '1 card' : '3 cards'} at a time.`;
      }
      return settings.drawCount === 1
        ? 'Turn over one card at a time.'
        : 'Turn over three cards at a time; only the top one can be played.';
    },
  });
  $('open-settings').addEventListener('click', () => settingsPanel.open());
  const statsPanel = createStatsPanel({ initialMode: () => (daily ? 'daily' : drawCount()) });
  $('open-stats').addEventListener('click', () => statsPanel.open());

  render();
  // A game picked up again may be ready to finish itself.
  if (resumed) afterMove();

  return {
    state,
    render,
    /** Stop timers and listeners outside the game board. */
    destroy() {
      clearTimeout(celebrationTimer);
      celebration?.stop();
      clearInterval(clockTimer);
      clock.stop();
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('keydown', onKeyDown);
    },
  };
}

/**
 * HTML for one card. Face-down cards render the same markup and are hidden
 * by CSS, so a card keeps its element id however it is shown.
 * @param {Card} card
 */
function cardHtml(card) {
  return `<div id="${card.id}" class="card ${card.suitColor}${card.isFlipped ? ' flipped' : ''}">
      <svg viewBox="0 0 100 150" xmlns="http://www.w3.org/2000/svg">
        <text x="0" y="16" class="card-rank">${card.cardString}</text>
        <text x="100" y="16" text-anchor="end" class="card-suit">${card.suitString}</text>
        <text x="50" y="90" text-anchor="middle" class="card-suit-large">${card.suitString}</text>
        <text x="0" y="130" class="card-suit">${card.suitString}</text>
        <text x="100" y="130" text-anchor="end" class="card-rank">${card.cardString}</text>
      </svg>
    </div>`;
}

/**
 * Play today's Daily Deal (the player's local date). If there's no deal for
 * today, or it can't be loaded, the player's own game starts instead, with a
 * note saying why.
 * @param {Parameters<typeof startGame>[0] & { today?: string, fetchImpl?: typeof fetch }} [options]
 */
export async function startDailyGame({ today = localDateKey(), fetchImpl, ...options } = {}) {
  const daily = await loadDailyDeal(today, fetchImpl);
  if (daily) return startGame({ ...options, daily });
  const game = startGame(options);
  const info = /** @type {HTMLElement} */ (document.getElementById('daily-info'));
  info.textContent = "Today's Daily Deal couldn't be loaded. Here's your own game.";
  info.hidden = false;
  return game;
}
