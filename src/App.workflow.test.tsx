/** @vitest-environment jsdom */
import { setupAppTests, renderAppReady, seedMixedAspectRatios } from './testFixtures/app';
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('framer-motion');

describe('App sorting workflow', () => {
  setupAppTests();

  it('starts sorting with auto-record and hides project controls in sorting mode', async () => {
    const { container } = await renderAppReady();
    const firstSetupCard = container.querySelector('.card') as HTMLElement;
    expect(firstSetupCard).toBeTruthy();
    await userEvent.click(firstSetupCard);
    expect(container.querySelector('.card.isSelected')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Start sorting' }));

    await screen.findByRole('button', { name: 'Discard this sort' });
    expect(screen.getByTestId('recording-status').textContent).toBe('Recording · 0 actions');
    expect(screen.queryByRole('button', { name: 'Project menu' })).toBeNull();
    expect(container.querySelector('.card--sort')).toBeTruthy();
    expect(container.querySelector('.card--setup')).toBeNull();
    expect(container.querySelector('.card.isSelected')).toBeNull();
    expect(container.querySelector('.card__chrome')).toBeNull();
  });

  it('keeps project controls accessible through the collapsed menu in replay', async () => {
    const { container } = await renderAppReady();
    await userEvent.click(screen.getByRole('button', { name: 'Start sorting' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Finish sorting' }));

    await screen.findByText('Result');
    const menu = screen.getByRole('button', { name: 'Project menu' });
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('button', { name: 'Export project' })).toBeTruthy();
    await userEvent.click(menu);
    expect(screen.getByLabelText('Select project')).toBeTruthy();
    for (const name of ['New', 'Rename', 'Delete', 'Export', 'Import']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    expect(container.querySelector('.card--sort')).toBeTruthy();
    expect(container.querySelector('.card__chrome')).toBeNull();
  });

  it('asks confirmation before leaving sorting and respects cancel/confirm', async () => {
    await renderAppReady();
    await userEvent.click(screen.getByRole('button', { name: 'Start sorting' }));

    const confirmSpy = vi.spyOn(window, 'confirm');
    confirmSpy.mockReturnValueOnce(false);
    await userEvent.click(await screen.findByRole('button', { name: 'Discard this sort' }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Finish sorting' })).toBeTruthy();

    confirmSpy.mockReturnValueOnce(true);
    await userEvent.click(screen.getByRole('button', { name: 'Discard this sort' }));
    await screen.findByRole('button', { name: 'Start sorting' });
  });

  it('deletes discarded in-progress session from persistence', async () => {
    await renderAppReady();
    await userEvent.click(screen.getByRole('button', { name: 'Start sorting' }));

    const persist = await import('./persist');
    const projectId = await persist.persistGetActiveProjectId();
    expect(projectId).toBeTruthy();

    await waitFor(async () => {
      const rows = await persist.persistListSessions(projectId!);
      expect(rows.length).toBeGreaterThan(0);
    }, { timeout: 3000 });

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await userEvent.click(await screen.findByRole('button', { name: 'Discard this sort' }));
    await screen.findByRole('button', { name: 'Start sorting' });

    await waitFor(async () => {
      const rows = await persist.persistListSessions(projectId!);
      expect(rows).toHaveLength(0);
    }, { timeout: 3000 });
  });

  it('applies as-is layout mode in sorting and replay', async () => {
    const firstRender = await renderAppReady();
    const [imageA, imageB] = await seedMixedAspectRatios();

    firstRender.unmount();
    const secondRender = await renderAppReady();
    await userEvent.click(screen.getByRole('button', { name: 'Start sorting' }));
    await screen.findByRole('button', { name: 'Discard this sort' });

    const sortCardA = secondRender.container.querySelector(`[data-testid="card-${imageA.id}"]`) as HTMLElement;
    const sortCardB = secondRender.container.querySelector(`[data-testid="card-${imageB.id}"]`) as HTMLElement;
    expect(sortCardA).toBeTruthy();
    expect(sortCardB).toBeTruthy();
    await waitFor(() => {
      expect(sortCardA.style.height).not.toBe(sortCardB.style.height);
    });

    await userEvent.click(screen.getByRole('button', { name: 'Finish sorting' }));
    await screen.findByText('Result');

    const replayCardA = secondRender.container.querySelector(`[data-testid="card-${imageA.id}"]`) as HTMLElement;
    const replayCardB = secondRender.container.querySelector(`[data-testid="card-${imageB.id}"]`) as HTMLElement;
    await waitFor(() => {
      expect(replayCardA.style.height).not.toBe(replayCardB.style.height);
    });
  });

  it('applies fixed 9:16 layout mode in sorting and replay', async () => {
    const firstRender = await renderAppReady();
    const persist = await import('./persist');
    const projectId = await persist.persistGetActiveProjectId();
    const board = await persist.persistGetBoard(projectId!);
    expect(board).toBeTruthy();

    await persist.persistPutBoard({
      ...board!,
      version: 2,
      cardLayoutMode: 'fixed-9-16',
      cards: [
        {
          id: 'img-portrait-1',
          kind: 'image',
          createdAt: 1,
          assetId: 'test-image-1',
          x: 20,
          y: 20,
          z: 1,
          meta: { name: 'Portrait 1', notes: '', tags: [], aspectRatio: 1.8 },
        },
        {
          id: 'txt-portrait-1',
          kind: 'text',
          createdAt: 2,
          x: 320,
          y: 20,
          z: 2,
          meta: { name: 'Card 2', notes: '', tags: [], frontText: 'Card 2', color: 'slate' },
        },
      ],
    });

    firstRender.unmount();
    const secondRender = await renderAppReady();
    await userEvent.click(screen.getByRole('button', { name: 'Start sorting' }));
    await screen.findByRole('button', { name: 'Discard this sort' });

    const sortCard = secondRender.container.querySelector('[data-testid="card-img-portrait-1"]') as HTMLElement;
    expect(sortCard).toBeTruthy();
    await waitFor(() => {
      expect(sortCard.style.height).toBe('427px');
    });

    await userEvent.click(screen.getByRole('button', { name: 'Finish sorting' }));
    await screen.findByText('Result');

    const replayCard = secondRender.container.querySelector('[data-testid="card-img-portrait-1"]') as HTMLElement;
    await waitFor(() => {
      expect(replayCard.style.height).toBe('427px');
    });
  });
});
