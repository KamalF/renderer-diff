// @vitest-environment jsdom
import {afterEach, describe, expect, test, vi} from 'vitest';
import {loadChosen, paneWidth, saveChosen} from '../src/width';

describe('paneWidth', () => {
  test('takes the free width, from 30% to 50% of the window', () => {
    expect(paneWidth(1600, 600, undefined)).toBe(600);
    expect(paneWidth(1600, 100, undefined)).toBe(480);
    expect(paneWidth(1600, 1200, undefined)).toBe(800);
  });

  test('takes 50% of the window if the diff does not tell its width', () => {
    expect(paneWidth(1600, undefined, undefined)).toBe(800);
  });

  test('takes the chosen width, from 15% to 85% of the window', () => {
    expect(paneWidth(1600, 100, 0.6)).toBe(960);
    expect(paneWidth(1600, 100, 0.05)).toBe(240);
    expect(paneWidth(1600, 100, 0.99)).toBe(1360);
  });
});

describe('loadChosen and saveChosen', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  test('keep the chosen fraction', () => {
    expect(loadChosen()).toBeUndefined();
    saveChosen(0.6);
    expect(loadChosen()).toBe(0.6);
    saveChosen(undefined);
    expect(loadChosen()).toBeUndefined();
  });

  test('ignore a value that is not a fraction', () => {
    for (const text of ['', 'wide', '0', '-1', 'Infinity']) {
      localStorage.setItem('renderer-diff.width', text);
      expect(loadChosen()).toBeUndefined();
    }
    localStorage.setItem('renderer-diff.width', '2');
    expect(loadChosen()).toBe(0.85);
  });

  test('work without storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(() => saveChosen(0.6)).not.toThrow();
    expect(loadChosen()).toBeUndefined();
  });
});
