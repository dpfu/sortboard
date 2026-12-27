import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  cards,
  configureQSort,
  createTextCardProject,
  expectCardNear,
  openDisplay,
  openFreshApp,
  pointDistance,
  seekReplayToEnd,
  settledCardPoint,
  storedRecording,
} from './helpers/app';

async function surfaceCount(surface: Locator) {
  return Number((await surface.locator('.boardSurface__count').textContent())?.trim() || Number.NaN);
}

async function surfaceCountSum(surfaces: Locator) {
  const values = await surfaces.locator('.boardSurface__count').allTextContents();
  return values.reduce((sum, value) => sum + Number(value.trim()), 0);
}

async function afterBrowserPaint(page: Page) {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  );
}

async function moveCardOutOfSurface(page: Page, card: Locator, source: Locator, expectedBefore: number) {
  for (const direction of ['ArrowRight', 'ArrowDown', 'ArrowUp', 'ArrowLeft']) {
    await card.focus();
    await page.keyboard.press(direction);
    await afterBrowserPaint(page);
    if ((await surfaceCount(source)) === expectedBefore - 1) return;
  }
  throw new Error(`No arrow direction moved ${await card.getAttribute('data-testid')} out of its source area`);
}

async function directionBetween(from: Locator, to: Locator) {
  const fromBox = await from.boundingBox();
  const toBox = await to.boundingBox();
  if (!fromBox || !toBox) throw new Error('Could not resolve keyboard target geometry');

  const dx = toBox.x + toBox.width / 2 - (fromBox.x + fromBox.width / 2);
  const dy = toBox.y + toBox.height / 2 - (fromBox.y + fromBox.height / 2);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'ArrowRight' : 'ArrowLeft';
  return dy >= 0 ? 'ArrowDown' : 'ArrowUp';
}

function oppositeDirection(direction: string) {
  if (direction === 'ArrowRight') return 'ArrowLeft';
  if (direction === 'ArrowLeft') return 'ArrowRight';
  if (direction === 'ArrowDown') return 'ArrowUp';
  return 'ArrowDown';
}

