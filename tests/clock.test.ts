import { describe, expect, test } from 'bun:test';
import { createGameClock, formatElapsed } from '../core/clock.js';

function fakeTime(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('createGameClock', () => {
  test('counts time only while running', () => {
    const time = fakeTime();
    const clock = createGameClock({ now: time.now });
    time.advance(5000);
    expect(clock.elapsedMs).toBe(0); // not started yet

    clock.start();
    time.advance(3000);
    expect(clock.elapsedMs).toBe(3000);

    clock.pause();
    time.advance(60_000);
    expect(clock.elapsedMs).toBe(3000);

    clock.start();
    time.advance(2000);
    expect(clock.elapsedMs).toBe(5000);
  });

  test('start and pause are idempotent', () => {
    const time = fakeTime();
    const clock = createGameClock({ now: time.now });
    clock.start();
    time.advance(1000);
    clock.start(); // must not reset the running period
    time.advance(1000);
    clock.pause();
    clock.pause();
    expect(clock.elapsedMs).toBe(2000);
  });

  test('cannot be restarted once stopped', () => {
    const time = fakeTime();
    const clock = createGameClock({ now: time.now });
    clock.start();
    time.advance(1500);
    clock.stop();
    clock.start();
    time.advance(10_000);
    expect(clock.elapsedMs).toBe(1500);
    expect(clock.isRunning).toBe(false);
  });
});

describe('formatElapsed', () => {
  test.each([
    [0, '0:00'],
    [999, '0:00'],
    [1000, '0:01'],
    [59_999, '0:59'],
    [60_000, '1:00'],
    [10 * 60_000 + 5000, '10:05'],
    [3600_000, '1:00:00'],
    [3600_000 + 61_000, '1:01:01'],
    [-5, '0:00'],
  ])('%p ms -> %p', (ms, text) => {
    expect(formatElapsed(ms)).toBe(text);
  });
});
