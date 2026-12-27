import { test, expect, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs/promises';
import JSZip from 'jszip';
import { testStudy, testStudyArchive } from '../src/testFixtures/study';
import { activeProjectId, dragMouseFromTo, exportProjectZip, openFreshApp, resetAppState } from './helpers/app';

async function loadStudy(page: Page, archive?: Buffer) {
  await resetAppState(page); await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'Welcome to SortBoard' })).toBeVisible();
  const buffer = archive || Buffer.from(await testStudyArchive());
  await page.getByTestId('project-import-input').setInputFiles({ name: 'study.sortboard.zip', mimeType: 'application/zip', buffer });
  await expect(page.getByRole('button', { name: 'Start sorting', exact: true })).toBeVisible();
}
async function storedStudy(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('sortboard-mvp'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    const read = (name: string) => new Promise<any[]>((resolve, reject) => {
      const r = db.transaction(name).objectStore(name).getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    try { return { projects: await read('projects'), sessions: await read('sessions'), assets: (await read('assets')).length }; }
    finally { db.close(); }
  });
}

async function dragTo(page: Page, card: Locator, target: Locator) {
  await card.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  await card.hover();
  const a = await card.boundingBox();
  const b = await target.boundingBox();
  if (!a || !b) throw new Error('Missing card or target');
  await dragMouseFromTo(page, { x: a.x + a.width / 2, y: a.y + a.height / 2 },
    { x: b.x + b.width / 2, y: b.y + b.height / 2 },
    () => expect(card).toHaveClass(/isDragging/));
}

async function exportStudy(page: Page, file: string) {
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export study', exact: true }).click();
  await (await downloading).saveAs(file);
  return file;
}

async function expectStudyImages(page: Page) {
  const images = page.locator('[data-testid^="card-"] img');
  await expect(images).toHaveCount(12);
  await images.evaluateAll(nodes => Promise.all(nodes.map(n => (n as HTMLImageElement).decode())));
}

async function rankAll(page: Page, drag: boolean, count = 12) {
  await expect(page.locator('.layout--sort')).toBeVisible();
  await expect(page.locator('[data-testid^="card-"]')).toHaveCount(count);
  const remaining = () => page.locator('[data-testid^="qsort-lane-"] .boardSurface__count').evaluateAll(nodes => nodes.reduce((sum, n) => sum + Number(n.textContent), 0));
  const ids = await page.locator('[data-testid^="card-"]').evaluateAll(ns => ns.map(n => n.getAttribute('data-testid')!));
  const placements = new Map<string, number>();
  for (const id of ids) {
    const card = page.getByTestId(id);
    if (drag) {
      const slot = page.locator('.widgetBucket__slot:not(.is-occupied)').first();
      const column = await slot.evaluate(el =>
        [...document.querySelectorAll('.widgetBucket')].findIndex(bucket => bucket.contains(el)));
      expect(column).toBeGreaterThanOrEqual(0);
      placements.set(id.slice('card-'.length), column);
      await dragTo(page, card, slot);
    } else {
      await card.focus();
      for (const direction of ['ArrowDown', 'ArrowRight', 'ArrowLeft', 'ArrowUp']) {
        const before = await remaining();
        await page.keyboard.press(direction);
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        if (await remaining() !== before) break;
      }
    }
    await expect.poll(remaining).toBe(count - ids.indexOf(id) - 1);
  }
  return placements;
}

test('@smoke keeps Q-Sort places fixed when adding, removing and replacing images', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadStudy(page, process.env.SORTBOARD_STUDY_ARCHIVE ? await fs.readFile(process.env.SORTBOARD_STUDY_ARCHIVE) : undefined);
  await page.getByRole('button', { name: 'Start sorting', exact: true }).click();
  await expect(page.locator('[data-testid^="card-"]')).toHaveCount(12);
  const ids = await page.locator('[data-testid^="card-"]').evaluateAll(nodes => nodes.slice(0, 5).map(node => node.getAttribute('data-testid')!));
  const column = page.locator('[data-testid^="qsort-bucket-"]').nth(3);
  const drop = async (id: string, slot: number) => {
    await dragTo(page, page.getByTestId(id), column.locator('.widgetBucket__slot').nth(slot));
  };
  for (let i = 0; i < 3; i++) {
    await drop(ids[i], i);
    await expect(column.locator('.widgetBucket__meta')).toHaveText(`${i + 1} / 4`);
  }
  const before = await Promise.all(ids.slice(0, 3).map(id => page.getByTestId(id).boundingBox()));
  const lastSlot = await column.locator('.widgetBucket__slot').last().boundingBox();
  await drop(ids[3], 3);
  await expect(column.locator('.widgetBucket__meta')).toHaveText('4 / 4');
  await expect.poll(async () => {
    const placed = await page.getByTestId(ids[3]).boundingBox();
    return !!placed && !!lastSlot && Math.abs(placed.y + placed.height / 2 - lastSlot.y - lastSlot.height / 2) < 2;
  }, { message:'The new image must occupy the last empty place' }).toBe(true);
  for (const [i, id] of ids.slice(0, 3).entries()) {
    const after = await page.getByTestId(id).boundingBox();
    expect(after!.x).toBeCloseTo(before[i]!.x, 0);
    expect(after!.y).toBeCloseTo(before[i]!.y, 0);
  }
  await expect.poll(async () => (await storedStudy(page)).sessions[0].recording.segments.length).toBe(4);
  const saved = (await storedStudy(page)).sessions[0].recording;
  // Releasing over an occupied place in the same column must keep this ordering.
  await drop(ids[1], 0);
  await expect.poll(async () => {
    const card = await page.getByTestId(ids[1]).boundingBox();
    return !!card && Math.abs(card.y - before[1]!.y) < 1;
  }).toBe(true);
  await expect.poll(async () => {
    const { events, segments } = (await storedStudy(page)).sessions[0].recording;
    const rejected = events?.some((event: any) => event.type === 'drop-rejected'
      && event.path.length > 1 && event.cardId === ids[1].slice(5));
    return rejected ? segments : null;
  }).toEqual(saved.segments);
  const fixedIds = [ids[0], ids[2], ids[3]];
  const fixedPositions = await Promise.all(fixedIds.map(id => page.getByTestId(id).boundingBox()));
  const remove = async (id: string) => {
    const a = await page.getByTestId(id).boundingBox();
    const b = await page.locator('[data-testid^="qsort-lane-"]').first().boundingBox();
    await dragMouseFromTo(page, { x:a!.x + a!.width / 2, y:a!.y + a!.height / 2 }, { x:b!.x + b!.width / 2, y:b!.y + b!.height / 2 });
    await expect(column.locator('.widgetBucket__slot')).toHaveClass([/is-occupied/, /^widgetBucket__slot\s*$/, /is-occupied/, /is-occupied/]);
  };
  const expectFixed = async () => {
    for (const [i, id] of fixedIds.entries()) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box!.x).toBeCloseTo(fixedPositions[i]!.x, 0);
      expect(box!.y).toBeCloseTo(fixedPositions[i]!.y, 0);
    }
  };
  await remove(ids[1]);
  await expectFixed();
  await drop(ids[4], 1);
  await expect(column.locator('.widgetBucket__meta')).toHaveText('4 / 4');
  await expectFixed();
  const replacement = await page.getByTestId(ids[4]).boundingBox();
  expect(replacement!.y + replacement!.height / 2).toBeCloseTo(before[1]!.y + before[1]!.height / 2, 0);
  await remove(ids[4]);
  await expectFixed();
  await page.reload();
  await page.getByRole('button', { name:'Resume round 1', exact:true }).click();
  await expect(column.locator('.widgetBucket__meta')).toHaveText('3 / 4');
  await expect(column.locator('.widgetBucket__slot').nth(1)).not.toHaveClass(/is-occupied/);
  await expectFixed();
  await page.getByRole('button', { name:'Pause', exact:true }).click();
  await page.getByRole('button', { name:'Workspace', exact:true }).click();
  await page.getByRole('button', { name:/Recordings \(/ }).click();
  await page.getByTestId('replay-sessions').getByRole('button').first().click();
  await expect(column.locator('.widgetBucket__meta')).toHaveText('3 / 4');
  await expect(column.locator('.widgetBucket__slot').nth(1)).not.toHaveClass(/is-occupied/);
  for (const [i, slot] of [0, 2, 3].entries()) {
    const a = await page.getByTestId(fixedIds[i]).boundingBox();
    const b = await column.locator('.widgetBucket__slot').nth(slot).boundingBox();
    expect(Math.abs(a!.y + a!.height / 2 - b!.y - b!.height / 2)).toBeLessThan(2);
  }
});

