export type Mode = 'setup' | 'sort' | 'end';

export type SortTemplateId = 'open' | 'closed' | 'qsort';
export type SortType = SortTemplateId;
export type SortStageKind = 'closed-sort' | 'presort' | 'qsort';
export type BoardWidgetKind = 'source' | 'category' | 'pre-sort' | 'qsort';

export const TEXT_CARD_COLOR_KEYS = ['slate', 'sand', 'mint', 'sky', 'rose', 'amber'] as const;

export type TextCardColorKey = (typeof TEXT_CARD_COLOR_KEYS)[number];

export type CardLayoutMode = 'as-is' | 'fixed-16-9' | 'fixed-9-16';

export type CardKind = 'text' | 'image' | 'video';

export type StackSortKey = 'name' | 'created';

export type WidgetLayoutMode = 'stack' | 'fan';
export type WidgetCapacityMode = 'unlimited' | 'limited';

export interface CardMetadataV1 {
  name: string;
  notes: string;
  tags: string[];
  frontText?: string;
  color?: TextCardColorKey;
  aspectRatio?: number;
  durationSec?: number;
  originalFileName?: string;
}

export interface SortConfig {
  type: SortTemplateId;
  // Optional for compatibility with projects and recordings created before
  // stacking became configurable. Missing means enabled.
  stacksEnabled?: boolean;
  // Missing means disabled so existing studies keep their original interaction
  // model unless zoom is explicitly enabled in setup.
  zoomEnabled?: boolean;
  startInFullscreen?: boolean;
}

export interface SortStageData {
  id: string;
  kind: SortStageKind;
  name: string;
  order: number;
}

export interface BoardWidgetBase {
  id: string;
  kind: BoardWidgetKind;
  stageId: string;
  title: string;
  createdAt: number;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
}

export interface SourceWidgetData extends BoardWidgetBase {
  kind: 'source';
  layout: WidgetLayoutMode;
}

export interface CategoryWidgetData extends BoardWidgetBase {
  kind: 'category';
  description: string;
  capacityMode: WidgetCapacityMode;
  capacity?: number;
  allowedTags: string[];
  layout: WidgetLayoutMode;
}

export interface PreSortZoneData {
  id: string;
  label: string;
}

export interface PreSortWidgetData extends BoardWidgetBase {
  kind: 'pre-sort';
  zones: [PreSortZoneData, PreSortZoneData];
}

export interface QSortLaneData {
  id: string;
  label: string;
}

export interface QSortBucketData {
  id: string;
  label: string;
  capacity: number;
}

export interface QSortWidgetData extends BoardWidgetBase {
  kind: 'qsort';
  lanes: QSortLaneData[];
  buckets: QSortBucketData[];
}

export type BoardWidgetData = SourceWidgetData | CategoryWidgetData | PreSortWidgetData | QSortWidgetData;

export interface SortWorkflowData {
  templateId: SortTemplateId;
  stages: SortStageData[];
  widgets: BoardWidgetData[];
}

export interface CardWidgetAssignment {
  widgetId: string;
  zoneId: string;
  order: number;
  // Fixed physical place in a Q-Sort column; absent in earlier recordings.
  slotIndex?: number;
}

export type CardWidgetAssignmentsByStage = Record<string, CardWidgetAssignment | undefined>;

export interface StackData {
  id: string;
  name: string;
  createdAt: number;
}

export interface CardData {
  id: string;
  kind: CardKind;
  createdAt: number;
  // Media cards are backed by a persisted assetId (blob in IndexedDB).
  // src is the runtime object URL (derived from the blob), not stable across reloads.
  assetId?: string;
  src?: string;
  // Videos may also persist a lightweight poster image asset for fast board rendering.
  posterAssetId?: string;
  posterSrc?: string;
  meta: CardMetadataV1;
  sizeScale?: number;
  stackId?: string;
  stackOrder?: number;
  widgetAssignments?: CardWidgetAssignmentsByStage;
  x: number;
  y: number;
  z: number;
}

