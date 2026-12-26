import type {
  BoardWidgetData,
  CardData,
  CardWidgetAssignment,
  CategoryWidgetData,
  PreSortWidgetData,
  QSortWidgetData,
  SortWorkflowData,
} from './types';
import { clamp } from './utils';
import { WIDGET_ZONE_CONTENT, getWidgetsForStage } from './workflow';

export type CardBounds = { x: number; y: number; w: number; h: number };

export type WidgetDropState = 'idle' | 'valid' | 'invalid' | 'full';

export type WidgetDropTarget = {
  widgetId: string;
  widgetKind: BoardWidgetData['kind'];
  zoneId: string;
  zoneKind: 'content' | 'presort-zone' | 'lane' | 'bucket';
  slotIndex?: number;
};

const STACK_STEP_X = 8;
const STACK_STEP_Y = 6;
const DEFAULT_WIDGET_MIN_W = 220;
const DEFAULT_WIDGET_MIN_H = 180;
type QSortBucketLayoutView = {
  x: number;
  w: number;
  slots: CardBounds[];
  baselineY: number;
};

function getAssignment(card: CardData, stageId: string) {
  return card.widgetAssignments?.[stageId];
}

function setAssignment(card: CardData, stageId: string, assignment: CardWidgetAssignment): CardData {
  return { ...card, widgetAssignments: { ...card.widgetAssignments, [stageId]: assignment } };
}

function compareAssignedCards(stageId: string) {
  return (a: CardData, b: CardData) => {
    const aa = getAssignment(a, stageId);
    const bb = getAssignment(b, stageId);
    return (
      (aa?.order ?? Number.MAX_SAFE_INTEGER) - (bb?.order ?? Number.MAX_SAFE_INTEGER) ||
      b.z - a.z ||
      a.createdAt - b.createdAt ||
      a.id.localeCompare(b.id)
    );
  };
}

export function getCardsInWidgetZone(cards: CardData[], stageId: string, widgetId: string, zoneId: string) {
  return cards
    .filter((card) => {
      const assignment = getAssignment(card, stageId);
      return assignment?.widgetId === widgetId && assignment.zoneId === zoneId;
    })
    .sort(compareAssignedCards(stageId));
}

export function getQSortBucketCardSlots(cards: CardData[], stageId: string, widgetId: string, zoneId: string, capacity: number) {
  const placed = getCardsInWidgetZone(cards, stageId, widgetId, zoneId);
  const slots = new Map<string, number>();
  const occupied = new Set<number>();
  for (const card of placed) {
    const index = getAssignment(card, stageId)?.slotIndex;
    if (index !== undefined && Number.isInteger(index) && index >= 0 && index < capacity && !occupied.has(index)) {
      slots.set(card.id, index); occupied.add(index);
    }
  }
  // Earlier recordings used compact ordering. Keep their visible places until
  // a live move pins those places, without changing their saved recording.
  let nextFree = 0;
  for (const card of placed) {
    if (slots.has(card.id)) continue;
    while (occupied.has(nextFree)) nextFree++;
    if (nextFree >= capacity) break;
    slots.set(card.id, nextFree); occupied.add(nextFree);
  }
  return slots;
}

