import { expect, test } from 'vitest';
import { fitScreenshot, SCREENSHOT_LONG_SIDE } from '../../packages/core/src/screenshot.js';

test('the long side of a capture stops at 1568 px', () => {
  expect(SCREENSHOT_LONG_SIDE).toBe(1568);
  expect(fitScreenshot(3000, 1500)).toEqual({ width: 1568, height: 784 });
  expect(fitScreenshot(1000, 3000)).toEqual({ width: 523, height: 1568 });
  expect(fitScreenshot(800, 600)).toEqual({ width: 800, height: 600 });
  expect(fitScreenshot(2000, 1000, 2)).toEqual({ width: 1568, height: 784 });
  expect(fitScreenshot(100, 40, 0)).toEqual({ width: 100, height: 40 });
});