test('@smoke authors a single-round Q-Sort in Setup with a custom task and scale, then replays its frozen design', async ({ page }, info) => {
  test.setTimeout(120000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openFreshApp(page);
  await page.getByRole('button', { name: 'Q-Sort', exact: true }).click();
  await page.getByRole('button', { name: 'Set up tasks and rounds', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Q-Sort design', exact: true });
  await editor.getByLabel('Round 1 title', { exact: true }).fill('Keep or discard');
  await editor.getByLabel('Task for round 1', { exact: true }).fill('Which of these images would you keep?');
  await editor.getByLabel('Left label', { exact: true }).fill('Discard');
  await editor.getByLabel('Middle label', { exact: true }).fill('Unsure');
  await editor.getByLabel('Right label', { exact: true }).fill('Keep');
  await editor.getByLabel('Scale positions', { exact: true }).selectOption('5');
  const count = await page.locator('[data-testid^="card-"]').count();
  await editor.getByLabel('Places at position 1', { exact: true }).fill('0');
  await editor.getByRole('button', { name: 'Save design', exact: true }).click();
  await expect(editor.getByRole('alert')).toContainText('places for');
  await editor.getByRole('button', { name: `Fit to ${count} cards`, exact: true }).click();
  await page.screenshot({ path: info.outputPath('qsort-design-editor.png') });
  await editor.getByRole('button', { name: 'Save design', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit Q-Sort design', exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Start sorting', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Which of these images would you keep?', exact: true })).toBeVisible();
  await expect(page.locator('.studyBoard__anchor').filter({ hasText: /^Discard$/ })).toBeVisible();
  await expect(page.locator('.studyBoard__anchor').filter({ hasText: /^Keep$/ })).toBeVisible();
  await expect(page.locator('.widgetBucket')).toHaveCount(5);
  await rankAll(page, false, count);
  await page.getByRole('button', { name: 'Finish round', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review your sort', exact: true })).toBeVisible();
  await expect(page.getByLabel('Comparison notes')).toHaveCount(0);
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Q-Sort design', exact: true }).click();
  await editor.getByLabel('Right label', { exact: true }).fill('Collect');
  await editor.getByLabel('Exercise language', { exact: true }).selectOption('de');
  await editor.getByLabel('Task for round 1', { exact: true }).fill('A different task for a later participant.');
  await editor.getByRole('button', { name: 'Save design', exact: true }).click();
  await page.getByRole('button', { name: /Recordings \(/ }).click();
  await page.getByTestId('replay-sessions').getByRole('button').first().click();
  await expect(page.getByRole('heading', { name: 'Which of these images would you keep?', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Which of these images would you keep?', exact: true })).toHaveAttribute('lang', 'en');
  await expect(page.locator('.studyBoard__anchor').filter({ hasText: /^Keep$/ })).toBeVisible();
  const stored = await storedStudy(page);
  expect(stored.sessions[0].recording.studyRound.design.anchors.agree).toBe('Keep');
  expect(stored.projects[0].study.anchors.agree).toBe('Collect');
});

test('authors three rounds with optional pre-sort and resumes the ranking stage before comparing all tasks', async ({ page }) => {
  test.setTimeout(120000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadStudy(page);
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Q-Sort design', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Q-Sort design', exact: true });
  await editor.getByRole('button', { name: 'Add round', exact: true }).click();
  await editor.getByLabel('Task for round 3', { exact: true }).fill('Which images would start a useful discussion?');
  await editor.getByLabel('Pre-sort before each round', { exact: true }).check();
  await editor.getByLabel('Group 1', { exact: true }).fill('More');
  await editor.getByLabel('Group 2', { exact: true }).fill('Less');
  await editor.getByRole('button', { name: 'Save design', exact: true }).click();
  await page.getByRole('button', { name: 'Start sorting', exact: true }).click();
  for (let round = 0; round < 3; round++) {
    await expect(page.getByRole('button', { name: 'Continue to Q-Sort', exact: true })).toBeVisible();
    const ids = await page.locator('[data-testid^="card-"]').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-testid')!));
    for (const [i, id] of ids.entries()) {
      await dragTo(page, page.getByTestId(id), page.locator('[data-testid^="surface-sink-"]').nth(i % 2));
    }
    await page.getByRole('button', { name: 'Continue to Q-Sort', exact: true }).click();
    await expect(page.locator('.boardSurface--study')).toHaveCount(1);
    await expect(page.locator('[data-testid^="qsort-lane-"]')).toHaveCount(2);
    if (round === 0) {
      await page.getByRole('button', { name: 'Pause', exact: true }).click();
      await page.reload();
      await page.getByRole('button', { name: 'Resume round 1', exact: true }).click();
      await expect(page.locator('.boardSurface--study')).toHaveCount(1);
      await expect(page.getByRole('button', { name: 'Continue to Q-Sort', exact: true })).toHaveCount(0);
    }
    await rankAll(page, true);
    await page.getByRole('button', { name: 'Finish round', exact: true }).click();
    if (round < 2) await page.getByRole('button', { name: `Continue to round ${round + 2}`, exact: true }).click();
  }
  await expect(page.locator('.studyCompareRound')).toHaveCount(3);
  await expect(page.locator('.studyCompareTile.is-selected')).toHaveCount(3);
  const stored = await storedStudy(page);
  expect(stored.sessions).toHaveLength(3);
  expect(stored.sessions.every((s: any) => s.recording.studyRound.completedAt && s.recording.segments.some((seg: any) => seg.type === 'stage-transition'))).toBe(true);
  await page.getByRole('button', { name: 'New participant', exact: true }).click();
  await beginHandover(page);
  expect((await storedStudy(page)).sessions).toHaveLength(3);
  await expect(page.getByRole('button', { name: 'Start sorting', exact: true })).toBeVisible();
});

test('creates a Q-Sort from blank with text cards and exports a restorable one-task design', async ({ page }, info) => {
  await resetAppState(page); await page.goto('/');
  await page.getByRole('button', { name: /Start with a blank project/ }).click();
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Text card', exact: true }).click();
    await expect(page.locator('[data-testid^="card-"]')).toHaveCount(i + 1);
  }
  await page.getByRole('button', { name: 'Q-Sort', exact: true }).click();
  await page.getByRole('button', { name: 'Set up tasks and rounds', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Q-Sort design', exact: true });
  await editor.getByLabel('Task for round 1', { exact: true }).fill('Rank these ideas by usefulness.');
  await editor.getByLabel('Scale positions', { exact: true }).selectOption('3');
  await editor.getByRole('button', { name: 'Save design', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.getByRole('button', { name: 'Start sorting', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Rank these ideas by usefulness.', exact: true })).toBeVisible();
  await rankAll(page, false, 3);
  await page.getByRole('button', { name: 'Finish round', exact: true }).click();
  await expect(page.locator('.studyComparePick .cardPreview__text')).toHaveCount(3);
  await expect(page.locator('.studyCompare__hero .cardPreview__text')).toHaveCount(1);
  const file = await exportStudy(page, info.outputPath('single-task-text.sortboard.zip'));
  const zip = await JSZip.loadAsync(await fs.readFile(file));
  const recorded = JSON.parse(await zip.file('sessions.json')!.async('string'))[0].recording;
  expect(recorded.studyRound.design.rounds).toHaveLength(1);
  expect(recorded.studyRound.design.scale.map((s: any) => s.capacity)).toEqual([1, 1, 1]);
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByTestId('project-import-input').setInputFiles(file);
  await expect(page.locator('.studyComparePick .cardPreview__text')).toHaveCount(3);
});

test('@smoke completes both guided rounds, preserves the first result, replays and exports a restorable study', async ({ page }, info) => {
  test.setTimeout(120000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await loadStudy(page);
  await page.screenshot({ path: info.outputPath('01-intro.png') });
  await page.getByRole('button', { name: 'Start sorting', exact: true }).click();
  await expect(page.locator('[data-testid^="qsort-lane-"]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Continue to Q-Sort' })).toHaveCount(0);
  await expectStudyImages(page);
  await page.locator('[data-testid^="card-"]').first().dblclick();
  await expect(page.getByTestId('image-preview-dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finish round', exact: true })).toBeDisabled();
  const firstPlaces = await rankAll(page, true);
  await page.screenshot({ path: info.outputPath('02-first-result.png') });
  await page.getByRole('button', { name: 'Finish round', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review this round' })).toBeVisible();
  const firstSaved = (await storedStudy(page)).sessions[0].recording;
  const names = new Map<string, string>(firstSaved.cardsAtStart.map((card: {id:string; meta:{name:string}}) => [card.id, card.meta.name]));
  await expect(page.locator('.studyRoundResult .studyResultImage > span')).toHaveText([...firstPlaces.keys()].map(id => names.get(id)!));
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await page.getByRole('button', { name: 'Replay round 1', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play recording', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Play recording', exact: true }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Back to study', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review this round', exact: true })).toBeVisible();
  expect((await storedStudy(page)).sessions[0].recording).toEqual(firstSaved);
  await page.getByRole('button', { name: 'Continue to round 2', exact: true }).click();
  await expect(page.locator('[data-testid^="qsort-lane-"] .boardSurface__count')).toHaveText('12');
  await expect(page.locator('.studySortPrompt')).toContainText('I can do something');
  const secondPlaces = await rankAll(page, true);
  await page.getByRole('button', { name: 'Finish round', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Compare both rounds' })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(page.locator('.studyComparePick')).toHaveCount(4);
  await page.getByRole('button', { name: 'Choose images', exact: true }).click();
  const chooser = page.getByRole('dialog', { name: 'Choose images to discuss' });
  await expect(chooser.getByRole('status')).toContainText('Deselect one to choose another.');
  await expect(chooser.getByRole('button', { name: 'Include image 05', exact: true })).toBeDisabled();
  await chooser.getByRole('button', { name: 'Include image 01', exact: true }).click();
  await chooser.getByRole('button', { name: 'Include image 05', exact: true }).click();
  await chooser.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Choose images', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Compare image 05', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Compare image 05', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Compare image 01', exact: true })).toHaveCount(0);
  const comparisonRecords = (await storedStudy(page)).sessions.map((s: any) => s.recording);
  const expectedScore = (round: number, id: string) =>
    testStudy.scale[[firstPlaces, secondPlaces][round].get(id)!].value;
  const selectedId = 'test-card-5';
  for (const [i, round] of testStudy.rounds.entries()) {
    const score = expectedScore(i, selectedId);
    const panel = page.locator('.studyCompareRound').nth(i);
    await expect(panel.locator('.studyCompareTile.is-selected')).toHaveAttribute('data-card-id', selectedId);
    await expect(panel.locator('.studyCompareRound__score')).toHaveText(score > 0 ? `+${score}` : String(score).replace('-', '−'));
    await expect(panel.locator('.studyCompareRound__prompt')).toHaveText(round.prompt);
  }
  await page.getByRole('button', { name: 'Enlarge image 05', exact: true }).click();
  await expect(page.getByTestId('image-preview-dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.screenshot({ path: info.outputPath('03-comparison.png'), fullPage: true });
  await page.getByRole('button', { name: /Replay round 1/ }).click();
  await expect(page.getByRole('button', { name: 'Play recording', exact: true })).toBeEnabled();
  await expect(page.locator('.widgetBucket__meta')).toHaveText(['1 / 1', '1 / 1', '2 / 2', '4 / 4', '2 / 2', '1 / 1', '1 / 1']);
  await expectStudyImages(page);
  await page.getByRole('button', { name: 'Play recording', exact: true }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Back to study', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Compare image 05', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Compare image 01', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Compare image 05', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Choose images', exact: true }).click();
  await chooser.getByRole('button', { name: 'Include image 03', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Choose images', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Compare image 03', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Choose images', exact: true }).click();
  await chooser.getByRole('button', { name: 'Include image 02', exact: true }).click();
  await chooser.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.locator('.studyComparePick')).toHaveCount(3);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.getByRole('button', { name: 'Choose images', exact: true })).toBeFocused();
  expect((await storedStudy(page)).sessions.map((s: any) => s.recording)).toEqual(comparisonRecords);
  const file = await exportStudy(page, info.outputPath('completed-study.sortboard.zip'));
  const zip = await JSZip.loadAsync(await fs.readFile(file));
  const recordings = JSON.parse(await zip.file('sessions.json')!.async('string')).map((s: any) => s.recording);
  expect(recordings).toHaveLength(2);
  expect(recordings.every((r: any) => r.surfaceLayoutVersion === 4)).toBe(true);
  const firstExported = recordings.find((r: any) => r.studyRound.id === 'importance');
  expect(JSON.stringify(firstExported.segments)).toBe(JSON.stringify(firstSaved.segments));
  expect(JSON.stringify(firstExported.cardsAtStart)).toBe(JSON.stringify(firstSaved.cardsAtStart));
  expect(firstExported.workflowAtStart).toEqual(firstSaved.workflowAtStart);
  expect(recordings.every((r: any) => r.studyRound.completedAt && r.segments.length === 12)).toBe(true);
  const initialOrders = recordings.map((r: any) => r.cardsAtStart.map((c: any) => c.id));
  expect([...initialOrders[0]].sort()).toEqual([...initialOrders[1]].sort()); expect(initialOrders[0]).not.toEqual(initialOrders[1]);
  expect(JSON.parse(await zip.file('assets.json')!.async('string'))).toHaveLength(12);
  const csv = (await zip.file('results.csv')!.async('string')).split('\r\n');
  expect(csv[0]).toBe('"image_id","image_number","Importance","Ability to act"');
  expect(csv.slice(1)).toEqual(Array.from({ length: 12 }, (_, i) => {
    const id = `test-card-${i + 1}`;
    return `"${id}","${String(i + 1).padStart(2, '0')}","${expectedScore(0, id)}","${expectedScore(1, id)}"`;
  }));
  expect(zip.file('image-credits.txt')).not.toBeNull();
  expect(zip.file('discussion-notes.txt')).toBeNull();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Compare both rounds' })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByTestId('project-import-input').setInputFiles(file);
  await expect(page.getByRole('heading', { name: 'Compare both rounds' })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await page.getByRole('button', { name: /Replay round 2/ }).click();
  await expect(page.locator('.widgetBucket__meta')).toHaveText(['1 / 1', '1 / 1', '2 / 2', '4 / 4', '2 / 2', '1 / 1', '1 / 1']);
  await page.getByRole('button', { name: 'Back to study', exact: true }).click();
  const beforeNew = await storedStudy(page);
  await page.getByRole('button', { name: 'New participant', exact: true }).click();
  await beginHandover(page);
  await expect(page.getByRole('button', { name: 'Start sorting', exact: true })).toBeVisible();
  const afterNew = await storedStudy(page);
  expect(afterNew.assets).toBe(beforeNew.assets);
  expect(afterNew.sessions).toHaveLength(beforeNew.sessions.length);
  expect(afterNew.projects).toHaveLength(beforeNew.projects.length + 1);
});

test('resumes an interrupted guided round after reload and pause without adding another recording', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadStudy(page);
  await page.getByRole('button', { name: 'Start sorting', exact: true }).click();
  const card = page.locator('[data-testid^="card-"]').first();
  await card.focus(); await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-testid^="qsort-lane-"] .boardSurface__count')).toHaveText('11');
  await page.reload();
  await page.getByRole('button', { name: 'Resume round 1', exact: true }).click();
  await expect(page.locator('[data-testid^="qsort-lane-"] .boardSurface__count')).toHaveText('11');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Round paused' })).toBeVisible();
  await expect(page.getByText('Your progress is saved in this browser.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Resume round 1', exact: true }).click();
  await expect(page.locator('[data-testid^="qsort-lane-"] .boardSurface__count')).toHaveText('11');
  expect((await storedStudy(page)).sessions).toHaveLength(1);
});

test('keeps a study round open when saving its completed result fails and safely retries', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadStudy(page);
  await page.getByRole('button', { name: 'Start sorting', exact: true }).click();
  await rankAll(page, false);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    (window as any).restoreStudySave = () => { IDBObjectStore.prototype.put = put; };
    IDBObjectStore.prototype.put = function(value, key) {
      if (this.name === 'sessions' && value.recording?.studyRound?.completedAt) throw new DOMException('Test full disk', 'QuotaExceededError');
      return key === undefined ? put.call(this, value) : put.call(this, value, key);
    };
  });
  await page.getByRole('button', { name: 'Finish round', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Could not save');
  await expect(page.getByRole('button', { name: 'Finish round', exact: true })).toBeEnabled();
  expect((await storedStudy(page)).sessions[0].recording.studyRound.completedAt).toBeUndefined();
  await page.evaluate(() => (window as any).restoreStudySave());
  await page.getByRole('button', { name: 'Finish round', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Continue to round 2', exact: true })).toBeVisible();
  expect((await storedStudy(page)).sessions[0].recording.studyRound.completedAt).toBeTruthy();
});

test('preserves a newly created text card across immediate reload', async ({ page }) => {
  await resetAppState(page); await page.goto('/');
  await page.getByRole('button', { name: /Start with a blank project/ }).click();
  await page.getByRole('button', { name: 'Text card', exact: true }).click();
  await expect(page.locator('[data-testid^="card-"]')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('[data-testid^="card-"]')).toHaveCount(1);
});

test('imports a prepared study once from its link and reuses the same project after reload', async ({ page }) => {
  await resetAppState(page);
  let requests = 0;
  await page.route('**/studies/test-study.sortboard.zip', async route => {
    requests++;
    await route.fulfill({ status: 200, contentType: 'application/zip', body: Buffer.from(await testStudyArchive()) });
  });
  await page.goto('/?study=test-study');
  await expect(page.getByRole('button', { name: 'Import project', exact: true })).toBeVisible();
  await page.getByTestId('project-import-input').setInputFiles({name:'invalid.zip', mimeType:'application/zip', buffer:Buffer.from('invalid archive')});
  await expect(page.getByRole('alert')).toContainText('Import failed. Choose an intact ZIP file exported by SortBoard.');
  await page.getByTestId('project-import-input').setInputFiles({name:'study.sortboard.zip', mimeType:'application/zip', buffer:Buffer.from(await testStudyArchive())});
  await expect(page.getByRole('button', { name: 'Start sorting', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Start sorting', exact: true })).toBeVisible();
  expect(requests).toBe(0);
  expect((await storedStudy(page)).projects).toHaveLength(1);
});

test('@smoke runs the German seminar study after one project import through comparison and export', async ({ page }, info) => {
  test.setTimeout(120000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  const buffer = process.env.SORTBOARD_STUDY_ARCHIVE ? await fs.readFile(process.env.SORTBOARD_STUDY_ARCHIVE) : Buffer.from(await testStudyArchive({
    ...testStudy, id:'climate-images', taskLanguage:'de', title:'Klimabilder',
    rounds:[{id:'importance', title:'Wichtigkeit', prompt:'Dieses Bild gibt mir das Gefühl, dass der Klimawandel wichtig ist.'},
      {id:'ability-to-act', title:'Handlungsmöglichkeit', prompt:'Dieses Bild gibt mir das Gefühl, dass ich etwas gegen den Klimawandel tun kann.'}],
  }));
  const initialZip = await JSZip.loadAsync(buffer);
  expect(JSON.parse(await initialZip.file('sessions.json')!.async('string'))).toEqual([]);
  expect(JSON.parse(await initialZip.file('project.json')!.async('string')).study.taskLanguage).toBe('de');
  await page.goto(`${process.env.SORTBOARD_SITE_PATH || ''}/?study=climate-images`);
  await expect(page.getByRole('button', { name: 'Import project', exact: true })).toBeVisible();
  await page.getByTestId('project-import-input').setInputFiles({name:'climate-images.sortboard.zip', mimeType:'application/zip', buffer});
  await expect(page.getByRole('heading', { name: 'Klimabilder', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Welcome to SortBoard' })).toHaveCount(0);
  await expect(page.locator('.studyPage')).toContainText('SortBoard nimmt weder Ton noch Bildschirm auf.');
  await expect(page.locator('.studyPage')).toContainText('Mit „Finish round“ schließt du die Runde ab.');
  await page.screenshot({ path: info.outputPath('seminar-01-introduction.png') });
  await page.getByRole('button', { name: 'Start sorting', exact: true }).click();
  await expect(page.locator('.studySortPrompt')).toContainText('dass der Klimawandel wichtig ist');
  await expect(page.locator('[data-testid^="card-"]')).toHaveCount(12);
  await expectStudyImages(page);
  // Wait for fullscreen resizing to settle before sending pointer input.
  // Firefox can switch between native and emulated dimensions during entry.
  await page.evaluate(() => new Promise<void>(resolve => {
    const ready = () => { window.removeEventListener('resize', reset); resolve(); };
    let timer = window.setTimeout(ready, 500);
    function reset() { clearTimeout(timer); timer = window.setTimeout(ready, 500); }
    window.addEventListener('resize', reset);
  }));
  await page.getByRole('button', { name: 'Controls', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Ist die Spalte voll, springt die Karte zurück.');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.screenshot({ path: info.outputPath('seminar-02-sorting.png') });
  await rankAll(page, true);
  await page.getByRole('button', { name: 'Finish round', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Runde besprechen', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(page.locator('.studyReflection img')).toHaveCount(12);
  await page.locator('.studyReflection img').evaluateAll(async nodes => { await Promise.all(nodes.map(n => (n as HTMLImageElement).decode())); });
  await page.locator('.studyReflection').screenshot({ path: info.outputPath('seminar-02-discussion.png') });
  await page.getByRole('button', { name: 'Replay round 1', exact: true }).click();
  await page.getByRole('button', { name: 'Play recording', exact: true }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Back to study', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Runde besprechen', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Continue to round 2', exact: true }).click();
  await expect(page.locator('.studySortPrompt')).toContainText('etwas gegen den Klimawandel tun kann');
  await rankAll(page, true);
  await page.getByRole('button', { name: 'Finish round', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Beide Runden vergleichen', exact: true })).toBeVisible();
  await expect(page.locator('.studyCompareRound')).toHaveCount(2);
  for (const round of await page.locator('.studyCompareRound').all()) {
    await expect(round.locator('.studyCompareTile')).toHaveCount(12);
    await expect(round.locator('.studyCompareTile img')).toHaveCount(12);
    await expect(round.locator('.studyCompareTile.is-selected')).toHaveCount(1);
  }
  await page.getByRole('button', { name: 'Compare image 03', exact: true }).click();
  await page.getByRole('button', { name: /Replay round 1/ }).click();
  await expect(page.locator('.studyReplayHint')).toContainText('Mit „Pause“ oder der Zeitleiste kannst du einzelne Schritte ansehen.');
  await expect(page.getByRole('button', { name: 'New sorting session', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Play recording', exact: true }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Back to study', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Beide Runden vergleichen', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Compare image 03', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Beide Runden vergleichen', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  const file = await exportStudy(page, info.outputPath('seminar-completed.sortboard.zip'));
  await expect(page.locator('.studyExported')).toContainText('Prüfe, ob die ZIP-Datei vollständig gespeichert wurde.');
  const zip = await JSZip.loadAsync(await fs.readFile(file));
  const recordings = JSON.parse(await zip.file('sessions.json')!.async('string'));
  expect(recordings).toHaveLength(2);
  expect(recordings.every((r: any) => r.recording.studyRound.completedAt && r.recording.segments.length === 12)).toBe(true);
  await page.screenshot({ path: info.outputPath('seminar-03-comparison.png'), fullPage: true });
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByTestId('project-import-input').setInputFiles(file);
  await expect(page.getByRole('heading', { name: 'Beide Runden vergleichen', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
});

test('keeps a second tab out of an active study and releases the workspace on close', async ({page,context}) => {
  await loadStudy(page);
  await page.getByRole('button', {name:'Start sorting', exact:true}).click();
  await page.getByRole('button', {name:'Pause', exact:true}).click();
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByRole('heading', {name:'SortBoard is open in another tab'})).toBeVisible();
  await expect(other.getByRole('button', {name:/Resume round/})).toHaveCount(0);
  await page.getByRole('button', {name:'Resume round 1'}).click();
  await rankAll(page, false);
  await page.getByRole('button', {name:'Finish round'}).click();
  await expect(page.getByRole('button', {name:'Continue to round 2'})).toBeVisible();
  await page.close();
  await other.reload();
  await expect(other.getByRole('button', {name:'Continue to round 2'})).toBeVisible();
  const saved = await storedStudy(other);
  expect(saved.sessions).toHaveLength(1);
  expect(saved.sessions[0].recording.segments).toHaveLength(12);
});

test('locks the study material from first start and offers an editable copy', async ({page}) => {
  await loadStudy(page);
  await page.getByRole('button', {name:'Start sorting', exact:true}).click();
  await page.getByRole('button', {name:'Pause', exact:true}).click();
  await page.reload();
  await page.getByRole('button', {name:'Workspace', exact:true}).click();
  await expect(page.getByText('Study cards are locked.', {exact:true})).toBeVisible();
  await expect(page.getByRole('button', {name:'Text card', exact:true})).toHaveCount(0);
  await expect(page.getByRole('button', {name:'Open sort', exact:true})).toBeDisabled();
  await expect(page.getByRole('button', {name:'Undo', exact:true})).toBeDisabled();
  await page.getByRole('button', {name:'Create editable copy'}).click();
  await expect(page.getByRole('button', {name:'Text card', exact:true})).toBeEnabled();
  expect((await storedStudy(page)).projects).toHaveLength(2);
  expect((await storedStudy(page)).sessions).toHaveLength(1);
});

test('returning from study replay cannot replace the imported board with another project', async ({page},info) => {
  await loadStudy(page);
  await page.getByRole('button', {name:'Start sorting', exact:true}).click();
  await rankAll(page, false);
  await page.getByRole('button', {name:'Finish round'}).click();
  await page.getByRole('button', {name:'Workspace', exact:true}).click();
  const originalId = await activeProjectId(page);
  const path = await exportProjectZip(page, info.outputDir, 'original.zip');
  const read = async (file:string) => {
    const zip = await JSZip.loadAsync(await fs.readFile(file));
    const json = async (name:string) => JSON.parse(await zip.file(name)!.async('string'));
    const recording = (await json('sessions.json'))[0].recording;
    const board = await json('board.json');
    expect((await json('assets.json')).length).toBe(12);
    expect(board.cards.map((c:any)=>c.assetId).sort()).toEqual(recording.cardsAtStart.map((c:any)=>c.assetId).sort());
    return {start:recording.createdAt, end:recording.studyRound.completedAt, csv:await zip.file('results.csv')!.async('string')};
  };
  const before = await read(path);
  await page.getByTestId('project-import-input').setInputFiles(path);
  await expect.poll(() => activeProjectId(page)).not.toBe(originalId);
  const importedId = await activeProjectId(page);
  await page.getByRole('button', {name:'Replay round 1'}).click();
  await page.getByRole('button', {name:'Back to study'}).click();
  expect(await activeProjectId(page)).toBe(importedId);
  await page.reload();
  await page.getByRole('button', {name:'Workspace', exact:true}).click();
  expect(await activeProjectId(page)).toBe(importedId);
  expect(await read(await exportProjectZip(page, info.outputDir, 'again.zip'))).toEqual(before);
});

test('allows just one writer without Web Locks, even on simultaneous open', async ({ context, page }) => {
  await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
  const second = await context.newPage();
  const tabs = [page, second];
  await Promise.all(tabs.map(tab => tab.goto('/')));
  const state = (tab: Page) => tab.getByRole('dialog', { name: 'Welcome to SortBoard' })
    .or(tab.getByRole('heading', { name: 'SortBoard is open in another tab' }));
  for (const tab of tabs) await expect(state(tab)).toBeVisible();
  const writer = await page.getByRole('dialog').isVisible() ? page : second;
  const waiting = writer === page ? second : page;
  await expect(writer.getByRole('dialog', { name: 'Welcome to SortBoard' })).toBeVisible();
  await expect(waiting.getByRole('heading', { name: 'SortBoard is open in another tab' })).toBeVisible();
  await writer.close();
  await waiting.getByRole('button', { name: 'Try again' }).click();
  await expect(waiting.getByRole('dialog', { name: 'Welcome to SortBoard' })).toBeVisible();
});

const returnCode = 'facilitator-123';

async function beginHandover(page: Page) {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('at least 6 characters');
  await expect(dialog).toContainText('cannot reset');
  await dialog.getByLabel('Return code').fill(returnCode);
  await dialog.getByLabel('Repeat code').fill(returnCode);
  await dialog.getByRole('button', { name: 'Start handover' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Workspace' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'End handover' })).toBeVisible();
}

test('protects participant and review screens across reloads and alternate study links', async ({ page }) => {
  test.setTimeout(60000);
  await loadStudy(page);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const confirm = async (action: string, code = returnCode) => {
    await click(action);
    await page.getByLabel('Return code').fill(code);
    await click(action === 'Review together' ? 'Open review' : 'Restore facilitator access');
  };
  const restricted = async () => {
    await expect(page.getByRole('button', { name: /Workspace|Export|Delete|New participant|Project menu|Recordings/ })).toHaveCount(0);
    await expect(page.getByTestId('project-import-input')).toHaveCount(0);
    await expect(page.getByText('For facilitators')).toHaveCount(0);
    await expect(page.getByText('Discussion prompts')).toHaveCount(0);
  };
  await click('Hand over to participant');
  await beginHandover(page);
  await restricted();
  await confirm('End handover', 'wrong-code');
  await expect(page.getByRole('alert')).toContainText('Incorrect');
  await click('Cancel');
  await page.goto('/?study=another-study');
  await expect(page.getByRole('button', { name: 'End handover' })).toBeVisible();
  await restricted();
  await click('Start sorting');
  await click('Pause');
  await page.reload();
  await click('Resume round 1');
  await rankAll(page, false);
  await click('Finish round');
  await expect(page.getByRole('button', { name: 'Review together' })).toBeVisible();
  await expect(page.getByText(/Hand the device back/)).toHaveCount(0);
  await expect(page.getByText(/Continue when you are ready/)).toBeVisible();
  await restricted();
  await expect(page.getByRole('button', { name: /Replay/ })).toHaveCount(0);
  await confirm('Review together');
  await click('Replay round 1');
  await expect(page.getByTestId('replay-sessions')).toHaveCount(0);
  await restricted();
  await click('Back to study');
  await expect(page.getByRole('button', { name: /Continue to/ })).toHaveCount(0);
  await click('Back to participant');
  await click('Continue to round 2');
  await rankAll(page, false);
  await click('Finish round');
  await confirm('Review together');
  await expect(page.locator('.studyCompareRound')).toHaveCount(2);
  await restricted();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Review together' })).toBeVisible();
  await expect(page.locator('.studyCompareRound')).toHaveCount(0);
  await confirm('End handover');
  await expect(page.getByRole('button', { name: 'Workspace' })).toBeVisible();
  const download = page.waitForEvent('download');
  await click('Export study');
  const zip = await JSZip.loadAsync(await fs.readFile(await (await download).path()));
  const files = Object.values(zip.files).filter(file => !file.dir);
  const metadata = ['manifest.json', 'sessions.json', 'project.json', 'board.json', 'assets.json', 'results.csv', 'image-credits.txt'];
  const images = files.filter(file => /^assets\/[\w-]+\.svg$/.test(file.name));
  expect(images).toHaveLength(12);
  expect(files.map(f => f.name).sort()).toEqual([...metadata, ...images.map(f => f.name)].sort());
  for (const file of files) {
    const content = await file.async('string');
    expect(content).not.toContain(returnCode);
    expect(content).not.toContain('verifier');
  }
  const recordings = JSON.parse(await zip.file('sessions.json')!.async('string'));
  expect(recordings[0].recording.events.map((e: any) => e.type)).toEqual(['pause', 'resume']);
});

test('keeps multiline questions and distinguishes even scales from a neutral midpoint', async ({ page }) => {
  await loadStudy(page);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Workspace');
  await click('Edit Q-Sort design');
  const dialog = page.getByRole('dialog');
  const questions = dialog.getByLabel(/Discussion questions/);
  const comparison = dialog.getByLabel(/Comparison questions/);
  await dialog.getByText('Introduction and discussion').click();
  for (const field of [questions, comparison]) {
    await field.fill('First?');
    await field.press('Enter');
    await field.press('Enter');
    await field.pressSequentially('Second?');
    await expect(field).toHaveValue('First?\n\nSecond?');
  }
  const positions = dialog.getByLabel('Scale positions', { exact: true });
  await dialog.getByLabel('Middle label').fill('Neutral');
  await positions.selectOption('4');
  await expect(dialog.getByLabel('Middle label')).toHaveCount(0);
  await positions.selectOption('5');
  await expect(dialog.getByLabel('Middle label')).toHaveValue('Neutral');
  await positions.selectOption('4');
  const first = dialog.getByLabel('Value at position 1', { exact: true });
  await first.fill('-1');
  await click('Save design');
  await expect(dialog.getByRole('alert')).toContainText('different value');
  await first.fill('-2');
  await click('Save design');
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await click('Workspace');
  await click('Edit Q-Sort design');
  await dialog.getByText('Introduction and discussion').click();
  for (const field of [questions, comparison]) await expect(field).toHaveValue('First?\nSecond?');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await click('Start sorting');
  await expect(page.locator('.widgetBucket__label')).toHaveText(['-2', '-1', '+1', '+2']);
  await expect(page.locator('.studyBoard__anchor')).toHaveText(['Disagree', '', '', 'Agree']);
  await expect(page.locator('.widgetBucket.is-center')).toHaveCount(0);
  await expect(page.getByTestId('recording-status')).toBeVisible();
  const design = (await storedStudy(page)).sessions[0].recording.studyRound.design;
  expect(design.scale.map((s: { value: number }) => s.value)).toEqual([-2, -1, 1, 2]);
  expect(design.discussionQuestions).toEqual(['First?', 'Second?']);
  expect(design.comparisonQuestions).toEqual(['First?', 'Second?']);
});

test('wraps long tasks and scale labels and preserves the grid through reload and ZIP replay', async ({ page }, info) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadStudy(page);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Workspace');
  await page.getByRole('button', { name: 'Edit Q-Sort design' }).first().click();
  const prompt = 'Consider how each image could encourage action in the community. '.repeat(5).trim();
  const left = 'Very unlikely to encourage any further action';
  const right = 'Very likely to encourage people to take action';
  await page.getByLabel('Task for round 1').fill(prompt);
  await page.getByLabel('Left label').fill(left);
  await page.getByLabel('Right label').fill(right);
  await page.getByLabel('Label at position 3', { exact: true }).fill('AReallyLongLabelWithoutSpaces');
  await click('Remove round 2');
  await click('Save design');
  const checkGeometry = async () => {
    const heading = page.getByRole('heading', { name: prompt });
    await expect(heading).toBeVisible();
    // The setup preview first renders at the default height, then measures wrapped text.
    await expect.poll(() => heading.evaluate(el => el.clientHeight)).toBeGreaterThan(72);
    await expect(page.locator('.studyBoard__anchor').first()).toHaveText(left);
    await expect(page.locator('.studyBoard__anchor').last()).toHaveText(right);
    const geometry = await page.locator('.boardSurface--study').evaluate(surface => {
      const title = surface.querySelector<HTMLElement>('.studyBoard__prompt')!;
      const headers = [...surface.querySelectorAll<HTMLElement>('.widgetBucket__footer')];
      const boxes = [title, ...headers, ...surface.querySelectorAll<HTMLElement>('.widgetBucket__label, .studyBoard__anchor')];
      const slots = [...surface.querySelectorAll<HTMLElement>('.widgetBucket__slot')];
      return {
        overflow: boxes.filter(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
          .map(el => [el.className, el.textContent?.slice(0, 20), el.clientWidth, el.scrollWidth, el.clientHeight, el.scrollHeight]),
        clear: headers.every(h => title.getBoundingClientRect().bottom <= h.getBoundingClientRect().top + 1 &&
          h.getBoundingClientRect().bottom <= Math.min(...slots.map(s => s.getBoundingClientRect().top)) + 1),
        positions: slots.map(s => [s.offsetLeft, s.offsetTop, s.offsetWidth, s.offsetHeight]),
      };
    });
    expect(geometry.overflow).toEqual([]);
    expect(geometry.clear).toBe(true);
    expect(geometry.positions).toHaveLength(12);
    return geometry.positions;
  };
  await checkGeometry();
  await click('Start sorting');
  await expect(page.getByTestId('recording-status')).toBeVisible();
  const live = await checkGeometry();
  await page.screenshot({ path: info.outputPath('long-labels.png') });
  await page.reload();
  await click('Resume round 1');
  expect(await checkGeometry()).toEqual(live);
  await rankAll(page, false);
  await click('Finish round');
  const downloading = page.waitForEvent('download');
  await click('Export study');
  const file = await (await downloading).path();
  const zip = await JSZip.loadAsync(await fs.readFile(file));
  const { studyTextLayout } = JSON.parse(await zip.file('sessions.json')!.async('string'))[0].recording;
  expect(studyTextLayout.promptHeight).toBeGreaterThan(72);
  expect(studyTextLayout.headerHeight).toBeGreaterThan(64);
  await page.setViewportSize({ width: 1440, height: 900 });
  await click('Workspace');
  await page.getByTestId('project-import-input').setInputFiles(file);
  await expect.poll(async () => (await storedStudy(page)).projects.length).toBe(2);
  await page.getByRole('button', { name: /Replay round 1/ }).click();
  expect(await checkGeometry()).toEqual(live);
  await expect(page.locator('.widgetBucket__slot.is-occupied')).toHaveCount(12);
});

test('blocks a Closed sort with impossible tags and allows a matching tag typed after a comma', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Start with a blank/ }).click();
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Text card');
  const card = page.locator('[data-testid^="card-"]').first();
  await card.click();
  await page.getByLabel('Tags', { exact: true }).fill('landscape');
  await click('Closed sort');
  const tags = page.getByLabel('Allowed tags', { exact: true });
  if (!await tags.isVisible()) await page.locator('[data-testid^="surface-sink-"]').first().press('Enter');
  await tags.fill('urban');
  const start = page.getByRole('button', { name: 'Start sorting', exact: true });
  await expect(start).toBeDisabled();
  await expect(start).toHaveAccessibleDescription(/No category accepts/);
  await expect.poll(async () => (await storedStudy(page)).sessions.length).toBe(0);
  await tags.pressSequentially(', Landscape');
  await expect(tags).toHaveValue('urban, Landscape');
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page.getByTestId('recording-status')).toBeVisible();
  await card.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Finish sorting' })).toBeEnabled();
});

test('protects edited scales, unique task names and visible position labels', async ({page}) => {
  await loadStudy(page);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Workspace');
  await click('Edit Q-Sort design');
  const field = (name: string) => page.getByLabel(name, {exact: true});
  await field('Round 2 title').fill('Round 2');
  await click('Remove round 1');
  await click('Add round');
  await expect(field('Round 2 title')).not.toHaveValue('Round 2');
  await field('Task for round 2').fill('Rank again');
  await field('Round 2 title').fill(' Round 2 ');
  await click('Save design');
  await expect(page.getByRole('alert')).toContainText('different title');
  await field('Round 2 title').fill('Again');
  await field('Label at position 1').fill('Custom');
  await field('Value at position 1').fill('-99');
  await field('Scale positions').selectOption('9');
  await field('Scale positions').selectOption('7');
  await expect(field('Label at position 1')).toHaveValue('Custom');
  await expect(field('Value at position 1')).toHaveValue('-99');
  await field('Label at position 2').fill(' Custom ');
  await click('Save design');
  await expect(page.getByRole('alert')).toContainText('different label');
  await field('Label at position 2').fill('+1');
  await click('Save design');
  await expect(page.getByRole('alert')).toContainText('different label');
  await field('Label at position 2').fill('Sometimes');
  await field('Left label').fill('Nie');
  await field('Pre-sort before each round').check();
  await field('Exercise language').selectOption('de');
  await expect(field('Left label')).toHaveValue('Nie');
  await expect(field('Right label')).toHaveValue('Stimme zu');
  await expect(field('Group 1')).toHaveValue('Mehr');
  await field('Group 1').fill('Oft');
  await click('Save design');
  await click('Study overview');
  await expect(page.locator('.studyPage')).toContainText(/Oft.*Weniger.*Continue to Q-Sort/);
});

test('requires facilitator release before revealing the next task only when configured', async ({page}) => {
  test.setTimeout(60000);
  await loadStudy(page);
  const click = (name: string) => page.getByRole('button', {name, exact:true}).click();
  await click('Workspace');
  await click('Edit Q-Sort design');
  await page.getByLabel(/Require facilitator approval/).check();
  await click('Save design');
  await click('Study overview');
  await click('Hand over to participant');
  await beginHandover(page);
  await click('Start sorting');
  await rankAll(page, false);
  await click('Finish round');
  const locked = async () => {
    await expect(page.getByText(/Hand the device back/)).toBeVisible();
    await expect(page.getByText(testStudy.rounds[1].prompt)).toHaveCount(0);
    await expect(page.getByRole('button', {name:'Continue to round 2'})).toHaveCount(0);
  };
  await locked();
  await page.reload();
  await locked();
  await click('Review together');
  await page.getByLabel('Return code').fill(returnCode);
  await click('Open review');
  await expect(page.getByText(testStudy.rounds[1].prompt)).toHaveCount(0);
  await expect(page.getByText(/The participant starts the round/)).toBeVisible();
  await click('Release round 2');
  await expect(page.getByText(testStudy.rounds[1].prompt)).toBeVisible();
  await expect(page.getByText('The facilitator has released the next round. Start when you are ready.')).toBeVisible();
  await click('Continue to round 2');
  await click('Pause');
  await page.reload();
  await click('Resume round 2');
  await expect(page.locator('.studySortPrompt')).toHaveText(testStudy.rounds[1].prompt);
});
