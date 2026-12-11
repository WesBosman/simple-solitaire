/**
 * The win celebration: cards bounce off the foundations leaving trails behind
 * them, confetti falls, and a banner offers another game.
 *
 * Purely visual, so it lives with the web UI rather than in core/.
 */

/** @typedef {import('../core/solitaire.js').Card} Card */
/** @typedef {import('../core/solitaire.js').SuitName} SuitName */

const GRAVITY = 0.6; // px per frame², at 60fps, for a 1000px-wide screen
const BOUNCE = 0.75; // fraction of vertical speed kept on each bounce
const CONFETTI_COLORS = ['#f43f5e', '#f59e0b', '#facc15', '#22c55e', '#38bdf8', '#a78bfa', '#ffffff'];
const CONFETTI_RAIN_MS = 6000;

/**
 * @param {{
 *   foundations: { suit: SuitName, el: HTMLElement, cards: Card[] }[],
 *   showFoundation: (suit: SuitName, cards: Card[]) => void,
 *   summary: string,
 *   onPlayAgain: () => void,
 *   playAgainLabel?: string,
 *   random?: () => number,
 * }} options
 *   `foundations` in left-to-right order, cards ace first.
 *   `showFoundation` is called with the cards left as each one leaves.
 * @returns {{ stop(): void }}
 */
export function celebrateWin({ foundations, showFoundation, summary, onPlayAgain, playAgainLabel = 'Play again', random = Math.random }) {
  const banner = showBanner(summary, onPlayAgain, playAgainLabel);
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) return { stop: () => banner.remove() };

  const bounce = bouncingCards(foundations, showFoundation, random);
  const confetti = confettiShower(random);
  return {
    stop() {
      bounce.stop();
      confetti.stop();
      banner.remove();
    },
  };
}

// ---------------------------------------------------------------------------
// Banner
// ---------------------------------------------------------------------------

function showBanner(/** @type {string} */ summary, /** @type {() => void} */ onPlayAgain, /** @type {string} */ playAgainLabel) {
  const banner = document.createElement('div');
  banner.className = 'win-banner';
  banner.setAttribute('role', 'status');
  banner.innerHTML = `
    <h2>You won!</h2>
    <p class="win-summary"></p>
    <button type="button" class="win-play-again">Play again</button>`;
  /** @type {HTMLElement} */ (banner.querySelector('.win-summary')).textContent = summary;
  /** @type {HTMLElement} */ (banner.querySelector('.win-play-again')).textContent = playAgainLabel;
  banner.querySelector('button')?.addEventListener('click', onPlayAgain);
  document.body.appendChild(banner);
  return banner;
}

// ---------------------------------------------------------------------------
// Canvas helpers
// ---------------------------------------------------------------------------

