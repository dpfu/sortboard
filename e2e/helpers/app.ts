import path from 'node:path';
import { testProjectArchive } from '../../src/testFixtures/project';
import { expect, type Locator, type Page } from '@playwright/test';
import type { PersistedBoardV1, PersistedSessionV1 } from '../../src/persist';

const DB_NAME = 'sortboard-mvp';

export async function resetAppState(page: Page) {
  await page.context().clearCookies();
  await page.goto('/playwright-reset.html');
  await page.evaluate(async (dbName) => {
    window.localStorage.clear();
    window.sessionStorage.clear();

    await new Promise<void>((resolve, reject) => {
      const req = window.indexedDB.deleteDatabase(dbName);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error || new Error(`Could not delete IndexedDB database ${dbName}`));
    });
  }, DB_NAME);
}

export async function gotoApp(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'Welcome to SortBoard' })).toBeVisible();
}

export async function openFreshApp(page: Page) {
  await resetAppState(page);
  await gotoApp(page);
  await page.getByTestId('project-import-input').setInputFiles({
    name: 'test-project.sortboard.zip', mimeType: 'application/zip',
    buffer: Buffer.from(await testProjectArchive()),
  });
  await waitForAppReady(page);
}

export async function configureQSort(page: Page) {
  await page.getByRole('button', { name: 'Set up tasks and rounds', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Q-Sort design', exact: true });
  await editor.getByLabel('Task for round 1', { exact: true }).fill('Rank these cards by how strongly you agree.');
  await editor.getByRole('checkbox', { name: 'Pre-sort before each round', exact: true }).check();
  await editor.getByRole('button', { name: 'Save design', exact: true }).click();
  await expect(editor).toHaveCount(0);
}

export async function activeBoard(page: Page) {
  return page.evaluate(async dbName => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(dbName);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
    try {
      return await new Promise<PersistedBoardV1 | null>((resolve, reject) => {
        const tx = db.transaction(['meta', 'boards']);
        tx.onabort = () => reject(tx.error);
        const meta = tx.objectStore('meta').get('activeProjectId');
        meta.onsuccess = () => {
          const id = meta.result?.value;
          if (!id) return resolve(null);
          const board = tx.objectStore('boards').get(id);
          board.onsuccess = () => resolve(board.result ?? null);
        };
      });
    } finally { db.close(); }
  }, DB_NAME);
}

export async function activeProjectId(page: Page) {
  const board = await activeBoard(page);
  if (!board) throw new Error('Missing active board');
  return board.id;
}

export async function storedRecording(page: Page) {
  return page.evaluate(async dbName => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(dbName);
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    try {
      return await new Promise<PersistedSessionV1['recording'] | undefined>((resolve, reject) => {
        const req = db.transaction('sessions', 'readonly').objectStore('sessions').getAll();
        req.onsuccess = () => resolve((req.result as PersistedSessionV1[]).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.recording);
        req.onerror = () => reject(req.error);
      });
    } finally { db.close(); }
  }, DB_NAME);
}

export async function waitForAppReady(page: Page) {
  const startButton = page.getByRole('button', { name: 'Start sorting' });
  await expect(startButton).toBeVisible();
  await expect(startButton).toBeEnabled({ timeout: 10_000 });
  await expect.poll(() => selectedProjectName(page)).not.toBe('');
  await expect.poll(async () => (await activeBoard(page))?.cards.length ?? 0).toBeGreaterThan(0);
  await expect(cards(page)).toHaveCount((await activeBoard(page))!.cards.length);
}

export function cards(page: Page) {
  return page.locator('[data-testid^="card-"]');
}

export async function cardFromTop(page: Page, offset = 0) {
  const count = await cards(page).count();
  if (count <= offset) {
    throw new Error(`Requested top card offset ${offset} with only ${count} cards available`);
  }
  return cards(page).nth(count - 1 - offset);
}

type UploadFiles = Parameters<Locator['setInputFiles']>[0];

export async function uploadMedia(page: Page, files: UploadFiles) {
  if (page.context().browser()?.browserType().name() === 'webkit') {
    await page.getByTestId('media-input').setInputFiles(files);
    return;
  }
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Add images or videos/ }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles(files);
}

