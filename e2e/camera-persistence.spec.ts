import fs from 'node:fs';
import JSZip from 'jszip';
import { expect, test, type Page } from '@playwright/test';
import { exportProjectZip, handleDialog, openFreshApp, storedRecording, waitForAppReady } from './helpers/app';

async function startOpen(page: Page) {
  await openFreshApp(page);
  await page.locator('.displaySettings summary').click();
  await page.getByRole('switch', { name: 'Start in full screen', exact: true }).uncheck();
  await page.getByRole('button', { name: 'Start sorting', exact: true }).click();
  await expect.poll(async () => (await storedRecording(page))?.cameraTrack?.length || 0).toBeGreaterThan(0);
  // Let the initial camera placement and ResizeObserver run before driving the first scroll.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function observePan(page: Page, duration: number, fail: 'none' | 'database' | 'journal' = 'none') {
  const before = (await storedRecording(page))?.cameraTrack;
  if (!before?.length) throw new Error('Missing initial camera');
  const result = await page.getByTestId('board-root').evaluate(async (el, { duration, fail }) => {
    const board = el as HTMLElement;
    const left = board.scrollLeft;
    const top = board.scrollTop;
    const observed: Array<{ x: number; y: number }> = [];
    const count = {
      sessions: 0, projects: 0, failures: 0, firstWriteMs: Infinity,
      interrupted: [] as number[], written: [] as number[],
    };
    (window as any).cameraWriteCounts = count;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'sessions') {
        if (!count.sessions) count.firstWriteMs = performance.now() - start;
        count.sessions++;
        if (fail === 'journal') count.written.push(args[0].recording.cameraTrack.length);
        if (fail === 'database') { count.failures++; throw new DOMException('Interrupted checkpoint', 'AbortError'); }
      }
      if (this.name === 'projects') count.projects++;
      return put.apply(this, args);
    };
    const setItem = Storage.prototype.setItem;
    if (fail === 'journal') Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('sortboard.pending-camera.')) {
        const { from, frames } = JSON.parse(value);
        count.interrupted.push(from + frames.length);
        throw new DOMException('Storage unavailable', 'QuotaExceededError');
      }
      setItem.call(this, key, value);
    };
    const capture = () => observed.push({ x: board.scrollLeft - left, y: board.scrollTop - top });
    board.addEventListener('scroll', capture);
    const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const start = performance.now();
    let n = 0;
    while (performance.now() - start < duration) {
      board.scrollLeft = left + 4 * ++n;
      board.scrollTop = top + 2 * n;
      await frame();
    }
    await frame(); await frame();
    board.removeEventListener('scroll', capture);
    return observed;
  }, { duration, fail });
  const origin = before.at(-1)!;
  const expected = result.filter((point, i) => !i || point.x !== result[i - 1].x || point.y !== result[i - 1].y)
    .map(point => ({ centerX: Math.round((origin.centerX + point.x / origin.scale) * 100) / 100,
      centerY: Math.round((origin.centerY + point.y / origin.scale) * 100) / 100 }));
  expect(expected.length).toBeGreaterThan(3);
  return { before, expected };
}

const journalCount = (page: Page) => page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('sortboard.pending-camera.')).length);
const cameraTail = (recording: Awaited<ReturnType<typeof storedRecording>>, start: number) =>
  recording?.cameraTrack?.slice(start).map(({ centerX, centerY }) => ({ centerX, centerY }));

test('batches camera checkpoints without dropping samples through finish, export, and reload', async ({ page }, testInfo) => {
  await startOpen(page);
  const { before, expected } = await observePan(page, 1500);
  await expect.poll(() => journalCount(page)).toBe(0);
  const saved = await storedRecording(page);
  expect(cameraTail(saved, before.length)).toEqual(expected);
  const writes = await page.evaluate(() => (window as any).cameraWriteCounts);
  expect(writes.sessions).toBeGreaterThan(0);
  expect(writes.firstWriteMs).toBeLessThan(1400);
  expect(writes.sessions).toBeLessThan(8);
  expect(writes.projects).toBeLessThan(8);
  await handleDialog(page, () => page.getByRole('button', { name: 'Finish sorting', exact: true }).click(), { messageIncludes: 'without moving' });
  await expect(page.getByText('Result', { exact: true })).toBeVisible();
  const zipPath = await exportProjectZip(page, testInfo.outputDir, 'camera.sortboard.zip');
  const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
  const sessions = JSON.parse(await zip.file('sessions.json')!.async('string'));
  expect(sessions[0].recording.cameraTrack).toEqual(saved?.cameraTrack);
  await page.reload();
  await waitForAppReady(page);
  expect((await storedRecording(page))?.cameraTrack).toEqual(saved?.cameraTrack);
});

