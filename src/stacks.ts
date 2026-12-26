import type { CardData, StackData, StackSortKey } from './types';

const DEFAULT_STACK_STEP_PX = 6;
const DEFAULT_STACK_SPAN = 8;
const DEFAULT_STACK_DROP_THRESHOLD = 0.2;

export type PlacementResolver = (
  card: CardData,
  x: number,
  y: number,
) => { x: number; y: number; w: number; h: number };

export type CardBounds = { x: number; y: number; w: number; h: number };

export type StackMutationResult = {
  cards: CardData[];
  stacks: StackData[];
};

export type DropStackTarget =
  | { type: 'stack'; stackId: string; overlapRatio: number }
  | { type: 'card'; cardId: string; overlapRatio: number }
  | null;

function stackOrderValue(card: CardData) {
  return card.stackOrder ?? Number.MAX_SAFE_INTEGER;
}

export function compareStackMembers(a: CardData, b: CardData) {
  return (
    stackOrderValue(a) - stackOrderValue(b) ||
    b.z - a.z ||
    a.createdAt - b.createdAt ||
    a.id.localeCompare(b.id)
  );
}

function normalizeCardStackFields(card: CardData, stackId?: string, stackOrder?: number): CardData {
  return { ...card, stackId, stackOrder };
}

function selectedCards(cards: CardData[], ids: string[]) {
  const selected = new Set(ids);
  return cards.filter(card => selected.has(card.id));
}

function stackNameSort(a: CardData, b: CardData) {
  return (
    a.meta.name.localeCompare(b.meta.name, undefined, { sensitivity: 'base' }) ||
    a.createdAt - b.createdAt ||
    a.id.localeCompare(b.id)
  );
}

function stackCreatedSort(a: CardData, b: CardData) {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

function fisherYates<T>(source: T[]) {
  const next = [...source];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = next[i];
    next[i] = next[j];
    next[j] = tmp;
  }
  return next;
}

function intersectionArea(a: CardBounds, b: CardBounds) {
  const overlapX = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const overlapY = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return overlapX * overlapY;
}

function unionBounds(bounds: CardBounds[]) {
  const left = Math.min(...bounds.map((bound) => bound.x));
  const top = Math.min(...bounds.map((bound) => bound.y));
  const right = Math.max(...bounds.map((bound) => bound.x + bound.w));
  const bottom = Math.max(...bounds.map((bound) => bound.y + bound.h));
  return {
    x: left,
    y: top,
    w: Math.max(0, right - left),
    h: Math.max(0, bottom - top),
  };
}

export function getStackCards(cards: CardData[], stackId: string) {
  return cards.filter((card) => card.stackId === stackId).sort(compareStackMembers);
}

export function getStackCount(cards: CardData[], stackId: string) {
  return cards.reduce((count, card) => (card.stackId === stackId ? count + 1 : count), 0);
}

export function getTopCardForStack(cards: CardData[], stackId: string) {
  return getStackCards(cards, stackId)[0] ?? null;
}

export function createStackName(stacks: StackData[]) {
  const names = new Set(stacks.map((stack) => stack.name));
  let counter = 1;
  while (names.has(`Stack ${counter}`)) counter += 1;
  return `Stack ${counter}`;
}

