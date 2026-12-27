import type { Handoff } from './study/Handoff';
import { normalizeEvents, normalizePath } from './recordingEvents';
import { nanoid } from 'nanoid';
import { openDB, type DBSchema, type IDBPDatabase, type IDBPObjectStore, type StoreNames } from 'idb';
import { normalizeDurationSec } from './media';
import { compareStackMembers } from './stacks';
import { StudyDataError, normalizeStudy, normalizeStudyRound, sameStudyMaterial, studyRecordings, studyMaterialIssue, studyResultsCsv, type StudyDefinition } from './study/model';
import {
  sessionKey,
  TEXT_CARD_COLOR_KEYS,
  type BoardWidgetData,
  type CameraFrameSource,
  type CameraKeyframe,
  type CardData,
  type CardLayoutMode,
  type CardMetadataV1,
  type CardWidgetAssignmentsByStage,
  type RecordingSession,
  type SortStageData,
  type SortTemplateId,
  type SortWorkflowData,
  type StackData,
  type StaticMoveMember,
  type SortConfig,
  type TextCardColorKey,
  type WidgetLayoutMode,
} from './types';
import { clampBoardZoom } from './camera';
import { normalizeCardLayoutMode, normalizeCardSizeScale, normalizeImageAspectRatio } from './cardLayout';
import {
  getDefaultActiveStageId,
  getSeedSourceWidget,
} from './workflow';
import { assignUnassignedCardsToWidgetZone } from './widgetSort';

export type BoardId = string;

export type PersistedCardV1 = {
  id: string;
  kind: CardData['kind'];
  createdAt: number;
  sizeScale?: number;
  stackId?: string;
  stackOrder?: number;
  widgetAssignments?: CardWidgetAssignmentsByStage;
  x: number;
  y: number;
  z: number;
  // For media cards we persist only the asset ids (blobs live in the assets store).
  assetId?: string;
  posterAssetId?: string;
  meta: CardMetadataV1;
};

export type PersistedStackV1 = StackData;

export type PersistedSortWorkflowV2 = SortWorkflowData;

export type PersistedBoardV1 = {
  version: 2;
  id: BoardId;
  updatedAt: number;
  sortConfig: SortConfig;
  cardW: number;
  cardH: number;
  cardLayoutMode: CardLayoutMode;
  stacks: PersistedStackV1[];
  workflow: PersistedSortWorkflowV2;
  activeStageId?: string;
  cards: PersistedCardV1[];
  activeSessionId?: string;
};

export type PersistedSessionV1 = {
  version: 1;
  id: string; // session id
  boardId: BoardId;
  updatedAt: number;
  // We store the current RecordingSession shape (already includes replay traces).
  recording: RecordingSession;
};

export type PersistedAssetV1 = {
  version: 1;
  id: string;
  mime: string;
  blob: Blob | ArrayBuffer;
  createdAt: number;
};

export type PersistedProjectV1 = {
  study?: StudyDefinition;
  version: 1;
  id: string;
  name: string;
  instructions?: string;
  createdAt: number;
  updatedAt: number;
};

export type PersistedMetaV1 = {
  key: 'activeProjectId' | 'handoff';
  value: string;
};

export type SetupSnapshotV1 = {
  cardW?: number;
  cardLayoutMode: CardLayoutMode;
  sortConfig: SortConfig;
  stacks: PersistedStackV1[];
  workflow: PersistedSortWorkflowV2;
  activeStageId?: string;
  cards: PersistedCardV1[];
};

export type PersistedSetupUndoV1 = {
  version: 1;
  projectId: string;
  updatedAt: number;
  past: SetupSnapshotV1[];
};

export type ProjectExportManifestV1 = {
  format: 'sortboard-project-export';
  version: 1;
  exportedAt: string;
};

export type ProjectExportAssetV1 = {
  id: string;
  mime: string;
  file: string;
};

interface SortboardDB extends DBSchema {
  boards: {
    key: BoardId;
    value: PersistedBoardV1;
  };
  assets: {
    key: string;
    value: PersistedAssetV1;
  };
  sessions: {
    key: string;
    value: PersistedSessionV1;
    indexes: { byBoardId: BoardId };
  };
  projects: {
    key: string;
    value: PersistedProjectV1;
  };
  meta: {
    key: 'activeProjectId' | 'handoff';
    value: PersistedMetaV1;
  };
  setupUndo: {
    key: string;
    value: PersistedSetupUndoV1;
  };
}

const DB_NAME = 'sortboard-mvp';
const DB_VERSION = 7;
const DEFAULT_IMAGE_CARD_NAME = 'Image';
const DEFAULT_VIDEO_CARD_NAME = 'Video';
const DEFAULT_TEXT_CARD_NAME = 'Card';
const DEFAULT_TEXT_CARD_COLOR: TextCardColorKey = 'slate';

let dbPromise: Promise<IDBPDatabase<SortboardDB>> | null = null;
let resolvedDb: IDBPDatabase<SortboardDB> | null = null;

function normalizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const next: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed) next.push(trimmed);
  }
  return next;
}

function normalizeTextCardColor(value: unknown): TextCardColorKey {
  if (typeof value !== 'string') return DEFAULT_TEXT_CARD_COLOR;
  if ((TEXT_CARD_COLOR_KEYS as readonly string[]).includes(value)) {
    return value as TextCardColorKey;
  }
  return DEFAULT_TEXT_CARD_COLOR;
}

function normalizeOptionalString(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function normalizeCurrentCardLayoutMode(value: unknown): CardLayoutMode {
  if (value !== 'as-is' && value !== 'fixed-16-9' && value !== 'fixed-9-16') {
    throw new Error('Invalid current card layout mode');
  }
  return normalizeCardLayoutMode(value);
}

function normalizeCreatedAt(value: unknown, index: number) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  return index + 1;
}

function normalizeStackOrder(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.floor(value);
}

function normalizeSortTemplateId(value: unknown): SortTemplateId {
  if (value === 'open' || value === 'closed' || value === 'qsort') return value;
  throw new Error('Invalid current sort type');
}

function normalizePersistedSortConfig(value: SortConfig | undefined): SortConfig {
  return {
    type: normalizeSortTemplateId(value?.type),
    stacksEnabled: value?.stacksEnabled !== false,
    zoomEnabled: value?.zoomEnabled === true,
    startInFullscreen: value?.startInFullscreen === true,
  };
}

