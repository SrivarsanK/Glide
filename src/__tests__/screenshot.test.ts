import { expect, test } from 'vitest';
import * as vm from 'node:vm';
import { fitScreenshot, SCREENSHOT_LONG_SIDE } from '../../packages/core/src/screenshot.js';

test('the long side of a capture stops at 1568 px', () => {
  expect(SCREENSHOT_LONG_SIDE).toBe(1568);
  expect(fitScreenshot(3000, 1500)).toEqual({ width: 1568, height: 784 });
  expect(fitScreenshot(1000, 3000)).toEqual({ width: 523, height: 1568 });
  expect(fitScreenshot(800, 600)).toEqual({ width: 800, height: 600 });
  expect(fitScreenshot(2000, 1000, 2)).toEqual({ width: 1568, height: 784 });
  expect(fitScreenshot(100, 40, 0)).toEqual({ width: 100, height: 40 });
});

test('a scale or size that is not a finite number never reaches the canvas as NaN', () => {
  // JSON.parse reads 1e309 as Infinity, so an agent can send it.
  expect(fitScreenshot(800, 600, JSON.parse('1e309'))).toEqual({ width: 800, height: 600 });
  expect(fitScreenshot(NaN, 600)).toEqual({ width: 1, height: 600 });
});

test('the helpers the editor pastes in run without the rest of the module', () => {
  const run = vm.runInNewContext(`${fitScreenshot.toString()}; fitScreenshot(3000, 1500)`);
  expect(run).toEqual({ width: 1568, height: 784 });
});

test('a user export keeps its full size; only an agent capture is capped', () => {
  expect(fitScreenshot(2000, 1000, 2, false)).toEqual({ width: 4000, height: 2000 });
});
