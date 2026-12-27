import { expect, test } from '@playwright/test';
import { cards, configureQSort, openDisplay, settledCardPoint } from './helpers/app';

for (const stage of ['Closed', 'Pre-sort']) {
  test(`${stage} keeps targets identifiable and aligns scroll-assisted drops with the pointer`, async ({ page }) => {
    await page.setViewportSize(stage === 'Closed' ? { width: 900, height: 650 } : { width: 1280, height: 800 });
    await page.goto('/');
    await page.getByRole('button', { name: /Start with a demo project/ }).click();
    if (stage === 'Pre-sort') {
      await page.getByRole('radio', { name: /^Q-Sort/ }).check();
      await page.getByRole('button', { name: 'Customize images' }).click();
      await page.getByRole('button', { name: 'Select all' }).click();
    }
    await page.getByRole('button', { name: /Open demo with/ }).click();
    if (stage === 'Pre-sort') await configureQSort(page);
    await openDisplay(page);
    await page.getByRole('switch', { name: 'Start in full screen', exact: true }).uncheck();
    await page.getByRole('button', { name: 'Start sorting' }).click();
    await expect(page.getByTestId('recording-status')).toBeVisible();
    const board = page.getByTestId('board-root');
    const target = page.locator('[data-testid^="surface-sink-"]').first();
    const bar = (await page.locator('.sortBar').boundingBox())!;
    const last = cards(page).last();
    const card = page.getByTestId((await last.getAttribute('data-testid'))!);
    await settledCardPoint(card);
    const top = (await target.boundingBox())!;
    const startScroll = await board.evaluate(el => el.scrollTop = el.scrollHeight - el.clientHeight);
    expect(startScroll).toBeGreaterThan(50);
    if (stage === 'Closed') {
      for (const header of await page.locator('.boardSurface__titleRow').all()) {
        expect((await header.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
      }
    } else {
      const shortcut = page.getByRole('button', { name: /Show groups/ });
      await expect(shortcut).toBeInViewport();
      await expect(shortcut).toContainText(await target.locator('.boardSurface__title').innerText());
    }
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(top.x + 45, bar.height + 5, { steps: 10 });
    await expect.poll(() => board.evaluate(el => el.scrollTop)).toBeLessThan(startScroll);
    if (stage === 'Pre-sort') await page.mouse.wheel(0, -startScroll);
    await expect.poll(() => board.evaluate(el => el.scrollTop)).toBe(0);
    const x = Math.round(top.x + top.width / 2), y = Math.round(top.y + top.height / 2);
    await page.mouse.move(x, y, { steps: 12 });
    await page.mouse.up();
    await expect(target.locator('.boardSurface__count')).toHaveText('1');
    await settledCardPoint(card);
    const final = (await card.boundingBox())!;
    expect(Math.abs(final.x + final.width / 2 - x)).toBeLessThan(2);
    expect(Math.abs(final.y + final.height / 2 - y)).toBeLessThan(2);
  });
}
