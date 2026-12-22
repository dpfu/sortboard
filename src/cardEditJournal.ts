import type { CardMetadataV1 } from './types';

// A same-tab reload can interrupt an in-flight IndexedDB write. Journal only
// the active metadata edit synchronously; media blobs remain in IndexedDB.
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