export async function dragMouseFromTo(page: Page, from: Point, to: Point, onLift?: () => Promise<void>) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  try {
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2);
    // Motion samples pointer movement on animation frames. Give native WebKit
    // input a frame before pointerup, as a real drag would have.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    if (onLift) await onLift();
    await page.mouse.move(to.x, to.y);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  } finally {
    await page.mouse.up();
  }
}

async function dragFromToWithPointerEvents(
  locator: Locator,
  from: { x: number; y: number },
  to: { x: number; y: number }
) {
  await locator.evaluate((element, payload) => {
    const pointerId = 1;
    const steps = 12;
    const dispatch = (
      target: EventTarget,
      type: string,
      point: { x: number; y: number },
      buttons: number
    ) => {
      if (window.PointerEvent) {
        target.dispatchEvent(
          new window.PointerEvent(type, {
            bubbles: true,
            composed: true,
            cancelable: true,
            pointerId,
            pointerType: 'mouse',
            isPrimary: true,
            button: 0,
            buttons,
            clientX: point.x,
            clientY: point.y,
          })
        );
        return;
      }
      target.dispatchEvent(
        new window.MouseEvent(type, {
          bubbles: true,
          composed: true,
          cancelable: true,
          button: 0,
          buttons,
          clientX: point.x,
          clientY: point.y,
        })
      );
    };

    dispatch(element, 'pointermove', payload.from, 0);
    dispatch(element, 'pointerdown', payload.from, 1);
    for (let step = 1; step <= steps; step += 1) {
      const progress = step / steps;
      const point = {
        x: payload.from.x + (payload.to.x - payload.from.x) * progress,
        y: payload.from.y + (payload.to.y - payload.from.y) * progress,
      };
      dispatch(window, 'pointermove', point, 1);
      dispatch(document, 'pointermove', point, 1);
      dispatch(element, 'pointermove', point, 1);
    }
    dispatch(window, 'pointerup', payload.to, 0);
    dispatch(document, 'pointerup', payload.to, 0);
    dispatch(element, 'pointerup', payload.to, 0);
  }, { from, to });
}

export async function dragLocatorBy(page: Page, locator: Locator, delta: { x: number; y: number }) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('Could not resolve locator bounding box for drag');
  }

  const from = {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  };
  const to = {
    x: from.x + delta.x,
    y: from.y + delta.y,
  };
  if (page.context().browser()?.browserType().name() === 'webkit') {
    await dragFromToWithPointerEvents(locator, from, to);
    return;
  }
  await dragMouseFromTo(page, from, to);
}

export async function resizeCardFromEast(page: Page, locator: Locator, deltaX: number) {
  await locator.scrollIntoViewIfNeeded();
  await expect(locator).toHaveClass(/isSelected/);
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('Could not resolve locator bounding box for resize');
  }

  const from = {
    x: box.x + box.width - 2,
    y: box.y + box.height / 2,
  };
  const to = {
    x: from.x + deltaX,
    y: from.y,
  };
  await dragMouseFromTo(page, from, to);
}

type DialogOptions = {
  accept?: boolean;
  messageIncludes?: string;
  promptText?: string;
};

export async function handleDialog(
  page: Page,
  trigger: () => Promise<unknown>,
  { accept = true, messageIncludes, promptText }: DialogOptions = {}
) {
  const dialogPromise = page.waitForEvent('dialog');
  const triggerPromise = trigger();
  const dialog = await dialogPromise;
  const matches = !messageIncludes || dialog.message().includes(messageIncludes);
  if (accept && matches) {
    await dialog.accept(promptText);
  } else {
    await dialog.dismiss();
  }
  await triggerPromise;
  if (messageIncludes) expect(dialog.message()).toContain(messageIncludes);
}

export async function exportProjectZip(page: Page, outputDir: string, fileName = 'project.sortboard.zip') {
  await openProjectMenu(page);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const download = await downloadPromise;
  const targetPath = path.join(outputDir, fileName);
  await download.saveAs(targetPath);
  return targetPath;
}

