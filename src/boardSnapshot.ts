import type { BoardWidgetData, CardData, RecordingSession, SortConfig, SortWorkflowData, StackData } from './types';
import { normalizeCardSizeScale } from './cardLayout';
import { normalizeCardMetadata, type PersistedStackV1 } from './persist';
import { getDefaultActiveStageId, getSeedSourceWidget, WIDGET_ZONE_CONTENT } from './workflow';
import { assignUnassignedCardsToWidgetZone } from './widgetSort';

export function fallbackCardNameForKind(kind: CardData['kind'], index: number) {
  if (kind === 'text') return `Card ${index + 1}`;
  if (kind === 'video') return `Video ${index + 1}`;
  return `Image ${index + 1}`;
}

export function toPersistedCards(cards: CardData[]) {
  return cards.map((c, index) => ({
    id: c.id,
    kind: c.kind,
    createdAt: c.createdAt,
    sizeScale: normalizeCardSizeScale(c.sizeScale),
    stackId: c.stackId,
    stackOrder: c.stackOrder,
    widgetAssignments: c.widgetAssignments,
    meta: normalizeCardMetadata(c.meta, fallbackCardNameForKind(c.kind, index), c.kind),
    x: c.x,
    y: c.y,
    z: c.z,
    assetId: c.kind === 'image' || c.kind === 'video' ? c.assetId : undefined,
    posterAssetId: c.kind === 'video' ? c.posterAssetId : undefined,
  }));
}

export function toPersistedStacks(stacks: StackData[]): PersistedStackV1[] {
  return stacks.map((stack) => ({
    id: stack.id,
    name: stack.name,
    createdAt: stack.createdAt,
  }));
}

export function toPersistedWorkflow(workflow: SortWorkflowData): SortWorkflowData {
  return {
    templateId: workflow.templateId,
    stages: workflow.stages.map((stage) => ({ ...stage })) as SortWorkflowData['stages'],
    widgets: workflow.widgets.map((widget) => ({ ...widget })) as BoardWidgetData[],
  };
}

export function sanitizeRecording(recording: RecordingSession): RecordingSession {
  return {
    ...recording,
    version: 5,
    workflowAtStart: toPersistedWorkflow(recording.workflowAtStart),
    cameraTrack: recording.cameraTrack?.map((frame) => ({ ...frame })),
    cardsAtStart: toPersistedCards(recording.cardsAtStart).map((card) => ({
      ...card,
      src: undefined,
      posterSrc: undefined,
    })),
  };
}

export function resolveRuntimeWorkflowState(
  sortConfig: SortConfig,
  workflow: SortWorkflowData,
  activeStageId: string | null | undefined,
  cards: CardData[]
) {
  const nextWorkflow = toPersistedWorkflow(workflow);
  if (sortConfig.type === 'open') {
    return {
      workflow: nextWorkflow,
      activeStageId: null,
      cards,
    };
  }

  const nextStageId = activeStageId || getDefaultActiveStageId(nextWorkflow);
  let nextCards = cards;

  const seedSource = getSeedSourceWidget(nextWorkflow, nextStageId);
  if (seedSource) {
    nextCards = assignUnassignedCardsToWidgetZone(nextCards, seedSource.stageId, seedSource.widget.id, WIDGET_ZONE_CONTENT);
  }

  return {
    workflow: nextWorkflow,
    activeStageId: nextStageId,
    cards: nextCards,
  };
}
