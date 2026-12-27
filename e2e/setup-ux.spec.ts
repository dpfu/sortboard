import { test, expect, type Locator, type Page } from '@playwright/test';
import { createTextCardProject, cardPoint, dragMouseFromTo, handleDialog, settledCardPoint } from './helpers/app';

async function moveCard(page: Page, card: Locator) {
  const box = (await card.boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await dragMouseFromTo(page, from, {x: from.x + 36, y: from.y + 32});
}

test('places new cards in view without obscuring existing cards and reveals history changes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const ids = await createTextCardProject(page, 4);
  const rects = await Promise.all(ids.map(id => page.getByTestId(id).boundingBox()));
  for (const [i, a] of rects.entries()) {
    expect(a).toBeTruthy();
    for (const b of rects.slice(i + 1)) {
      expect(a!.x + a!.width <= b!.x || b!.x + b!.width <= a!.x ||
        a!.y + a!.height <= b!.y || b!.y + b!.height <= a!.y).toBe(true);
    }
  }
  const first = page.getByTestId(ids[0]);
  const start = await settledCardPoint(first);
  await moveCard(page, first);
  await expect.poll(() => cardPoint(first)).not.toEqual(start);
  const moved = await settledCardPoint(first);
  const board = page.getByTestId('board-root');
  await board.evaluate(el => el.scrollLeft += 825);
  await expect(first).not.toBeInViewport();
  await page.getByRole('button', { name: /Undo move/i }).click();
  await expect.poll(() => cardPoint(first)).toEqual(start);
  await expect(first).toBeInViewport();
  await page.getByRole('button', { name: /Redo move/i }).click();
  await expect.poll(() => cardPoint(first)).toEqual(moved);
  await board.evaluate(el => el.scrollLeft += 825);
  await page.getByRole('button', {name:'Text card',exact:true}).click();
  await expect(page.locator('.card').last()).toBeInViewport({ratio:0.99});
  expect(await cardPoint(first)).toEqual(moved);
});

test('tab leaves the project menu and edits invalidate the export status', async ({page}) => {
  await page.setViewportSize({ width: 900, height: 650 });
  await createTextCardProject(page, 1);
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  await button('Project menu').click();
  await button('Export').focus();
  await page.keyboard.press('Tab');
  await expect(button('Project menu')).toHaveAttribute('aria-expanded','false');
  await button('Project menu').click();
  await Promise.all([page.waitForEvent('download'),button('Export').click()]);
  await expect(page.getByTestId('project-status')).toContainText('Download started. Check that the ZIP file finishes saving.');
  await expect(page.getByTestId('project-status')).toBeInViewport({ ratio: 1 });
  await button('Text card').click();
  await expect(page.getByTestId('project-status')).not.toContainText('Download started');
  await expect(page.getByText(/Last download started/)).toBeInViewport();
  await page.getByTestId('project-import-input').setInputFiles({
    name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('not a ZIP'),
  });
  const failure = page.getByRole('alert');
  await expect(failure).toContainText('Import failed. Choose an intact ZIP file exported by SortBoard.');
  await expect(failure).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.card')).toHaveCount(2);
});

test('shows both ends of a Q-Sort scale beside the setup sidebar on a small laptop', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 650 });
  await page.goto('/');
  await page.getByRole('button', { name: /Start with a demo project/ }).click();
  await page.getByRole('radio', { name: /^Q-Sort/ }).check();
  await page.getByRole('button', { name: 'Open demo with 24 images' }).click();
  await page.getByRole('button', { name: 'Set up tasks and rounds' }).click();
  await page.getByLabel('Task for round 1').fill('How well does each image match your idea of friendship?');
  await page.getByLabel('Pre-sort before each round').uncheck();
  await page.getByRole('button', { name: 'Save design' }).click();
  const board = page.getByTestId('board-root');
  const headers = board.locator('.widgetBucket__footer');
  await expect(headers.first()).toBeInViewport({ ratio: 0.99 });
  await expect(headers.last()).toBeInViewport({ ratio: 0.99 });
  expect(await board.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const overview = page.getByRole('button', { name: 'Study overview' });
  expect(await overview.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  await overview.click();
  await expect(page.getByRole('button', { name: 'Start sorting', exact: true })).toBeInViewport({ ratio: 1 });
});

test('pause is resumable and finishing with no actions can be cancelled', async ({page}) => {
  await createTextCardProject(page, 1);
  const click = (name:string) => page.getByRole('button',{name,exact:true}).click();
  await click('Start sorting');
  await handleDialog(page, () => click('Finish sorting'), { accept:false, messageIncludes:'without moving' });
  await click('Pause');
  await click('Resume sorting');
  await handleDialog(page, () => click('Finish sorting'), { accept:true, messageIncludes:'without moving' });
  await expect(page.getByText('Result',{exact:true})).toBeVisible();
  await page.setViewportSize({ width: 900, height: 650 });
  const fullscreen = page.getByRole('button', { name: 'Full screen', exact: true });
  await expect(fullscreen).toBeInViewport({ ratio: 1 });
  const play = await page.getByRole('button', { name: 'Play recording' }).boundingBox();
  expect(Math.abs((await fullscreen.boundingBox())!.y - play!.y)).toBeLessThan(3);
  await click('View');
  const events = page.getByRole('group', {name:'Recorded events'}).getByRole('button');
  await expect(events).toHaveText([/Sorting paused$/, /Sorting resumed$/]);
});

test('arranges only the selected loose cards and clears redo after an edit', async ({page}) => {
  const ids = await createTextCardProject(page, 3);
  const [first, second, fixed] = ids.map(id => page.getByTestId(id));
  const original = await settledCardPoint(first);
  const untouched = await cardPoint(fixed);
  await moveCard(page, first);
  await expect.poll(() => cardPoint(first)).not.toEqual(original);
  const moved = await settledCardPoint(first);
  await first.press('Enter');
  await second.press('Shift+Enter');
  await page.getByRole('button', {name:'Arrange selected loose cards'}).click();
  await expect.poll(() => cardPoint(first)).toEqual(original);
  expect(await cardPoint(fixed)).toEqual(untouched);
  await page.keyboard.press('Control+z');
  await expect.poll(() => cardPoint(first)).toEqual(moved);
  await page.getByRole('button', {name:'Text card',exact:true}).click();
  await expect(page.getByRole('button',{name:/^Redo/})).toBeDisabled();
});
