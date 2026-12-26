import { describe, expect, it } from 'vitest';
import { makeCard } from './testFixtures/card';
import type {
  CardData,
  PreSortWidgetData,
  QSortWidgetData,
  SortWorkflowData,
} from './types';
import {
  WIDGET_ZONE_CONTENT,
  createWorkflowForTemplate,
  getQSortWidget,
} from './workflow';
import {
  assignCardsToWidgetZone,
  assignCardToQSortZone,
  assignUnassignedCardsToWidgetZone,
  countCardsInWidgetZone,
  getQSortBucketCardSlots,
  isStageComplete,
  seedStageAssignments,
  transitionPreSortToQSort,
  validateWidgetDrop,
} from './widgetSort';

const qsortWidget: QSortWidgetData = {
  id: 'qsort-1', kind: 'qsort', stageId: 'stage-qsort', title: 'Q-Sort', createdAt: 3,
  x: 120, y: 120, w: 920, h: 420, z: 10,
  lanes: [{ id: 'plus-lane', label: '+' }, { id: 'minus-lane', label: '-' }],
  buckets: [{ id: 'bucket-left', label: '-1', capacity: 1 }, { id: 'bucket-right', label: '+1', capacity: 1 }],
};
const presortWidget: PreSortWidgetData = {
  id: 'presort-1', kind: 'pre-sort', stageId: 'stage-presort', title: 'Pre-Sort', createdAt: 2,
  x: 480, y: 80, w: 520, h: 320, z: 11,
  zones: [{ id: 'plus-zone', label: '+' }, { id: 'minus-zone', label: '-' }],
};
const qsortWorkflow: SortWorkflowData = {
  templateId: 'qsort',
  stages: [
    { id: 'stage-presort', kind: 'presort', name: 'Pre-Sort', order: 0 },
    { id: 'stage-qsort', kind: 'qsort', name: 'Q-Sort', order: 1 },
  ],
  widgets: [presortWidget, qsortWidget],
};

