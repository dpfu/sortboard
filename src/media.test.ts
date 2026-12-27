import { afterEach, expect, it, vi } from 'vitest';
import { readImageAspectRatioFromBlob, readVideoMetadataFromBlob, unreadableMedia } from './media';

afterEach(() => {
  vi.restoreAllMocks();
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

it.each(['error', 'timeout', 'audio only', 'frame'])('requires a decoded video frame even with valid metadata (%s)', async outcome => {
  vi.useFakeTimers();
  const video = {
    videoWidth: outcome === 'audio only' ? 0 : 320, videoHeight: 180, duration: 1,
    pause: vi.fn(), removeAttribute: vi.fn(), load: vi.fn(),
    onloadedmetadata: null as (() => void) | null,
    onloadeddata: null as (() => void) | null,
    onerror: null as (() => void) | null,
  };
  vi.stubGlobal('document', { createElement: (tag: string) => tag === 'video' ? video : { getContext: () => null } });
  vi.stubGlobal('window', globalThis);
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const pending = readVideoMetadataFromBlob(new Blob(['video']));
  video.onloadedmetadata?.();
  if (outcome === 'error') video.onerror?.();
  if (outcome === 'frame' || outcome === 'audio only') video.onloadeddata?.();
  await vi.advanceTimersByTimeAsync(5000);
  expect((await pending).aspectRatio).toBe(outcome === 'frame' ? 16 / 9 : undefined);
  expect(revoke).toHaveBeenCalledTimes(1);
});

it('requires original media even when saved dimensions or a poster are available', async () => {
  const card = { x: 0, y: 0, z: 1, createdAt: 1, meta: { name: 'Image', notes: '', tags: [], aspectRatio: 1 } };
  expect(await unreadableMedia([
    { ...card, id: '1', kind: 'text' },
    { ...card, id: '2', kind: 'image' },
    { ...card, id: '3', kind: 'video', posterSrc: 'blob:poster', meta: { ...card.meta, originalFileName: 'clip.mp4' } },
  ])).toEqual(['Image', 'clip.mp4']);
});
