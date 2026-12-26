/** @vitest-environment jsdom */
import { setupAppTests, renderAppReady } from './testFixtures/app';
import type { PersistedBoardV1, PersistedSessionV1 } from './persist';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const putBoardHooks = vi.hoisted(() => ({
  before: null as null | ((board: PersistedBoardV1) => void | Promise<void>),
  after: null as null | ((board: PersistedBoardV1) => void | Promise<void>),
}));
const putSessionHooks = vi.hoisted(() => ({
  before: null as null | ((session: PersistedSessionV1) => void | Promise<void>),
  after: null as null | ((session: PersistedSessionV1) => void | Promise<void>),
}));

vi.mock('./persist', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./persist')>();
  return {
    ...actual,
    persistPutBoard: async (...args: Parameters<typeof actual.persistPutBoard>) => {
      const [board] = args;
      await putBoardHooks.before?.(board);
      await actual.persistPutBoard(...args);
      await putBoardHooks.after?.(board);
    },
    persistPutSession: async (session: Parameters<typeof actual.persistPutSession>[0]) => {
      await putSessionHooks.before?.(session);
      try {
        await actual.persistPutSession(session);
      } finally {
        await putSessionHooks.after?.(session);
      }
    },
  };
});

vi.mock('framer-motion');

let observedBoardWidth = 1200;
let observedBoardHeight = 800;

function boardCardName(board: { cards: Array<{ id: string; meta?: { name?: string } }> }, cardId: string) {
  return board.cards.find((card) => card.id === cardId)?.meta?.name;
}

function firstCardIdentity(container: HTMLElement) {
  const card = container.querySelector('.card') as HTMLElement;
  expect(card).toBeTruthy();
  const testId = card.getAttribute('data-testid') || '';
  expect(testId).toMatch(/^card-/);
  return { card, cardId: testId.slice('card-'.length), testId };
}

