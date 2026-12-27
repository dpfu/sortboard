import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { testStudyArchive } from '../src/testFixtures/study';
import { activeBoard, cards, gotoApp, uploadMedia } from './helpers/app';
import { imageFixturePath } from './helpers/fixtures';

test('review skipped files before starting, keeping only readable cards across reload', async ({ page }) => {
  await gotoApp(page);
  await page.getByRole('button', { name: /Start with a blank/ }).click();
  await page.getByRole('button', { name: 'Text card' }).click();
  await page.evaluate(() => {
    const decode = window.createImageBitmap.bind(window);
    const gate = new Promise<void>(resolve => window.addEventListener('release-decoder', () => resolve(), { once: true }));
    window.createImageBitmap = async (source: ImageBitmapSource) => {
      await gate;
      return decode(source);
    };
  });
  const image = fs.readFileSync(imageFixturePath);
  await uploadMedia(page, [
    { name: 'failed.png', mimeType: 'image/png', buffer: Buffer.from('not an image') },
    { name: 'usable.png', mimeType: 'image/png', buffer: image },
    { name: 'failed.webm', mimeType: 'video/webm', buffer: Buffer.from('not a video') },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') },
  ]);
  const start = page.getByRole('button', { name: 'Start sorting', includeHidden: true });
  await expect(page.getByRole('status').filter({ hasText: 'Checking' })).toBeVisible();
  await expect(start).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('release-decoder')));
  const report = page.getByRole('dialog', { name: 'Some files were skipped' });
  await expect(report).toBeVisible();
  for (const name of ['failed.png', 'failed.webm', 'notes.txt']) await expect(report).toContainText(name);
  await expect(report).not.toContainText('usable.png');
  await expect(report).toHaveAccessibleDescription(/Added 1 of 4 files/);
  await expect(report.getByRole('listitem').filter({ hasText: 'failed.png' })).toContainText('Try a PNG or JPEG copy.');
  await expect(report.getByRole('listitem').filter({ hasText: 'failed.webm' })).toContainText('Try a copy in another format.');
  await expect(start).toBeDisabled();
  await report.getByRole('button', { name: 'Review cards' }).click();
  await expect(start).toBeEnabled();
  await expect(cards(page)).toHaveCount(2);
  await expect.poll(async () => (await activeBoard(page))?.cards.map(c => c.meta.originalFileName)).toEqual([undefined, 'usable.png']);
  await page.reload();
  await expect(cards(page)).toHaveCount(2);
  await expect(cards(page).last().locator('img')).toHaveJSProperty('naturalWidth', 96);
  await start.click();
  await expect(page.getByRole('button', { name: 'Finish sorting' })).toBeVisible();
});

test('a study with a corrupt original opens for review but cannot start a round', async ({ page }) => {
  const zip = await JSZip.loadAsync(await testStudyArchive());
  zip.file('assets/test-image-1.svg', 'not an SVG');
  await gotoApp(page);
  await page.getByTestId('project-import-input').setInputFiles({
    name: 'study.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }),
  });
  await page.getByRole('button', { name: 'Start sorting' }).click();
  await expect(page.getByRole('alert')).toContainText('test-image-1.svg');
  await expect(page.getByRole('button', { name: 'Workspace' })).toBeEnabled();
  expect((await activeBoard(page))?.activeSessionId).toBeFalsy();
});

test('dropping only unsupported or empty files on the board reports every omission', async ({ page }) => {
  await gotoApp(page);
  await page.getByRole('button', { name: /Start with a blank/ }).click();
  await expect(page.getByRole('button', { name: 'Project menu' })).toBeEnabled();
  await page.getByTestId('board-root').evaluate(board => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    dataTransfer.items.add(new File([], 'empty.jpg', { type: 'image/jpeg' }));
    board.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  });
  const report = page.getByRole('dialog', { name: 'No files were added' });
  await expect(report).toHaveAccessibleDescription(/Your cards are unchanged/);
  await expect(report).toContainText('notes.txt');
  await expect(report).toContainText('empty.jpg');
  await page.keyboard.press('Escape');
  await expect(report).toBeVisible();
  await report.getByRole('button', { name: 'Back to Setup' }).click();
  await expect(page.getByRole('button', { name: 'Add images or videos' })).toBeFocused();
  await expect(cards(page)).toHaveCount(0);
});
