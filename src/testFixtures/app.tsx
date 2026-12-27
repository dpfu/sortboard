import 'fake-indexeddb/auto';
import { cleanup, configure, getConfig, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { seedTestProject } from './project';

export function setupAppTests({ seed = true, size = () => ({ width: 1200, height: 800 }) } = {}) {
  beforeAll(() => {
    const { asyncUtilTimeout } = getConfig();
    configure({ asyncUtilTimeout: 5000 });
    const observer = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class implements ResizeObserver {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        this.callback([{ target, contentRect: size() } as ResizeObserverEntry], this);
      }
      unobserve() {}
      disconnect() {}
    };
    const create = 'createObjectURL' in URL;
    const revoke = 'revokeObjectURL' in URL;
    URL.createObjectURL ??= () => `blob:test-${Math.random()}`;
    URL.revokeObjectURL ??= () => undefined;
    return () => {
      configure({ asyncUtilTimeout });
      globalThis.ResizeObserver = observer;
      if (!create) Reflect.deleteProperty(URL, 'createObjectURL');
      if (!revoke) Reflect.deleteProperty(URL, 'revokeObjectURL');
    };
  });

  beforeEach(async () => {
    sessionStorage.clear();
    vi.spyOn(window, 'confirm').mockImplementation(message => {
      if (message?.startsWith('Finish without moving')) return true;
      throw new Error('Unexpected confirmation: ' + message);
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const persist = await import('../persist');
    await persist.persistDeleteAll();
    if (seed) await seedTestProject();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
}

export async function renderAppReady() {
  const { default: App } = await import('../App');
  const view = render(<App />);
  await waitFor(() => {
    const button = screen.getByRole('button', { name: 'Start sorting' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });
  return view;
}

export async function getActiveBoard() {
  const persist = await import('../persist');
  const projectId = await persist.persistGetActiveProjectId();
  if (!projectId) throw new Error('missing active project id');
  const board = await persist.persistGetBoard(projectId);
  if (!board) throw new Error('missing active board');
  return board;
}

export async function seedMixedAspectRatios() {
  const persist = await import('../persist');
  const board = await getActiveBoard();
  const cards = ['a', 'b'].map((key, index) => ({
    id: `img-${key}`, kind: 'image' as const, assetId: `asset-${key}`,
    createdAt: index + 1, x: 20 + 300 * index, y: 20, z: index + 1,
    meta: { name: `Image ${key.toUpperCase()}`, notes: '', tags: [], aspectRatio: index + 1 },
  }));
  for (const card of cards) {
    await persist.persistPutAsset(card.assetId, new Blob([card.id], { type: 'image/png' }), 'image/png');
  }
  await persist.persistPutBoard({ ...board, cardLayoutMode: 'as-is', cards });
  return cards;
}

export function mockRectForCard(card: HTMLElement, left = 120, top = 100) {
  const width = Number.parseFloat(card.style.width) || 240;
  const height = Number.parseFloat(card.style.height) || 135;
  vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, top, width, height));
  return { left, top, width, height };
}