describe('widgetSort workflow helpers', () => {
  it('keeps fixed Q-Sort places when removing cards and fills holes without moving their neighbours', () => {
    const workflow = createWorkflowForTemplate('qsort', 1200, 800, 12);
    const stageId = workflow.stages.find(stage => stage.kind === 'qsort')!.id;
    const widget = getQSortWidget(workflow, stageId)!;
    const bucket = widget.buckets[3];
    bucket.capacity = 4;
    let cards = seedStageAssignments(['a', 'b', 'c', 'd'].map(makeCard), stageId, widget.id, widget.lanes[0].id);
    for (const id of ['a', 'b', 'c']) cards = assignCardToQSortZone(cards, stageId, widget, bucket.id, id);
    const first = cards.find(card => card.id === 'a')!.widgetAssignments![stageId];
    const third = cards.find(card => card.id === 'c')!.widgetAssignments![stageId];
    cards = assignCardToQSortZone(cards, stageId, widget, widget.lanes[0].id, 'b');
    expect([...getQSortBucketCardSlots(cards, stageId, widget.id, bucket.id, bucket.capacity)]).toEqual([['a', 0], ['c', 2]]);
    cards = assignCardToQSortZone(cards, stageId, widget, bucket.id, 'd');
    expect(cards.find(card => card.id === 'a')!.widgetAssignments![stageId]).toEqual(first);
    expect(cards.find(card => card.id === 'c')!.widgetAssignments![stageId]).toEqual(third);
    expect(cards.find(card => card.id === 'd')!.widgetAssignments![stageId]?.slotIndex).toBe(1);
    expect(assignCardToQSortZone(cards, stageId, widget, bucket.id, 'c')).toBe(cards);
    // An explicit empty place can also be chosen within the same column.
    cards = assignCardToQSortZone(cards, stageId, widget, bucket.id, 'd', 3);
    expect(cards.find(card => card.id === 'd')!.widgetAssignments![stageId]?.slotIndex).toBe(3);
    expect(cards.find(card => card.id === 'c')!.widgetAssignments![stageId]).toEqual(third);
  });

  it('pins the visible positions in a resumed older Q-Sort before removing a card', () => {
    const workflow = createWorkflowForTemplate('qsort', 1200, 800, 12);
    const stageId = workflow.stages.find(stage => stage.kind === 'qsort')!.id;
    const widget = getQSortWidget(workflow, stageId)!;
    const bucket = widget.buckets.find(entry => entry.capacity >= 3)!;
    const cards = ['a', 'b', 'c'].map((id, order) => ({ ...makeCard(id), widgetAssignments: {
      [stageId]: { widgetId: widget.id, zoneId: bucket.id, order },
    } }));
    const moved = assignCardToQSortZone(cards, stageId, widget, widget.lanes[0].id, 'b');
    expect([...getQSortBucketCardSlots(moved, stageId, widget.id, bucket.id, bucket.capacity)]).toEqual([['a', 0], ['c', 2]]);
    expect(cards.every(card => !('slotIndex' in card.widgetAssignments[stageId]))).toBe(true);
  });

  it('transitions cards from pre-sort zones into separate q-sort lanes', () => {
    let cards = seedStageAssignments(
      [makeCard('card-a'), makeCard('card-b')],
      'stage-presort',
      'source-1',
      WIDGET_ZONE_CONTENT
    );
    cards = assignCardsToWidgetZone(cards, 'stage-presort', presortWidget.id, presortWidget.zones[0].id, ['card-a']);
    cards = assignCardsToWidgetZone(cards, 'stage-presort', presortWidget.id, presortWidget.zones[1].id, ['card-b']);
    const transitioned = transitionPreSortToQSort(
      cards,
      'stage-presort',
      'stage-qsort',
      presortWidget,
      qsortWidget
    );

    expect(transitioned.find((card) => card.id === 'card-a')?.widgetAssignments?.['stage-qsort']).toEqual({
      widgetId: 'qsort-1',
      zoneId: 'plus-lane',
      order: 0,
    });
    expect(transitioned.find((card) => card.id === 'card-b')?.widgetAssignments?.['stage-qsort']).toEqual({
      widgetId: 'qsort-1',
      zoneId: 'minus-lane',
      order: 0,
    });
    const target = { widgetId: qsortWidget.id, widgetKind: 'qsort', zoneKind: 'lane', zoneId: 'minus-lane' } as const;
    expect(validateWidgetDrop(qsortWorkflow, 'stage-qsort', target, transitioned[0], transitioned).accepted).toBe(false);
    const ranked = assignCardToQSortZone(transitioned, 'stage-qsort', qsortWidget, 'bucket-left', 'card-a');
    expect(validateWidgetDrop(qsortWorkflow, 'stage-qsort', target, ranked[0], ranked).accepted).toBe(false);
    expect(validateWidgetDrop(qsortWorkflow, 'stage-qsort', { ...target, zoneId: 'plus-lane' }, ranked[0], ranked).accepted).toBe(true);
  });

  it('seeds only cards missing stage assignments into a source zone', () => {
    const [existing] = seedStageAssignments([makeCard('card-a')], 'stage-1', 'category');
    const seeded = assignUnassignedCardsToWidgetZone([existing, makeCard('card-b')], 'stage-1', 'source-1');
    expect(seeded[0]).toBe(existing);
    expect(seeded[1].widgetAssignments?.['stage-1']).toEqual({ widgetId: 'source-1', zoneId: WIDGET_ZONE_CONTENT, order: 0 });
  });

  it('treats q-sort stages as incomplete until lanes are empty and capacities are respected', () => {
    let cards: CardData[] = [
      {
        ...makeCard('card-a'),
        widgetAssignments: {
          'stage-qsort': { widgetId: 'qsort-1', zoneId: 'plus-lane', order: 0 },
        },
      },
      {
        ...makeCard('card-b'),
        widgetAssignments: {
          'stage-qsort': { widgetId: 'qsort-1', zoneId: 'minus-lane', order: 0 },
        },
      },
    ];

    expect(isStageComplete(qsortWorkflow, 'stage-qsort', cards)).toBe(false);

    cards = assignCardsToWidgetZone(cards, 'stage-qsort', 'qsort-1', 'bucket-left', ['card-a']);
    cards = assignCardsToWidgetZone(cards, 'stage-qsort', 'qsort-1', 'bucket-right', ['card-b']);

    expect(countCardsInWidgetZone(cards, 'stage-qsort', 'qsort-1', 'plus-lane')).toBe(0);
    expect(countCardsInWidgetZone(cards, 'stage-qsort', 'qsort-1', 'minus-lane')).toBe(0);
    expect(isStageComplete(qsortWorkflow, 'stage-qsort', cards)).toBe(true);
    expect(isStageComplete(qsortWorkflow, 'stage-qsort', [...cards, makeCard('missing')])).toBe(false);

    const overflowed = assignCardsToWidgetZone(cards, 'stage-qsort', 'qsort-1', 'bucket-left', ['card-b']);
    expect(isStageComplete(qsortWorkflow, 'stage-qsort', overflowed)).toBe(false);
  });

  it('requires every current placement to satisfy category rules', () => {
    const workflow = createWorkflowForTemplate('closed', 1200, 800, 2);
    const category = workflow.widgets.find(widget => widget.kind === 'category')!;
    const stage = category.stageId;
    const cards = seedStageAssignments(['a', 'b'].map(makeCard), stage, category.id);
    expect(isStageComplete(workflow, stage, cards)).toBe(true);
    category.capacityMode = 'limited';
    category.capacity = 1;
    expect(isStageComplete(workflow, stage, cards)).toBe(false);
    category.capacity = 2;
    category.allowedTags = ['red'];
    expect(isStageComplete(workflow, stage, cards)).toBe(false);
    cards.forEach(card => { card.meta.tags = ['Red']; });
    expect(isStageComplete(workflow, stage, cards)).toBe(true);
    expect(isStageComplete(workflow, stage, [...cards, makeCard('unplaced')])).toBe(false);
  });
});