test('recovers the full pending camera path after checkpoint failure and immediate reload', async ({ page }) => {
  await startOpen(page);
  const { before, expected } = await observePan(page, 250, 'database');
  await expect.poll(() => page.evaluate(() => (window as any).cameraWriteCounts.failures)).toBeGreaterThan(0);
  expect((await storedRecording(page))?.cameraTrack).toEqual(before);
  await expect.poll(() => journalCount(page)).toBe(1);
  // The journal must survive even when the pagehide checkpoint also fails.
  await page.reload();
  await waitForAppReady(page);
  expect(cameraTail(await storedRecording(page), before.length)).toEqual(expected);
  await expect.poll(() => journalCount(page)).toBe(0);
});

test('keeps eager recording saves when recovery storage is unavailable', async ({ page }) => {
  await startOpen(page);
  const { before, expected } = await observePan(page, 250, 'journal');
  await expect.poll(async () => cameraTail(await storedRecording(page), before.length)).toEqual(expected);
  // React can commit multiple scroll events together. Every failed checkpoint
  // must still have its own IndexedDB write at that exact point in the track.
  const { written, interrupted } = await page.evaluate(() => (window as any).cameraWriteCounts);
  expect(interrupted.length).toBeGreaterThan(3);
  expect(interrupted.at(-1)).toBe(before.length + expected.length);
  expect(written).toEqual(interrupted);
  expect(await journalCount(page)).toBe(0);
});

test('does not resurrect a discarded recording from a pending camera checkpoint', async ({ page }) => {
  await startOpen(page);
  await observePan(page, 200);
  await handleDialog(page, () => page.getByRole('button', { name: 'Discard this sort' }).click(), {
    messageIncludes: 'You will lose your progress and cannot replay it.',
  });
  await waitForAppReady(page);
  expect(await journalCount(page)).toBe(0);
  // Let the checkpoint deadline pass before checking that deletion stays final.
  await page.waitForTimeout(1100);
  expect(await storedRecording(page)).toBeUndefined();
  await page.reload();
  await waitForAppReady(page);
  await expect(page.getByRole('button', { name: 'Recordings (0)' })).toBeVisible();
});

test('keeps the intervening scroll when pointer release is processed in the same turn', async ({page}) => {
  await startOpen(page);
  const initial = (await storedRecording(page))!.cameraTrack!.at(-1)!;
  await page.getByTestId('board-root').evaluate(board => {
    // Force immediate writes so the first render after release is persisted.
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith('sortboard.pending-camera.')) throw new DOMException('Unavailable', 'QuotaExceededError');
      return save.call(this, key, value);
    };
    // These synthetic pointer events have no native capture target.
    Object.defineProperty(board, 'setPointerCapture', { value: () => {}, configurable: true });
    const fire = (type: string, clientX: number) => board.dispatchEvent(new PointerEvent(type, {
      bubbles: true, button: 1, buttons: type === 'pointerup' ? 0 : 4, pointerId: 77, pointerType: 'mouse', clientX, clientY: 300,
    }));
    fire('pointerdown', 700);
    fire('pointermove', 650);
    board.dispatchEvent(new Event('scroll'));
    fire('pointerup', 600);
    Reflect.deleteProperty(board, 'setPointerCapture');
  });
  const expected = [initial.centerX + 50, initial.centerX + 100];
  const savedCenters = async () => (await storedRecording(page))?.cameraTrack?.slice(-2).map(frame => frame.centerX);
  await expect.poll(savedCenters).toEqual(expected);
  await handleDialog(page, () => page.getByRole('button', { name: 'Finish sorting' }).click(), { messageIncludes: 'without moving' });
  await expect(page.getByRole('button', { name: 'Play recording' })).toBeVisible();
  expect(await savedCenters()).toEqual(expected);
});
