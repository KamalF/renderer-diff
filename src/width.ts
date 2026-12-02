// The width of the pane. Fractions are of the window width.

// Without a width that the reviewer chose, the pane takes the width that the
// diff leaves free, within these limits.
const AUTO_MIN = 0.3;
const AUTO_MAX = 0.5;
// A dragged width leaves room for the diff, and for the text of the pane.
const CHOSEN_MIN = 0.15;
const CHOSEN_MAX = 0.85;

const STORAGE_KEY = 'renderer-diff.width';

export function clampChosen(fraction: number): number {
  return Math.min(CHOSEN_MAX, Math.max(CHOSEN_MIN, fraction));
}

/**
 * The pane width in pixels. `free` is the width that the diff leaves free,
 * if the diff tells it. `chosen` is the fraction that the reviewer chose.
 */
export function paneWidth(
  viewport: number,
  free: number | undefined,
  chosen: number | undefined
): number {
  if (chosen !== undefined) return Math.floor(viewport * clampChosen(chosen));
  const width = Math.min(
    viewport * AUTO_MAX,
    Math.max(viewport * AUTO_MIN, free ?? viewport * AUTO_MAX)
  );
  return Math.floor(width);
}

// The browser can block the storage (a private window, a site setting): the
// pane then keeps the chosen width until the page reloads.

/** The fraction that the reviewer chose in this browser, if any. */
export function loadChosen(): number | undefined {
  try {
    const text = window.localStorage.getItem(STORAGE_KEY);
    const fraction = Number(text);
    if (text === null || !Number.isFinite(fraction) || fraction <= 0) {
      return undefined;
    }
    return clampChosen(fraction);
  } catch {
    return undefined;
  }
}

/** Saves the chosen fraction. Undefined goes back to the automatic width. */
export function saveChosen(fraction: number | undefined) {
  try {
    if (fraction === undefined) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, String(fraction));
  } catch {
    // See above.
  }
}
