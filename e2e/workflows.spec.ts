import type { PersistedBoardV1 } from '../src/persist';
import { test, expect, type Page } from '@playwright/test';
import {
  activeBoard,
  activeProjectId,
  cards,
  configureQSort,
  createTextCardProject,
  dragMouseFromTo,
  handleDialog,
  openFreshApp,
  seekReplay,
  testIdOf,
  waitForAppReady,
  waitForStableBox,
} from './helpers/app';

async function dragCardTo(page: Page, cardTestId: string, targetTestId: string) {
  const card = page.getByTestId(cardTestId);
  const target = page.getByTestId(targetTestId);
  await expect(card).toBeVisible();
  await expect(target).toBeVisible();

  await waitForStableBox(card, cardTestId);

  // Q-Sort slots reflow after assignments; resolve fresh viewport bounds.
  const cardBox = await card.boundingBox();
  const targetBox = await target.boundingBox();
  if (!cardBox || !targetBox) {
    throw new Error(`Could not resolve drag bounds for ${cardTestId} -> ${targetTestId}`);
  }

  await dragMouseFromTo(
    page,
    { x: cardBox.x + cardBox.width / 2, y: cardBox.y + cardBox.height / 2 },
    { x: targetBox.x + targetBox.width / 2, y: targetBox.y + targetBox.height / 2 }
  );
  return cardBox;
}