/**
 * Recording: Drag Segments (plan)
 * Coordinates are in board space (same units as CardData.x/y).
 */
export type TraceSample = [tMs: number, x: number, y: number];

export interface DragGroupMember {
  cardId: string;
  from: { x: number; y: number };
  drop: { x: number; y: number };
  final: { x: number; y: number };
}

export interface StaticMoveMember {
  cardId: string;
  from: { x: number; y: number };
  final: { x: number; y: number };
}

export interface WidgetAssignmentChange {
  cardId: string;
  stageId: string;
  assignment?: CardWidgetAssignment;
}

export type RecordingEvent =
  | { type: 'preview-open' | 'preview-close'; tMs: number; cardId: string }
  | { type: 'drop-rejected' | 'drop-unchanged'; tMs: number; cardId: string; input: 'keyboard' | 'pointer'; path: TraceSample[] }
  | { type: 'pause' | 'resume'; tMs: number; at: string };

export type DragSegment = {
  input?: 'keyboard' | 'pointer';
  type: 'drag';
  id: string; // segment id
  cardId: string;
  t0: number; // ms since recording start
  t1: number; // ms since recording start (drop moment)
  from: { x: number; y: number };
  // keyframes during drag (throttled/decimated)
  path: TraceSample[];
  // release position (clamped)
  drop: { x: number; y: number };
  // final settled position (snapped+clamped)
  final: { x: number; y: number };
  // Additional cards moved by a stack badge drag.
  groupMembers?: DragGroupMember[];
  // Additional cards that stay in place during the drag and only settle afterwards.
  settleMembers?: StaticMoveMember[];
  widgetAssignmentChanges?: WidgetAssignmentChange[];
  // settle animation duration for replay
  settleMs?: number;
};

export type StageTransitionSegment = {
  type: 'stage-transition';
  id: string;
  fromStageId: string;
  toStageId: string;
  t0: number;
  t1: number;
  members: StaticMoveMember[];
  widgetAssignmentChanges?: WidgetAssignmentChange[];
  settleMs?: number;
};

export type RecordingSegment = DragSegment | StageTransitionSegment;

export type CameraFrameSource = 'initial' | 'zoom' | 'pan' | 'resize';

export interface CameraKeyframe {
  tMs: number;
  scale: number;
  centerX: number;
  centerY: number;
  viewportW: number;
  viewportH: number;
  source: CameraFrameSource;
}

export interface StackKeyframe {
  tMs: number;
  stacks: StackData[];
  cards: Array<Pick<CardData, 'id' | 'stackId' | 'stackOrder' | 'z'>>;
}

export type StudyTextLayout = { promptHeight: number; headerHeight: number; compactTray?: true };

export interface RecordingSession {
  studyTextLayout?: StudyTextLayout;
  events?: RecordingEvent[];
  elapsedMs?: number;
  studyRound?: import('./study/model').StudyRoundRecording;
  version: 5;
  createdAt: string; // Original ISO start time, unchanged by transfer.
  completedAt?: string;
  sessionId?: string; // Older recordings used createdAt as the local key.
  cardW: number;
  cardH: number;
  boardW: number;
  boardH: number;
  sortConfig: SortConfig;
  cardLayoutModeAtStart: CardLayoutMode;
  workflowAtStart: SortWorkflowData;
  activeStageIdAtStart?: string;
  // Version 2 adds free category placement; 3 the tray grid; 4 the study board.
  // Missing on recordings made with the original stacked category layout.
  surfaceLayoutVersion?: 2 | 3 | 4;
  cardsAtStart: CardData[];
  segments: RecordingSegment[];
  // View-only interaction track. It is intentionally separate from segments so
  // zooming and panning do not inflate the recorded card-action count.
  cameraTrack?: CameraKeyframe[];
  stackTrack?: StackKeyframe[];
}

export function sessionKey(recording: RecordingSession) {
  return recording.sessionId ?? recording.createdAt;
}