function normalizeWidgetAssignments(value: unknown): CardWidgetAssignmentsByStage | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const next: CardWidgetAssignmentsByStage = {};
  for (const [stageId, rawAssignment] of Object.entries(value as Record<string, unknown>)) {
    if (!stageId.trim()) continue;
    if (!rawAssignment || typeof rawAssignment !== 'object') continue;
    const widgetId = normalizeOptionalString((rawAssignment as { widgetId?: unknown }).widgetId);
    const zoneId = normalizeOptionalString((rawAssignment as { zoneId?: unknown }).zoneId);
    const orderRaw = (rawAssignment as { order?: unknown }).order;
    const order = typeof orderRaw === 'number' && Number.isFinite(orderRaw) && orderRaw >= 0 ? Math.floor(orderRaw) : 0;
    const slotIndex = (rawAssignment as { slotIndex?: unknown }).slotIndex;
    if (!widgetId || !zoneId) continue;
    next[stageId] = { widgetId, zoneId, order,
      ...(typeof slotIndex === 'number' && Number.isInteger(slotIndex) && slotIndex >= 0 ? { slotIndex } : {}) };
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

function normalizeWidgetRect(
  value: Pick<BoardWidgetData, 'x' | 'y' | 'w' | 'h'>
): Pick<BoardWidgetData, 'x' | 'y' | 'w' | 'h'> {
  return {
    x: typeof value.x === 'number' && Number.isFinite(value.x) ? Math.round(value.x) : 24,
    y: typeof value.y === 'number' && Number.isFinite(value.y) ? Math.round(value.y) : 24,
    w: typeof value.w === 'number' && Number.isFinite(value.w) && value.w > 0 ? Math.round(value.w) : 280,
    h: typeof value.h === 'number' && Number.isFinite(value.h) && value.h > 0 ? Math.round(value.h) : 220,
  };
}

function normalizeWorkflowStage(stage: unknown, index: number): SortStageData | null {
  if (!stage || typeof stage !== 'object') return null;
  const raw = stage as { id?: unknown; kind?: unknown; name?: unknown; order?: unknown };
  const id = normalizeOptionalString(raw.id);
  const kind =
    raw.kind === 'closed-sort' || raw.kind === 'presort' || raw.kind === 'qsort'
      ? raw.kind
      : null;
  if (!id || !kind) return null;
  return {
    id,
    kind,
    name: normalizeOptionalString(raw.name) || (kind === 'closed-sort' ? 'Closed Sort' : kind === 'presort' ? 'Pre-Sort' : 'Q-Sort'),
    order: typeof raw.order === 'number' && Number.isFinite(raw.order) ? Math.floor(raw.order) : index,
  };
}

function normalizePreSortZones(value: unknown): [{ id: string; label: string }, { id: string; label: string }] {
  const fallback: [{ id: string; label: string }, { id: string; label: string }] = [
    { id: 'lane-a', label: '+' },
    { id: 'lane-b', label: '-' },
  ];
  if (!Array.isArray(value) || value.length < 2) return [fallback[0], fallback[1]];
  const next = value
    .slice(0, 2)
    .map((zone, index) => {
      if (!zone || typeof zone !== 'object') return fallback[index];
      const raw = zone as { id?: unknown; label?: unknown };
      return {
        id: normalizeOptionalString(raw.id) || fallback[index].id,
        label: normalizeOptionalString(raw.label) || fallback[index].label,
      };
    });
  return [next[0], next[1]] as [{ id: string; label: string }, { id: string; label: string }];
}

function normalizeQSortBuckets(value: unknown) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('Invalid current Q-Sort buckets');
  }
  const ids = new Set<string>();
  return value.map((bucket, index) => {
    const id = normalizeOptionalString(bucket?.id);
    if (!id || ids.has(id) || !Number.isSafeInteger(bucket.capacity) || bucket.capacity < 0) {
      throw new Error('Invalid current Q-Sort buckets');
    }
    ids.add(id);
    return { id, label: normalizeOptionalString(bucket.label) || String(index), capacity: bucket.capacity };
  });
}

function normalizeQSortLanes(value: unknown) {
  const fallback = [
    { id: 'lane-a', label: '+' },
    { id: 'lane-b', label: '-' },
  ];
  if (!Array.isArray(value) || value.length === 0) return fallback;
  const next = value
    .map((lane, index) => {
      if (!lane || typeof lane !== 'object') return null;
      const raw = lane as { id?: unknown; label?: unknown };
      const id = normalizeOptionalString(raw.id);
      if (!id) return null;
      return {
        id,
        label: normalizeOptionalString(raw.label) || `${index + 1}`,
      };
    })
    .filter((lane): lane is NonNullable<typeof lane> => !!lane);
  return next.length > 0 ? next : fallback;
}

function normalizeWorkflowWidget(widget: unknown, index: number, validStageIds: Set<string>): BoardWidgetData | null {
  if (!widget || typeof widget !== 'object') return null;
  const raw = widget as Partial<BoardWidgetData> & {
    description?: unknown;
    capacityMode?: unknown;
    capacity?: unknown;
    allowedTags?: unknown;
    layout?: unknown;
    zones?: unknown;
    lanes?: unknown;
    buckets?: unknown;
  };
  const id = normalizeOptionalString(raw.id);
  const stageId = normalizeOptionalString(raw.stageId);
  const kind =
    raw.kind === 'source' || raw.kind === 'category' || raw.kind === 'pre-sort' || raw.kind === 'qsort'
      ? raw.kind
      : null;
  if (!id || !stageId || !kind || !validStageIds.has(stageId)) return null;
  const base = {
    id,
    kind,
    stageId,
    title: normalizeOptionalString(raw.title) || (kind === 'source' ? 'Source' : kind === 'category' ? `Target ${index + 1}` : kind === 'pre-sort' ? 'Pre-Sort' : 'Q-Sort'),
    createdAt: normalizeCreatedAt(raw.createdAt, index),
    ...normalizeWidgetRect(raw as Pick<BoardWidgetData, 'x' | 'y' | 'w' | 'h'>),
    z: typeof raw.z === 'number' && Number.isFinite(raw.z) ? Math.floor(raw.z) : 10 + index,
  };
  if (kind === 'source') {
    return {
      ...base,
      kind: 'source',
      layout: normalizeWidgetLayout(raw.layout, 'stack'),
    };
  }
  if (kind === 'category') {
    return {
      ...base,
      kind: 'category',
      description: typeof raw.description === 'string' ? raw.description : '',
      capacityMode: raw.capacityMode === 'limited' ? 'limited' : 'unlimited',
      capacity:
        raw.capacityMode === 'limited' && typeof raw.capacity === 'number' && Number.isFinite(raw.capacity)
          ? Math.max(1, Math.floor(raw.capacity))
          : undefined,
      allowedTags: normalizeTags(raw.allowedTags),
      layout: normalizeWidgetLayout(raw.layout, 'fan'),
    };
  }
  if (kind === 'pre-sort') {
    const zones = normalizePreSortZones(raw.zones);
    return {
      ...base,
      kind: 'pre-sort',
      zones,
    };
  }
  return {
    ...base,
    kind: 'qsort',
    lanes: normalizeQSortLanes(raw.lanes),
    buckets: normalizeQSortBuckets(raw.buckets),
  };
}

function normalizePersistedWorkflow(
  workflow: PersistedSortWorkflowV2 | undefined,
  sortConfig: SortConfig
): SortWorkflowData {
  if (!workflow || typeof workflow !== 'object') {
    throw new Error('Invalid current workflow');
  }
  const templateId = normalizeSortTemplateId((workflow as { templateId?: unknown }).templateId);
  if (templateId !== sortConfig.type) {
    throw new Error('Workflow template does not match sort type');
  }
  const stagesRaw = Array.isArray((workflow as { stages?: unknown[] }).stages) ? (workflow as { stages: unknown[] }).stages : [];
  const stages = stagesRaw
    .map((stage, index) => normalizeWorkflowStage(stage, index))
    .filter((stage): stage is NonNullable<typeof stage> => !!stage)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  if (stages.length !== stagesRaw.length || new Set(stages.map((stage) => stage.id)).size !== stages.length) {
    throw new Error('Invalid current workflow stages');
  }
  const validStageIds = new Set(stages.map((stage) => stage.id));
  const widgetsRaw = Array.isArray((workflow as { widgets?: unknown[] }).widgets) ? (workflow as { widgets: unknown[] }).widgets : [];
  const widgets = widgetsRaw
    .map((widget, index) => normalizeWorkflowWidget(widget, index, validStageIds))
    .filter((widget): widget is BoardWidgetData => !!widget);
  if (widgets.length !== widgetsRaw.length || new Set(widgets.map((widget) => widget.id)).size !== widgets.length) {
    throw new Error('Invalid current workflow widgets');
  }
  const kinds = stages.map(stage => stage.kind).join(',');
  if (templateId === 'open' && (stages.length || widgets.length)) throw new Error('Invalid current Open workflow');
  if ((templateId === 'closed' && kinds !== 'closed-sort') ||
      (templateId === 'qsort' && kinds !== 'qsort' && kinds !== 'presort,qsort')) {
    throw new Error('Workflow stages do not match sort type');
  }
  for (const stage of stages) {
    const group = widgets.filter(widget => widget.stageId === stage.id);
    const count = (kind: BoardWidgetData['kind']) => group.filter(widget => widget.kind === kind).length;
    const valid = stage.kind === 'closed-sort' ? count('source') === 1 && count('category') === group.length - 1
      : stage.kind === 'presort' ? group.length === 2 && count('source') === 1 && count('pre-sort') === 1
      : group.length === 1 && count('qsort') === 1;
    if (!valid) throw new Error('Workflow widgets do not match stage');
  }
  return {
    templateId,
    stages,
    widgets,
  };
}

