import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  cardPoint,
  configureQSort,
  createTextCardProject,
  dragLocatorBy,
  dragMouseFromTo,
  expectCardNear,
  pointDistance,
  seekReplay,
  settledCardPoint,
  storedRecording,
  waitForAppReady,
  waitForStableBox,
} from './helpers/app';

type Point = { x: number; y: number };

async function createSingleCardProject(page: Page) {
  const [id] = await createTextCardProject(page, 1);
  return page.getByTestId(id);
}

async function recordedDragMidpointFraction(page: Page) {
  let result: { midpoint: number; duration: number } | null = null;
  await expect
    .poll(async () => {
      const recording = await storedRecording(page);
      const segments = recording?.segments ?? [];
      const drag = segments.find(segment => segment.type === 'drag');
      if (!drag) return false;
      const duration = Math.max(recording?.elapsedMs ?? 1, ...segments.map(s => s.t1 + (s.settleMs || 0)));
      result = { midpoint: (drag.t0 + drag.t1) / 2, duration };
      return true;
    }, { message: 'wait for the physical drag recording to persist' })
    .toBe(true);

  const timeline = page.getByTestId('replay-timeline');
  await expect(timeline).toHaveAttribute('aria-valuemax', String(result!.duration));
  return result!.midpoint / result!.duration;
}

async function completeOpenSession(page: Page, delta: Point) {
  const card = await createSingleCardProject(page);
  await page.getByRole('button', { name: 'Start sorting' }).click();
  await expect(page.getByRole('button', { name: 'Finish sorting' })).toBeVisible();

  const start = await settledCardPoint(card);
  // Use a continuous gesture that spans multiple recording samples.
  const rect = (await card.boundingBox())!;
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + delta.x, y + delta.y, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByText('Recording · 1 action')).toBeVisible();
  const final = await settledCardPoint(card);
  expect(pointDistance(start, final)).toBeGreaterThan(100);

  await page.getByRole('button', { name: 'Finish sorting' }).click();
  await expect(page.getByRole('button', { name: 'New sorting session' })).toBeVisible();
  await expect(page.getByTestId('replay-sessions').getByRole('button')).toHaveCount(1);

  return { card, start, final };
}

async function dragCardTo(page: Page, card: Locator, target: Locator) {
  await expect(card).toBeVisible();
  await expect(target).toBeVisible();
  const cardBox = await card.boundingBox();
  const targetBox = await target.boundingBox();
  if (!cardBox || !targetBox) {
    throw new Error('Could not resolve card and target bounds');
  }

  await dragMouseFromTo(
    page,
    { x: cardBox.x + cardBox.width / 2, y: cardBox.y + cardBox.height / 2 },
    { x: targetBox.x + targetBox.width / 2, y: targetBox.y + targetBox.height / 2 }
  );
}

