import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  cardPoint,
  cards,
  configureQSort,
  createTextCardProject,
  openFreshApp,
  openReplayView,
  seekReplayToEnd,
  settledCardPoint,
  testIdOf,
} from './helpers/app';

test.use({ viewport: { width: 900, height: 720 } });

async function moveFocusedCardUntil(page: Page, completionButton: Locator) {
  for (const direction of ['ArrowRight', 'ArrowDown', 'ArrowUp', 'ArrowLeft']) {
    await page.keyboard.press(direction);
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    );
    if (await completionButton.isEnabled()) return;
  }
}

test('keeps touch panning available and removes card springs for reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openFreshApp(page);
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);

  const board = page.getByTestId('board-root');
  const card = page.getByTestId(await testIdOf(cards(page).last()));
  await expect.poll(() => board.evaluate((element) => getComputedStyle(element).touchAction)).toBe('pan-x pan-y');
  await expect.poll(() => card.evaluate((element) => getComputedStyle(element).touchAction)).toBe('none');

  // Use the exposed top card and let Playwright check the actual hit target.
  await card.hover({ position: { x: 48, y: 48 } });
  const before = await settledCardPoint(card);
  const box = (await card.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(box.x + 72, box.y + 48, { steps: 4 });
  await expect(card).toHaveClass(/isDragging/);
  await expect.poll(async () => (await cardPoint(card)).x - before.x).toBeGreaterThan(15);
  const rotationComponents = await card.evaluate((element) => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
    return { b: matrix.b, c: matrix.c };
  });
  expect(Math.abs(rotationComponents.b)).toBeLessThan(0.001);
  expect(Math.abs(rotationComponents.c)).toBeLessThan(0.001);
  await page.mouse.up();
  await expect(card).not.toHaveClass(/isDragging/);
  const dropped = await settledCardPoint(card);
  await page.getByRole('button', { name: 'Closed sort' }).click();
  await expect.poll(() => cardPoint(card)).not.toEqual(dropped);
  const after = await cardPoint(card);
  expect(await settledCardPoint(card)).toEqual(after);
});

async function swipe(page: Page, x: number, y: number, dx: number, dy: number, steps: number) {
  const session = await page.context().newCDPSession(page);
  const point = (i: number) => ({ x: x + dx * i, y: y + dy * i, id: 1, radiusX: 2, radiusY: 2, force: 1 });
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(0)] });
  try {
    for (let i = 1; i <= steps; i++) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(i)] });
      await page.waitForTimeout(16);
    }
    await expect(page.locator('.boardLasso')).toHaveCount(0);
  } finally {
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
  }
}

test.describe('Native touch', () => {
  // Firefox touch emulation suppresses the pointer events used by mouse drags.
  test.use({ hasTouch: true });
  test.skip(({ browserName }) => browserName !== 'chromium', 'Native touch dispatch is covered in Chromium.');

  test('pans an overflowing blank board with a native Chromium touch gesture', async ({ page }) => {
    await openFreshApp(page);
    await page.getByRole('button', { name: 'Q-Sort' }).click();
    await configureQSort(page);

    const board = page.getByTestId('board-root');
    await expect.poll(() => board.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
    const box = await board.boundingBox();
    expect(box).not.toBeNull();

    await board.evaluate(el => { el.scrollTop = 0; });
    await expect.poll(() => board.evaluate(el => el.scrollTop)).toBe(0);
    const x = box!.x + box!.width - 20;
    const startY = box!.y + box!.height - 20;
    await swipe(page, x, startY, 0, -20, 10);

    await expect.poll(() => board.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(page.locator('.boardLasso')).toHaveCount(0);
  });

  test('pans an actual-size Q-Sort replay when the touch starts on a static card', async ({ page }) => {
    await createTextCardProject(page, 1);
    await page.getByRole('button', { name: 'Q-Sort', exact: true }).click();
    await configureQSort(page);
    await page.getByRole('button', { name: 'Start sorting', exact: true }).click();
    await expect(page.getByTestId('recording-status')).toBeVisible();

    const card = cards(page).first();
    await card.focus();
    const nextStage = page.getByRole('button', { name: 'Continue to Q-Sort', exact: true });
    await moveFocusedCardUntil(page, nextStage);
    await expect(nextStage).toBeEnabled();
    await nextStage.click();
    await card.focus();
    const endSorting = page.getByRole('button', { name: 'Finish round', exact: true });
    await moveFocusedCardUntil(page, endSorting);
    await expect(endSorting).toBeEnabled();
    await endSorting.click();
    await page.getByRole('button', { name: /^Replay round 1\b/ }).click();

    await seekReplayToEnd(page);
    await expect.poll(() => card.evaluate((element) => getComputedStyle(element).touchAction)).toBe('pan-x pan-y');

    await page.setViewportSize({ width: 650, height: 720 });
    await openReplayView(page);
    await page.getByRole('button', { name: '1:1', exact: true }).click();
    const board = page.locator('.replayBoard');
    await expect.poll(() => board.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
    await card.scrollIntoViewIfNeeded();
    const before = await board.evaluate((element) => ({
      left: element.scrollLeft,
      max: element.scrollWidth - element.clientWidth,
    }));
    const cardBox = await card.boundingBox();
    expect(cardBox).not.toBeNull();
    const swipeRight = before.left > before.max / 2;
    const startX = cardBox!.x + cardBox!.width / 2;
    const y = cardBox!.y + cardBox!.height / 2;
    await swipe(page, startX, y, swipeRight ? 18 : -18, 0, 8);

    await expect
      .poll(() => board.evaluate((element, initialLeft) => Math.abs(element.scrollLeft - initialLeft), before.left))
      .toBeGreaterThan(10);
  });
});