/** A full-screen canvas overlay, sized for the device's pixel ratio. */
function overlayCanvas(/** @type {string} */ className) {
  const canvas = document.createElement('canvas');
  canvas.className = `celebration-canvas ${className}`;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext?.('2d') ?? null;
  const size = () => {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  size();
  window.addEventListener('resize', size);
  return {
    canvas,
    ctx,
    remove() {
      window.removeEventListener('resize', size);
      canvas.remove();
    },
  };
}

/** Run `step(dt)` every animation frame until it returns false or stop() is called. */
function animate(/** @type {(dt: number) => boolean} */ step) {
  let frame = 0;
  let last = performance.now();
  let running = true;
  const tick = (/** @type {number} */ t) => {
    if (!running) return;
    // dt is in 60fps frames, capped so a backgrounded tab doesn't jump.
    const dt = Math.min((t - last) / (1000 / 60), 3);
    last = t;
    if (step(dt)) frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => {
    running = false;
    cancelAnimationFrame(frame);
  };
}

// ---------------------------------------------------------------------------
// Bouncing cards
// ---------------------------------------------------------------------------

/**
 * @param {{ suit: SuitName, el: HTMLElement, cards: Card[] }[]} foundations
 * @param {(suit: SuitName, cards: Card[]) => void} showFoundation
 * @param {() => number} random
 */
function bouncingCards(foundations, showFoundation, random) {
  // Trails come from never clearing this canvas: each frame stamps the card again.
  const layer = overlayCanvas('celebration-trails');
  const { ctx } = layer;
  if (!ctx) return { stop: () => layer.remove() };

  const piles = foundations.map((f) => ({ ...f, cards: [...f.cards] }));
  const compact = window.matchMedia?.('(max-width: 768px)').matches ?? false;
  const scale = Math.max(window.innerWidth, 400) / 1000;

  /** @type {null | { card: Card, x: number, y: number, vx: number, vy: number, w: number, h: number }} */
  let flying = null;
  let pileIndex = 0;

  /** Launch the top card of the next non-empty foundation, kings first. */
  function launch() {
    for (let tries = 0; tries < piles.length; tries++) {
      const pile = piles[pileIndex];
      pileIndex = (pileIndex + 1) % piles.length;
      const card = pile.cards.pop();
      if (!card) continue;
      // Start from where the card is drawn on screen, then reveal the one below it.
      const rect = (pile.el.querySelector('.card:last-of-type') ?? pile.el).getBoundingClientRect();
      showFoundation(pile.suit, [...pile.cards]);
      const direction = random() < 0.5 ? -1 : 1;
      flying = {
        card,
        x: rect.left,
        y: rect.top,
        w: rect.width,
        h: rect.height,
        vx: direction * (4 + random() * 8) * scale,
        vy: -(random() * 10) * scale,
      };
      return true;
    }
    return false;
  }

  const stopAnimation = animate((dt) => {
    if (!flying && !launch()) return false; // every card has left the screen
    const f = /** @type {NonNullable<typeof flying>} */ (flying);
    const floor = window.innerHeight - f.h;
    f.vy += GRAVITY * scale * dt;
    f.x += f.vx * dt;
    f.y += f.vy * dt;
    if (f.y > floor) {
      f.y = floor;
      f.vy = -Math.abs(f.vy) * BOUNCE;
    }
    drawCard(ctx, f.card, f.x, f.y, f.w, f.h, compact);
    if (f.x + f.w < 0 || f.x > window.innerWidth) flying = null;
    return true;
  });

  return {
    stop() {
      stopAnimation();
      layer.remove();
    },
  };
}

/**
 * Draw a face-up card to match the DOM cards (see cardHtml in ui.js and
 * .card in styles.css): white with a thin border, rank and suit in the corners.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Card} card
 * @param {number} x @param {number} y @param {number} w @param {number} h
 * @param {boolean} compact whether the small-screen card styles apply
 */
function drawCard(ctx, card, x, y, w, h, compact) {
  const radius = 4;
  ctx.beginPath();
  ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, radius);
  ctx.fillStyle = 'white';
  ctx.fill();
  ctx.strokeStyle = 'black';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Same 100×150 coordinate system as the card's SVG, fitted in its padding box.
  const padX = 5;
  const padY = 2;
  const s = Math.min((w - padX * 2) / 100, (h - padY) / 150);
  const ox = x + (w - 100 * s) / 2;
  const oy = y + padY + (h - padY - 150 * s) / 2;
  const small = (compact ? 48 : 30) * s;
  const large = 64 * s;

  ctx.fillStyle = card.suitColor === 'red' ? 'red' : 'black';
  ctx.textBaseline = 'alphabetic';
  const text = (/** @type {string} */ str, /** @type {number} */ tx, /** @type {number} */ ty, /** @type {number} */ size, /** @type {CanvasTextAlign} */ align) => {
    ctx.font = `700 ${size}px 'Crimson Text', Georgia, serif`;
    ctx.textAlign = align;
    ctx.fillText(str, ox + tx * s, oy + ty * s);
  };
  text(card.cardString, 0, 16, small, 'left');
  text(card.suitString, 100, 16, small, 'right');
  text(card.suitString, 50, 90, large, 'center');
  text(card.suitString, 0, 130, small, 'left');
  text(card.cardString, 100, 130, small, 'right');
}

// ---------------------------------------------------------------------------
// Confetti
// ---------------------------------------------------------------------------

function confettiShower(/** @type {() => number} */ random) {
  const layer = overlayCanvas('celebration-confetti');
  const { ctx } = layer;
  if (!ctx) return { stop: () => layer.remove() };

  const width = () => window.innerWidth;
  const height = () => window.innerHeight;
  const scale = Math.max(width(), 400) / 1000;

  /** @typedef {{ x: number, y: number, vx: number, vy: number, angle: number, spin: number, w: number, h: number, color: string, wobble: number }} Piece */
  /** @type {Piece[]} */
  const pieces = [];
  const piece = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ vx, /** @type {number} */ vy) => {
    pieces.push({
      x, y, vx, vy,
      angle: random() * Math.PI * 2,
      spin: (random() - 0.5) * 0.3,
      w: (6 + random() * 6) * Math.max(scale, 0.6),
      h: (10 + random() * 8) * Math.max(scale, 0.6),
      color: CONFETTI_COLORS[Math.floor(random() * CONFETTI_COLORS.length)],
      wobble: random() * Math.PI * 2,
    });
  };

  // Opening burst from both bottom corners, angled up and inwards.
  for (let i = 0; i < 90; i++) {
    for (const side of [0, 1]) {
      const speed = (14 + random() * 14) * Math.sqrt(scale);
      const angle = (Math.PI / 180) * (60 + random() * 25);
      const dir = side === 0 ? 1 : -1;
      piece(side * width(), height(), Math.cos(angle) * speed * dir, -Math.sin(angle) * speed);
    }
  }

  const started = performance.now();
  const stopAnimation = animate((dt) => {
    // Then a gentle rain from the top for a few seconds.
    if (performance.now() - started < CONFETTI_RAIN_MS) {
      for (let i = 0; i < 2; i++) piece(random() * width(), -20, (random() - 0.5) * 2, 2 + random() * 2);
    }

    ctx.clearRect(0, 0, width(), height());
    for (let i = pieces.length - 1; i >= 0; i--) {
      const p = pieces[i];
      p.vy = Math.min(p.vy + 0.35 * dt, 4 + p.h / 6); // gravity, with drag capping the fall speed
      p.vx *= Math.pow(0.98, dt);
      p.wobble += 0.1 * dt;
      p.x += (p.vx + Math.sin(p.wobble)) * dt;
      p.y += p.vy * dt;
      p.angle += p.spin * dt;
      if (p.y > height() + 40) {
        pieces.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.scale(1, Math.cos(p.wobble)); // flutter
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    return pieces.length > 0;
  });

  return {
    stop() {
      stopAnimation();
      layer.remove();
    },
  };
}