export function createCardMetadata(
  name: string,
  notes = '',
  tags: string[] = [],
  options: {
    frontText?: string;
    color?: TextCardColorKey;
    aspectRatio?: number;
    durationSec?: number;
    originalFileName?: string;
  } = {}
): CardMetadataV1 {
  const nextName = name.trim();
  const frontText = options.frontText?.trim();
  const aspectRatio = normalizeImageAspectRatio(options.aspectRatio);
  return {
    name: nextName,
    notes: notes.trim(),
    tags: normalizeTags(tags),
    frontText: frontText || undefined,
    color: options.color,
    aspectRatio,
    durationSec: normalizeDurationSec(options.durationSec),
    originalFileName: normalizeOptionalString(options.originalFileName),
  };
}

export function fallbackCardNameForKind(kind: CardData['kind'], index: number) {
  if (kind === 'text') return `${DEFAULT_TEXT_CARD_NAME} ${index + 1}`;
  if (kind === 'video') return `${DEFAULT_VIDEO_CARD_NAME} ${index + 1}`;
  return `${DEFAULT_IMAGE_CARD_NAME} ${index + 1}`;
}

export function normalizeCardMetadata(
  meta: CardMetadataV1 | undefined,
  fallbackName: string,
  kind: CardData['kind']
): CardMetadataV1 {
  const nextName = meta?.name?.trim() || fallbackName;
  const base: CardMetadataV1 = {
    name: nextName,
    notes: meta?.notes?.trim() || '',
    tags: normalizeTags(meta?.tags),
  };
  if (kind === 'text') {
    const frontText = meta?.frontText?.trim() || nextName;
    return {
      ...base,
      frontText,
      color: normalizeTextCardColor(meta?.color),
      aspectRatio: undefined,
      durationSec: undefined,
      originalFileName: undefined,
    };
  }
  return {
    ...base,
    frontText: undefined,
    color: undefined,
    aspectRatio: normalizeImageAspectRatio(meta?.aspectRatio),
    durationSec: normalizeDurationSec(meta?.durationSec),
    originalFileName: normalizeOptionalString(meta?.originalFileName),
  };
}

function normalizePersistedCard(card: PersistedCardV1, index: number): PersistedCardV1 {
  if (card.kind !== 'text' && card.kind !== 'image' && card.kind !== 'video') {
    throw new Error('Unsupported card kind');
  }
  const kind = card.kind;
  if (!normalizeOptionalString(card.id) || ![card.x, card.y, card.z].every(Number.isFinite)) {
    throw new Error('Invalid card identity or position');
  }
  if (kind !== 'text' && !normalizeOptionalString(card.assetId)) throw new Error('Missing media asset ID');
  return {
    id: card.id,
    kind,
    createdAt: normalizeCreatedAt(card.createdAt, index),
    sizeScale: normalizeCardSizeScale(card.sizeScale),
    stackId: normalizeOptionalString(card.stackId),
    stackOrder: normalizeStackOrder(card.stackOrder),
    widgetAssignments: normalizeWidgetAssignments(card.widgetAssignments),
    assetId: kind === 'image' || kind === 'video' ? normalizeOptionalString(card.assetId) : undefined,
    posterAssetId: kind === 'video' ? normalizeOptionalString(card.posterAssetId) : undefined,
    meta: normalizeCardMetadata(card.meta, fallbackCardNameForKind(kind, index), kind),
    x: card.x,
    y: card.y,
    z: card.z,
  };
}

function normalizePersistedStack(stack: PersistedStackV1, index: number): PersistedStackV1 {
  return {
    id: stack.id,
    name: stack.name?.trim() || `Stack ${index + 1}`,
    createdAt: normalizeCreatedAt(stack.createdAt, index),
  };
}

function normalizeWidgetLayout(value: unknown, fallback: WidgetLayoutMode): WidgetLayoutMode {
  return value === 'fan' || value === 'stack' ? value : fallback;
}

