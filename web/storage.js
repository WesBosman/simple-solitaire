/**
 * Reading and writing JSON in localStorage without ever throwing: private
 * browsing, a full quota or a damaged value just mean nothing is saved.
 */

/**
 * @param {string} key
 * @param {Storage | undefined} storage
 * @returns {unknown} the parsed value, or undefined
 */
export function readJSON(key, storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(key);
    return raw == null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * @param {string} key
 * @param {unknown} value  undefined removes the key
 * @param {Storage | undefined} storage
 */
export function writeJSON(key, value, storage = globalThis.localStorage) {
  try {
    if (value === undefined) storage?.removeItem(key);
    else storage?.setItem(key, JSON.stringify(value));
  } catch {
    // Not saved; the game carries on.
  }
}
