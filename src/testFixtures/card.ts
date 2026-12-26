import type { CardData } from '../types';

export function makeCard(id: string): CardData {
  return {
    id, kind: 'text', createdAt: 1, x: 0, y: 0, z: 1,
    meta: { name: id, notes: '', tags: [], frontText: id, color: 'slate' },
  };
}
