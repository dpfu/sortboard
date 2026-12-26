/** @vitest-environment jsdom */
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import * as storage from './persist';
import { getActiveBoard, renderAppReady, setupAppTests } from './testFixtures/app';

vi.mock('framer-motion');

function holdNextSave() {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const put = storage.persistPutBoard;
  const writes = vi.spyOn(storage, 'persistPutBoard').mockImplementationOnce(async (...args) => {
    await gate;
    await put(...args);
  });
  return { release, writes };
}

describe('Setup while IndexedDB writes are pending', () => {
  setupAppTests();

  it('keeps both additions when the first text card is still saving', async () => {
    const { container } = await renderAppReady();
    const before = (await getActiveBoard()).cards.length;
    const add = screen.getByRole('button', { name: 'Text card' });
    const { release, writes } = holdNextSave();
    try {
      fireEvent.click(add);
      await waitFor(() => expect(writes).toHaveBeenCalled());
      fireEvent.click(add);
    } finally { release(); }
    await waitFor(async () => expect((await getActiveBoard()).cards).toHaveLength(before + 2));
    expect(container.querySelectorAll('.card')).toHaveLength(before + 2);
    const added = (await getActiveBoard()).cards.slice(-2);
    expect(new Set(added.map(card => card.id)).size).toBe(2);
    expect(added.map(card => card.kind)).toEqual(['text', 'text']);
  });

  it('never retries a failed metadata write over a newer edit', async () => {
    await renderAppReady();
    const { cards } = await getActiveBoard();
    await userEvent.click(screen.getByTestId('card-' + cards[0].id));
    const name = screen.getByLabelText('Name');
    let reject!: (error: Error) => void;
    const pending = new Promise<void>((_, fail) => { reject = fail; });
    const writes = vi.spyOn(storage, 'persistPutBoard').mockReturnValueOnce(pending);
    const error = vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    fireEvent.change(name, { target: { value: 'Older' } });
    fireEvent.change(name, { target: { value: 'Newer' } });
    await waitFor(async () => expect((await getActiveBoard()).cards[0].meta.name).toBe('Newer'));
    await act(async () => reject(new Error('Delayed write failed')));
    expect(error).toHaveBeenCalledWith(expect.stringContaining('metadata edit'), expect.any(Error));
    expect(writes.mock.calls.map(([board]) => board.cards[0].meta.name)).toEqual(['Older', 'Newer']);
    expect((await getActiveBoard()).cards[0].meta.name).toBe('Newer');
  });

  it('locks the selected workflow until the prepared board is committed', async () => {
    await renderAppReady();
    await userEvent.click(screen.getByRole('button', { name: 'Closed sort' }));
    const { release } = holdNextSave();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Start sorting' }));
      const change = screen.getByRole('button', { name: 'Q-Sort' }) as HTMLButtonElement;
      expect(change.disabled).toBe(true);
      fireEvent.click(change);
    } finally { release(); }
    const finish = await screen.findByRole('button', { name: 'Finish sorting' }) as HTMLButtonElement;
    expect(finish.disabled).toBe(true);
    expect((await getActiveBoard()).sortConfig.type).toBe('closed');
  });

  it('keeps the text front in sync across a space until independently edited', async () => {
    await renderAppReady();
    await userEvent.click(screen.getByRole('button', { name: 'Text card' }));
    const card = await waitFor(async () => {
      const text = (await getActiveBoard()).cards.find(item => item.kind === 'text');
      if (!text) throw new Error('Missing new text card');
      return screen.getByTestId('card-' + text.id);
    });
    await userEvent.click(card);
    const name = screen.getByLabelText('Name');
    const front = screen.getByLabelText('Text on card') as HTMLInputElement;
    await userEvent.clear(name);
    await userEvent.type(name, 'Blue sky');
    expect(front.value).toBe('Blue sky');
    fireEvent.change(front, { target: { value: 'Custom text' } });
    fireEvent.change(name, { target: { value: 'Clouds' } });
    expect(front.value).toBe('Custom text');
  });
});

describe('Shared media', () => {
  setupAppTests();

  it('keeps Setup usable when loading a recording fails and lets the user retry', async () => {
    const board = await getActiveBoard();
    await storage.persistPutBoard({ ...board, cards: board.cards.slice(0, 2) });
    await renderAppReady();
    const click = async (name: string) => userEvent.click(await screen.findByRole('button', { name }));
    await click('Start sorting');
    await click('Finish sorting');
    await click('Setup');
    await userEvent.click(await screen.findByTestId('card-' + board.cards[0].id));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await click('Delete card');
    const read = vi.spyOn(storage, 'persistGetAsset').mockRejectedValueOnce(new Error('Storage unavailable'));
    await click('Recordings (1)');
    await screen.findByText('Could not open the replay. Please try again.');
    expect(read).toHaveBeenCalledWith(board.cards[0].assetId);
    expect(screen.getByRole('button', { name: 'Start sorting' })).toBeTruthy();
    await click('Recordings (1)');
    await screen.findByText('Result');
    expect(screen.getByTestId('card-' + board.cards[0].id).querySelector('img')?.src).toMatch(/^blob:/);
  });

  it('keeps a shared image alive until its last card is removed', async () => {
    const board = await getActiveBoard();
    const [first, second] = board.cards;
    await storage.persistPutBoard({ ...board, cards: [first, { ...second, assetId: first.assetId }] });
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await renderAppReady();
    const image = (id: string) => screen.getByTestId('card-' + id).querySelector('img')!;
    const src = image(first.id).src;
    expect(src).toMatch(/^blob:/);
    expect(image(second.id).src).toBe(src);
    const remove = async (id: string) => {
      await userEvent.click(screen.getByTestId('card-' + id));
      await userEvent.click(screen.getByRole('button', { name: 'Delete card' }));
    };
    await remove(first.id);
    expect(image(second.id).src).toBe(src);
    expect(revoke).not.toHaveBeenCalledWith(src);
    await remove(second.id);
    expect(revoke.mock.calls).toEqual([[src]]);
    await waitFor(async () => expect((await getActiveBoard()).cards).toHaveLength(0));
  });
});
