/** @vitest-environment jsdom */
import { setupAppTests, renderAppReady, mockRectForCard } from './testFixtures/app';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('framer-motion');

function resizeFromEastEdge(card: HTMLElement, pointerId: number, deltaX: number) {
  const { left, top, width, height } = mockRectForCard(card, 140, 120);
  const edgeX = left + width - 2;
  const midY = top + height / 2;
  fireEvent.pointerDown(card, { pointerId, button: 0, clientX: edgeX, clientY: midY });
  fireEvent.pointerMove(window, { pointerId, clientX: edgeX + deltaX, clientY: midY });
  fireEvent.pointerUp(window, { pointerId, clientX: edgeX + deltaX, clientY: midY });
}

describe('App setup card size slider', () => {
  setupAppTests();

  it('shows the card size slider in setup only', async () => {
    await renderAppReady();
    expect(screen.getByLabelText('Card size')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Start sorting' }));
    await screen.findByRole('button', { name: 'Finish sorting' });
    expect(screen.queryByLabelText('Card size')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Finish sorting' }));
    await screen.findByText('Result');
    expect(screen.queryByLabelText('Card size')).toBeNull();
  });

  it('updates rendered card size and persists it across reload', async () => {
    const firstRender = await renderAppReady();
    const slider = screen.getByLabelText('Card size') as HTMLInputElement;
    const firstCard = firstRender.container.querySelector('.card') as HTMLElement;
    expect(firstCard.style.width).toBe('240px');

    fireEvent.change(slider, { target: { value: '304' } });

    await waitFor(() => {
      expect((screen.getByLabelText('Card size') as HTMLInputElement).value).toBe('304');
      expect((firstRender.container.querySelector('.card') as HTMLElement).style.width).toBe('304px');
      expect((firstRender.container.querySelector('.card') as HTMLElement).style.height).toBe('171px');
    });

    const persist = await import('./persist');
    const projectId = await persist.persistGetActiveProjectId();
    await waitFor(async () => {
      const board = await persist.persistGetBoard(projectId!);
      expect(board?.cardW).toBe(304);
      expect(board?.cardH).toBe(171);
    }, { timeout: 3000 });

    firstRender.unmount();
    const secondRender = await renderAppReady();
    await waitFor(() => {
      expect((screen.getByLabelText('Card size') as HTMLInputElement).value).toBe('304');
      expect((secondRender.container.querySelector('.card') as HTMLElement).style.width).toBe('304px');
      expect((secondRender.container.querySelector('.card') as HTMLElement).style.height).toBe('171px');
    });
  });

  it('undoes a whole slider drag and can redo its final value', async () => {
    await renderAppReady();
    const slider = screen.getByLabelText('Card size') as HTMLInputElement;
    const initial = slider.value;
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: '280' } });
    fireEvent.change(slider, { target: { value: '304' } });
    fireEvent.lostPointerCapture(slider);
    await userEvent.click(screen.getByRole('button', {name: 'Undo resize cards'}));
    await waitFor(() => expect(slider.value).toBe(initial));
    await userEvent.click(screen.getByRole('button', {name: 'Redo resize cards'}));
    await waitFor(() => expect(slider.value).toBe('304'));
  });

  it('keeps per-card resize scale when global card size changes', async () => {
    const view = await renderAppReady();
    const cards = Array.from(view.container.querySelectorAll('.card')) as HTMLElement[];
    expect(cards.length).toBeGreaterThan(1);

    const firstCard = cards[0];
    const secondCard = cards[1];
    await userEvent.click(firstCard);
    resizeFromEastEdge(firstCard, 9, 60);

    await waitFor(() => {
      expect(firstCard.style.width).toBe('300px');
      expect(secondCard.style.width).toBe('240px');
    });

    const slider = screen.getByLabelText('Card size') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '280' } });

    await waitFor(() => {
      expect(firstCard.style.width).toBe('350px');
      expect(secondCard.style.width).toBe('280px');
    });
  });
});