export function assignCardToQSortZone(cards: CardData[], stageId: string, widget: QSortWidgetData, zoneId: string, cardId: string, requestedSlot?: number) {
  const card = cards.find(entry => entry.id === cardId);
  if (!card) return cards;
  const previous = getAssignment(card, stageId);
  const sameZone = previous?.widgetId === widget.id && previous.zoneId === zoneId;
  const bucket = widget.buckets.find(entry => entry.id === zoneId);
  const bucketSlots = widget.buckets.map(entry => getQSortBucketCardSlots(cards, stageId, widget.id, entry.id, entry.capacity));
  let slotIndex: number | undefined;
  if (bucket) {
    const currentSlots = bucketSlots[widget.buckets.indexOf(bucket)];
    const occupied = new Set([...currentSlots].filter(([id]) => id !== cardId).map(([, slot]) => slot));
    slotIndex = requestedSlot !== undefined && Number.isInteger(requestedSlot) && requestedSlot >= 0 && requestedSlot < bucket.capacity && !occupied.has(requestedSlot)
      ? requestedSlot : sameZone ? currentSlots.get(cardId) : Array.from({ length: bucket.capacity }, (_, i) => i).find(i => !occupied.has(i));
    if (slotIndex === undefined || (sameZone && slotIndex === currentSlots.get(cardId))) return cards;
  } else {
    if (sameZone || !widget.lanes.some(lane => lane.id === zoneId)) return cards;
    // Live designs use the same zone IDs in both stages. Older designs
    // with different IDs are matched by position in validateWidgetDrop.
    const home = Object.values(card.widgetAssignments ?? {}).find(entry => widget.lanes.some(lane => lane.id === entry?.zoneId));
    if (home && home.zoneId !== zoneId) return cards;
  }

  const pinnedSlots = new Map(bucketSlots.flatMap(slots => [...slots]));
  const pinned = cards.map(entry => {
    const slot = pinnedSlots.get(entry.id);
    const assignment = getAssignment(entry, stageId);
    return slot === undefined || (assignment?.slotIndex === slot && assignment.order === slot) ? entry
      : setAssignment(entry, stageId, { ...assignment!, order: slot, slotIndex: slot });
  });
  if (!bucket) return assignCardsToWidgetZone(pinned, stageId, widget.id, zoneId, [cardId]);
  return pinned.map(entry => entry.id === cardId ? setAssignment(entry, stageId, {
    widgetId: widget.id, zoneId, order: slotIndex!, slotIndex,
  }) : entry);
}

export function countCardsInWidgetZone(cards: CardData[], stageId: string, widgetId: string, zoneId: string) {
  let count = 0;
  for (const card of cards) {
    const assignment = getAssignment(card, stageId);
    if (assignment?.widgetId === widgetId && assignment.zoneId === zoneId) {
      count += 1;
    }
  }
  return count;
}

export function maxCardSize(cards: CardData[], getBounds: (card: CardData) => CardBounds) {
  let maxW = 1;
  let maxH = 1;
  for (const card of cards) {
    const bounds = getBounds(card);
    maxW = Math.max(maxW, bounds.w);
    maxH = Math.max(maxH, bounds.h);
  }
  return { maxW, maxH };
}

export function layoutCardsInQSortBucketSlots(
  cards: CardData[],
  bucket: QSortBucketLayoutView,
  getBounds: (card: CardData) => CardBounds,
  slotByCardId: Map<string, number>
) {
  const next = new Map<string, { x: number; y: number }>();
  const overflowCards: CardData[] = [];
  for (const card of cards) {
    const slotIndex = slotByCardId.get(card.id);
    const slot = slotIndex === undefined ? undefined : bucket.slots[slotIndex];
    if (!slot) { overflowCards.push(card); continue; }
    const bounds = getBounds(card);
    next.set(card.id, {
      x: Math.round(slot.x + Math.max(0, (slot.w - bounds.w) / 2)),
      y: Math.round(slot.y + Math.max(0, (slot.h - bounds.h) / 2)),
    });
  }
  if (overflowCards.length > 0) {
    const { maxW, maxH } = maxCardSize(overflowCards, getBounds);
    const startX = bucket.x + Math.max(0, Math.round((bucket.w - maxW) / 2));
    const finalSlot = bucket.slots.at(-1);
    const startY = Math.round((finalSlot?.y ?? bucket.baselineY) + Math.min(18, Math.round(maxH * 0.2)));
    overflowCards.forEach((card, index) => {
      next.set(card.id, {
        x: Math.round(startX + index * STACK_STEP_X),
        y: Math.round(startY + index * STACK_STEP_Y),
      });
    });
  }
  return next;
}

export function acceptsTags(category: CategoryWidgetData, card: CardData) {
  if (!category.allowedTags.length) return true;
  const tags = new Set((card.meta.tags || []).map(tag => tag.trim().toLowerCase()).filter(Boolean));
  return category.allowedTags.some(tag => tags.has(tag.trim().toLowerCase()));
}