function normalizePersistedStacks(stacks: PersistedStackV1[] | undefined) {
  if (!Array.isArray(stacks)) return [] as PersistedStackV1[];
  const seen = new Set<string>();
  const next: PersistedStackV1[] = [];
  for (let index = 0; index < stacks.length; index += 1) {
    const stack = stacks[index];
    if (!stack || typeof stack.id !== 'string' || !stack.id.trim()) continue;
    const normalized = normalizePersistedStack(stack, index);
    if (seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    next.push(normalized);
  }
  return next;
}

function normalizeCardStackMembership(cards: PersistedCardV1[], stacks: PersistedStackV1[]) {
  const idsByStack = new Map<string, PersistedCardV1[]>();
  for (const card of cards) {
    if (!card.stackId) continue;
    const list = idsByStack.get(card.stackId) || [];
    list.push(card);
    idsByStack.set(card.stackId, list);
  }

  const filteredStacks = stacks.filter((stack) => (idsByStack.get(stack.id)?.length ?? 0) >= 2);
  const filteredIds = new Set(filteredStacks.map((stack) => stack.id));
  const normalizedCards = cards.map((card) => {
    if (!card.stackId || !filteredIds.has(card.stackId)) {
      return {
        ...card,
        stackId: undefined,
        stackOrder: undefined,
      };
    }
    return card;
  });

  for (const stack of filteredStacks) {
    const ordered = idsByStack.get(stack.id)!.sort(compareStackMembers);
    ordered.forEach((card, index) => {
      card.stackOrder = index;
    });
  }

  return {
    cards: normalizedCards,
    stacks: filteredStacks,
  };
}

function normalizeBoardWorkflowState(
  sortConfig: SortConfig,
  cards: PersistedCardV1[],
  workflow: PersistedSortWorkflowV2 | undefined,
  activeStageId: string | undefined
) {
  const normalizedWorkflow = normalizePersistedWorkflow(workflow, sortConfig);
  const requestedStageId = normalizeOptionalString(activeStageId);
  if (requestedStageId && !normalizedWorkflow.stages.some((stage) => stage.id === requestedStageId)) {
    throw new Error('Invalid active workflow stage');
  }
  const normalizedActiveStageId = requestedStageId || getDefaultActiveStageId(normalizedWorkflow) || undefined;
  let nextCards = cards;

  if (sortConfig.type !== 'open') {
    const seedSource = getSeedSourceWidget(normalizedWorkflow, normalizedActiveStageId || undefined);
    if (seedSource) {
      nextCards = assignUnassignedCardsToWidgetZone(
        nextCards as CardData[],
        seedSource.stageId,
        seedSource.widget.id
      ) as PersistedCardV1[];
    }
  }

  return {
    cards: nextCards,
    workflow: normalizedWorkflow,
    activeStageId: normalizedActiveStageId,
  };
}

function normalizeBoard(board: PersistedBoardV1): PersistedBoardV1 {
  if (!board || board.version !== 2) {
    throw new Error('Unsupported board version');
  }
  if (!Array.isArray(board.cards) || !Array.isArray(board.stacks)) {
    throw new Error('Invalid current board');
  }
  return {
    version: 2,
    id: board.id,
    updatedAt: board.updatedAt,
    ...normalizeSetupSnapshot(board),
    cardW: board.cardW,
    cardH: board.cardH,
    activeSessionId: normalizeOptionalString(board.activeSessionId),
  };
}

function normalizeSetupSnapshot(snapshot: SetupSnapshotV1): SetupSnapshotV1 {
  if (!snapshot || !Array.isArray(snapshot.cards) || !Array.isArray(snapshot.stacks)) {
    throw new Error('Invalid current setup snapshot');
  }
  const sortConfig = normalizePersistedSortConfig(snapshot.sortConfig);
  const stackState = normalizeCardStackMembership(
    normalizePersistedCards(snapshot.cards),
    normalizePersistedStacks(snapshot.stacks)
  );
  const workflowState = normalizeBoardWorkflowState(
    sortConfig,
    stackState.cards,
    snapshot.workflow,
    snapshot.activeStageId
  );
  return {
    ...(snapshot.cardW && Number.isFinite(snapshot.cardW) ? { cardW: snapshot.cardW } : {}),
    cardLayoutMode: normalizeCurrentCardLayoutMode(snapshot.cardLayoutMode),
    sortConfig,
    stacks: stackState.stacks,
    workflow: workflowState.workflow,
    activeStageId: workflowState.activeStageId,
    cards: workflowState.cards,
  };
}

export function normalizePersistedCards(cards: PersistedCardV1[]) {
  if (new Set(cards.map(card => card.id)).size !== cards.length) throw new Error('Duplicate card ID');
  return cards.map(normalizePersistedCard);
}

function normalizeCameraTrack(value: unknown, boardW: number, boardH: number): CameraKeyframe[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const sources = new Set<CameraFrameSource>(['initial', 'zoom', 'pan', 'resize']);
  const frames = value
    .filter((frame) => frame && typeof frame === 'object')
    .map((frame) => {
      const raw = frame as Partial<CameraKeyframe>;
      const tMs = Number(raw.tMs);
      const scale = Number(raw.scale);
      const centerX = Number(raw.centerX);
      const centerY = Number(raw.centerY);
      const viewportW = Number(raw.viewportW);
      const viewportH = Number(raw.viewportH);
      if (
        !Number.isFinite(tMs) ||
        !Number.isFinite(scale) ||
        !Number.isFinite(centerX) ||
        !Number.isFinite(centerY) ||
        !Number.isFinite(viewportW) ||
        !Number.isFinite(viewportH) ||
        viewportW <= 0 ||
        viewportH <= 0
      ) {
        return null;
      }
      return {
        tMs: Math.max(0, Math.round(tMs)),
        scale: clampBoardZoom(scale),
        centerX,
        centerY,
        viewportW: Math.max(1, Math.round(viewportW)),
        viewportH: Math.max(1, Math.round(viewportH)),
        source: sources.has(raw.source as CameraFrameSource) ? (raw.source as CameraFrameSource) : 'pan',
      } satisfies CameraKeyframe;
    })
    .filter((frame): frame is CameraKeyframe => !!frame)
    .sort((a, b) => a.tMs - b.tMs);
  if (frames.length === 0) return undefined;
  if (frames[0].tMs > 0) {
    frames.unshift({
      tMs: 0,
      scale: 1,
      centerX: Math.max(1, boardW) / 2,
      centerY: Math.max(1, boardH) / 2,
      viewportW: Math.max(1, Math.round(boardW)),
      viewportH: Math.max(1, Math.round(boardH)),
      source: 'initial',
    });
  }
  return frames;
}

export function normalizeRecording(recording: RecordingSession): RecordingSession {
  if (!recording || recording.version !== 5) {
    throw new Error('Unsupported recording version');
  }
  if (!Array.isArray(recording.cardsAtStart) || !Array.isArray(recording.segments)) {
    throw new Error('Invalid current recording');
  }
  const validTime = (time: unknown) => typeof time === 'string' && Number.isFinite(Date.parse(time));
  if (recording.sessionId !== undefined && !normalizeOptionalString(recording.sessionId)) throw new Error('Invalid recording ID');
  if (!validTime(recording.createdAt) || (recording.completedAt !== undefined && !validTime(recording.completedAt))) {
    throw new Error('Invalid recording timestamp');
  }
  const cardsAtStart = normalizePersistedCards(recording.cardsAtStart);
  const cardIds = new Set(cardsAtStart.map(card => card.id));
  const cardId = (id: string) => {
    if (!cardIds.has(id)) throw new Error('Unknown recording card');
    return id;
  };
  const position = (point: { x: number; y: number }) => {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) throw new Error('Invalid recording coordinates');
    return { x: point.x, y: point.y };
  };
  const move = (member: StaticMoveMember) => ({
    cardId: cardId(member.cardId), from: position(member.from), final: position(member.final),
  });

  const sortConfig = normalizePersistedSortConfig(recording.sortConfig);
  const workflowAtStart = normalizePersistedWorkflow(recording.workflowAtStart, sortConfig);
  const layout = recording.studyTextLayout;
  if (layout !== undefined && (!layout || !Number.isSafeInteger(layout.promptHeight) || layout.promptHeight < 72 ||
      !Number.isSafeInteger(layout.headerHeight) || layout.headerHeight < 64)) {
    throw new Error('Invalid study text dimensions.');
  }
  const requestedStageId = normalizeOptionalString(recording.activeStageIdAtStart);
  if (requestedStageId && !workflowAtStart.stages.some((stage) => stage.id === requestedStageId)) {
    throw new Error('Invalid recording start stage');
  }
  const validStageIds = new Set(workflowAtStart.stages.map((stage) => stage.id));
  const segments = recording.segments.map((segment) => {
    if (!normalizeOptionalString(segment.id) || !Number.isFinite(segment.t0) || segment.t0 < 0 ||
        !Number.isFinite(segment.t1) || segment.t1 < segment.t0 ||
        (segment.settleMs !== undefined && (!Number.isFinite(segment.settleMs) || segment.settleMs < 0))) {
      throw new Error('Invalid recording segment');
    }
    const widgetAssignmentChanges = (segment.widgetAssignmentChanges ?? []).map(change => {
      const stageId = normalizeOptionalString(change.stageId);
      if (!stageId || !validStageIds.has(stageId)) throw new Error('Invalid recording widget assignment stage');
      const assignment = normalizeWidgetAssignments({ [stageId]: change.assignment })?.[stageId];
      if (change.assignment != null && !assignment) throw new Error('Invalid recorded assignment');
      return { cardId: cardId(change.cardId), stageId, assignment };
    });
    if (segment.type === 'stage-transition') {
      const fromStageId = normalizeOptionalString(segment.fromStageId);
      const toStageId = normalizeOptionalString(segment.toStageId);
      if (!fromStageId || !toStageId || !validStageIds.has(fromStageId) || !validStageIds.has(toStageId)) {
        throw new Error('Invalid recording stage transition');
      }
      return {
        type: 'stage-transition' as const,
        id: segment.id,
        fromStageId,
        toStageId,
        t0: segment.t0,
        t1: segment.t1,
        members: segment.members.map(move),
        widgetAssignmentChanges,
        settleMs: segment.settleMs,
      };
    }
    if (segment.type === 'drag') {
      if (!Array.isArray(segment.path)) throw new Error('Invalid drag path');
      return {
        type: 'drag' as const,
        ...(segment.input === 'keyboard' || segment.input === 'pointer' ? { input: segment.input } : {}),
        id: segment.id,
        cardId: cardId(segment.cardId),
        t0: segment.t0,
        t1: segment.t1,
        from: position(segment.from),
        path: normalizePath(segment.path, segment.t0, segment.t1),
        drop: position(segment.drop),
        final: position(segment.final),
        groupMembers: segment.groupMembers?.map(member => ({ ...move(member), drop: position(member.drop) })),
        widgetAssignmentChanges,
        settleMembers: (segment.settleMembers ?? []).map(move),
        settleMs: segment.settleMs,
      };
    }
    throw new Error('Unsupported recording segment type');
  });

  return {
    version: 5,
    createdAt: recording.createdAt,
    ...(recording.events !== undefined ? { events: normalizeEvents(recording.events, cardIds) } : {}),
    ...(Number.isSafeInteger(recording.elapsedMs) && recording.elapsedMs! >= 0 ? { elapsedMs: recording.elapsedMs } : {}),
    ...(recording.sessionId ? { sessionId: recording.sessionId } : {}),
    ...(recording.completedAt ? { completedAt: recording.completedAt } : {}),
    cardW: recording.cardW,
    cardH: recording.cardH,
    boardW: recording.boardW,
    boardH: recording.boardH,
    sortConfig,
    cardLayoutModeAtStart: normalizeCurrentCardLayoutMode(recording.cardLayoutModeAtStart),
    workflowAtStart,
    activeStageIdAtStart: requestedStageId || getDefaultActiveStageId(workflowAtStart) || undefined,
    ...(layout ? { studyTextLayout: { promptHeight: layout.promptHeight, headerHeight: layout.headerHeight,
      ...(layout.compactTray === true ? { compactTray: true as const } : {}) } } : {}),
    surfaceLayoutVersion: recording.surfaceLayoutVersion === 2 || recording.surfaceLayoutVersion === 3 || recording.surfaceLayoutVersion === 4 ? recording.surfaceLayoutVersion : undefined,
    studyRound: normalizeStudyRound(recording.studyRound),
    cardsAtStart,
    segments,
    cameraTrack: normalizeCameraTrack(recording.cameraTrack, recording.boardW, recording.boardH),
    stackTrack: Array.isArray(recording.stackTrack) ? recording.stackTrack
      .filter(frame => frame && Number.isFinite(frame.tMs) && Array.isArray(frame.cards))
      .map(frame => ({
        tMs: Math.max(0, Math.round(frame.tMs)), stacks: normalizePersistedStacks(frame.stacks),
        cards: frame.cards.filter(card => card && typeof card.id === 'string').map(card => ({
          id: cardId(card.id), stackId: normalizeOptionalString(card.stackId), stackOrder: normalizeStackOrder(card.stackOrder), z: Number(card.z) || 0,
        })),
      })).sort((a, b) => a.tMs - b.tMs) : undefined,
  };
}

