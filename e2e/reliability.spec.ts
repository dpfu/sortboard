import { test, expect, type Page } from '@playwright/test';
import JSZip from 'jszip';
import fs from 'node:fs/promises';
import { buildReplayIndex, poseAt } from '../src/replayIndex';
import { handleDialog, cardPoint, cards, expectCardNear, openFreshApp, storedRecording } from './helpers/app';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function readRecording(page: Page) {
  const recording = await storedRecording(page);
  if (!recording) throw new Error('Expected a stored recording');
  return recording;
}

async function start(page: Page) {
  await openFreshApp(page);
  await button(page, 'Start sorting').click();
  await expect(page.getByTestId('recording-status')).toContainText('0 actions');
  await expect.poll(() => storedRecording(page)).toBeDefined();
}

test('storage failure during startup offers recovery even on a study link', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('fail-once')) return;
    sessionStorage.setItem('fail-once', 'yes');
    IDBFactory.prototype.open = () => { throw new DOMException('Storage unavailable', 'InvalidStateError'); };
  });
  await page.goto('/?study=climate-images');
  await expect(page.getByRole('alert')).toContainText(/storage/i);
  await button(page, 'Try again').click();
  await expect(button(page, 'Import project')).toBeVisible();
});

for (const reload of [true, false]) {
  test('failed checkpoints are visible and recover all five actions on ' + (reload ? 'reload' : 'retry'), async ({ page }) => {
    await start(page);
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      (window as any).restore = () => { IDBObjectStore.prototype.put = put; };
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        if (this.name === 'sessions') throw new DOMException('Test full disk', 'QuotaExceededError');
        return put.apply(this, args);
      };
    });
    await cards(page).last().focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('recording-status')).toContainText('5 actions');
    await expect(page.getByRole('alert')).toContainText('Could not save');
    expect((await readRecording(page)).segments).toHaveLength(0);
    if (reload) {
      await page.reload();
      await expect(button(page, 'Start sorting')).toBeVisible();
      await expect(page.getByTestId('project-status')).toContainText('Recovered');
    } else {
      await page.evaluate(() => (window as any).restore());
      await button(page, 'Retry save').click();
      await expect(page.getByRole('alert')).toHaveCount(0);
    }
    await expect.poll(async () => (await readRecording(page)).segments.length).toBe(5);
    await page.reload();
    await expect(button(page, 'Start sorting')).toBeVisible();
    const restored = await readRecording(page);
    expect(restored.segments).toHaveLength(5);
    await button(page, 'Resume sorting').click();
    await expect(page.getByTestId('recording-status')).toContainText('5 actions');
    await cards(page).last().focus();
    await page.keyboard.press('ArrowDown');
    await button(page, 'Finish sorting').click();
    await expect(page.getByText('Result', { exact: true })).toBeVisible();
    const finished = await readRecording(page);
    expect(finished.sessionId).toBe(restored.sessionId);
    expect(finished.segments.slice(0, 5)).toEqual(restored.segments);
    expect(finished.segments).toHaveLength(6);
    expect(finished.completedAt).toBeTruthy();
  });
}

test('holds the visible and recorded position during a long pause inside a drag', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Start with a blank/ }).click();
  await button(page, 'Text card').click();
  await button(page, 'Start sorting').click();
  await expect(page.getByTestId('recording-status')).toBeVisible();
  const card = cards(page).first();
  const center = async () => {
    const r = (await card.boundingBox())!;
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  };
  await page.waitForTimeout(300);
  const from = await center();
  const dx = from.x > 600 ? -1 : 1;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx * 120, from.y, { steps: 10 });
  await page.waitForTimeout(350);
  const held = await cardPoint(card);
  const during = await center();
  await page.waitForTimeout(1500);
  const later = await center();
  expect(Math.abs(later.x - during.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(later.y - during.y)).toBeLessThanOrEqual(1);
  await page.waitForTimeout(300);
  await page.mouse.move(from.x + dx * 400, from.y);
  await page.waitForTimeout(150);
  await page.mouse.up();
  await button(page, 'Finish sorting').click();
  await expect(page.getByText('Result', { exact: true })).toBeVisible();
  const rec = await readRecording(page);
  const index = buildReplayIndex(rec);
  const seg = rec.segments[0];
  if (seg.type !== 'drag') throw new Error('Missing held drag');
  const at = (offset: number) => poseAt(index, seg.t0 + offset).get(seg.cardId)!;
  expect(at(1950)).toEqual(at(450));
  expect(Math.abs(at(450).x - seg.from.x)).toBeGreaterThan(60);
  expect(Math.abs(seg.final.x - at(1950).x)).toBeGreaterThan(150);
  const slider = page.getByTestId('replay-timeline');
  const seek = async (ms: number) => {
    const r = (await slider.boundingBox())!;
    await page.mouse.click(r.x + r.width * ms / index.durationMs, r.y + r.height / 2);
    await expect.poll(async () => Math.abs(Number(await slider.getAttribute('aria-valuenow')) - ms))
      .toBeLessThanOrEqual(Math.ceil(index.durationMs / r.width) + 1);
    await expectCardNear(card, held);
    return center();
  };
  expect(await seek(seg.t0 + 450)).toEqual(await seek(seg.t0 + 1950));
});