test.describe('keyboard card workflows', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Keyboard workflow coverage is Chromium-specific.');

  test('selects setup cards with Enter and Shift+Enter, then replays one Open arrow move', async ({ page }) => {
    const [firstTestId, secondTestId] = await createTextCardProject(page, 2);
    const firstCard = page.getByTestId(firstTestId);
    const secondCard = page.getByTestId(secondTestId);

    await firstCard.focus();
    await page.keyboard.press('Enter');
    await expect(firstCard).toHaveAttribute('aria-pressed', 'true');
    await expect(secondCard).toHaveAttribute('aria-pressed', 'false');

    await secondCard.focus();
    await page.keyboard.press('Shift+Enter');
    await expect(firstCard).toHaveAttribute('aria-pressed', 'true');
    await expect(secondCard).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Start sorting', exact: true }).click();
    const start = await settledCardPoint(firstCard);
    const untouched = await settledCardPoint(secondCard);
    await firstCard.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('Recording · 1 action', { exact: true })).toBeVisible();
    const final = await settledCardPoint(firstCard);
    expect(final.x - start.x).toBeCloseTo(32, 0);
    expect(final.y).toBeCloseTo(start.y, 0);
    await expectCardNear(secondCard, untouched, 1);
    await expect(page.locator('.stackHalo')).toHaveCount(0);

    await page.getByRole('button', { name: 'Finish sorting', exact: true }).click();
    await expect(page.getByText(/^1 recorded action(?:$| )/)).toBeVisible();
    await seekReplayToEnd(page);
    await expectCardNear(firstCard, final);
    await expectCardNear(secondCard, untouched, 1);
    await expect(page.locator('.stackHalo')).toHaveCount(0);
  });

  test('completes and replays a small Closed sort using only card arrow moves', async ({ page }) => {
    const cardTestIds = await createTextCardProject(page, 2);
    await page.getByRole('button', { name: 'Closed sort', exact: true }).click();
    const categorySetupSurface = page.locator('[data-testid^="surface-sink-"]').first();
    await categorySetupSurface.click();
    const allowedTags = page.getByLabel('Allowed tags', { exact: true });
    await allowedTags.fill('required-tag');
    const start = page.getByRole('button', { name: 'Start sorting', exact: true });
    await expect(start).toBeDisabled();
    await expect(start).toHaveAccessibleDescription(/No category accepts/);
    await allowedTags.fill('');
    await start.click();

    const source = page.locator('[data-testid^="surface-work-area-"]');
    const category = page.locator('[data-testid^="surface-sink-"]').first();
    const endButton = page.getByRole('button', { name: 'Finish sorting', exact: true });
    await expect(source.locator('.boardSurface__count')).toHaveText('2');
    await expect(category.locator('.boardSurface__count')).toHaveText('0');
    await expect(endButton).toBeDisabled();

    const firstCard = page.getByTestId(cardTestIds[0]);
    const validDirection = await directionBetween(source, category);
    await firstCard.focus();
    await page.keyboard.press(oppositeDirection(validDirection));
    await expect(page.getByText('Recording · 0 actions', { exact: true })).toBeVisible();
    await expect(source.locator('.boardSurface__count')).toHaveText('2');
    await expect(category.locator('.boardSurface__count')).toHaveText('0');

    for (const [index, testId] of cardTestIds.entries()) {
      const card = page.getByTestId(testId);
      await card.focus();
      await page.keyboard.press(validDirection);
      await afterBrowserPaint(page);
      await expect(source.locator('.boardSurface__count')).toHaveText(String(cardTestIds.length - index - 1));
      await expect(category.locator('.boardSurface__count')).toHaveText(String(index + 1));
    }

    await expect(page.getByText('Recording · 2 actions', { exact: true })).toBeVisible();
    await expect(endButton).toBeEnabled();
    await endButton.click();
    await expect(page.getByText('2 recorded actions', { exact: true })).toBeVisible();

    await seekReplayToEnd(page);
    await expect(source.locator('.boardSurface__count')).toHaveText('0');
    await expect(category.locator('.boardSurface__count')).toHaveText('2');
  });

  test('completes both Q-Sort stages by keyboard at 900px with every destination visible', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 720 });
    const cardTestIds = await createTextCardProject(page, 4);
    await page.getByRole('button', { name: 'Q-Sort', exact: true }).click();
    await configureQSort(page);
    await page.getByRole('button', { name: 'Start sorting', exact: true }).click();

    const source = page.locator('[data-testid^="surface-work-area-"]');
    const preSortTargets = page.locator('[data-testid^="surface-sink-"]');
    for (const [index, testId] of cardTestIds.entries()) {
      await moveCardOutOfSurface(page, page.getByTestId(testId), source, cardTestIds.length - index);
      await expect(source.locator('.boardSurface__count')).toHaveText(String(cardTestIds.length - index - 1));
      await expect.poll(() => surfaceCountSum(preSortTargets)).toBe(index + 1);
    }

    const nextStage = page.getByRole('button', { name: 'Continue to Q-Sort', exact: true });
    await expect(nextStage).toBeEnabled();
    await nextStage.focus();
    await page.keyboard.press('Enter');

    const board = page.getByTestId('board-root');
    const lanes = page.locator('[data-testid^="qsort-lane-"]');
    const buckets = page.locator('[data-testid^="qsort-bucket-"]');
    const endButton = page.getByRole('button', { name: 'Finish round', exact: true });
    await expect(lanes).toHaveCount(2);
    await expect.poll(() => surfaceCountSum(lanes)).toBe(4);
    await expect(endButton).toBeDisabled();

    for (const [index, testId] of cardTestIds.entries()) {
      const card = page.getByTestId(testId);
      await board.evaluate((element) => {
        element.scrollLeft = 0;
      });
      await settledCardPoint(card);
      await card.focus();
      await page.keyboard.press('ArrowRight');
      await afterBrowserPaint(page);
      const expectedLaneCount = cardTestIds.length - index - 1;
      const actualLaneCount = await surfaceCountSum(lanes);
      if (actualLaneCount !== expectedLaneCount) {
        const announcement = await page.locator('.boardCanvas > [role="status"]').allTextContents();
        const bucketLabels = await buckets.evaluateAll((elements) =>
          elements.map((element) => ({
            testId: element.getAttribute('data-testid'),
            label: element.querySelector('.widgetBucket__label')?.textContent?.trim(),
            capacity: element.querySelector('.widgetBucket__meta')?.textContent?.trim(),
          }))
        );
        throw new Error(
          `ArrowRight did not leave a Q-Sort lane for ${testId}: aria=${JSON.stringify(
            await card.getAttribute('aria-label')
          )}, announcement=${JSON.stringify(announcement)}, buckets=${JSON.stringify(bucketLabels)}`
        );
      }
      await expect(card).toBeInViewport();
      await expect(card).toBeFocused();
    }
    await expect.poll(() => board.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);

    const finalBucketLabels = await buckets.locator('.widgetBucket__meta').allTextContents();
    expect(finalBucketLabels.some((label) => /^[1-9]\d*\s*\/\s*[1-9]\d*$/.test(label.trim()))).toBe(true);
    await expect(page.getByTestId('recording-status')).toBeVisible();
    await expect(endButton).toBeEnabled();
    await endButton.click();
    await page.getByRole('button', { name: /^Replay round 1(?: ·|$)/ }).click();

    await seekReplayToEnd(page);
    await expect(lanes).toHaveCount(2);
    await expect.poll(() => surfaceCountSum(lanes)).toBe(0);
    await expect(buckets.locator('.widgetBucket__meta')).toHaveText(finalBucketLabels);
    await expect(source).toHaveCount(0);
  });
});