export function validateWidgetDrop(
  workflow: SortWorkflowData,
  stageId: string,
  target: WidgetDropTarget,
  card: CardData,
  cards: CardData[]
): { accepted: boolean; state: WidgetDropState } {
  const widget = workflow.widgets.find((entry) => entry.id === target.widgetId && entry.stageId === stageId);
  if (!widget) return { accepted: false, state: 'invalid' };
  if (widget.kind === 'source' || widget.kind === 'pre-sort') return { accepted: true, state: 'valid' };
  if (widget.kind === 'category') {
    if (!acceptsTags(widget, card)) return { accepted: false, state: 'invalid' };
    if (widget.capacityMode === 'limited') {
      const count = countCardsInWidgetZone(cards, stageId, widget.id, WIDGET_ZONE_CONTENT);
      const assignment = getAssignment(card, stageId);
      const isAlreadyHere = assignment?.widgetId === widget.id && assignment.zoneId === WIDGET_ZONE_CONTENT;
      if (!isAlreadyHere && count >= (widget.capacity ?? 1)) {
        return { accepted: false, state: 'full' };
      }
    }
    return { accepted: true, state: 'valid' };
  }
  if (widget.kind === 'qsort') {
    if (target.zoneKind === 'lane') {
      // The grid reserves a home place in the tray assigned during Pre-Sort.
      const pre = workflow.widgets.find(widget => widget.kind === 'pre-sort');
      const zone = pre && getAssignment(card, pre.stageId)?.zoneId;
      const home = pre?.zones.findIndex(entry => entry.id === zone) ?? -1;
      const lane = widget.lanes[home < 0 ? cards.findIndex(entry => entry.id === card.id) % widget.lanes.length : home];
      return lane?.id === target.zoneId ? { accepted: true, state: 'valid' } : { accepted: false, state: 'invalid' };
    }
    const bucket = widget.buckets.find((entry) => entry.id === target.zoneId);
    if (!bucket) return { accepted: false, state: 'invalid' };
    const count = countCardsInWidgetZone(cards, stageId, widget.id, bucket.id);
    const assignment = getAssignment(card, stageId);
    const isAlreadyHere = assignment?.widgetId === widget.id && assignment.zoneId === bucket.id;
    if (!isAlreadyHere && count >= bucket.capacity) {
      return { accepted: false, state: 'full' };
    }
    return { accepted: true, state: 'valid' };
  }
  return { accepted: false, state: 'invalid' };
}

export function assignCardsToWidgetZone(
  cards: CardData[],
  stageId: string,
  widgetId: string,
  zoneId: string,
  cardIds: string[],
  options?: { insertAt?: 'front' | 'back' }
) {
  const movedIdSet = new Set(cardIds);
  const existing = cards
    .filter((card) => {
      const assignment = getAssignment(card, stageId);
      return assignment?.widgetId === widgetId && assignment.zoneId === zoneId && !movedIdSet.has(card.id);
    })
    .sort(compareAssignedCards(stageId))
    .map((card) => card.id);
  const orderedIds = options?.insertAt === 'back' ? [...existing, ...cardIds] : [...cardIds, ...existing];
  const orderById = new Map<string, number>();
  orderedIds.forEach((id, index) => orderById.set(id, index));
  return cards.map(card => {
    const order = orderById.get(card.id);
    return order === undefined ? card : setAssignment(card, stageId, { widgetId, zoneId, order });
  });
}

export function assignUnassignedCardsToWidgetZone(
  cards: CardData[],
  stageId: string,
  widgetId: string,
  zoneId = WIDGET_ZONE_CONTENT
) {
  const missingIds = cards.filter((card) => !getAssignment(card, stageId)).map((card) => card.id);
  if (missingIds.length === 0) return cards;
  return assignCardsToWidgetZone(cards, stageId, widgetId, zoneId, missingIds, { insertAt: 'back' });
}