test('@smoke completes a closed sort through the UI and replays it', async ({ page }) => {
  const cardTestIds = await createTextCardProject(page, 4);

  await page.getByRole('button', { name: 'Closed sort' }).click();
  const categorySurfaces = page.locator('[data-testid^="surface-sink-"]');
  await expect(categorySurfaces).toHaveCount(1);
  await page.getByRole('button', { name: 'Add category' }).click();
  await expect(categorySurfaces).toHaveCount(2);
  await expect(categorySurfaces.nth(0)).toContainText('Category 1');
  await expect(categorySurfaces.nth(1)).toContainText('Category 2');

  await page.getByRole('button', { name: 'Start sorting' }).click();
  const endButton = page.getByRole('button', { name: 'Finish sorting' });
  const sourceSurface = page.locator('[data-testid^="surface-work-area-"]');
  await expect(sourceSurface.locator('.boardSurface__count')).toHaveText('4');
  await expect(endButton).toBeDisabled();

  const categoryTestIds = [await testIdOf(categorySurfaces.nth(0)), await testIdOf(categorySurfaces.nth(1))];
  const categoryCounts = [0, 0];
  for (const [index, cardTestId] of cardTestIds.slice().reverse().entries()) {
    const categoryIndex = index % categoryTestIds.length;
    await dragCardTo(page, cardTestId, categoryTestIds[categoryIndex]);
    categoryCounts[categoryIndex] += 1;
    await expect(page.getByTestId(categoryTestIds[categoryIndex]).locator('.boardSurface__count')).toHaveText(
      String(categoryCounts[categoryIndex])
    );
    await expect(sourceSurface.locator('.boardSurface__count')).toHaveText(String(cardTestIds.length - index - 1));
    if (index < cardTestIds.length - 1) {
      await expect(endButton).toBeDisabled();
    }
  }

  await expect(page.getByText('Recording · 4 actions')).toBeVisible();
  await expect(endButton).toBeEnabled();
  const closedCompletion = page.getByTestId('sort-completion');
  await expect(closedCompletion).toContainText('All cards placed.');
  await endButton.click();

  await expect(page.getByRole('button', { name: 'New sorting session' })).toBeVisible();
  await expect(page.getByTestId('replay-sessions').getByRole('button')).toHaveCount(1);
  await expect(page.getByText('4 recorded actions')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play recording' })).toBeEnabled();

  await page.getByRole('button', { name: 'Play recording' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(sourceSurface.locator('.boardSurface__count')).toHaveText('4');
  await seekReplay(page, 1);
  await expect(sourceSurface.locator('.boardSurface__count')).toHaveText('0');
  await expect(page.getByTestId(categoryTestIds[0]).locator('.boardSurface__count')).toHaveText('2');
  await expect(page.getByTestId(categoryTestIds[1]).locator('.boardSurface__count')).toHaveText('2');
});

test('@smoke completes both q-sort stages through the UI and replays them', async ({ page }) => {
  const cardTestIds = await createTextCardProject(page, 4);

  await page.getByRole('button', { name: 'Q-Sort' }).click();
  await configureQSort(page);
  await page.getByRole('button', { name: 'Start sorting' }).click();

  const nextStageButton = page.getByRole('button', { name: 'Continue to Q-Sort' });
  const sourceSurface = page.locator('[data-testid^="surface-work-area-"]');
  const preSortSurfaces = page.locator('[data-testid^="surface-sink-"]');
  await expect(preSortSurfaces).toHaveCount(2);
  await expect(sourceSurface.locator('.boardSurface__count')).toHaveText('4');
  await expect(nextStageButton).toBeDisabled();

  const preSortTestIds = [await testIdOf(preSortSurfaces.nth(0)), await testIdOf(preSortSurfaces.nth(1))];
  // Starting a session during a Setup reflow (including full-screen entry)
  // must show the sorting grid, without retaining an interrupted animation.
  await expect.poll(() => cards(page).evaluateAll(nodes => {
    const boxes = nodes.map(node => node.getBoundingClientRect());
    return boxes.every((a, i) => boxes.slice(i + 1).every(b =>
      a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top
    ));
  })).toBe(true);
  expect((await activeBoard(page))?.activeSessionId).toBeTruthy();
  const laneCardIds: string[][] = [[], []];
  const preSortCounts = [0, 0];
  for (const [index, cardTestId] of cardTestIds.slice().reverse().entries()) {
    const laneIndex = index % preSortTestIds.length;
    await dragCardTo(page, cardTestId, preSortTestIds[laneIndex]);
    laneCardIds[laneIndex].push(cardTestId);
    preSortCounts[laneIndex] += 1;
    await expect(page.getByTestId(preSortTestIds[laneIndex]).locator('.boardSurface__count')).toHaveText(
      String(preSortCounts[laneIndex])
    );
    await expect(sourceSurface.locator('.boardSurface__count')).toHaveText(String(cardTestIds.length - index - 1));
    if (index < cardTestIds.length - 1) {
      await expect(nextStageButton).toBeDisabled();
    }
  }

  await expect(nextStageButton).toBeEnabled();
  await nextStageButton.click();

  const qSortSurface = page.locator('[data-testid^="surface-qsort-"]');
  const qSortLanes = page.locator('[data-testid^="qsort-lane-"]');
  const qSortBuckets = page.locator('[data-testid^="qsort-bucket-"]');
  const endButton = page.getByRole('button', { name: 'Finish round' });
  await expect(qSortSurface).toHaveCount(1);
  await expect(qSortLanes).toHaveCount(2);
  await expect(qSortSurface.locator(':scope > .boardSurface__header')).toHaveCount(0);
  await expect.poll(() => page.getByTestId('board-root').evaluate((element) => element.scrollLeft)).toBe(0);
  await expect(qSortLanes.nth(0).locator('.boardSurface__count')).toHaveText('2');
  await expect(qSortLanes.nth(1).locator('.boardSurface__count')).toHaveText('2');
  await expect(endButton).toBeDisabled();

  const bucketTargets: Array<{ testId: string; placed: number; capacity: number }> = [];
  for (let index = 0; index < (await qSortBuckets.count()); index += 1) {
    const bucket = qSortBuckets.nth(index);
    const capacityText = (await bucket.locator('.widgetBucket__meta').textContent())?.trim() || '';
    const match = capacityText.match(/^0\s*\/\s*(\d+)$/);
    if (!match) {
      throw new Error(`Unexpected Q-Sort capacity label: ${capacityText}`);
    }
    const capacity = Number(match[1]);
    if (capacity > 0) {
      bucketTargets.push({ testId: await testIdOf(bucket), placed: 0, capacity });
    }
  }
  expect(bucketTargets.reduce((sum, bucket) => sum + bucket.capacity, 0)).toBe(cardTestIds.length);

  const cardsFromBothLanes = laneCardIds.flatMap((ids, laneIndex) =>
    ids
      .slice()
      .reverse()
      .map((cardTestId) => ({ cardTestId, laneIndex }))
  );
  let bucketIndex = 0;
  const remainingInLane = [...preSortCounts];
  for (const [index, { cardTestId, laneIndex }] of cardsFromBothLanes.entries()) {
    while (bucketTargets[bucketIndex].placed >= bucketTargets[bucketIndex].capacity) {
      bucketIndex += 1;
    }
    const bucket = bucketTargets[bucketIndex];
    if (index === 1) {
      const fullBucket = bucketTargets.find(entry => entry.placed === entry.capacity)!;
      expect(fullBucket).toBeTruthy();
      const card = page.getByTestId(cardTestId);
      const actionsBefore = await page.getByTestId('recording-status').getAttribute('title');
      const before = await dragCardTo(page, cardTestId, fullBucket.testId);
      await expect(page.getByTestId(fullBucket.testId).locator('.widgetBucket__meta')).toHaveText(`${fullBucket.capacity} / ${fullBucket.capacity}`);
      await expect.poll(async () => {
        const after = await card.boundingBox();
        return !!after && !!before && Math.abs(after.x - before.x) < 1 && Math.abs(after.y - before.y) < 1;
      }, { message: 'A full column must return the rejected card to its previous position' }).toBe(true);
      await expect(qSortLanes.nth(laneIndex).locator('.boardSurface__count')).toHaveText(String(remainingInLane[laneIndex]));
      await expect(page.getByTestId('recording-status')).toHaveAttribute('title', actionsBefore!);
    }
    await dragCardTo(page, cardTestId, bucket.testId);
    bucket.placed += 1;
    remainingInLane[laneIndex] -= 1;
    await expect(page.getByTestId(bucket.testId).locator('.widgetBucket__meta')).toHaveText(
      `${bucket.placed} / ${bucket.capacity}`
    );
    await expect(qSortLanes.nth(laneIndex).locator('.boardSurface__count')).toHaveText(String(remainingInLane[laneIndex]));
    if (index === 0) {
      const actionsBefore = await page.getByTestId('recording-status').getAttribute('title');
      const before = await dragCardTo(page, cardTestId, bucket.testId);
      await expect.poll(async () => {
        const after = await page.getByTestId(cardTestId).boundingBox();
        return !!after && Math.abs(after.x - before.x) < 1 && Math.abs(after.y - before.y) < 1;
      }, { message: 'An unchanged drop must still restore the card to its slot' }).toBe(true);
      await expect(page.getByTestId('recording-status')).toHaveAttribute('title', actionsBefore!);
    }
    if (index < cardsFromBothLanes.length - 1) {
      await expect(endButton).toBeDisabled();
    }
  }

  await expect(endButton).toBeEnabled();
  await expect(page.getByTestId('recording-status')).toBeVisible();
  await expect(page.locator('.studyProgress')).toHaveAttribute('aria-label', '4 of 4 placed');
  await endButton.click();
  await page.getByRole('button', { name: /^Replay round 1(?: ·|$)/ }).click();

  await expect(page.getByRole('button', { name: 'Back to study' })).toBeVisible();
  await expect(page.getByTestId('replay-sessions').getByRole('button')).toHaveCount(1);

  await expect(page.getByRole('button', { name: 'Play recording' })).toBeEnabled();

  await page.getByRole('button', { name: 'Play recording' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(preSortSurfaces).toHaveCount(2);
  await expect(sourceSurface.locator('.boardSurface__count')).toHaveText('4');
  await seekReplay(page, 1);
  await expect(qSortSurface).toHaveCount(1);
  await expect(qSortLanes.nth(0).locator('.boardSurface__count')).toHaveText('0');
  await expect(qSortLanes.nth(1).locator('.boardSurface__count')).toHaveText('0');
  for (const bucket of bucketTargets) {
    await expect(page.getByTestId(bucket.testId).locator('.widgetBucket__meta')).toHaveText(
      `${bucket.capacity} / ${bucket.capacity}`
    );
  }
});

async function seedClosedSortCompleteState(page: Page) {
  await page.evaluate(async activeProjectId => {
    await new Promise<void>((resolve, reject) => {
      const request = window.indexedDB.open('sortboard-mvp');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(['boards'], 'readwrite');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Failed to commit test fixture')); };
        const boards = tx.objectStore('boards');
        const get = boards.get(activeProjectId);
        get.onerror = () => reject(get.error);
        get.onsuccess = () => {
          const board = get.result as PersistedBoardV1;
          const stageId = board.workflow?.stages[0]?.id;
          const categoryId = board.workflow?.widgets.find((widget) => widget.kind === 'category')?.id;
          if (!stageId || !categoryId) {
            reject(new Error('Missing closed sort stage or category'));
            return;
          }
          board.activeStageId = stageId;
          board.updatedAt = Date.now();
          board.cards = board.cards.map((card, index) => ({
            ...card,
            widgetAssignments: {
              ...(card.widgetAssignments || {}),
              [stageId]: {
                widgetId: categoryId,
                zoneId: 'content',
                order: index,
              },
            },
          }));
          boards.put(board, activeProjectId);
        };
      };
    });
  }, await activeProjectId(page));
}

async function seedOpenReplaySessions(page: Page) {
  await page.evaluate(async activeProjectId => {
    await new Promise<void>((resolve, reject) => {
      const request = window.indexedDB.open('sortboard-mvp');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(['boards', 'sessions'], 'readwrite');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Failed to commit test fixture')); };
        const boards = tx.objectStore('boards');
        const sessions = tx.objectStore('sessions');
        const get = boards.get(activeProjectId);
        get.onerror = () => reject(get.error);
        get.onsuccess = () => {
          const board = get.result as PersistedBoardV1;
          const baseCards = board.cards.map((card) => ({ ...card }));
          const leadCard = baseCards[0];
          const secondCard = baseCards[1];
          if (!leadCard || !secondCard) {
            reject(new Error('Missing cards for replay session seeding'));
            return;
          }

          const sessionOneId = '2026-01-01T00:00:01.000Z';
          const sessionTwoId = '2026-01-01T00:00:02.000Z';
          const initial = {
            cardW: board.cardW,
            cardH: board.cardH,
            boardW: 1200,
            boardH: 800,
            sortConfig: board.sortConfig,
            cardLayoutModeAtStart: board.cardLayoutMode,
            workflowAtStart: board.workflow,
            activeStageIdAtStart: board.activeStageId,
            cardsAtStart: baseCards,
          };
          const sessionOne = {
            version: 1,
            id: sessionOneId,
            boardId: board.id,
            updatedAt: 1_704_067_201_000,
            recording: {
              version: 5,
              createdAt: sessionOneId,
              ...initial,
              segments: [
                {
                  type: 'drag',
                  id: 'seed-drag-1',
                  cardId: leadCard.id,
                  t0: 0,
                  t1: 600,
                  from: { x: leadCard.x, y: leadCard.y },
                  path: [
                    [0, leadCard.x, leadCard.y],
                    [300, leadCard.x + 80, leadCard.y + 40],
                    [600, leadCard.x + 160, leadCard.y + 80],
                  ],
                  drop: { x: leadCard.x + 160, y: leadCard.y + 80 },
                  final: { x: leadCard.x + 160, y: leadCard.y + 80 },
                  settleMs: 0,
                },
              ],
            },
          };
          const sessionTwo = {
            version: 1,
            id: sessionTwoId,
            boardId: board.id,
            updatedAt: 1_704_067_202_000,
            recording: {
              version: 5,
              createdAt: sessionTwoId,
              ...initial,
              segments: [
                {
                  type: 'drag',
                  id: 'seed-drag-2a',
                  cardId: leadCard.id,
                  t0: 0,
                  t1: 500,
                  from: { x: leadCard.x, y: leadCard.y },
                  path: [
                    [0, leadCard.x, leadCard.y],
                    [250, leadCard.x + 60, leadCard.y + 30],
                    [500, leadCard.x + 120, leadCard.y + 60],
                  ],
                  drop: { x: leadCard.x + 120, y: leadCard.y + 60 },
                  final: { x: leadCard.x + 120, y: leadCard.y + 60 },
                  settleMs: 0,
                },
                {
                  type: 'drag',
                  id: 'seed-drag-2b',
                  cardId: secondCard.id,
                  t0: 700,
                  t1: 1300,
                  from: { x: secondCard.x, y: secondCard.y },
                  path: [
                    [700, secondCard.x, secondCard.y],
                    [1000, secondCard.x - 70, secondCard.y + 50],
                    [1300, secondCard.x - 140, secondCard.y + 100],
                  ],
                  drop: { x: secondCard.x - 140, y: secondCard.y + 100 },
                  final: { x: secondCard.x - 140, y: secondCard.y + 100 },
                  settleMs: 0,
                },
              ],
            },
          };

          board.updatedAt = Date.now();
          board.activeSessionId = sessionTwoId;
          boards.put(board, activeProjectId);
          sessions.put(sessionOne, sessionOneId);
          sessions.put(sessionTwo, sessionTwoId);
        };
      };
    });
  }, await activeProjectId(page));
}

test('handles leave-sort confirmation and replay session controls', async ({ page }) => {
  await openFreshApp(page);

  await page.getByRole('button', { name: 'Start sorting' }).click();
  await handleDialog(page, () => page.getByRole('button', { name: 'Discard this sort' }).click(), {
    accept: false,
    messageIncludes: 'You will lose your progress and cannot replay it.',
  });
  await expect(page.getByRole('button', { name: 'Finish sorting' })).toBeVisible();
  await handleDialog(page, () => page.getByRole('button', { name: 'Discard this sort' }).click(), {
    accept: true,
    messageIncludes: 'You will lose your progress and cannot replay it.',
  });
  await waitForAppReady(page);

  await seedOpenReplaySessions(page);
  await page.reload();
  await waitForAppReady(page);

  await page.getByRole('button', { name: 'Start sorting' }).click();
  await handleDialog(page, () => page.getByRole('button', { name: 'Finish sorting' }).click(), { messageIncludes: 'without moving' });
  await expect(page.getByRole('button', { name: 'New sorting session' })).toBeVisible();
  await expect(page.getByTestId('replay-sessions').getByRole('button')).toHaveCount(3);

  const seededCurrent = page.getByTestId('replay-sessions').getByRole('button').nth(1);
  await seededCurrent.click();
  await expect(seededCurrent).toHaveClass(/isActive/);
  await expect(page.getByText('2 recorded actions')).toBeVisible();

  await page.getByRole('button', { name: 'Play recording' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();

  const timeline = page.getByTestId('replay-timeline');
  const box = await timeline.boundingBox();
  expect(box).toBeTruthy();
  if (!box) {
    throw new Error('Missing replay timeline bounds');
  }
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Play recording' })).toBeVisible();
  await expect.poll(async () => Math.abs(Number(await timeline.getAttribute('aria-valuenow')) - 780))
    .toBeLessThanOrEqual(Math.ceil(1300 / box.width) + 1);

  await page.getByRole('button', { name: 'Go to start' }).click();
  await expect(page.locator('.replayTimeLabel')).toHaveText('00:00.000');

  const olderSession = page.getByTestId('replay-sessions').getByRole('button').nth(2);
  await olderSession.click();
  await expect(olderSession).toHaveClass(/isActive/);
  await expect(page.getByText('1 recorded action')).toBeVisible();
});

test('adds and removes a closed-sort category and renders closed surfaces in replay', async ({ page }) => {
  await openFreshApp(page);

  await page.getByRole('button', { name: 'Closed sort' }).click();
  const closedSurfaces = page.locator('[data-testid^="surface-sink-"]');
  await expect(closedSurfaces).toHaveCount(1);

  await page.getByRole('button', { name: 'Add category' }).click();
  await expect(closedSurfaces).toHaveCount(2);

  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await closedSurfaces.last().click();
  await page.getByRole('button', { name: 'Remove category' }).click();
  await expect(closedSurfaces).toHaveCount(1);
  const remaining = await testIdOf(closedSurfaces.first());
  await expect.poll(async () => (await activeBoard(page))?.workflow.widgets
    .filter(w => w.kind === 'category').map(w => `surface-sink-${w.id}-content`)).toEqual([remaining]);

  await seedClosedSortCompleteState(page);
  await page.reload();
  await waitForAppReady(page);

  await page.getByRole('button', { name: 'Start sorting' }).click();
  await expect(page.locator('[data-testid^="surface-work-area-"]')).toHaveCount(1);
  await expect(page.locator('[data-testid^="surface-sink-"]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Finish sorting' })).toBeEnabled();

  await page.getByRole('button', { name: 'Finish sorting' }).click();
  await expect(page.getByRole('button', { name: 'New sorting session' })).toBeVisible();
  await expect(page.locator('[data-testid^="surface-work-area-"]')).toHaveCount(1);
  await expect(page.locator('[data-testid^="surface-sink-"]')).toHaveCount(1);
});

test('advances from pre-sort into q-sort distribution surfaces', async ({ page }) => {
  await openFreshApp(page);

  await page.getByRole('button', { name: 'Q-Sort' }).click();
  await configureQSort(page);
  await page.getByRole('button', { name: 'Start sorting' }).click();
  // Wait for the round to replace Setup before focusing the first card.
  await expect(page.getByRole('button', { name: 'Continue to Q-Sort' })).toBeVisible();
  const ids = await cards(page).evaluateAll(nodes => nodes.map(n => n.getAttribute('data-testid')!));
  for (const id of ids) {
    await page.getByTestId(id).focus();
    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  await expect(page.getByRole('button', { name: 'Continue to Q-Sort' })).toBeEnabled();
  await expect(page.locator('[data-testid^="surface-sink-"]')).toHaveCount(2);

  await page.getByRole('button', { name: 'Continue to Q-Sort' }).click();
  await expect(page.locator('[data-testid^="surface-qsort-"]')).toHaveCount(1);
  await expect(page.locator('[data-testid^="qsort-distribution-"]')).toHaveCount(1);
  await expect(page.locator('[data-testid^="qsort-slot-"]').first()).toBeVisible();
  await expect.poll(() => page.getByTestId('board-root').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await expect(page.locator('[data-testid^="qsort-bucket-"]').last()).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Finish round' })).toBeVisible();
});