describe('App pending persistence', () => {
  setupAppTests({ size: () => ({ width: observedBoardWidth, height: observedBoardHeight }) });
  beforeEach(() => {
    observedBoardWidth = 1200;
    observedBoardHeight = 800;
  });

  afterEach(() => {
    putBoardHooks.before = null;
    putBoardHooks.after = null;
    putSessionHooks.before = null;
    putSessionHooks.after = null;
  });

  it('flushes the outgoing board to its own id before creating and switching projects', async () => {
    const view = await renderAppReady();
    const persist = await import('./persist');
    const originalProjectId = await persist.persistGetActiveProjectId();
    expect(originalProjectId).toBeTruthy();
    const { card, cardId, testId } = firstCardIdentity(view.container);

    await userEvent.click(card);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Saved in original project' } });
    await userEvent.click(screen.getByRole('button', { name: 'Project menu' }));
    await userEvent.click(screen.getByRole('button', { name: 'New' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Project menu' }) as HTMLButtonElement).disabled).toBe(false));

    await userEvent.click(screen.getByRole('button', { name: 'Project menu' }));
    const projectSelect = await screen.findByLabelText('Select project') as HTMLSelectElement;
    await waitFor(() => expect(projectSelect.value).not.toBe(originalProjectId));
    const newProjectId = projectSelect.value;
    const originalBoard = await persist.persistGetBoard(originalProjectId!);
    const newBoard = await persist.persistGetBoard(newProjectId);
    expect(boardCardName(originalBoard!, cardId)).toBe('Saved in original project');
    expect(newBoard?.cards).toHaveLength(0);

    await userEvent.selectOptions(projectSelect, originalProjectId!);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Project menu' }).getAttribute('title')).toBe('Test Project');
      expect(view.container.querySelector(`[data-testid="${testId}"]`)).toBeTruthy();
    });
    await userEvent.click(view.container.querySelector(`[data-testid="${testId}"]`) as HTMLElement);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Saved in original project');
  });

  it('persists the exact setup state before sorting changes mode', async () => {
    const view = await renderAppReady();
    const persist = await import('./persist');
    const projectId = await persist.persistGetActiveProjectId();
    const { card, cardId } = firstCardIdentity(view.container);

    await userEvent.click(card);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sorting start snapshot' } });
    await userEvent.click(screen.getByRole('button', { name: 'Start sorting' }));
    await screen.findByRole('button', { name: 'Finish sorting' });

    const board = await persist.persistGetBoard(projectId!);
    expect(boardCardName(board!, cardId)).toBe('Sorting start snapshot');
    await waitFor(async () => {
      const sessions = await persist.persistListSessions(projectId!);
      expect(sessions).toHaveLength(1);
      expect(sessions[0].recording.cardsAtStart.find(c => c.id === cardId)?.meta.name).toBe('Sorting start snapshot');
    });
  });

  it('keeps the finish marker when pagehide interrupts a pending save', async () => {
    await renderAppReady();
    const persist = await import('./persist');
    const projectId = await persist.persistGetActiveProjectId();
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    putSessionHooks.before = async session => {
      if (!session.recording.completedAt) await pending;
    };
    await userEvent.click(screen.getByRole('button', { name: 'Start sorting' }));
    const finish = await screen.findByRole('button', { name: 'Finish sorting' });
    fireEvent.click(finish);
    fireEvent(window, new Event('pagehide'));
    release();
    await waitFor(async () => {
      expect((await persist.persistListSessions(projectId!))[0]?.recording.completedAt).toBeTruthy();
    });
  });

  it('starts persistence before pagehide even when the board has no measurable size', async () => {
    observedBoardWidth = 0;
    observedBoardHeight = 0;
    const firstView = await renderAppReady();
    const persist = await import('./persist');
    const projectId = await persist.persistGetActiveProjectId();
    const { card, cardId, testId } = firstCardIdentity(firstView.container);

    await userEvent.click(card);
    const writes: string[] = [];
    putBoardHooks.before = board => {
      writes.push(board.cards.find(entry => entry.id === cardId)?.meta?.notes ?? '');
    };
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Survives immediate reload' } });
    expect(writes.at(-1)).toBe('Survives immediate reload');
    window.dispatchEvent(new Event('pagehide'));
    firstView.unmount();

    await waitFor(async () => {
      const board = await persist.persistGetBoard(projectId!);
      expect(board?.cards.find((entry) => entry.id === cardId)?.meta?.notes).toBe('Survives immediate reload');
    });

    const secondView = await renderAppReady();
    await waitFor(() => expect(secondView.container.querySelector(`[data-testid="${testId}"]`)).toBeTruthy());
    await userEvent.click(secondView.container.querySelector(`[data-testid="${testId}"]`) as HTMLElement);
    expect((screen.getByLabelText('Notes') as HTMLTextAreaElement).value).toBe('Survives immediate reload');
  });

  it('flushes the latest metadata when pagehide follows the input commit immediately', async () => {
    const firstView = await renderAppReady();
    const persist = await import('./persist');
    const projectId = await persist.persistGetActiveProjectId();
    const { card, cardId, testId } = firstCardIdentity(firstView.container);
    await userEvent.click(card);

    const writes: string[] = [];
    putBoardHooks.before = board => { writes.push(boardCardName(board, cardId) ?? ''); };
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Older in-flight snapshot' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Survives immediate reload' } });
    writes.length = 0;
    window.dispatchEvent(new Event('pagehide'));
    expect(writes).toContain('Survives immediate reload');
    firstView.unmount();
    await waitFor(async () => {
      const board = await persist.persistGetBoard(projectId!);
      expect(boardCardName(board!, cardId)).toBe('Survives immediate reload');
    });

    const secondView = await renderAppReady();
    await waitFor(() => expect(secondView.container.querySelector(`[data-testid="${testId}"]`)).toBeTruthy());
    await userEvent.click(secondView.container.querySelector(`[data-testid="${testId}"]`) as HTMLElement);

    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Survives immediate reload');
    const board = await persist.persistGetBoard(projectId!);
    expect(boardCardName(board!, cardId)).toBe('Survives immediate reload');
  });

  it('does not let an older in-flight save overwrite the snapshot exported afterward', async () => {
    let exportedZip: Blob | null = null;
    let releaseStale!: () => void;
    let releaseLatest!: () => void;
    let markStaleStarted!: () => void;
    let markStaleFinished!: () => void;
    let markLatestStarted!: () => void;
    let markLatestFinished!: () => void;
    const staleGate = new Promise<void>((resolve) => { releaseStale = resolve; });
    const latestGate = new Promise<void>((resolve) => { releaseLatest = resolve; });
    const staleStarted = new Promise<void>((resolve) => { markStaleStarted = resolve; });
    const staleFinished = new Promise<void>((resolve) => { markStaleFinished = resolve; });
    const latestStarted = new Promise<void>((resolve) => { markLatestStarted = resolve; });
    const latestFinished = new Promise<void>((resolve) => { markLatestFinished = resolve; });
    let cardId = '';

    vi.spyOn(URL, 'createObjectURL').mockImplementation((value: Blob | MediaSource) => {
      if (value instanceof Blob && value.type === 'application/zip') exportedZip = value;
      return 'blob:test-export';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    const view = await renderAppReady();
    const persist = await import('./persist');
    const projectId = await persist.persistGetActiveProjectId();
    const identity = firstCardIdentity(view.container);
    cardId = identity.cardId;
    await userEvent.click(identity.card);

    putBoardHooks.before = async (board) => {
      const name = boardCardName(board, cardId);
      if (name === 'Stale snapshot') {
        markStaleStarted();
        await staleGate;
      }
      if (name === 'Latest snapshot') {
        markLatestStarted();
        await latestGate;
      }
    };
    putBoardHooks.after = (board) => {
      const name = boardCardName(board, cardId);
      if (name === 'Stale snapshot') markStaleFinished();
      if (name === 'Latest snapshot') markLatestFinished();
    };

    try {
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Stale snapshot' } });
      await staleStarted;
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Latest snapshot' } });
      await userEvent.click(screen.getByRole('button', { name: 'Project menu' }));
      await userEvent.click(screen.getByRole('button', { name: 'Export' }));
      await latestStarted;
      releaseLatest();
      await latestFinished;
    } finally {
      releaseLatest();
      releaseStale();
    }
    await staleFinished;

    await waitFor(() => expect(exportedZip).toBeTruthy());
    const finalBoard = await persist.persistGetBoard(projectId!);
    expect(boardCardName(finalBoard!, cardId)).toBe('Latest snapshot');

    const zip = await JSZip.loadAsync(await exportedZip!.arrayBuffer());
    const boardRaw = await zip.file('board.json')?.async('string');
    const exportedBoard = JSON.parse(boardRaw!) as { cards: Array<{ id: string; meta?: { name?: string } }> };
    expect(boardCardName(exportedBoard, cardId)).toBe('Latest snapshot');
  });

  it('keeps the newest camera checkpoint when an older write completes afterward', async () => {
    await renderAppReady();
    const persist = await import('./persist');
    const projectId = await persist.persistGetActiveProjectId();
    await userEvent.click(screen.getByRole('button', { name: 'Start sorting' }));
    await screen.findByRole('button', { name: 'Finish sorting' });
    await waitFor(async () => expect(await persist.persistListSessions(projectId!)).toHaveLength(1));

    let releaseOld!: () => void;
    let oldStarted!: () => void;
    let oldFinished!: () => void;
    const gate = new Promise<void>(resolve => { releaseOld = resolve; });
    const started = new Promise<void>(resolve => { oldStarted = resolve; });
    const finished = new Promise<void>(resolve => { oldFinished = resolve; });
    let blocked = false;
    putSessionHooks.before = async (session) => {
      if (!blocked && session.recording.cameraTrack?.at(-1)?.viewportW === 1301) {
        blocked = true;
        oldStarted();
        await gate;
      }
    };
    putSessionHooks.after = session => {
      if (session.recording.cameraTrack?.at(-1)?.viewportW === 1301) oldFinished();
    };

    const width = window.innerWidth;
    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1301 });
      fireEvent(window, new Event('resize'));
      fireEvent(window, new Event('pagehide'));
      await started;
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1401 });
      fireEvent(window, new Event('resize'));
      fireEvent(window, new Event('pagehide'));
      await waitFor(async () => {
        expect((await persist.persistListSessions(projectId!))[0].recording.cameraTrack?.at(-1)?.viewportW).toBe(1401);
      });
      releaseOld();
      await finished;
      await waitFor(async () => {
        const track = (await persist.persistListSessions(projectId!))[0].recording.cameraTrack!;
        expect(track.at(-1)?.viewportW).toBe(1401);
        expect(track.some(frame => frame.viewportW === 1301)).toBe(true);
      });
    } finally {
      releaseOld();
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    }
  });
});
