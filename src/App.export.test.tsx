/** @vitest-environment jsdom */
import { setupAppTests, renderAppReady } from './testFixtures/app';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('framer-motion');

describe('App project export', () => {
  setupAppTests();

  it('exports edited card metadata in the project archive', async () => {
    let exportedZip: Blob | null = null;
    let objectUrlCount = 0;

    vi.spyOn(URL, 'createObjectURL').mockImplementation((value: Blob | MediaSource) => {
      if (value instanceof Blob && value.type === 'application/zip') {
        exportedZip = value;
      }
      return `blob:test-${objectUrlCount += 1}`;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    const { container } = await renderAppReady();
    const firstCard = container.querySelector('.card') as HTMLElement;
    expect(firstCard).toBeTruthy();

    await userEvent.click(firstCard);
    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Exported Name' } });
    expect(nameInput.value).toBe('Exported Name');

    await userEvent.click(screen.getByRole('button', { name: 'Project menu' }));
    await userEvent.click(screen.getByRole('button', { name: 'Export' }));

    await waitFor(() => {
      expect(exportedZip).toBeTruthy();
    });

    const zip = await JSZip.loadAsync(await exportedZip!.arrayBuffer());
    const boardRaw = await zip.file('board.json')?.async('string');
    expect(boardRaw).toBeTruthy();
    const board = JSON.parse(boardRaw!) as { cards: Array<{ meta?: { name?: string } }> };
    expect(board.cards.some((card) => card.meta?.name === 'Exported Name')).toBe(true);
  });
});