test('does not redirect the next arrow key to a card that moved in the previous frame', async ({ page }) => {
  await openFreshApp(page);
  await page.getByRole('button', { name: 'Start sorting' }).click();
  await expect(page.getByTestId('recording-status')).toContainText('0 actions');
  const [first, next] = await cards(page).evaluateAll(nodes => nodes.slice(0, 2).map(node => node.getAttribute('data-testid')!));
  // Switch cards synchronously, before the move can schedule its scroll update.
  await page.getByTestId(first).evaluate((element, nextId) => {
    element.focus();
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    document.querySelector<HTMLElement>(`[data-testid="${nextId}"]`)!.focus();
  }, next);
  await afterBrowserPaint(page);
  await expect(page.getByTestId('recording-status')).toContainText('1 action');
  await expect(page.getByTestId(next)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('recording-status')).toContainText('2 actions');
  await page.getByRole('button', { name: 'Finish sorting' }).click();
  await expect(page.getByText('Result', { exact: true })).toBeVisible();
  const moves = (await storedRecording(page))?.segments.map(segment =>
    segment.type === 'drag' ? 'card-' + segment.cardId : segment.type);
  expect(moves).toEqual([first, next]);
});

test('keyboard placement skips incompatible categories and announces rejected moves', async ({ page }) => {
  const [id] = await createTextCardProject(page, 1);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Closed sort');
  const categories = page.locator('[data-testid^="surface-sink-"]');
  const tags = page.getByLabel('Allowed tags', { exact: true });
  if (!await tags.isVisible()) await categories.first().click();
  await tags.fill('other');
  await click('Add category');
  await click('Start sorting');
  await expect(page.getByTestId('recording-status')).toBeVisible();
  await page.getByTestId(id).focus();
  await page.keyboard.press('ArrowRight');
  await expect(categories.locator('.boardSurface__count')).toHaveText(['0', '1']);
  await expect(page.locator('.boardCanvas > [role="status"]')).toContainText('to Category 2');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('[data-testid^="surface-work-area-"] .boardSurface__count')).toHaveText('1');
  page.once('dialog', dialog => dialog.accept());
  await click('Discard this sort');
  await expect(page.getByRole('button', { name: 'Start sorting' })).toBeVisible();
  await categories.first().click();
  await tags.fill('');
  await categories.last().press('Enter');
  await tags.fill('other');
  await click('Start sorting');
  await expect(page.getByTestId('recording-status')).toBeVisible();
  await page.getByTestId(id).focus();
  await page.keyboard.press('ArrowRight');
  await expect(categories.locator('.boardSurface__count')).toHaveText(['1', '0']);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.boardCanvas > [role="status"]')).toContainText('cannot move to Category 2');
  await expect(page.getByTestId('recording-status')).toContainText('1 action');
  await expect(categories.locator('.boardSurface__count')).toHaveText(['1', '0']);
});

