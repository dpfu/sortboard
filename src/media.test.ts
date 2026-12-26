import { afterEach, expect, it, vi } from 'vitest';
import { readImageAspectRatioFromBlob } from './media';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('cancels the metadata timer and closes images decoded before or after timeout', async () => {
  vi.useFakeTimers();
  const close = vi.fn();
  const image = { width: 400, height: 200, close };
  vi.stubGlobal('createImageBitmap', () => Promise.resolve(image));
  expect(await readImageAspectRatioFromBlob(new Blob())).toBe(2);
  expect(vi.getTimerCount()).toBe(0);
  expect(close).toHaveBeenCalledTimes(1);

  vi.stubGlobal('createImageBitmap', () => new Promise(resolve => setTimeout(() => resolve(image), 3000)));
  const slow = readImageAspectRatioFromBlob(new Blob());
  await vi.advanceTimersByTimeAsync(2000);
  expect(await slow).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1000);
  expect(close).toHaveBeenCalledTimes(2);
});