export function compactStackLayout(
  cards: CardData[],
  stackId: string,
  resolvePlacement: PlacementResolver,
  options?: {
    anchor?: { x: number; y: number };
    orderedIds?: string[];
    zBase?: number;
  }
) {
  const orderedIds = options?.orderedIds;
  const orderedMembers = orderedIds
    ? orderedIds
        .map((id) => cards.find((card) => card.id === id && card.stackId === stackId))
        .filter(Boolean) as CardData[]
    : getStackCards(cards, stackId);
  if (orderedMembers.length === 0) return cards;

  const topCard = orderedMembers[0];
  const anchor = options?.anchor ?? { x: topCard.x, y: topCard.y };
  const zBase =
    options?.zBase ??
    cards.reduce((max, card) => {
      if (card.stackId === stackId) return max;
      return Math.max(max, card.z);
    }, 0);

  const nextById = new Map<string, CardData>();
  for (let index = 0; index < orderedMembers.length; index += 1) {
    const member = orderedMembers[index];
    const diagonalOffset = Math.min(index, DEFAULT_STACK_SPAN - 1) * DEFAULT_STACK_STEP_PX + Math.floor(index / DEFAULT_STACK_SPAN) * 2;
    const target = resolvePlacement(member, anchor.x + diagonalOffset, anchor.y + diagonalOffset);
    nextById.set(
      member.id,
      normalizeCardStackFields(
        {
          ...member,
          x: target.x,
          y: target.y,
          z: zBase + orderedMembers.length - index,
        },
        stackId,
        index
      )
    );
  }

  return cards.map((card) => nextById.get(card.id) ?? card);
}

export function dissolveSmallStacks(cards: CardData[], stacks: StackData[]): StackMutationResult {
  const countByStack = new Map<string, number>();
  for (const card of cards) {
    if (!card.stackId) continue;
    countByStack.set(card.stackId, (countByStack.get(card.stackId) ?? 0) + 1);
  }

  const survives = (stackId: string) => (countByStack.get(stackId) ?? 0) >= 2;
  const nextCards = cards.some(card => card.stackId && !survives(card.stackId))
    ? cards.map(card => card.stackId && !survives(card.stackId) ? normalizeCardStackFields(card) : card)
    : cards;
  return { cards: nextCards, stacks: stacks.filter(stack => survives(stack.id)) };
}

export function createStack(
  cards: CardData[],
  stacks: StackData[],
  cardIds: string[],
  stack: StackData,
  resolvePlacement: PlacementResolver,
  options?: { zBase?: number }
): StackMutationResult {
  const members = selectedCards(cards, cardIds);
  if (members.length < 2) return { cards, stacks };
  const orderedIds = members.map(card => card.id);
  const anchor = members.sort((a, b) => b.z - a.z || a.createdAt - b.createdAt)[0];
  const clearedCards = cards.map((card) => (orderedIds.includes(card.id) ? normalizeCardStackFields(card, stack.id, 0) : card));
  const withStack = compactStackLayout(clearedCards, stack.id, resolvePlacement, {
    anchor,
    orderedIds,
    zBase: options?.zBase,
  });

  const nextStacks = [...stacks.filter((entry) => entry.id !== stack.id), stack];
  return dissolveSmallStacks(withStack, nextStacks);
}

export function addCardsToStack(
  cards: CardData[],
  stacks: StackData[],
  stackId: string,
  cardIds: string[],
  resolvePlacement: PlacementResolver,
  options?: { zBase?: number }
): StackMutationResult {
  const targetStack = stacks.find((stack) => stack.id === stackId);
  if (!targetStack) return { cards, stacks };

  const selected = selectedCards(cards, cardIds);
  if (!selected.length) return { cards, stacks };
  const existing = getStackCards(cards, stackId);
  const orderedIds = [...selected.filter(card => card.stackId !== stackId), ...existing].map(card => card.id);
  const anchor = existing[0] ?? { x: 0, y: 0 };
  const nextCards = cards.map((card) => {
    if (!orderedIds.includes(card.id)) return card;
    return normalizeCardStackFields(card, stackId, 0);
  });

  const compacted = compactStackLayout(nextCards, stackId, resolvePlacement, {
    anchor,
    orderedIds,
    zBase: options?.zBase,
  });
  return dissolveSmallStacks(compacted, stacks);
}