test('Open groups only on request, restores the named handle and detaches one card', async ({ page }) => {
  const [a, b] = await createTextCardProject(page, 2);
  const first = page.getByTestId(a), second = page.getByTestId(b);
  // Firefox and WebKit can reserve Escape for exiting native fullscreen.
  await openDisplay(page);
  await page.getByRole('switch', { name: 'Start in full screen', exact: true }).uncheck();
  await page.getByRole('button', { name: 'Start sorting' }).click();
  await expect(page.getByTestId('recording-status')).toBeVisible();
  const destination = await settledCardPoint(second);
  const origin = await settledCardPoint(first);
  // Move close enough to trigger the pointer grouping threshold.
  for (let step = 0; step < Math.round((destination.x - origin.x) / 32); step++) await first.press('ArrowRight');
  for (let step = 0; step < Math.round((destination.y - origin.y) / 32); step++) await first.press('ArrowDown');
  expect(pointDistance(await settledCardPoint(first), destination)).toBeLessThan(24);
  await expect(page.locator('.stackHalo')).toHaveCount(0);
  await expectCardNear(second, destination, 1);
  await first.press('Shift+Enter');
  await first.press('Escape');
  await expect(page.locator('.boardStackHint')).toHaveCount(0);
  await first.press('Shift+Enter');
  const forward = await first.evaluate(element => element.nextElementSibling?.classList.contains('card'));
  await page.keyboard.press(forward ? 'Tab' : 'Shift+Tab');
  await expect(second).toBeFocused();
  await page.keyboard.press('Shift+Enter');
  const handle = page.locator('.stackHalo__handle');
  await expect(handle).toHaveAccessibleName('Stack with 2 cards, Stack 1');
  await handle.press('F2');
  const input = page.getByRole('textbox', { name: 'Stack name' });
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport({ ratio: 1 });
  expect((await input.boundingBox())!.y).toBeGreaterThanOrEqual((await page.locator('.sortBar').boundingBox())!.height);
  await input.fill('Keep together');
  await input.press('Enter');
  await expect(handle).toBeFocused();
  await expect(handle).toHaveAccessibleName('Stack with 2 cards, Keep together');
  await handle.press('Enter');
  await input.fill('Discard edits');
  await input.press('Escape');
  await expect(handle).toBeFocused();
  await expect(handle).toHaveAccessibleName('Stack with 2 cards, Keep together');
  const before = await settledCardPoint(second);
  await first.press('ArrowDown');
  await expectCardNear(second, { x: before.x, y: before.y + 32 });
  await expect(handle).toHaveCount(1);
  await first.press('Shift+ArrowRight');
  await expect(handle).toHaveCount(0);
  await expectCardNear(second, { x: before.x, y: before.y + 32 });
});

test('text cards expose their visible statement, full preview and spoken move', async ({ page }) => {
  const [id] = await createTextCardProject(page, 1);
  const card = page.getByTestId(id);
  const statement = 'I understand every word of this full statement. '.repeat(7).trim();
  await card.press('Enter');
  await page.getByLabel('Text on card', { exact: true }).fill(statement);
  await expect(card).toHaveAccessibleName('Card: ' + statement);
  await page.getByRole('button', { name: 'Start sorting' }).click();
  await expect(page.getByTestId('recording-status')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Full text of Card 1' })).toHaveText('Full text');
  for (const preview of [() => card.press('Enter'), () => card.dblclick()]) {
    await preview();
    const dialog = page.getByTestId('text-preview-dialog');
    await expect(dialog.locator('.videoDialog__text')).toHaveText(statement);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(card).toBeFocused();
  }
  await card.press('ArrowDown');
  await expect(page.locator('.boardCanvas > [role="status"]')).toContainText(statement);
});

test('exiting fullscreen cancels a pending stack without moving a card', async ({ page, browserName }) => {
  const [a] = await createTextCardProject(page, 2);
  await page.getByRole('button', { name: 'Start sorting' }).click();
  await expect(page.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
  await page.getByTestId(a).press('Shift+Enter');
  await expect(page.locator('.boardStackHint')).toBeVisible();
  if (browserName === 'chromium') await page.evaluate(() => document.exitFullscreen());
  else await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
  await expect(page.locator('.boardStackHint')).toHaveCount(0);
  await expect(page.locator('[data-marked-for-stack]')).toHaveCount(0);
  await expect(page.getByTestId('recording-status')).toContainText('0 actions');
});
