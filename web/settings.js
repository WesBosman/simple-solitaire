/**
 * The player's settings, kept in the browser's localStorage, and the
 * Settings panel that changes them. The same choices as the LampLight
 * iPhone app: Draw 1 or 3, which side the draw pile is on, the table colour
 * and the card back.
 */

/**
 * @typedef Settings
 * @property {1 | 3} drawCount
 * @property {'left' | 'right'} drawPile   Side of the top row the stock is on
 * @property {'felt' | 'midnight'} theme
 * @property {'classic' | 'lattice' | 'dots' | 'rays' | 'monogram'} cardBack
 */

const STORAGE_KEY = 'settings';

/** Each setting's choices, the first being the default. */
export const CHOICES = Object.freeze({
  drawCount: /** @type {const} */ ([1, 3]),
  drawPile: /** @type {const} */ (['left', 'right']),
  theme: /** @type {const} */ (['felt', 'midnight']),
  cardBack: /** @type {const} */ (['classic', 'lattice', 'dots', 'rays', 'monogram']),
});

/** @returns {Settings} */
export function defaultSettings() {
  return { drawCount: 1, drawPile: 'left', theme: 'felt', cardBack: 'classic' };
}

/**
 * The saved settings. Anything missing, unknown or unreadable falls back to
 * its default, so an old or damaged save never breaks the game.
 * @param {Storage | undefined} storage
 * @returns {Settings}
 */
export function loadSettings(storage = globalThis.localStorage) {
  const settings = defaultSettings();
  let saved = {};
  try {
    saved = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '{}') ?? {};
  } catch {
    // Unreadable: use the defaults.
  }
  for (const key of /** @type {(keyof Settings)[]} */ (Object.keys(CHOICES))) {
    const value = /** @type {any} */ (saved)[key];
    if (/** @type {readonly unknown[]} */ (CHOICES[key]).includes(value)) {
      /** @type {any} */ (settings)[key] = value;
    }
  }
  return settings;
}

/**
 * @param {Settings} settings
 * @param {Storage | undefined} storage
 */
export function saveSettings(settings, storage = globalThis.localStorage) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Private browsing or storage full: the choice lasts until the page closes.
  }
}

/**
 * Show the table colour, card back and draw pile side on the page. Draw 1/3
 * is part of each game, so it's not applied here.
 * @param {Settings} settings
 * @param {HTMLElement} root
 */
export function applySettings(settings, root = document.body) {
  root.dataset.theme = settings.theme;
  root.dataset.cardBack = settings.cardBack;
  root.dataset.drawPile = settings.drawPile;
}

/**
 * Wire up the Settings panel in index.html.
 * @param {{
 *   settings: Settings,
 *   onChange: (settings: Settings, changed: keyof Settings) => void,
 *   drawNote: () => string,
 * }} options
 *   `onChange` runs after a choice is saved and applied.
 *   `drawNote` is the line under the Draw choice, for the current game.
 */
export function createSettingsPanel({ settings, onChange, drawNote }) {
  const panel = /** @type {HTMLElement} */ (document.getElementById('settings'));
  const note = /** @type {HTMLElement} */ (document.getElementById('draw-note'));
  const buttons = /** @type {HTMLButtonElement[]} */ (Array.from(panel.querySelectorAll('button[data-setting]')));

  function show() {
    for (const button of buttons) {
      const key = /** @type {keyof Settings} */ (button.dataset.setting);
      const selected = String(settings[key]) === button.dataset.value;
      button.setAttribute('aria-pressed', String(selected));
    }
    note.textContent = drawNote();
  }

  for (const button of buttons) {
    button.addEventListener('click', () => {
      const key = /** @type {keyof Settings} */ (button.dataset.setting);
      const raw = /** @type {string} */ (button.dataset.value);
      const value = key === 'drawCount' ? Number(raw) : raw;
      if (settings[key] === value) return;
      /** @type {any} */ (settings)[key] = value;
      saveSettings(settings);
      applySettings(settings);
      onChange(settings, key);
      show();
    });
  }

  const close = () => (panel.hidden = true);
  /** @type {HTMLElement} */ (document.getElementById('settings-done')).addEventListener('click', close);

  return {
    open() {
      show();
      panel.hidden = false;
      /** @type {HTMLElement | null} */ (panel.querySelector('[aria-pressed="true"]'))?.focus?.();
    },
    close,
    get isOpen() {
      return !panel.hidden;
    },
  };
}