function getExtFromMime(mime: string) {
  const lower = (mime || '').toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('svg')) return 'svg';
  if (lower.includes('mp4')) return 'mp4';
  if (lower.includes('quicktime')) return 'mov';
  if (lower.includes('m4v')) return 'm4v';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('ogg') || lower.includes('ogv')) return 'ogv';
  if (lower.includes('avi') || lower.includes('x-msvideo')) return 'avi';
  if (lower.includes('matroska') || lower.includes('mkv')) return 'mkv';
  return 'bin';
}

function normalizeAssetBlob(blob: Blob, mime: string) {
  const normalizedMime = mime || blob.type || 'application/octet-stream';
  return new Blob([blob], { type: normalizedMime });
}

function hydrateAssetBlob(blob: Blob | ArrayBuffer, mime: string) {
  if (blob instanceof Blob) {
    return normalizeAssetBlob(blob, mime);
  }
  return new Blob([blob], { type: mime || 'application/octet-stream' });
}

export function uniqueProjectName(base: string, existingNames: Set<string>) {
  const trimmed = base.trim() || 'Imported Project';
  if (!existingNames.has(trimmed)) return trimmed;
  const first = `${trimmed} (copy)`;
  if (!existingNames.has(first)) return first;
  let i = 2;
  while (existingNames.has(`${trimmed} (copy ${i})`)) i += 1;
  return `${trimmed} (copy ${i})`;
}

function collectAssetIds(cards: CardData[], out: Set<string>) {
  for (const c of cards) {
    if ((c.kind === 'image' || c.kind === 'video') && c.assetId) out.add(c.assetId);
    if (c.kind === 'video' && c.posterAssetId) out.add(c.posterAssetId);
  }
}

function validateImportReferences(
  board: PersistedBoardV1,
  sessions: PersistedSessionV1[],
  assets: ProjectExportAssetV1[]
) {
  const sessionIds = new Set<string>();
  for (const session of sessions) {
    if (sessionIds.has(session.id)) {
      throw new Error(`Duplicate session ID in archive: ${session.id}`);
    }
    sessionIds.add(session.id);
  }

  if (board.activeSessionId && !sessionIds.has(board.activeSessionId)) {
    throw new Error(`Active session is missing from archive: ${board.activeSessionId}`);
  }

  const declaredAssetIds = new Set(assets.map((asset) => asset.id));
  const referencedAssetIds = new Set<string>();
  collectAssetIds(board.cards, referencedAssetIds);
  for (const session of sessions) {
    collectAssetIds(session.recording.cardsAtStart, referencedAssetIds);
  }
  for (const assetId of referencedAssetIds) {
    if (!declaredAssetIds.has(assetId)) {
      throw new Error(`Asset is referenced but not declared in assets.json: ${assetId}`);
    }
  }
}

async function collectReferencedAssetIds(
  boardsStore: { getAll: () => Promise<PersistedBoardV1[]> },
  sessionsStore: { getAll: () => Promise<PersistedSessionV1[]> },
  setupUndoStore: { getAll: () => Promise<PersistedSetupUndoV1[]> }
) {
  const refs = new Set<string>();
  const boards = await boardsStore.getAll();
  for (const board of boards) collectAssetIds(board.cards, refs);

  const sessions = await sessionsStore.getAll();
  for (const session of sessions) collectAssetIds(session.recording.cardsAtStart, refs);

  const undoEntries = await setupUndoStore.getAll();
  for (const entry of undoEntries) {
    for (const snapshot of entry.past) collectAssetIds(snapshot.cards, refs);
  }

  return refs;
}

async function deleteUnreferenced(
  assets: IDBPObjectStore<SortboardDB, StoreNames<SortboardDB>[], 'assets', 'readwrite'>,
  refs: Set<string>
) {
  let removed = 0;
  let cursor = await assets.openCursor();
  while (cursor) {
    if (!refs.has(cursor.key)) {
      await cursor.delete();
      removed++;
    }
    cursor = await cursor.continue();
  }
  return removed;
}

function normalizeSession(session: PersistedSessionV1): PersistedSessionV1 {
  if (!session || session.version !== 1) {
    throw new Error('Unsupported session version');
  }
  if (
    typeof session.id !== 'string' ||
    !session.id ||
    typeof session.boardId !== 'string' ||
    !session.boardId ||
    typeof session.updatedAt !== 'number' ||
    !Number.isFinite(session.updatedAt)
  ) {
    throw new Error('Invalid current session');
  }
  return {
    version: 1,
    id: session.id,
    boardId: session.boardId,
    updatedAt: session.updatedAt,
    recording: normalizeRecording({ ...session.recording, sessionId: session.id }),
  };
}

function parseJson<T>(raw: string, label: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(`Invalid ${label}`);
  }
}

function validateManifest(value: any): asserts value is ProjectExportManifestV1 {
  if (!value || value.format !== 'sortboard-project-export' || value.version !== 1) {
    throw new Error('Unsupported export format');
  }
}

function validateCurrentProject(value: unknown): asserts value is PersistedProjectV1 {
  const project = value as Partial<PersistedProjectV1> | null;
  if (
    !project ||
    project.version !== 1 ||
    typeof project.id !== 'string' ||
    typeof project.name !== 'string' ||
    typeof project.createdAt !== 'number' ||
    typeof project.updatedAt !== 'number'
  ) {
    throw new Error('Unsupported project version');
  }
}