export function moveAssignedCardsToWidgetZone(
  cards: CardData[],
  stageId: string,
  fromWidgetId: string,
  widgetId: string,
  zoneId = WIDGET_ZONE_CONTENT
) {
  const movedIds = cards
    .filter((card) => getAssignment(card, stageId)?.widgetId === fromWidgetId)
    .sort(compareAssignedCards(stageId))
    .map((card) => card.id);
  if (movedIds.length === 0) return cards;
  return assignCardsToWidgetZone(cards, stageId, widgetId, zoneId, movedIds, { insertAt: 'back' });
}

export function seedStageAssignments(
  cards: CardData[],
  stageId: string,
  widgetId: string,
  zoneId = WIDGET_ZONE_CONTENT
) {
  return cards.map((card, index) =>
    setAssignment(card, stageId, {
      widgetId,
      zoneId,
      order: index,
    })
  );
}

export function transitionPreSortToQSort(
  cards: CardData[],
  presortStageId: string,
  qsortStageId: string,
  presortWidget: PreSortWidgetData,
  qsortWidget: QSortWidgetData
) {
  const zoneB = presortWidget.zones[1]?.id;
  const laneA = qsortWidget.lanes[0]?.id;
  const laneB = qsortWidget.lanes[1]?.id;
  const orderByZone = new Map<string, number>();
  return cards.map((card) => {
    const assignment = getAssignment(card, presortStageId);
    if (!assignment) return card;
    const laneId = assignment.zoneId === zoneB ? laneB : laneA;
    if (!laneId) return card;
    const orderKey = `${qsortWidget.id}:${laneId}`;
    const nextOrder = orderByZone.get(orderKey) ?? 0;
    orderByZone.set(orderKey, nextOrder + 1);
    return setAssignment(card, qsortStageId, {
      widgetId: qsortWidget.id,
      zoneId: laneId,
      order: nextOrder,
    });
  });
}

export function isStageComplete(workflow: SortWorkflowData, stageId: string, cards: CardData[]) {
  const widgets = getWidgetsForStage(workflow, stageId);
  const counts = new Map<CategoryWidgetData | QSortWidgetData['buckets'][number], number>();
  return cards.length > 0 && cards.every(card => {
    const assignment = getAssignment(card, stageId);
    if (!assignment) return false;
    const widget = widgets.find(entry => entry.id === assignment.widgetId);
    if (!widget || widget.kind === 'source') return false;
    if (widget.kind === 'pre-sort') return widget.zones.some(zone => zone.id === assignment.zoneId);
    if (widget.kind === 'category' && (assignment.zoneId !== WIDGET_ZONE_CONTENT || !acceptsTags(widget, card))) return false;
    const target = widget.kind === 'category' ? widget : widget.buckets.find(bucket => bucket.id === assignment.zoneId);
    if (!target) return false;
    const count = (counts.get(target) ?? 0) + 1;
    counts.set(target, count);
    return widget.kind === 'category' && widget.capacityMode !== 'limited' || count <= (target.capacity ?? 1);
  });
}

export function visibleCardsForStage(cards: CardData[], workflow: SortWorkflowData, stageId: string) {
  const widgets = getWidgetsForStage(workflow, stageId);
  const widgetIds = new Set(widgets.map((widget) => widget.id));
  return cards.filter((card) => {
    const assignment = getAssignment(card, stageId);
    return !!assignment && widgetIds.has(assignment.widgetId);
  });
}

export function clampWidgetRect(
  rect: CardBounds,
  boardW: number,
  boardH: number
) {
  const w = Math.max(DEFAULT_WIDGET_MIN_W, Math.round(rect.w));
  const h = Math.max(DEFAULT_WIDGET_MIN_H, Math.round(rect.h));
  return {
    x: clamp(Math.round(rect.x), 0, Math.max(0, boardW - w)),
    y: clamp(Math.round(rect.y), 0, Math.max(0, boardH - h)),
    w: boardW > 0 ? Math.min(w, boardW) : w,
    h: boardH > 0 ? Math.min(h, boardH) : h,
  };
}