export function removeCardsFromStack(cards: CardData[], stacks: StackData[], cardIds: string[]): StackMutationResult {
  const ids = new Set(cardIds);
  if (ids.size === 0) return { cards, stacks };

  const affectedStackIds = new Set<string>();
  const nextCards = cards.map((card) => {
    if (!ids.has(card.id) || !card.stackId) return card;
    affectedStackIds.add(card.stackId);
    return normalizeCardStackFields(card);
  });

  let compacted = nextCards;
  for (const stackId of affectedStackIds) {
    compacted = compactStackLayout(compacted, stackId, (_card, x, y) => ({ x, y, w: 0, h: 0 }));
  }

  return dissolveSmallStacks(compacted, stacks);
}

export function sortStack(
  cards: CardData[],
  stacks: StackData[],
  stackId: string,
  sortKey: StackSortKey | 'shuffle',
  resolvePlacement: PlacementResolver,
  options?: { zBase?: number }
): StackMutationResult {
  const members = getStackCards(cards, stackId);
  if (members.length < 2) return { cards, stacks };
  const anchor = members[0];
  const orderedIds = sortKey === 'shuffle'
    ? fisherYates(members.map(card => card.id))
    : members.sort(sortKey === 'created' ? stackCreatedSort : stackNameSort).map(card => card.id);
  return { cards: compactStackLayout(cards, stackId, resolvePlacement, { anchor, orderedIds, zBase: options?.zBase }), stacks };
}

export function splitStack(
  cards: CardData[],
  stacks: StackData[],
  stackId: string,
  nextStack: StackData,
  resolvePlacement: PlacementResolver,
  options?: { zBase?: number; splitOffset?: number }
): StackMutationResult {
  const members = getStackCards(cards, stackId);
  if (members.length < 2) return { cards, stacks };

  const splitIndex = Math.ceil(members.length / 2);
  const keepIds = members.slice(0, splitIndex).map((card) => card.id);
  const moveIds = members.slice(splitIndex).map((card) => card.id);
  const topCard = members[0];
  const splitOffset = options?.splitOffset ?? 32;
  const nextAnchor = { x: topCard.x + splitOffset, y: topCard.y + splitOffset };

  let nextCards = cards.map((card) => {
    if (keepIds.includes(card.id)) return normalizeCardStackFields(card, stackId, 0);
    if (moveIds.includes(card.id)) return normalizeCardStackFields(card, nextStack.id, 0);
    return card;
  });

  nextCards = compactStackLayout(nextCards, stackId, resolvePlacement, {
    anchor: { x: topCard.x, y: topCard.y },
    orderedIds: keepIds,
    zBase: options?.zBase,
  });
  nextCards = compactStackLayout(nextCards, nextStack.id, resolvePlacement, {
    anchor: nextAnchor,
    orderedIds: moveIds,
    zBase: options?.zBase != null ? options.zBase + keepIds.length : undefined,
  });

  return dissolveSmallStacks(nextCards, [...stacks, nextStack]);
}

export function findDropStackTarget(
  cards: CardData[],
  draggedCardIds: string[],
  getBounds: (card: CardData) => CardBounds,
): DropStackTarget {
  const dragged = cards.filter((card) => draggedCardIds.includes(card.id));
  if (dragged.length === 0) return null;
  const movingBounds = unionBounds(dragged.map((card) => getBounds(card)));
  const movingArea = Math.max(1, movingBounds.w * movingBounds.h);

  let best: DropStackTarget = null;

  for (const card of cards) {
    if (draggedCardIds.includes(card.id)) continue;
    const overlapArea = intersectionArea(movingBounds, getBounds(card));
    if (overlapArea <= 0) continue;
    const overlapRatio = overlapArea / movingArea;
    if (overlapRatio < DEFAULT_STACK_DROP_THRESHOLD) continue;
    if (!best || overlapRatio > best.overlapRatio) {
      best = card.stackId
        ? { type: 'stack', stackId: card.stackId, overlapRatio }
        : { type: 'card', cardId: card.id, overlapRatio };
    }
  }

  return best;
}
