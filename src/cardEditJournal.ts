import { normalizePersistedCards, type PersistedBoardV1, type PersistedCardV1 } from './persist';
import type { CardMetadataV1 } from './types';

// A same-tab reload can interrupt an in-flight IndexedDB write. Keep pending
// text additions and the active edit in this tab. Media stays in IndexedDB.
const PENDING_CARD_META_EDIT_KEY = 'sortboard.pending-card-meta-edit.v1';

type PendingCardMetaEditV1 = {
  version: 1;
  boardId: string;
  cardId: string;
  updatedAt: number;
  meta: CardMetadataV1;
};

export function stagePendingCardMetaEdit(edit: Omit<PendingCardMetaEditV1, 'version'>) {
  try {
    const serialized = JSON.stringify({ version: 1, ...edit } satisfies PendingCardMetaEditV1);
    window.sessionStorage.setItem(PENDING_CARD_META_EDIT_KEY, serialized);
    return serialized;
  } catch {
    return null;
  }
}

export function readPendingCardMetaEdit(boardId: string) {
  try {
    const serialized = window.sessionStorage.getItem(PENDING_CARD_META_EDIT_KEY);
    if (!serialized) return null;
    const pending = JSON.parse(serialized) as Partial<PendingCardMetaEditV1>;
    if (
      pending.version !== 1 ||
      pending.boardId !== boardId ||
      typeof pending.cardId !== 'string' ||
      typeof pending.updatedAt !== 'number' ||
      !pending.meta ||
      typeof pending.meta.name !== 'string' ||
      typeof pending.meta.notes !== 'string' ||
      !Array.isArray(pending.meta.tags)
    ) {
      return null;
    }
    return { serialized, edit: pending as PendingCardMetaEditV1 };
  } catch {
    return null;
  }
}

export function clearPendingCardMetaEdit(serialized: string) {
  try {
    if (window.sessionStorage.getItem(PENDING_CARD_META_EDIT_KEY) === serialized) {
      window.sessionStorage.removeItem(PENDING_CARD_META_EDIT_KEY);
    }
  } catch {
    // IndexedDB remains the primary store when session storage is unavailable.
  }
}

// Several clicks can arrive before the first board transaction finishes.
const textKey = (boardId: string) => 'sortboard.pending-text.v1.' + boardId;

function pendingText(boardId: string) {
  try {
    const raw = sessionStorage.getItem(textKey(boardId));
    if (!raw) return;
    const { updatedAt, cards } = JSON.parse(raw);
    if (!Number.isFinite(updatedAt) || !Array.isArray(cards) || !cards.every(c => c.kind === 'text')) return;
    return { updatedAt: Number(updatedAt), cards: normalizePersistedCards(cards) };
  } catch {
    return;
  }
}

export function stageTextAddition(boardId: string, card: PersistedCardV1) {
  const cards = [...(pendingText(boardId)?.cards || []), card];
  try {
    sessionStorage.setItem(textKey(boardId), JSON.stringify({ updatedAt: Date.now(), cards }));
  } catch {
    // The normal board save still runs when session storage is disabled.
  }
}

export function recoverTextAdditions(board: PersistedBoardV1) {
  const pending = pendingText(board.id);
  if (!pending || pending.updatedAt < board.updatedAt) return board;
  const known = new Set(board.cards.map(card => card.id));
  const missing = pending.cards.filter(card => !known.has(card.id));
  return missing.length ? { ...board, cards: [...board.cards, ...missing] } : board;
}

export function clearTextAdditions(boardId: string) {
  try { sessionStorage.removeItem(textKey(boardId)); } catch { /* Storage unavailable. */ }
}