test('preview events survive export and import without counting as card moves', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Start with a demo project/ }).click();
  await button(page, 'Open demo with 15 images').click();
  await expect(cards(page)).toHaveCount(15);
  await button(page, 'Open sort').click();
  await button(page, 'Start sorting').click();
  await expect(page.getByTestId('recording-status')).toBeVisible();
  await cards(page).first().dblclick();
  await expect(page.getByRole('dialog')).toBeVisible();
  await button(page, 'Close').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await handleDialog(page, () => button(page, 'Finish sorting').click(), { messageIncludes: 'without moving' });
  await expect(page.getByText('Result', { exact: true })).toBeVisible();
  const rec = await readRecording(page);
  expect(rec.segments).toHaveLength(0);
  const [opened, closed] = rec.events ?? [];
  expect(rec.events?.map(e => e.type)).toEqual(['preview-open', 'preview-close']);
  if (opened?.type !== 'preview-open' || closed?.type !== 'preview-close') throw new Error('Missing preview');
  expect(opened.cardId).toBe(closed.cardId);
  expect(closed.tMs).toBeGreaterThanOrEqual(opened.tMs);
  await expect(button(page, 'Play recording')).toBeEnabled();
  const download = page.waitForEvent('download');
  await button(page, 'Export project').click();
  const file = await (await download).path();
  const zip = await JSZip.loadAsync(await fs.readFile(file));
  expect(JSON.parse(await zip.file('sessions.json')!.async('string'))[0].recording.events).toEqual(rec.events);
  await page.getByTestId('project-import-input').setInputFiles(file);
  await expect(button(page, 'Start sorting')).toBeVisible();
  await button(page, 'Recordings (1)').click();
  await button(page, 'View').click();
  await page.getByRole('button', { name: /Preview opened/ }).click();
  await expect(page.getByTestId('replay-timeline')).toHaveAttribute('aria-valuenow', String(opened.tMs));
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Closed sort resumes assigned categories after a reload', async ({ page }) => {
  await openFreshApp(page);
  await button(page, 'Closed sort').click();
  await button(page, 'Start sorting').click();
  await expect(page.getByTestId('recording-status')).toBeVisible();
  await cards(page).first().focus();
  for (const key of ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft']) {
    await page.keyboard.press(key);
    if ((await page.getByTestId('recording-status').textContent())?.includes('1 action')) break;
  }
  await expect.poll(async () => (await readRecording(page))?.segments.length).toBe(1);
  const rec = await readRecording(page);
  await page.reload();
  await button(page, 'Resume sorting').click();
  await expect(page.getByTestId('recording-status')).toContainText('1 action');
  await expect(page.locator('[data-testid^="surface-sink-"] .boardSurface__count').filter({ hasText: /^1$/ })).toHaveCount(1);
  expect((await readRecording(page)).sessionId).toBe(rec.sessionId);
});

test('keeps the recovery copy until the database accepts a retry', async ({ page }) => {
  await start(page);
  await page.context().addInitScript(() => {
    if (!sessionStorage.getItem('failWrites')) return;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      if (this.name === 'sessions') throw new DOMException('No space', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await page.evaluate(() => sessionStorage.setItem('failWrites', 'yes'));
  await page.reload();
  await button(page, 'Resume sorting').click();
  await expect(page.getByTestId('recording-status')).toContainText('0 actions');
  await expect(page.getByRole('alert')).toContainText('Could not save');
  await cards(page).last().focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('recording-status')).toContainText('1 action');
  await expect(page.getByRole('alert')).toContainText('Could not save');
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Could not load');
  await expect(button(page, 'Start sorting')).toHaveCount(0);
  await page.evaluate(() => sessionStorage.removeItem('failWrites'));
  await button(page, 'Try again').click();
  await button(page, 'Resume sorting').click();
  await expect(page.getByTestId('recording-status')).toContainText('1 action');
  expect((await readRecording(page)).segments).toHaveLength(1);
});