// Earlier imports allowed non-text study titles and blank labels. Keep affected local projects accessible.
function storedStudy(study: StudyDefinition | undefined, id: string, title: string) {
  if (!study) return undefined;
  return {
    ...study,
    id: normalizeOptionalString(study.id) ? study.id : id,
    title: normalizeOptionalString(study.title) ? study.title : title || 'Q-Sort',
    scale: study.scale.map(s => normalizeOptionalString(s.label) ? s : { ...s, label: String(s.value) }),
  };
}

function readStoredSession(row: PersistedSessionV1) {
  const round = row.recording.studyRound;
  if (round?.design) round.design = storedStudy(round.design, row.boardId, round.title);
  return normalizeSession(row);
}

function normalizeProject(value: unknown): PersistedProjectV1 {
  validateCurrentProject(value);
  return {
    version: 1,
    id: value.id,
    name: value.name,
    instructions: normalizeOptionalString(value.instructions),
    study: normalizeStudy(storedStudy(value.study, value.id, value.name)),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

function validateCurrentExportAssets(value: unknown): asserts value is ProjectExportAssetV1[] {
  if (!Array.isArray(value)) throw new Error('Invalid assets.json');
  const ids = new Set<string>();
  for (const item of value) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !item.id ||
      typeof item.mime !== 'string' ||
      typeof item.file !== 'string' ||
      !item.file ||
      ids.has(item.id)
    ) {
      throw new Error('Invalid assets.json');
    }
    ids.add(item.id);
  }
}

function createStores(db: IDBPDatabase<SortboardDB>) {
  if (!db.objectStoreNames.contains('boards')) {
    db.createObjectStore('boards');
  }
  if (!db.objectStoreNames.contains('assets')) {
    db.createObjectStore('assets');
  }
  if (!db.objectStoreNames.contains('sessions')) {
    const sessions = db.createObjectStore('sessions');
    sessions.createIndex('byBoardId', 'boardId');
  }
  if (!db.objectStoreNames.contains('projects')) {
    db.createObjectStore('projects');
  }
  if (!db.objectStoreNames.contains('meta')) {
    db.createObjectStore('meta');
  }
  if (!db.objectStoreNames.contains('setupUndo')) {
    db.createObjectStore('setupUndo');
  }
}

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB<SortboardDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        createStores(db);
      },
    }).then((db) => {
      resolvedDb = db;
      return db;
    });
  }
  return dbPromise;
}

export async function persistPutAsset(assetId: string, blob: Blob, mime = blob.type || 'application/octet-stream') {
  const db = await getDB();
  const val: PersistedAssetV1 = {
    version: 1,
    id: assetId,
    blob: await blob.arrayBuffer(),
    mime,
    createdAt: Date.now(),
  };
  await db.put('assets', val, assetId);
}

export async function persistGetAsset(assetId: string) {
  const db = await getDB();
  const asset = await db.get('assets', assetId);
  if (!asset) return undefined;
  if (asset.version !== 1) throw new Error('Unsupported asset version');
  return {
    ...asset,
    blob: hydrateAssetBlob(asset.blob, asset.mime),
  };
}

export async function persistDeleteAsset(assetId: string) {
  const db = await getDB();
  await db.delete('assets', assetId);
}

// Synchronous IndexedDB exceptions do not abort earlier queued requests.
async function commitWrites(tx: { done: Promise<void>; abort(): void }, queue: (requests: Promise<unknown>[]) => void) {
  const requests: Promise<unknown>[] = [tx.done];
  try {
    queue(requests);
    await Promise.all(requests);
  } catch (error) {
    try { tx.abort(); } catch { /* Already aborted by IndexedDB. */ }
    await Promise.allSettled(requests);
    throw error;
  }
}

export type NewAsset = { id: string; blob: Blob; mime?: string };

export async function persistPutBoard(board: PersistedBoardV1, assets: NewAsset[] = []) {
  const value = normalizeBoard(board);
  // Finish all blob reads before opening the transaction. GC must see both the cards and their assets together.
  const assetRows = assets.length ? await Promise.all(assets.map(async ({ id, blob, mime }): Promise<PersistedAssetV1> => ({
    version: 1, id, blob: await blob.arrayBuffer(), mime: mime || blob.type || 'application/octet-stream', createdAt: Date.now(),
  }))) : [];
  const db = resolvedDb ?? await getDB();
  const tx = db.transaction(['boards', 'projects', 'sessions', 'assets'], 'readwrite');
  const boards = tx.objectStore('boards');
  const study = (await tx.objectStore('projects').get(board.id))?.study;
  if (study) {
    const current = await boards.get(board.id);
    // Only read recording histories if a setup save would change the material.
    if (current && !sameStudyMaterial(current.cards, value.cards)) {
      const rows = await tx.objectStore('sessions').index('byBoardId').getAll(board.id);
      if (studyRecordings(study, rows).some(Boolean)) {
        throw new Error('Study cards are locked. Create an editable copy to change them.');
      }
    }
  }
  await commitWrites(tx, requests => {
    requests.push(boards.put(value, board.id));
    for (const row of assetRows) requests.push(tx.objectStore('assets').put(row, row.id));
  });
}

export async function persistGetBoard(boardId: BoardId) {
  const db = await getDB();
  const board = await db.get('boards', boardId);
  if (!board) return undefined;
  return normalizeBoard(board);
}

export async function persistPutSession(session: PersistedSessionV1) {
  const next = normalizeSession(session);
  const db = resolvedDb ?? await getDB();
  // Check and write under the same IndexedDB lock, including journal recovery
  // and pagehide writes from an older tab.
  const tx = db.transaction(['sessions', 'projects'], 'readwrite');
  const sessions = tx.objectStore('sessions');
  const current = await sessions.get(next.id);
  if (current) {
    const prior = readStoredSession(current).recording;
    if (current.boardId !== next.boardId || prior.createdAt !== next.recording.createdAt ||
        prior.studyRound?.id !== next.recording.studyRound?.id) {
      throw new Error('Recording identity mismatch.');
    }
    if (prior.completedAt || prior.studyRound?.completedAt) {
      if (JSON.stringify(prior) === JSON.stringify(next.recording)) return;
      throw new Error('Cannot overwrite a completed recording.');
    }
    const extendsTrack = (before: unknown[] = [], after: unknown[] = []) =>
      before.length <= after.length && before.every((entry, i) => JSON.stringify(entry) === JSON.stringify(after[i]));
    if (!extendsTrack(prior.events, next.recording.events)) {
      throw new Error('Cannot remove or change recorded interactions.');
    }
    if ((prior.studyRound && !sameStudyMaterial(prior.cardsAtStart, next.recording.cardsAtStart)) ||
        !extendsTrack(prior.segments, next.recording.segments) || !extendsTrack(prior.stackTrack, next.recording.stackTrack) ||
        !extendsTrack(prior.cameraTrack, next.recording.cameraTrack)) {
      throw new Error('Study material or saved progress has changed.');
    }
  }
  // A project timestamp failure must not report a failed finish after the
  // recording has already been sealed. Commit both updates or neither.
  const projects = tx.objectStore('projects');
  const project = await projects.get(next.boardId);
  await commitWrites(tx, requests => {
    requests.push(sessions.put(next, next.id));
    if (project) requests.push(projects.put({ ...project, updatedAt: Math.max(project.updatedAt, next.updatedAt) }, next.boardId));
  });
}

export async function persistDeleteSession(sessionId: string) {
  const db = await getDB();
  const tx = db.transaction('sessions', 'readwrite');
  const saved = await tx.store.get(sessionId);
  if (saved?.recording.completedAt || saved?.recording.studyRound?.completedAt) {
    throw new Error('Cannot discard a completed recording.');
  }
  await tx.store.delete(sessionId);
  await tx.done;
}