test.describe('replay state isolation', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Replay persistence regressions run in Chromium.');

  test('@smoke keeps the prepared Open board after reloading from an intermediate replay pose', async ({ page }) => {
    const { card, start, final } = await completeOpenSession(page, { x: 260, y: 140 });
    const dragMidpointFraction = await recordedDragMidpointFraction(page);

    await page.getByRole('button', { name: 'Play recording' }).click();
    await seekReplay(page, dragMidpointFraction);
    const intermediate = await settledCardPoint(card);
    expect(pointDistance(intermediate, start)).toBeGreaterThan(30);
    expect(pointDistance(intermediate, final)).toBeGreaterThan(30);

    await page.reload();
    await waitForAppReady(page);
    await expectCardNear(card, start);
    await page.getByRole('button', { name: 'Recordings (1)' }).click();
    await expectCardNear(card, final);
  });

  test('Stop resets replay time and the Open board to the selected session start', async ({ page }) => {
    const { card, start, final } = await completeOpenSession(page, { x: 240, y: 120 });

    await page.getByRole('button', { name: 'Play recording' }).click();
    await seekReplay(page, await recordedDragMidpointFraction(page));
    await expect
      .poll(async () => pointDistance(await cardPoint(card), final))
      .toBeGreaterThan(20);
    await expect(page.locator('.replayTimeLabel')).not.toHaveText('00:00.000');

    await page.getByRole('button', { name: 'Play recording' }).click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await page.getByRole('button', { name: 'Go to start' }).click();
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    );
    await expect(page.locator('.replayTimeLabel')).toHaveText('00:00.000');
    await expectCardNear(card, start);
  });

  test('starts a fresh Open session and shows each selected recording at its result', async ({ page }) => {
    const card = await createSingleCardProject(page);
    await page.getByRole('button', { name: 'Start sorting' }).click();
    const firstSessionStart = await settledCardPoint(card);

    await dragLocatorBy(page, card, { x: 220, y: 80 });
    await expect(page.getByText('Recording · 1 action')).toBeVisible();
    const firstSessionFinal = await settledCardPoint(card);
    await page.getByRole('button', { name: 'Finish sorting' }).click();

    const sessionButtons = page.getByTestId('replay-sessions').getByRole('button');
    await expect(sessionButtons).toHaveCount(1);
    await page.getByRole('button', { name: 'New sorting session' }).click();
    await expect(page.getByRole('button', { name: 'Finish sorting' })).toBeVisible();
    await expectCardNear(card, firstSessionStart);

    await dragLocatorBy(page, card, { x: 140, y: 120 });
    await expect(page.getByText('Recording · 1 action')).toBeVisible();
    const secondSessionFinal = await settledCardPoint(card);
    expect(pointDistance(firstSessionStart, secondSessionFinal)).toBeGreaterThan(100);
    await page.getByRole('button', { name: 'Finish sorting' }).click();
    await expect(sessionButtons).toHaveCount(2);

    const olderSession = sessionButtons.last();
    await page.getByRole('button', { name: 'Play recording' }).click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await olderSession.click();
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    );
    await expect(olderSession).toHaveClass(/isActive/);
    await expectCardNear(card, firstSessionFinal);
  });

  test('Q-Sort records and replays Pre-Sort first even when setup was showing Q-Sort', async ({ page }) => {
    const card = await createSingleCardProject(page);
    await page.getByRole('button', { name: 'Q-Sort', exact: true }).click();
    await configureQSort(page);

    const stageControl = page.locator('.columns').filter({
      has: page.locator('.columns__label', { hasText: 'Preview' }),
    });
    await stageControl.getByRole('button', { name: 'Q-Sort', exact: true }).click();
    await expect(stageControl.getByRole('button', { name: 'Q-Sort', exact: true })).toHaveClass(/isActive/);
    await expect(page.locator('[data-testid^="surface-qsort-"]')).toHaveCount(1);

    await page.getByRole('button', { name: 'Start sorting' }).click();
    await expect(page.getByRole('button', { name: 'Continue to Q-Sort' })).toBeVisible();

    const source = page.locator('[data-testid^="surface-work-area-"]');
    const preSortTargets = page.locator('[data-testid^="surface-sink-"]');
    await expect(source.locator('.boardSurface__count')).toHaveText('1');
    await expect(preSortTargets).toHaveCount(2);

    await dragCardTo(page, card, preSortTargets.first());
    await expect(source.locator('.boardSurface__count')).toHaveText('0');
    await expect(preSortTargets.first().locator('.boardSurface__count')).toHaveText('1');

    const nextStage = page.getByRole('button', { name: 'Continue to Q-Sort' });
    await expect(nextStage).toBeEnabled();
    await nextStage.click();

    const buckets = page.locator('[data-testid^="qsort-bucket-"]');
    let availableBucket: Locator | null = null;
    for (let index = 0; index < (await buckets.count()); index += 1) {
      const bucket = buckets.nth(index);
      const capacity = (await bucket.locator('.widgetBucket__meta').textContent())?.trim();
      if (capacity === '0 / 1') {
        availableBucket = bucket;
        break;
      }
    }
    if (!availableBucket) {
      throw new Error('Expected a Q-Sort bucket with one available slot');
    }

    const liveLaneCard = page.getByTestId((await card.getAttribute('data-testid'))!);
    const availableSlot = availableBucket.locator('.widgetBucket__slot:not(.is-occupied)').first();
    await expect(availableSlot).toBeVisible();
    await waitForStableBox(liveLaneCard, 'Q-Sort lane card', 10_000);
    await waitForStableBox(availableSlot, 'Q-Sort bucket slot', 10_000);
    await dragCardTo(page, liveLaneCard, availableSlot);
    await expect(availableBucket.locator('.widgetBucket__meta')).toHaveText('1 / 1');
    const endSorting = page.getByRole('button', { name: 'Finish round' });
    await expect(endSorting).toBeEnabled();
    await endSorting.click();
    await page.getByRole('button', { name: /^Replay round 1(?: ·|$)/ }).click();

    const session = page.getByTestId('replay-sessions').getByRole('button').first();
    await session.click();
    await expect(session).toHaveClass(/isActive/);
    await expect(page.locator('[data-testid^="surface-qsort-"]')).toHaveCount(1);
    await page.getByRole('button', { name: 'Go to start' }).click();
    await expect(page.locator('[data-testid^="surface-qsort-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="surface-sink-"]')).toHaveCount(2);
    await expect(page.locator('[data-testid^="surface-work-area-"] .boardSurface__count')).toHaveText('1');

    await page.getByRole('button', { name: 'Play recording' }).click();
    const pause = page.getByRole('button', { name: 'Pause' });
    await expect(pause).toBeVisible();
    await pause.click();
    await expect(page.locator('[data-testid^="surface-qsort-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="surface-sink-"]')).toHaveCount(2);
  });
});