export async function importProjectZip(page: Page, filePath: string) {
  await page.getByTestId('project-import-input').setInputFiles(filePath);
  await expect(page.getByTestId('project-status')).toContainText('Project imported.');
}

export async function selectedProjectName(page: Page) {
  return (await page.getByRole('button', { name: 'Project menu', exact: true }).getAttribute('title')) || '';
}

export async function openProjectMenu(page: Page) {
  const trigger = page.getByRole('button', { name: 'Project menu', exact: true });
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
}
export async function openDisplay(page: Page) {
  const details = page.locator('.displaySettings');
  if (await details.getAttribute('open') === null) await details.locator('summary').click();
}
export async function openReplayView(page: Page) {
  const trigger = page.getByRole('button', { name: 'View', exact: true });
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
}

export async function testIdOf(locator: Locator) {
  const id = await locator.getAttribute('data-testid');
  if (!id) throw new Error('Expected locator to have a data-testid');
  return id;
}

export async function createTextCardProject(page: Page, count: number) {
  await openFreshApp(page);
  await openProjectMenu(page);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await expect(cards(page)).toHaveCount(0);
  const ids = [];
  for (let i = 0; i < count; i++) {
    await page.getByRole('button', { name: 'Text card', exact: true }).click();
    await expect(cards(page)).toHaveCount(i + 1);
    ids.push(await testIdOf(cards(page).nth(i)));
  }
  expect(new Set(ids).size).toBe(count);
  return ids;
}

type Point = { x: number; y: number };

export async function cardPoint(card: Locator): Promise<Point> {
  return card.evaluate((element) => {
    const transform = window.getComputedStyle(element).transform;
    if (!transform || transform === 'none') return { x: 0, y: 0 };
    const matrix = new DOMMatrixReadOnly(transform);
    return { x: matrix.m41, y: matrix.m42 };
  });
}

export function pointDistance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export async function settledCardPoint(card: Locator) {
  let previous: Point | null = null;
  let stableSamples = 0;
  await expect
    .poll(async () => {
      const current = await cardPoint(card);
      stableSamples = previous && pointDistance(previous, current) < 0.5 ? stableSamples + 1 : 0;
      previous = current;
      return stableSamples;
    }, { message: 'wait for the card position to settle' })
    .toBeGreaterThanOrEqual(2);
  return cardPoint(card);
}

export async function expectCardNear(card: Locator, expected: Point, tolerance = 5) {
  await expect
    .poll(async () => pointDistance(await cardPoint(card), expected), {
      message: `expected card near (${Math.round(expected.x)}, ${Math.round(expected.y)})`,
    })
    .toBeLessThanOrEqual(tolerance);
}

export async function seekReplay(page: Page, fraction: number) {
  const timeline = page.getByTestId('replay-timeline');
  await expect(timeline).toBeVisible();
  const box = await timeline.boundingBox();
  if (!box) {
    throw new Error('Missing replay timeline bounds');
  }

  const x = box.x + Math.max(1, Math.min(box.width - 1, box.width * fraction));
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
}

export async function seekReplayToEnd(page: Page) {
  const timeline = page.getByTestId('replay-timeline');
  await timeline.press('Home');
  await expect(timeline).toHaveAttribute('aria-valuenow', '0');
  const end = await timeline.getAttribute('aria-valuemax');
  expect(Number(end)).toBeGreaterThan(0);
  await timeline.press('End');
  await expect(timeline).toHaveAttribute('aria-valuenow', end!);
}

export async function waitForStableBox(locator: Locator, label: string, timeout?: number) {
  let previousKey = '';
  let stableSamples = 0;
  await expect
    .poll(async () => {
      const box = await locator.boundingBox();
      if (!box) {
        previousKey = '';
        stableSamples = 0;
        return false;
      }
      const key = [box.x, box.y, box.width, box.height].map(Math.round).join(':');
      stableSamples = key === previousKey ? stableSamples + 1 : 1;
      previousKey = key;
      return stableSamples >= 3;
    }, { timeout, message: `wait for ${label} to finish reflowing` })
    .toBe(true);
}