export async function persistListSessions(boardId: BoardId) {
  const db = await getDB();
  const sessions = await db.getAllFromIndex('sessions', 'byBoardId', boardId);
  return sessions.map(readStoredSession);
}

export async function persistListProjects() {
  const db = await getDB();
  const projects = await db.getAll('projects');
  return projects.map(normalizeProject).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function persistPutProject(project: PersistedProjectV1) {
  const db = await getDB();
  await db.put('projects', normalizeProject(project), project.id);
}

export async function persistTouchProject(projectId: string, updatedAt = Date.now()) {
  const db = await getDB();
  const tx = db.transaction('projects', 'readwrite');
  const current = await tx.store.get(projectId);
  if (current) await tx.store.put({ ...normalizeProject(current), updatedAt }, projectId);
  await tx.done;
}

export async function persistGetHandoff(): Promise<Handoff | null> {
  const row = await (await getDB()).get('meta', 'handoff');
  if (!row) return null;
  const lock = JSON.parse(row.value) as Handoff;
  if (!lock?.projectId || !lock.salt || !lock.verifier) throw new Error('Invalid study handover.');
  return lock;
}

export async function persistHandoff(lock: Handoff | null) {
  const db = await getDB();
  if (lock) await db.put('meta', { key: 'handoff', value: JSON.stringify(lock) }, 'handoff');
  else await db.delete('meta', 'handoff');
}

export async function persistGetActiveProjectId() {
  const db = await getDB();
  const row = await db.get('meta', 'activeProjectId');
  return row?.value || null;
}

export async function persistSetActiveProjectId(projectId: string) {
  const db = await getDB();
  await db.put('meta', { key: 'activeProjectId', value: projectId }, 'activeProjectId');
}

export async function persistGetSetupUndo(projectId: string) {
  const db = await getDB();
  const entry = await db.get('setupUndo', projectId);
  if (!entry) return undefined;
  if (entry.version !== 1 || !Array.isArray(entry.past)) {
    throw new Error('Unsupported setup undo version');
  }
  return {
    version: 1 as const,
    projectId: entry.projectId,
    updatedAt: entry.updatedAt,
    past: entry.past.map(normalizeSetupSnapshot),
  };
}

export async function persistPutSetupUndo(projectId: string, past: SetupSnapshotV1[]) {
  const db = await getDB();
  await db.put(
    'setupUndo',
    {
      version: 1,
      projectId,
      updatedAt: Date.now(),
      past: past.map(normalizeSetupSnapshot),
    },
    projectId
  );
}

export async function persistClearSetupUndo(projectId: string) {
  const db = await getDB();
  await db.delete('setupUndo', projectId);
}

export async function persistDeleteProject(projectId: string) {
  const db = await getDB();
  const tx = db.transaction(['projects', 'boards', 'sessions', 'assets', 'meta', 'setupUndo'], 'readwrite');
  const projects = tx.objectStore('projects');
  const boards = tx.objectStore('boards');
  const sessions = tx.objectStore('sessions');
  const assets = tx.objectStore('assets');
  const meta = tx.objectStore('meta');
  const setupUndo = tx.objectStore('setupUndo');

  await projects.delete(projectId);
  await boards.delete(projectId);
  await setupUndo.delete(projectId);

  const sessionsByBoard = sessions.index('byBoardId');
  let sesCursor = await sessionsByBoard.openCursor(projectId);
  while (sesCursor) {
    await sesCursor.delete();
    sesCursor = await sesCursor.continue();
  }

  const refs = await collectReferencedAssetIds(boards, sessions, setupUndo);

  const removedAssets = await deleteUnreferenced(assets, refs);

  let activeProjectId: string | null = null;
  const active = (await meta.get('activeProjectId')) as PersistedMetaV1 | undefined;
  if (active?.value === projectId) {
    const remainingProjects = ((await projects.getAll()) as PersistedProjectV1[]).sort((a, b) => b.updatedAt - a.updatedAt);
    if (remainingProjects[0]) {
      activeProjectId = remainingProjects[0].id;
      await meta.put({ key: 'activeProjectId', value: activeProjectId }, 'activeProjectId');
    } else {
      await meta.delete('activeProjectId');
    }
  } else {
    activeProjectId = active?.value || null;
  }

  await tx.done;
  return { activeProjectId, removedAssets };
}

export async function persistGarbageCollectUnreferencedAssets(redo: SetupSnapshotV1[] = []) {
  const db = await getDB();
  const tx = db.transaction(['boards', 'sessions', 'assets', 'setupUndo'], 'readwrite');
  const boards = tx.objectStore('boards');
  const sessions = tx.objectStore('sessions');
  const assets = tx.objectStore('assets');
  const setupUndo = tx.objectStore('setupUndo');

  const refs = await collectReferencedAssetIds(boards, sessions, setupUndo);
  for (const snapshot of redo) collectAssetIds(snapshot.cards, refs);
  const removed = await deleteUnreferenced(assets, refs);
  await tx.done;
  return { removed };
}

export async function persistCreateStudyParticipant(project: PersistedProjectV1, board: PersistedBoardV1, handoff?: Handoff) {
  const db = await getDB();
  const normalizedProject = normalizeProject(project);
  const normalizedBoard = normalizeBoard(board);
  if (project.id !== board.id) throw new Error('The study project and board must match.');
  const tx = db.transaction(['projects', 'boards', 'meta'], 'readwrite');
  await commitWrites(tx, requests => {
    requests.push(tx.objectStore('projects').put(normalizedProject, project.id));
    requests.push(tx.objectStore('boards').put(normalizedBoard, board.id));
    requests.push(tx.objectStore('meta').put({ key: 'activeProjectId', value: project.id }, 'activeProjectId'));
    if (handoff) requests.push(tx.objectStore('meta').put({ key: 'handoff', value: JSON.stringify(handoff) }, 'handoff'));
  });
}

export async function persistStudyRoundStart(board: PersistedBoardV1, recording: RecordingSession) {
  const db = await getDB();
  const normalizedBoard = normalizeBoard(board);
  const normalizedRecording = normalizeRecording(recording);
  const tx = db.transaction(['projects', 'boards', 'sessions'], 'readwrite');
  const study = (await tx.objectStore('projects').get(board.id))?.study;
  const round = normalizedRecording.studyRound;
  if (!study || !round || !study.rounds.some(r => r.id === round.id)) {
    throw new Error('Study design changed. Reload this project.');
  }
  const store = tx.objectStore('sessions');
  const rows = await store.index('byBoardId').getAll(board.id);
  const selected = studyRecordings(study, rows);
  if (selected.some(r => r?.studyRound?.id === round.id)) {
    throw new Error('This round has already started. Reload this project.');
  }
  const issue = studyMaterialIssue(normalizedBoard.cards, [...selected, normalizedRecording], study);
  if (issue) throw new StudyDataError(issue);
  const id = sessionKey(recording);
  await commitWrites(tx, requests => {
    requests.push(store.add({ version: 1, id, boardId: board.id, updatedAt: Date.now(), recording: normalizedRecording }, id));
    requests.push(tx.objectStore('boards').put(normalizedBoard, board.id));
  });
}

export async function persistStudyDesign(project: PersistedProjectV1, board: PersistedBoardV1) {
  if (project.id !== board.id) throw new Error('The study project and board must match.');
  const normalizedProject = normalizeProject(project);
  const normalizedBoard = normalizeBoard(board);
  const db = await getDB();
  const tx = db.transaction(['projects', 'boards'], 'readwrite');
  await commitWrites(tx, requests => {
    requests.push(tx.objectStore('projects').put(normalizedProject, project.id));
    requests.push(tx.objectStore('boards').put(normalizedBoard, board.id));
  });
}

export async function persistExportProjectZip(projectId: string): Promise<Blob> {
  const { default: JSZip } = await import('jszip');
  const db = await getDB();
  const tx = db.transaction(['projects', 'boards', 'sessions', 'assets'], 'readonly');
  const rawProject = await tx.objectStore('projects').get(projectId);
  const rawBoard = await tx.objectStore('boards').get(projectId);
  if (!rawProject || !rawBoard) {
    throw new Error('Project not found');
  }
  const project = normalizeProject(rawProject);
  const board = normalizeBoard(rawBoard);
  const sessions = (await tx.objectStore('sessions').index('byBoardId').getAll(projectId)).map(readStoredSession);

  if (project.study) {
    const issue = studyMaterialIssue(board.cards, studyRecordings(project.study, sessions));
    if (issue) throw new StudyDataError(issue);
  }
  const assetIds = new Set<string>();
  collectAssetIds(board.cards, assetIds);
  for (const session of sessions) {
    collectAssetIds(session.recording.cardsAtStart, assetIds);
  }

  const assets: ProjectExportAssetV1[] = [];
  const zip = new JSZip();
  const assetsFolder = zip.folder('assets');
  if (!assetsFolder) {
    throw new Error('Failed to initialize export archive');
  }

  const blobs = await Promise.all([...assetIds].map(id => tx.objectStore('assets').get(id)));
  await tx.done;
  for (const [i, assetId] of [...assetIds].entries()) {
    const asset = blobs[i];
    if (!asset) {
      throw new Error(`Cannot export project: referenced asset is missing: ${assetId}`);
    }
    const blob = hydrateAssetBlob(asset.blob, asset.mime);
    const ext = getExtFromMime(asset.mime);
    const file = `assets/${asset.id}.${ext}`;
    assets.push({ id: asset.id, mime: asset.mime, file });
    assetsFolder.file(`${asset.id}.${ext}`, await blob.arrayBuffer());
  }

  const manifest: ProjectExportManifestV1 = {
    format: 'sortboard-project-export',
    version: 1,
    exportedAt: new Date().toISOString(),
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('project.json', JSON.stringify(project, null, 2));
  zip.file('board.json', JSON.stringify(board, null, 2));
  zip.file('sessions.json', JSON.stringify(sessions, null, 2));
  zip.file('assets.json', JSON.stringify(assets, null, 2));
  if (project.study) {
    zip.file('results.csv', studyResultsCsv(project.study, sessions.map(s => s.recording)));
    zip.file('image-credits.txt', project.study.credits);
  }

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

export async function persistImportProjectZip(file: Blob): Promise<{ projectId: string }> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const manifestRaw = await zip.file('manifest.json')?.async('string');
  const projectRaw = await zip.file('project.json')?.async('string');
  const boardRaw = await zip.file('board.json')?.async('string');
  const sessionsRaw = await zip.file('sessions.json')?.async('string');
  const assetsRaw = await zip.file('assets.json')?.async('string');

  if (!manifestRaw || !projectRaw || !boardRaw || !sessionsRaw || !assetsRaw) {
    throw new Error('Missing required export files');
  }

  const manifest = parseJson<ProjectExportManifestV1>(manifestRaw, 'manifest.json');
  validateManifest(manifest);

  const importedProject = parseJson<PersistedProjectV1>(projectRaw, 'project.json');
  const importedBoardRaw = parseJson<PersistedBoardV1>(boardRaw, 'board.json');
  const importedSessionsRaw = parseJson<PersistedSessionV1[]>(sessionsRaw, 'sessions.json');
  const importedAssets = parseJson<ProjectExportAssetV1[]>(assetsRaw, 'assets.json');

  if (!importedProject || !importedBoardRaw || !Array.isArray(importedSessionsRaw) || !Array.isArray(importedAssets)) {
    throw new Error('Invalid archive payload');
  }
  validateCurrentProject(importedProject);
  const study = normalizeStudy(importedProject.study);
  validateCurrentExportAssets(importedAssets);
  const importedBoard = normalizeBoard(importedBoardRaw);
  const importedSessions = importedSessionsRaw.map(normalizeSession);
  if (
    importedBoard.id !== importedProject.id ||
    importedSessions.some((session) => session.boardId !== importedProject.id)
  ) {
    throw new Error('Archive project references do not match');
  }
  validateImportReferences(importedBoard, importedSessions, importedAssets);

  const assetIdMap = new Map<string, string>();
  const importedBlobs: PersistedAssetV1[] = [];
  const now = Date.now();
  for (const item of importedAssets) {
    const sourceFile = zip.file(item.file);
    if (!sourceFile) {
      throw new Error(`Missing asset file: ${item.file}`);
    }
    const id = nanoid();
    assetIdMap.set(item.id, id);
    importedBlobs.push({
      version: 1, id, mime: item.mime || 'application/octet-stream',
      blob: await sourceFile.async('arraybuffer'), createdAt: now,
    });
  }

  const db = await getDB();
  const existingProjects = await db.getAll('projects');
  const existingProjectNames = new Set(existingProjects.map((p) => p.name));

  const projectId = nanoid();
  const projectName = uniqueProjectName(importedProject.name || 'Imported Project', existingProjectNames);

  const remapCard = (card: CardData) => ({
    ...card,
    assetId: card.assetId ? assetIdMap.get(card.assetId) : undefined,
    posterAssetId: card.posterAssetId ? assetIdMap.get(card.posterAssetId) : undefined,
  });

  const sessionIdMap = new Map<string, string>();
  // The new project namespace isolates repeated imports. Keep tie-breaking order
  // stable even if a ZIP writer reordered sessions with identical timestamps.
  const orderedSessions = [...importedSessions].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const remappedSessions = orderedSessions.map((session, idx) => {
    const sessionId = projectId + ':' + String(idx).padStart(10, '0');
    sessionIdMap.set(session.id, sessionId);
    return {
      version: 1 as const,
      id: sessionId,
      boardId: projectId,
      updatedAt: session.updatedAt,
      recording: { ...session.recording, sessionId, cardsAtStart: session.recording.cardsAtStart.map(remapCard) },
    };
  });

  const remappedBoard: PersistedBoardV1 = {
    ...importedBoard,
    id: projectId,
    updatedAt: now,
    cards: importedBoard.cards.map(remapCard),
    activeSessionId: importedBoard.activeSessionId ? sessionIdMap.get(importedBoard.activeSessionId) : undefined,
  };

  const project: PersistedProjectV1 = {
    version: 1,
    id: projectId,
    name: projectName,
    instructions: normalizeOptionalString(importedProject.instructions),
    study,
    createdAt: importedProject.createdAt,
    updatedAt: now,
  };

  const tx = db.transaction(['projects', 'boards', 'sessions', 'assets', 'meta'], 'readwrite');
  const projects = tx.objectStore('projects');
  const boards = tx.objectStore('boards');
  const sessions = tx.objectStore('sessions');
  const assets = tx.objectStore('assets');
  const meta = tx.objectStore('meta');

  await commitWrites(tx, requests => {
    requests.push(projects.add(project, project.id));
    requests.push(boards.add(remappedBoard, remappedBoard.id));
    for (const item of remappedSessions) requests.push(sessions.add(item, item.id));
    for (const item of importedBlobs) requests.push(assets.add(item, item.id));
    requests.push(meta.put({ key: 'activeProjectId', value: projectId }, 'activeProjectId'));
  });

  return { projectId };
}

export async function persistDeleteAll() {
  const db = await getDB();
  const tx = db.transaction(['boards', 'assets', 'sessions', 'projects', 'meta', 'setupUndo'], 'readwrite');
  await Promise.all([
    tx.objectStore('boards').clear(),
    tx.objectStore('assets').clear(),
    tx.objectStore('sessions').clear(),
    tx.objectStore('projects').clear(),
    tx.objectStore('meta').clear(),
    tx.objectStore('setupUndo').clear(),
  ]);
  await tx.done;
}
