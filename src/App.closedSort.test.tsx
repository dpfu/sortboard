/** @vitest-environment jsdom */
import { setupAppTests, renderAppReady, getActiveBoard } from './testFixtures/app';
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('framer-motion');

describe('App closed sort widgets', () => {
  setupAppTests();

  it('scaffolds a hidden source assignment and first category surface when switching to closed sort', async () => {
    await renderAppReady();
    const ids = (await getActiveBoard()).cards.map(c => c.id).sort();

    await userEvent.click(screen.getByRole('button', { name: 'Closed sort' }));

    await waitFor(async () => {
      const board = await getActiveBoard();
      const stage = board.workflow?.stages[0];
      const source = board.workflow?.widgets.find((widget) => widget.kind === 'source');
      const categories = board.workflow?.widgets.filter((widget) => widget.kind === 'category') || [];

      expect(board.sortConfig.type).toBe('closed');
      expect(board.workflow?.templateId).toBe('closed');
      expect(stage?.kind).toBe('closed-sort');
      expect(source).toBeTruthy();
      expect(categories).toHaveLength(1);
      expect(board.cards.map(c => c.id).sort()).toEqual(ids);
      expect(board.cards.every((card) => card.widgetAssignments?.[stage!.id]?.widgetId === source?.id)).toBe(true);
      expect(board.cards.every((card) => card.widgetAssignments?.[stage!.id]?.zoneId === 'content')).toBe(true);
      expect(board.stacks || []).toHaveLength(0);
    });

    expect(screen.getByRole('button', { name: 'Add category' })).toBeTruthy();
    expect(screen.queryByLabelText('Name')).toBeNull();
  });

  it('adds a closed-sort category widget from setup', async () => {
    await renderAppReady();

    await userEvent.click(screen.getByRole('button', { name: 'Closed sort' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Add category' }));

    await waitFor(async () => {
      const board = await getActiveBoard();
      expect(board.workflow?.widgets.filter((widget) => widget.kind === 'category')).toHaveLength(2);
    });

    expect(screen.getByLabelText('Name')).toBeTruthy();
  });

  it('assigns newly added setup cards into the closed-sort source widget', async () => {
    await renderAppReady();

    await userEvent.click(screen.getByRole('button', { name: 'Closed sort' }));
    const ids = new Set((await getActiveBoard()).cards.map(c => c.id));
    await userEvent.click(screen.getByRole('button', { name: 'Text card' }));

    await waitFor(async () => {
      const board = await getActiveBoard();
      const stage = board.workflow?.stages[0];
      const source = board.workflow?.widgets.find((widget) => widget.kind === 'source');
      expect(board.cards).toHaveLength(ids.size + 1);
      const added = board.cards.filter(card => !ids.has(card.id));
      expect(added).toHaveLength(1);
      const [newest] = added;
      expect(newest.kind).toBe('text');

      expect(stage).toBeTruthy();
      expect(source).toBeTruthy();
      expect(newest?.widgetAssignments?.[stage!.id]).toEqual({
        widgetId: source!.id,
        zoneId: 'content',
        order: expect.any(Number),
      });
    });
  });

  it('returns category cards to the source widget when deleting a target', async () => {
    const firstView = await renderAppReady();

    await userEvent.click(screen.getByRole('button', { name: 'Closed sort' }));

    const persist = await import('./persist');
    const activeProjectId = await persist.persistGetActiveProjectId();
    expect(activeProjectId).toBeTruthy();
    const board = await waitFor(async () => {
      const current = await getActiveBoard();
      expect(current.workflow?.templateId).toBe('closed');
      return current;
    });

    const stage = board!.workflow!.stages[0]!;
    const source = board!.workflow!.widgets.find((widget) => widget.kind === 'source')!;
    const category = board!.workflow!.widgets.find((widget) => widget.kind === 'category')!;
    const firstCard = board!.cards[0]!;

    await persist.persistPutBoard({
      ...board!,
      version: 2,
      cards: board!.cards.map((card, index) =>
        card.id !== firstCard.id
          ? card
          : {
              ...card,
              widgetAssignments: {
                ...(card.widgetAssignments || {}),
                [stage.id]: {
                  widgetId: category.id,
                  zoneId: 'content',
                  order: index,
                },
              },
            }
      ),
    });

    firstView.unmount();
    const secondView = await renderAppReady();

    await userEvent.click(screen.getByRole('button', { name: 'Closed sort' }));
    const categorySurface = await screen.findByTestId(`surface-sink-${category.id}-content`);
    await userEvent.click(categorySurface);
    await userEvent.click(screen.getByRole('button', { name: 'Remove category' }));

    await waitFor(() => {
      expect(secondView.container.querySelector(`[data-testid="surface-sink-${category.id}-content"]`)).toBeNull();
    });

    await waitFor(async () => {
      const updated = await persist.persistGetBoard(activeProjectId!);
      expect(updated?.workflow?.widgets.some((widget) => widget.id === category.id)).toBe(false);
      expect(updated?.cards.find((card) => card.id === firstCard.id)?.widgetAssignments?.[stage.id]).toEqual({
        widgetId: source.id,
        zoneId: 'content',
        order: expect.any(Number),
      });
    }, { timeout: 3000 });
  });

  it('renders board surfaces for closed sort in sort mode', async () => {
    await renderAppReady();

    await userEvent.click(screen.getByRole('button', { name: 'Closed sort' }));

    let sourceId = '';
    let categoryId = '';
    await waitFor(async () => {
      const board = await getActiveBoard();
      sourceId = board.workflow?.widgets.find((widget) => widget.kind === 'source')?.id || '';
      categoryId = board.workflow?.widgets.find((widget) => widget.kind === 'category')?.id || '';
      expect(sourceId).toBeTruthy();
      expect(categoryId).toBeTruthy();
    });

    await userEvent.click(screen.getByRole('button', { name: 'Start sorting' }));
    await screen.findByRole('button', { name: 'Finish sorting' });

    expect(await screen.findByTestId(`surface-work-area-${sourceId}`)).toBeTruthy();
    expect(await screen.findByTestId(`surface-sink-${categoryId}-content`)).toBeTruthy();
  });

  it('uses the shared board renderer for closed-sort replay', async () => {
    const firstView = await renderAppReady();

    await userEvent.click(screen.getByRole('button', { name: 'Closed sort' }));

    const persist = await import('./persist');
    const board = await waitFor(async () => {
      const current = await getActiveBoard();
      expect(current.workflow?.templateId).toBe('closed');
      return current;
    });

    const stage = board?.workflow?.stages[0];
    const source = board?.workflow?.widgets.find((widget) => widget.kind === 'source');
    const category = board?.workflow?.widgets.find((widget) => widget.kind === 'category');
    expect(stage).toBeTruthy();
    expect(source).toBeTruthy();
    expect(category).toBeTruthy();

    await persist.persistPutBoard({
      ...board!,
      version: 2,
      activeStageId: stage!.id,
      cards: board!.cards.map((card, index) => ({
        ...card,
        widgetAssignments: {
          ...(card.widgetAssignments || {}),
          [stage!.id]: {
            widgetId: category!.id,
            zoneId: 'content',
            order: index,
          },
        },
      })),
    });

    firstView.unmount();
    const view = await renderAppReady();

    await userEvent.click(screen.getByRole('button', { name: 'Start sorting' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Finish sorting' }));

    expect(await screen.findByText('Result')).toBeTruthy();
    expect(view.container.querySelector('.board')).toBeTruthy();
    expect(view.container.querySelector('.closedFixedBoard')).toBeNull();
    expect(view.container.querySelector('[data-testid^="closed-container-"]')).toBeNull();
    expect(await screen.findByTestId(`surface-work-area-${source!.id}`)).toBeTruthy();
    expect(await screen.findByTestId(`surface-sink-${category!.id}-content`)).toBeTruthy();
  });
});
