import { HandoffDialog, type HandoffAction, type Handoff } from './study/Handoff';
import { persistGetHandoff, persistHandoff } from './persist';
import { journalRecording, recoverRecording, clearRecordingJournal } from './recordingJournal';
import { sampleDrag, eventLabels } from './recordingEvents';
import type { RecordingEvent } from './types';
import { sessionKey } from './types';
import { ProjectMenu } from './ProjectMenu';
import { ControlsDialog } from './ControlsDialog';
import { WelcomeDialog } from './WelcomeDialog';
import { StudyScreens } from './study/StudyScreens';
import { StudySetupDialog } from './study/StudySetupDialog';
import { studyCopy } from './study/copy';
import { sameStudyMaterial, prepareStudyRound, normalizeStudy, studyRecordings, studyMaterialIssue, type StudyDefinition } from './study/model';
import { persistStudyRoundStart, persistCreateStudyParticipant, persistStudyDesign } from './persist';
import { buildStackBadges, stackFrame, stackFrameAt } from './stackRecording';
import * as React from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, CheckCheck, CircleAlert, Download, FilePlus2, FolderOpen, HelpCircle, History, ImagePlus, LayoutDashboard, Maximize, Minimize, Minus, PanelRightOpen, PanelsTopLeft, Pause, Pencil, Play, Plus, Scan, Settings2, SkipBack, SkipForward, Trash2, Type, Undo2, Upload, X } from 'lucide-react';
import { nanoid } from 'nanoid';
import { Board } from './Board';
import type { ResizeEdge } from './DraggableCard';
import { CardDetailsPanel, type DetailsPanelContext, type StackOption } from './CardDetailsPanel';
import { VideoPreviewDialog } from './VideoPreviewDialog';
const DemoProjectDialog = React.lazy(() => import('./DemoProjectDialog').then(module => ({ default: module.DemoProjectDialog })));
import type {
  BoardWidgetData,
  CameraFrameSource,
  CardData,
  CardLayoutMode,
  CardMetadataV1,
  DragSegment,
  Mode,
  RecordingSession,
  SortWorkflowData,
  StackData,
  StackSortKey,
  SortConfig,
  SortType,
  TraceSample,
} from './types';
import {
  BOARD_ZOOM_MAX,
  BOARD_ZOOM_MIN,
  boardPanGutter,
  cameraAt,
  cameraFrame,
  cameraFramesEqual,
  clampBoardZoom,
  defaultCameraView,
  nextBoardZoom,
  type CameraView,
} from './camera';
import { SUPPORTED_MEDIA_ACCEPT, clamp, detectMediaKind, isSupportedMediaFile } from './utils';
import { clampToBoard as clampToBoardPure } from './positioning';
import { useElementSize } from './useElementSize';
import { useFullscreen } from './useFullscreen';
import { acknowledgeCameraTrack, discardCameraJournal, journalCameraTrack, recoverCameraTrack } from './cameraJournal';
import {
  CARD_SIZE_SCALE_MAX,
  CARD_SIZE_SCALE_MIN,
  fixedCardHeightFromWidth,
  getCardDimensions,
  isValidAspectRatio,
  normalizeCardLayoutMode,
  normalizeCardSizeScale,
} from './cardLayout';
import { readImageAspectRatioFromBlob, readVideoMetadataFromBlob } from './media';
import {
  createCardMetadata,
  persistDeleteAsset,
  normalizeCardMetadata,
  persistClearSetupUndo,
  persistDeleteSession,
  persistGarbageCollectUnreferencedAssets,
  persistDeleteProject,
  persistExportProjectZip,
  persistGetActiveProjectId,
  persistGetAsset,
  persistGetBoard,
  persistGetSetupUndo,
  persistImportProjectZip,
  persistListProjects,
  persistListSessions,
  persistPutAsset,
  persistPutBoard,
  persistPutSetupUndo,
  persistPutProject,
  persistPutSession,
  persistSetActiveProjectId,
  persistTouchProject,
  type BoardId,
  type PersistedBoardV1,
  type PersistedSessionV1,
  type PersistedStackV1,
  type PersistedProjectV1,
  type SetupSnapshotV1,
} from './persist';
import { MAX_SETUP_UNDO_SNAPSHOTS, appendSetupSnapshot, isEditableTarget } from './setupUndo';
import { buildReplayIndex, replayCardsAt, replayStageIdAt, type ReplayIndex } from './replayIndex';
import { ReplayTimeline, formatTimeMs } from './ReplayTimeline';
import {
  addClosedCategoryWidget,
  buildNormalDistributionBuckets,
  createWorkflowForTemplate,
  getClosedCategoryWidgets,
  getDefaultActiveStageId,
  getNextStageId,
  getQSortWidget,
  getSeedSourceWidget,
  getSourceWidget,
  getTemplateLabel,
  isWorkflowConfiguredForSorting,
  patchWorkflowWidget,
  removeWidgetFromWorkflow,
  WIDGET_ZONE_CONTENT,
} from './workflow';
import {
  assignCardToQSortZone,
  assignCardsToWidgetZone,
  assignUnassignedCardsToWidgetZone,
  type CardBounds as WidgetCardBounds,
  clampWidgetRect,
  countCardsInWidgetZone,
  getMinimumWidgetSize,
  isStageComplete,
  moveAssignedCardsToWidgetZone,
  seedStageAssignments,
  transitionPreSortToQSort,
  validateWidgetDrop,
  visibleCardsForStage,
  type WidgetDropState,
} from './widgetSort';
import {
  buildStageSurfaceScene,
  findStageSurfaceDropTarget,
  getSurfaceCardDimensions,
  reflowCardsForStage as reflowStageSurfaceCards,
  type StageSurfaceScene,
} from './stageSurface';
import {
  addCardsToStack,
  compactStackLayout,
  createStack,
  createStackName,
  dissolveSmallStacks,
  findDropStackTarget,
  getStackCards,
  getStackCount,
  getTopCardForStack,
  removeCardsFromStack,
  shuffleStack,
  sortStack,
  splitStack,
} from './stacks';

const DEFAULT_CARD_W = 240;
const CARD_W_MIN = 160;
const CARD_W_MAX = 360;
const CARD_W_STEP = 8;
const DEFAULT_SORT_CONFIG: SortConfig = { type: 'open', stacksEnabled: true, zoomEnabled: false, startInFullscreen: true };
const DEFAULT_CARD_LAYOUT_MODE: CardLayoutMode = 'as-is';
const DEFAULT_STACK_SORT_KEY: StackSortKey = 'name';
const STACK_SPLIT_OFFSET_PX = 32;
const SETUP_DETAILS_DRAWER_MEDIA_QUERY = '(max-width: 1120px)';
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

function stagePendingCardMetaEdit(edit: Omit<PendingCardMetaEditV1, 'version'>) {
  try {
    const serialized = JSON.stringify({ version: 1, ...edit } satisfies PendingCardMetaEditV1);
    window.sessionStorage.setItem(PENDING_CARD_META_EDIT_KEY, serialized);
    return serialized;
  } catch {
    return null;
  }
}

function readPendingCardMetaEdit(boardId: string) {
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

function clearPendingCardMetaEdit(serialized: string) {
  try {
    if (window.sessionStorage.getItem(PENDING_CARD_META_EDIT_KEY) === serialized) {
      window.sessionStorage.removeItem(PENDING_CARD_META_EDIT_KEY);
    }
  } catch {
    // IndexedDB remains the primary store when session storage is unavailable.
  }
}

type ProjectBootstrapResult = {
  handoff: Handoff | null;
  projects: PersistedProjectV1[];
  activeProjectId: string | null;
  firstVisit: boolean;
};

let projectBootstrapPromise: Promise<ProjectBootstrapResult> | null = null;

type SessionItem = { id: string; updatedAt: number; recording: RecordingSession };
type ReplayViewState = {
  recording: RecordingSession;
  index: ReplayIndex;
};
type SetupGroupDragState = {
  leaderId: string;
  leaderStart: { x: number; y: number };
  selectedIds: string[];
  startById: Map<string, { x: number; y: number }>;
};

type StackDragState = {
  stackId: string;
  leaderId: string;
  leaderStart: { x: number; y: number };
  pointerStart: { x: number; y: number };
  memberIds: string[];
  startById: Map<string, { x: number; y: number }>;
};

type WidgetDragState = {
  widgetId: string;
  pointerStart: { x: number; y: number };
  rectStart: { x: number; y: number; w: number; h: number };
};

type WidgetResizeState = {
  widgetId: string;
  edge: ResizeEdge;
  pointerStart: { x: number; y: number };
  rectStart: { x: number; y: number; w: number; h: number };
};

type WidgetDropIndicator = {
  widgetId: string;
  zoneId: string;
  state: WidgetDropState;
};

type SessionSetupSnapshot = {
  projectId: string | null;
  cards: CardData[];
  stacks: StackData[];
  workflow: SortWorkflowData;
  activeStageId: string | null;
};

type SetupResizeCardStart = {
  startScale: number;
  centerX: number;
  centerY: number;
  minRatio: number;
  maxRatio: number;
};

function resizeDeltaForEdge(edge: ResizeEdge, dx: number, dy: number) {
  switch (edge) {
    case 'e':
      return dx;
    case 'w':
      return -dx;
    case 'n':
      return -dy;
    case 's':
      return dy;
    case 'ne':
      return (dx - dy) / 2;
    case 'nw':
      return (-dx - dy) / 2;
    case 'se':
      return (dx + dy) / 2;
    case 'sw':
      return (-dx + dy) / 2;
    default:
      return dx;
  }
}

function resizeRectForEdge(
  rect: { x: number; y: number; w: number; h: number },
  edge: ResizeEdge,
  dx: number,
  dy: number
) {
  switch (edge) {
    case 'n':
      return { x: rect.x, y: rect.y + dy, w: rect.w, h: rect.h - dy };
    case 's':
      return { x: rect.x, y: rect.y, w: rect.w, h: rect.h + dy };
    case 'e':
      return { x: rect.x, y: rect.y, w: rect.w + dx, h: rect.h };
    case 'w':
      return { x: rect.x + dx, y: rect.y, w: rect.w - dx, h: rect.h };
    case 'ne':
      return { x: rect.x, y: rect.y + dy, w: rect.w + dx, h: rect.h - dy };
    case 'nw':
      return { x: rect.x + dx, y: rect.y + dy, w: rect.w - dx, h: rect.h - dy };
    case 'se':
      return { x: rect.x, y: rect.y, w: rect.w + dx, h: rect.h + dy };
    case 'sw':
      return { x: rect.x + dx, y: rect.y, w: rect.w - dx, h: rect.h + dy };
    default:
      return rect;
  }
}

function cursorForResizeEdge(edge: ResizeEdge) {
  switch (edge) {
    case 'n':
      return 'n-resize';
    case 's':
      return 's-resize';
    case 'e':
      return 'e-resize';
    case 'w':
      return 'w-resize';
    case 'ne':
      return 'ne-resize';
    case 'nw':
      return 'nw-resize';
    case 'se':
      return 'se-resize';
    case 'sw':
      return 'sw-resize';
    default:
      return 'nwse-resize';
  }
}

function fileNameWithoutExtension(name: string) {
  const trimmed = name.trim();
  if (!trimmed) return '';
  return trimmed.replace(/\.[^/.]+$/, '');
}

function defaultTextMeta(index: number) {
  const name = `Card ${index + 1}`;
  return createCardMetadata(name, '', [], { frontText: name, color: 'slate' });
}

function defaultImageMeta(index: number, fileName?: string, aspectRatio?: number) {
  const fromName = fileName ? fileNameWithoutExtension(fileName) : '';
  return createCardMetadata(fromName || `Image ${index + 1}`, '', [], {
    aspectRatio,
    originalFileName: fileName,
  });
}

function defaultVideoMeta(
  index: number,
  fileName?: string,
  options: { aspectRatio?: number; durationSec?: number } = {}
) {
  const fromName = fileName ? fileNameWithoutExtension(fileName) : '';
  return createCardMetadata(fromName || `Video ${index + 1}`, '', [], {
    aspectRatio: options.aspectRatio,
    durationSec: options.durationSec,
    originalFileName: fileName,
  });
}

function fallbackCardNameForKind(kind: CardData['kind'], index: number) {
  if (kind === 'text') return `Card ${index + 1}`;
  if (kind === 'video') return `Video ${index + 1}`;
  return `Image ${index + 1}`;
}

function countLabel(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function countRecordedViewChanges(track: RecordingSession['cameraTrack']) {
  if (!track || track.length <= 1) return 0;
  let count = 0;
  let previous = track[0];
  for (const frame of track.slice(1)) {
    const continuesViewGesture =
      (frame.source === 'pan' || frame.source === 'resize') &&
      frame.source === previous.source &&
      frame.tMs - previous.tMs <= 300;
    if (!continuesViewGesture) count += 1;
    previous = frame;
  }
  return count;
}

function sortTypeDescription(type: SortType) {
  if (type === 'closed') return 'Sort cards into named categories.';
  if (type === 'qsort') return 'Rank cards on a scale, with optional pre-sort.';
  return 'Arrange cards freely on the board.';
}

type ZoomControlsProps = {
  scale: number;
  onChange: (scale: number) => void;
  onFit: () => void;
  label?: string;
  disabled?: boolean;
};

function ZoomControls({ scale, onChange, onFit, label = 'Board zoom', disabled = false }: ZoomControlsProps) {
  const percent = Math.round(scale * 100);
  return (
    <div className="boardZoomControls" role="group" aria-label={label}>
      <button
        className="boardZoomControls__button"
        type="button"
        aria-label="Zoom out"
        disabled={disabled || scale <= BOARD_ZOOM_MIN + 0.001}
        onClick={() => onChange(nextBoardZoom(scale, -1))}
      >
        <Minus />
      </button>
      <button
        className="boardZoomControls__value"
        disabled={disabled}
        type="button"
        aria-label={`Reset zoom to 100%. Current zoom ${percent}%`}
        onClick={() => onChange(1)}
      >
        {percent}%
      </button>
      <button
        className="boardZoomControls__button"
        type="button"
        aria-label="Zoom in"
        disabled={disabled || scale >= BOARD_ZOOM_MAX - 0.001}
        onClick={() => onChange(nextBoardZoom(scale, 1))}
      >
        <Plus />
      </button>
      <button className="boardZoomControls__fit" disabled={disabled} type="button" onClick={onFit}>
        <Scan />Fit
      </button>
    </div>
  );
}

function currentBrowserViewport() {
  if (typeof window === 'undefined') return { width: 1200, height: 800 };
  return {
    width: Math.max(1, Math.round(document.documentElement.clientWidth || window.innerWidth || 1200)),
    height: Math.max(1, Math.round(document.documentElement.clientHeight || window.innerHeight || 800)),
  };
}

function nextCreatedAt(index = 0) {
  return Date.now() + index;
}

function toPersistedCards(cards: CardData[]) {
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

function toPersistedStacks(stacks: StackData[]): PersistedStackV1[] {
  return stacks.map((stack) => ({
    id: stack.id,
    name: stack.name,
    createdAt: stack.createdAt,
  }));
}

function toPersistedWorkflow(workflow: SortWorkflowData): SortWorkflowData {
  return {
    templateId: workflow.templateId,
    stages: workflow.stages.map((stage) => ({ ...stage })) as SortWorkflowData['stages'],
    widgets: workflow.widgets.map((widget) => ({ ...widget })) as BoardWidgetData[],
  };
}

function sanitizeRecording(recording: RecordingSession): RecordingSession {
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

function resolveRuntimeWorkflowState(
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

function sanitizeFileName(name: string) {
  const base = name.trim() || 'project';
  return base.replace(/[^a-z0-9-_ ]/gi, '_').replace(/\s+/g, '-').toLowerCase();
}

async function readAspectRatioFromBlob(blob: Blob): Promise<number | undefined> {
  return readImageAspectRatioFromBlob(blob);
}

function clampCardWidth(width: number) {
  return clamp(Math.round(width), CARD_W_MIN, CARD_W_MAX);
}

function bootstrapProjectsOnce() {
  if (!projectBootstrapPromise) {
    projectBootstrapPromise = (async () => {
      const listed = await persistListProjects();
      const firstVisit = listed.length === 0;

      const handoff = await persistGetHandoff();
      if (handoff && !listed.some(p => p.id === handoff.projectId && p.study)) throw new Error('Missing handover study.');
      let active = handoff?.projectId ?? await persistGetActiveProjectId();
      if (!active || !listed.some((p) => p.id === active)) {
        active = listed[0]?.id || null;
        if (active) {
          await persistSetActiveProjectId(active);
        }
      }

      return { projects: listed, activeProjectId: active, firstVisit, handoff };
    })().finally(() => {
      projectBootstrapPromise = null;
    });
  }

  return projectBootstrapPromise;
}

export default function App() {
  const appFullscreenRef = React.useRef<HTMLDivElement>(null);
  const fullscreen = useFullscreen();
  const isSortFullscreen = !!fullscreen.element && fullscreen.element === appFullscreenRef.current;
  const boardRef = React.useRef<HTMLDivElement>(null);
  const boardSize = useElementSize(boardRef);

  const [mode, setMode] = React.useState<Mode>('setup');
  const [sortConfig, setSortConfig] = React.useState<SortConfig>(DEFAULT_SORT_CONFIG);
  const stacksEnabled = sortConfig.stacksEnabled !== false;
  const zoomEnabled = sortConfig.zoomEnabled === true;
  const startInFullscreen = sortConfig.startInFullscreen === true;
  const [cards, setCards] = React.useState<CardData[]>([]);
  const [stacks, setStacks] = React.useState<StackData[]>([]);
  const [workflow, setWorkflow] = React.useState<SortWorkflowData>(() => createWorkflowForTemplate('open', 1200, 800, 0));
  const [activeStageId, setActiveStageId] = React.useState<string | null>(null);
  const [cardWidth, setCardWidth] = React.useState(DEFAULT_CARD_W);
  const [cardLayoutMode, setCardLayoutMode] = React.useState<CardLayoutMode>(DEFAULT_CARD_LAYOUT_MODE);
  const [projects, setProjects] = React.useState<PersistedProjectV1[]>([]);
  const [activeProjectId, setActiveProjectId] = React.useState<string | null>(null);
  const [isProjectHydrated, setIsProjectHydrated] = React.useState(false);
  const [storageFailure, setStorageFailure] = React.useState(false);
  const [unsavedId, setUnsavedId] = React.useState<string | null>(null);
  const [projectStatus, setProjectStatus] = React.useState<string>('');
  const [isProjectBusy, setIsProjectBusy] = React.useState(false);
  const [isFirstVisit, setIsFirstVisit] = React.useState(false);
  const [projectBootstrapped, setProjectBootstrapped] = React.useState(false);
  const [showControls, setShowControls] = React.useState(false);
  const [showDemoProjects, setShowDemoProjects] = React.useState(false);
  const [handoff, setHandoff] = React.useState<Handoff | null>(null);
  const [accessAction, setAccessAction] = React.useState<HandoffAction | null>(null);
  const [review, setReview] = React.useState(false);
  const [showStudyWorkspace, setShowStudyWorkspace] = React.useState(false);
  const [showStudySetup, setShowStudySetup] = React.useState(false);
  const [isStudyLoading, setIsStudyLoading] = React.useState(() => /^[a-z0-9-]+$/.test(new URLSearchParams(window.location.search).get('study') || ''));
  const [needsStudyImport, setNeedsStudyImport] = React.useState(false);
  const setupUndoPastByProjectRef = React.useRef<Map<string, SetupSnapshotV1[]>>(new Map());
  const [setupUndoPast, setSetupUndoPast] = React.useState<SetupSnapshotV1[]>([]);
  const [selectedCardIds, setSelectedCardIds] = React.useState<string[]>([]);
  const [selectedStackId, setSelectedStackId] = React.useState<string | null>(null);
  const [selectedWidgetId, setSelectedWidgetId] = React.useState<string | null>(null);
  const [stackSortKey, setStackSortKey] = React.useState<StackSortKey>(DEFAULT_STACK_SORT_KEY);
  const [isDetailsDrawerOpen, setIsDetailsDrawerOpen] = React.useState(false);
  const [isResizingCard, setIsResizingCard] = React.useState(false);
  const [previewCard, setPreviewCard] = React.useState<CardData | null>(null);
  const [isNarrowSetupLayout, setIsNarrowSetupLayout] = React.useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(SETUP_DETAILS_DRAWER_MEDIA_QUERY).matches;
  });
  const activeProject = React.useMemo(
    () => projects.find((p) => p.id === activeProjectId) || null,
    [activeProjectId, projects]
  );
  const guidedStudy = sortConfig.type === 'qsort' ? activeProject?.study : undefined;

  const selectedCards = React.useMemo(() => {
    if (selectedCardIds.length === 0) return [] as CardData[];
    const byId = new Map(cards.map((card) => [card.id, card]));
    return selectedCardIds.map((id) => byId.get(id)).filter(Boolean) as CardData[];
  }, [cards, selectedCardIds]);
  const selectedCard = selectedCards.length === 1 ? selectedCards[0] : null;
  const selectedCardCount = selectedCards.length;
  const selectedStack = React.useMemo(
    () => stacks.find((stack) => stack.id === selectedStackId) || null,
    [selectedStackId, stacks]
  );
  const selectedWidget = React.useMemo(
    () => workflow.widgets.find((widget) => widget.id === selectedWidgetId) || null,
    [selectedWidgetId, workflow.widgets]
  );
  const selectedStackCards = React.useMemo(
    () => (selectedStackId ? getStackCards(cards, selectedStackId) : []),
    [cards, selectedStackId]
  );
  const selectedStackCount = selectedStackCards.length;
  const cardResizeCleanupRef = React.useRef<(() => void) | null>(null);
  const cardHeight = React.useMemo(() => fixedCardHeightFromWidth(cardWidth), [cardWidth]);
  const boardId: BoardId | null = activeProjectId;
  const activeProjectIdRef = React.useRef<string | null>(activeProjectId);
  const sessionSetupSnapshotRef = React.useRef<SessionSetupSnapshot | null>(null);
  const editableCopyRef = React.useRef<string | null>(null);
  const activateProject = React.useCallback((projectId: string | null) => {
    if (activeProjectIdRef.current === projectId) return;
    activeProjectIdRef.current = projectId;
    sessionSetupSnapshotRef.current = null;
    setPreviewCard(null);
    setShowStudySetup(false);
    setShowStudyWorkspace(!!projectId && editableCopyRef.current === projectId);
    editableCopyRef.current = null;
    setMode('setup');
    setIsProjectHydrated(false);
    setActiveProjectId(projectId);
  }, []);
  React.useEffect(() => {
    activeProjectIdRef.current = activeProjectId;
  }, [activeProjectId]);
  const selectedCardIdsRef = React.useRef<string[]>(selectedCardIds);
  React.useEffect(() => {
    selectedCardIdsRef.current = selectedCardIds;
  }, [selectedCardIds]);
  const selectedStackIdRef = React.useRef<string | null>(selectedStackId);
  React.useEffect(() => {
    selectedStackIdRef.current = selectedStackId;
  }, [selectedStackId]);
  const activeStageIdRef = React.useRef<string | null>(activeStageId);
  React.useEffect(() => {
    activeStageIdRef.current = activeStageId;
  }, [activeStageId]);
  const modeRef = React.useRef<Mode>(mode);
  modeRef.current = mode;
  const isResizingCardRef = React.useRef(isResizingCard);
  React.useEffect(() => {
    isResizingCardRef.current = isResizingCard;
  }, [isResizingCard]);
  React.useEffect(() => {
    if (mode !== 'setup') {
      setSelectedCardIds([]);
      setSelectedStackId(null);
      setSelectedWidgetId(null);
      setIsDetailsDrawerOpen(false);
      setupGroupDragRef.current = null;
      stackDragRef.current = null;
    }
  }, [mode]);
  React.useEffect(() => {
    if (selectedCardCount === 0 && !selectedStackId && !selectedWidgetId) {
      setIsDetailsDrawerOpen(false);
    }
  }, [selectedCardCount, selectedStackId, selectedWidgetId]);
  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia(SETUP_DETAILS_DRAWER_MEDIA_QUERY);
    const update = (event?: MediaQueryListEvent) => {
      setIsNarrowSetupLayout(event ? event.matches : media.matches);
    };
    update();
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', update);
      return () => media.removeEventListener('change', update);
    }
    media.addListener(update);
    return () => media.removeListener(update);
  }, []);
  React.useEffect(() => {
    if (selectedCardIds.length === 0) return;
    const existing = new Set(cards.map((card) => card.id));
    const next = selectedCardIds.filter((id) => existing.has(id));
    if (next.length === selectedCardIds.length) return;
    setSelectedCardIds(next);
  }, [cards, selectedCardIds]);
  React.useEffect(() => {
    if (!selectedStackId) return;
    if (stacks.some((stack) => stack.id === selectedStackId)) return;
    setSelectedStackId(null);
  }, [selectedStackId, stacks]);
  React.useEffect(() => {
    if (!selectedWidgetId) return;
    if (workflow.widgets.some((widget) => widget.id === selectedWidgetId)) return;
    setSelectedWidgetId(null);
  }, [selectedWidgetId, workflow.widgets]);

  const assetGcTimerRef = React.useRef<number | null>(null);
  const runSafePersistence = React.useCallback(async (label: string, task: () => Promise<void>) => {
    try {
      await task();
      return true;
    } catch (err) {
      console.error(`[persist] ${label} failed`, err);
      if (modeRef.current === 'setup') {
        setProjectStatus('Couldn’t save your latest changes in this browser. Keep this tab open to avoid losing them.');
      }
      return false;
    }
  }, []);

  const scheduleAssetGc = React.useCallback(
    (reason: string) => {
      if (assetGcTimerRef.current != null) {
        window.clearTimeout(assetGcTimerRef.current);
      }
      assetGcTimerRef.current = window.setTimeout(() => {
        assetGcTimerRef.current = null;
        void runSafePersistence(`asset cleanup: ${reason}`, async () => {
          await persistGarbageCollectUnreferencedAssets();
        });
      }, 900);
    },
    [runSafePersistence]
  );

  React.useEffect(() => {
    return () => {
      if (assetGcTimerRef.current != null) {
        window.clearTimeout(assetGcTimerRef.current);
        assetGcTimerRef.current = null;
      }
    };
  }, []);

  const cancelCardResize = React.useCallback(() => {
    if (cardResizeCleanupRef.current) {
      cardResizeCleanupRef.current();
      cardResizeCleanupRef.current = null;
    }
    setIsResizingCard(false);
  }, []);

  const cancelWidgetInteraction = React.useCallback(() => {
    if (widgetInteractionCleanupRef.current) {
      widgetInteractionCleanupRef.current();
      widgetInteractionCleanupRef.current = null;
    }
    widgetDragRef.current = null;
    widgetResizeRef.current = null;
  }, []);

  React.useEffect(() => cancelCardResize, [cancelCardResize]);
  React.useEffect(() => cancelWidgetInteraction, [cancelWidgetInteraction]);

  React.useEffect(() => {
    if (mode !== 'setup') {
      cancelCardResize();
      cancelWidgetInteraction();
    }
  }, [cancelCardResize, cancelWidgetInteraction, mode]);

  React.useEffect(() => {
    cancelCardResize();
    cancelWidgetInteraction();
    setupGroupDragRef.current = null;
    stackDragRef.current = null;
  }, [activeProjectId, cancelCardResize, cancelWidgetInteraction]);

  // Recording and replay
  const [recordingSession, setRecordingSession] = React.useState<RecordingSession | null>(null);
  const [replayView, setReplayView] = React.useState<ReplayViewState | null>(null);
  const replayViewRef = React.useRef<ReplayViewState | null>(null);
  const [sessions, setSessions] = React.useState<SessionItem[]>([]);
  const studyRounds = React.useMemo(() => guidedStudy ? studyRecordings(guidedStudy, sessions) : [], [guidedStudy, sessions]);
  const materialLocked = studyRounds.some(Boolean);
  const materialLockedRef = React.useRef(false);
  materialLockedRef.current = materialLocked;
  const materialIssue = mode === 'setup' && isProjectHydrated && materialLocked
    ? studyMaterialIssue(cards, studyRounds) : '';
  const recordingId = recordingSession ? sessionKey(recordingSession) : undefined;
  const discardedSessionIdsRef = React.useRef<Set<string>>(new Set());
  const [isRecording, setIsRecording] = React.useState(false);
  React.useEffect(() => {
    if (!isRecording || unsavedId !== recordingId) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isRecording, unsavedId, recordingId]);
  const [isReplaying, setIsReplaying] = React.useState(false);
  const [replayTimeMs, setReplayTimeMs] = React.useState(0);
  const [sortViewScale, setSortViewScale] = React.useState(1);
  const resumeCenterRef = React.useRef<{ x: number; y: number }>();
  const lastSortCameraRef = React.useRef<CameraView>(defaultCameraView(1200, 800));
  const [replayViewMode, setReplayViewMode] = React.useState<'recorded' | 'free'>('recorded');
  const [replayPresentationMode, setReplayPresentationMode] = React.useState<'fit' | 'actual'>('fit');
  const [replayFreeCamera, setReplayFreeCamera] = React.useState<CameraView>(defaultCameraView(1200, 800));
  const [replayWindowChanged, setReplayWindowChanged] = React.useState(false);
  const [replayResizeWarningDismissed, setReplayResizeWarningDismissed] = React.useState(false);
  const replayWindowAtOpenRef = React.useRef(currentBrowserViewport());
  const replayFullscreenRef = React.useRef<HTMLDivElement>(null);
  const isReplayFullscreen = !!fullscreen.element && fullscreen.element === replayFullscreenRef.current;
  const replayBoardHostRef = React.useRef<HTMLDivElement>(null);
  const replayBoardHostSize = useElementSize(replayBoardHostRef);

  const recordingRef = React.useRef<{
    startPerf: number;
    lastSampleMs: number;
    activeSeg: DragSegment | null;
  }>({
    startPerf: 0,
    lastSampleMs: -1,
    activeSeg: null,
  });

  // The animation-frame sampler keeps one point at each end of a hold.
  const latestDragRef = React.useRef<{ cardId: string; x: number; y: number } | null>(null);
  const samplerRafRef = React.useRef<number | null>(null);
  const setupGroupDragRef = React.useRef<SetupGroupDragState | null>(null);
  const stackDragRef = React.useRef<StackDragState | null>(null);
  const widgetDragRef = React.useRef<WidgetDragState | null>(null);
  const widgetResizeRef = React.useRef<WidgetResizeState | null>(null);
  const widgetInteractionCleanupRef = React.useRef<(() => void) | null>(null);
  const [stackDropPreview, setStackDropPreview] = React.useState<{ x: number; y: number; w: number; h: number; label: string } | null>(null);
  React.useEffect(() => {
    const clear = () => setStackDropPreview(null);
    window.addEventListener('pointerup', clear); window.addEventListener('pointercancel', clear); window.addEventListener('blur', clear);
    return () => { window.removeEventListener('pointerup', clear); window.removeEventListener('pointercancel', clear); window.removeEventListener('blur', clear); };
  }, []);
  const [activeWidgetDropIndicator, setActiveWidgetDropIndicator] = React.useState<WidgetDropIndicator | null>(null);

  const isRecordingRef = React.useRef(isRecording);
  const isReplayingRef = React.useRef(isReplaying);
  React.useEffect(() => {
    isRecordingRef.current = isRecording;
  }, [isRecording]);
  React.useEffect(() => {
    isReplayingRef.current = isReplaying;
  }, [isReplaying]);

  const nowRecMs = React.useCallback(() => Math.round(performance.now() - recordingRef.current.startPerf), []);

  const appendCameraKeyframe = React.useCallback(
    (view: CameraView, source: CameraFrameSource) => {
      if (!isRecordingRef.current || isReplayingRef.current || modeRef.current !== 'sort') return;
      const frame = cameraFrame(view, nowRecMs(), source);
      setRecordingSession((current) => {
        if (!current) return current;
        const previous = current.cameraTrack?.at(-1);
        if (cameraFramesEqual(previous, frame)) return current;
        return { ...current, cameraTrack: [...(current.cameraTrack || []), frame] };
      });
    },
    [nowRecMs]
  );

  const handleSortBoardViewChange = React.useCallback(
    (view: CameraView, source: CameraFrameSource) => {
      lastSortCameraRef.current = view;
      appendCameraKeyframe(view, source);
    },
    [appendCameraKeyframe]
  );

  const handleReplayFreeCameraChange = React.useCallback((view: CameraView) => {
    setReplayFreeCamera((current) => {
      const previous = cameraFrame(current, 0, 'pan');
      const next = cameraFrame(view, 0, 'pan');
      return cameraFramesEqual(previous, next) ? current : view;
    });
  }, []);

  const stopSampler = React.useCallback(() => {
    if (samplerRafRef.current != null) {
      cancelAnimationFrame(samplerRafRef.current);
      samplerRafRef.current = null;
    }
    latestDragRef.current = null;
  }, []);

  const startSampler = React.useCallback(() => {
    if (samplerRafRef.current != null) return; // already running

    const tick = () => {
      const seg = recordingRef.current.activeSeg;
      const latest = latestDragRef.current;

      if (!isRecordingRef.current || isReplayingRef.current || !seg) {
        samplerRafRef.current = null;
        return;
      }

      if (latest && latest.cardId === seg.cardId) {
        const t = nowRecMs();
        if (t - recordingRef.current.lastSampleMs >= 33) {
          sampleDrag(seg.path, t, latest.x, latest.y);
          recordingRef.current.lastSampleMs = t;
        }
      }

      samplerRafRef.current = requestAnimationFrame(tick);
    };

    samplerRafRef.current = requestAnimationFrame(tick);
  }, [nowRecMs]);

  const replayRef = React.useRef<{
    startPerf: number;
    index: ReplayIndex | null;
    raf: number | null;
  }>({ startPerf: 0, index: null, raf: null });
  const replaySelectionRequestRef = React.useRef(0);
  const cancelReplayFrame = React.useCallback(() => {
    if (replayRef.current.raf != null) {
      cancelAnimationFrame(replayRef.current.raf);
      replayRef.current.raf = null;
    }
  }, []);

  // Cache object URLs for persisted assets (assetId -> objectURL).
  const assetUrlRef = React.useRef<Map<string, string>>(new Map());
  const assetUrlPromiseRef = React.useRef<Map<string, Promise<string | null>>>(new Map());
  const dragSurfaceSceneRef = React.useRef<StageSurfaceScene | null>(null);

  const getOrCreateObjectUrlForAsset = React.useCallback((assetId: string) => {
    const cached = assetUrlRef.current.get(assetId);
    if (cached) return Promise.resolve(cached);
    const inFlight = assetUrlPromiseRef.current.get(assetId);
    if (inFlight) return inFlight;

    const promise = (async () => {
      const asset = await persistGetAsset(assetId);
      if (!asset) return null;
      const cachedAfterRead = assetUrlRef.current.get(assetId);
      if (cachedAfterRead) return cachedAfterRead;
      const mime = asset.mime || 'application/octet-stream';
      let blob: Blob;
      if (asset.blob && typeof (asset.blob as Blob).arrayBuffer === 'function') {
        const candidate = asset.blob as Blob;
        if (candidate.type === mime) {
          blob = candidate;
        } else {
          blob = new Blob([await candidate.arrayBuffer()], { type: mime });
        }
      } else {
        blob = new Blob([asset.blob as BlobPart], { type: mime });
      }
      const url = URL.createObjectURL(blob);
      assetUrlRef.current.set(assetId, url);
      return url;
    })();
    assetUrlPromiseRef.current.set(assetId, promise);
    const clearInFlight = () => {
      if (assetUrlPromiseRef.current.get(assetId) === promise) {
        assetUrlPromiseRef.current.delete(assetId);
      }
    };
    void promise.then(clearInFlight, clearInFlight);
    return promise;
  }, []);

  const boardSaveInFlightRef = React.useRef<Promise<boolean> | null>(null);
  const sessionSaveInFlightRef = React.useRef<Promise<boolean> | null>(null);
  const boardSaveRevisionRef = React.useRef(0);
  const latestBoardSaveRevisionRef = React.useRef<Map<string, number>>(new Map());
  const latestBoardSnapshotRef = React.useRef<Map<string, PersistedBoardV1>>(new Map());
  const completedBoardSaveRevisionRef = React.useRef<Map<string, number>>(new Map());
  const sessionSaveRevisionRef = React.useRef(0);
  const latestSessionSaveRevisionRef = React.useRef<Map<string, number>>(new Map());
  const latestSessionSnapshotRef = React.useRef<Map<string, PersistedSessionV1>>(new Map());
  const completedSessionSaveRevisionRef = React.useRef<Map<string, number>>(new Map());
  const pendingCameraSaveRef = React.useRef<(() => Promise<boolean>) | null>(null);
  const cameraSaveIdleRef = React.useRef<number | null>(null);
  const cameraSaveDeadlineRef = React.useRef<number | null>(null);
  const cameraSaveFrameRef = React.useRef<number | null>(null);
  const previousAutosaveRecordingRef = React.useRef<RecordingSession | null>(null);

  const cancelPendingCameraSave = React.useCallback(() => {
    if (cameraSaveIdleRef.current !== null) window.clearTimeout(cameraSaveIdleRef.current);
    if (cameraSaveDeadlineRef.current !== null) window.clearTimeout(cameraSaveDeadlineRef.current);
    if (cameraSaveFrameRef.current !== null) window.cancelAnimationFrame(cameraSaveFrameRef.current);
    cameraSaveIdleRef.current = cameraSaveDeadlineRef.current = cameraSaveFrameRef.current = null;
    pendingCameraSaveRef.current = null;
  }, []);

  const flushPendingCameraSave = React.useCallback(() => {
    const save = pendingCameraSaveRef.current;
    cancelPendingCameraSave();
    if (save) void save();
  }, [cancelPendingCameraSave]);

  React.useEffect(() => {
    const finishCameraGesture = () => {
      if (!pendingCameraSaveRef.current) return;
      if (cameraSaveFrameRef.current !== null) window.cancelAnimationFrame(cameraSaveFrameRef.current);
      // Let the final scroll event and its React commit join the checkpoint.
      cameraSaveFrameRef.current = window.requestAnimationFrame(flushPendingCameraSave);
    };
    window.addEventListener('pointerup', finishCameraGesture, true);
    window.addEventListener('pointercancel', finishCameraGesture, true);
    window.addEventListener('blur', flushPendingCameraSave);
    return () => {
      window.removeEventListener('pointerup', finishCameraGesture, true);
      window.removeEventListener('pointercancel', finishCameraGesture, true);
      window.removeEventListener('blur', flushPendingCameraSave);
      flushPendingCameraSave();
    };
  }, [flushPendingCameraSave]);

  const enqueuePersistenceTask = React.useCallback(
    (queueRef: React.MutableRefObject<Promise<boolean> | null>, task: () => Promise<boolean>) => {
      const previous = queueRef.current;
      const next = previous ? previous.then(task, task) : task();
      queueRef.current = next;
      void next.then(
        () => {
          if (queueRef.current === next) queueRef.current = null;
        },
        () => {
          if (queueRef.current === next) queueRef.current = null;
        }
      );
      return next;
    },
    []
  );

  const currentBoardSnapshot = React.useMemo<PersistedBoardV1 | null>(() => {
    if (!boardId || !isProjectHydrated) return null;
    if (mode !== 'setup') return null;

    return {
      version: 2,
      id: boardId,
      updatedAt: Date.now(),
      sortConfig,
      cardW: cardWidth,
      cardH: cardHeight,
      cardLayoutMode,
      activeSessionId: recordingId,
      stacks: toPersistedStacks(stacks),
      workflow: toPersistedWorkflow(workflow),
      activeStageId: activeStageId || undefined,
      cards: toPersistedCards(cards),
    };
  }, [
    activeStageId,
    boardId,
    cardHeight,
    cardLayoutMode,
    cardWidth,
    cards,
    isProjectHydrated,
    mode,
    recordingId,
    sortConfig,
    stacks,
    workflow,
  ]);
  const latestBoardStateRef = React.useRef<{
    cards: CardData[];
    stacks: StackData[];
    workflow: SortWorkflowData;
    activeStageId: string | null;
    sortConfig: SortConfig;
    cardWidth: number;
    cardHeight: number;
    cardLayoutMode: CardLayoutMode;
    recordingSessionId?: string;
  }>({
    cards,
    stacks,
    workflow,
    activeStageId,
    sortConfig,
    cardWidth,
    cardHeight,
    cardLayoutMode,
    recordingSessionId: recordingId,
  });
  const immediateCardSaveRef = React.useRef<{
    cards: CardData[];
    promise: Promise<boolean>;
  } | null>(null);
  latestBoardStateRef.current = {
    cards,
    stacks,
    workflow,
    activeStageId,
    sortConfig,
    cardWidth,
    cardHeight,
    cardLayoutMode,
    recordingSessionId: recordingId,
  };

  const buildImmediateBoardSnapshot = React.useCallback((): PersistedBoardV1 | null => {
    if (!boardId || !isProjectHydrated) return null;
    if (modeRef.current !== 'setup') return null;
    const latest = latestBoardStateRef.current;
    return {
      version: 2,
      id: boardId,
      updatedAt: Date.now(),
      sortConfig: latest.sortConfig,
      cardW: latest.cardWidth,
      cardH: latest.cardHeight,
      cardLayoutMode: latest.cardLayoutMode,
      activeSessionId: latest.recordingSessionId,
      stacks: toPersistedStacks(latest.stacks),
      workflow: toPersistedWorkflow(latest.workflow),
      activeStageId: latest.activeStageId || undefined,
      cards: toPersistedCards(latest.cards),
    };
  }, [boardId, isProjectHydrated]);

  const persistBoardSnapshot = React.useCallback(
    (snapshot: PersistedBoardV1, label: string, immediate = false) => {
      const revision = boardSaveRevisionRef.current + 1;
      boardSaveRevisionRef.current = revision;
      latestBoardSaveRevisionRef.current.set(snapshot.id, revision);
      latestBoardSnapshotRef.current.set(snapshot.id, snapshot);
      const task = () => {
        if (latestBoardSaveRevisionRef.current.get(snapshot.id) !== revision) return Promise.resolve(true);
        return runSafePersistence(label, async () => {
          await persistPutBoard(snapshot);
          const completedRevision = completedBoardSaveRevisionRef.current.get(snapshot.id) || 0;
          let authoritativeSnapshot = snapshot;
          if (completedRevision > revision) {
            // IndexedDB normally completes same-store writes in transaction order.
            // If an older request nevertheless completes last, restore the newest
            // known snapshot before reporting the save as complete.
            authoritativeSnapshot = latestBoardSnapshotRef.current.get(snapshot.id) || snapshot;
            await persistPutBoard(authoritativeSnapshot);
          }
          completedBoardSaveRevisionRef.current.set(snapshot.id, Math.max(completedRevision, revision));
          await persistTouchProject(authoritativeSnapshot.id, authoritativeSnapshot.updatedAt);
          if (activeProjectIdRef.current === snapshot.id && latestBoardSaveRevisionRef.current.get(snapshot.id) === revision) {
            setProjectStatus(prev => prev.startsWith('Couldn’t save your latest changes') ? '' : prev);
          }
          setProjects((prev) =>
            prev
              .map((project) =>
                project.id === authoritativeSnapshot.id
                  ? { ...project, updatedAt: authoritativeSnapshot.updatedAt }
                  : project
              )
              .sort((a, b) => b.updatedAt - a.updatedAt)
          );
        });
      };
      return immediate ? task() : enqueuePersistenceTask(boardSaveInFlightRef, task);
    },
    [enqueuePersistenceTask, runSafePersistence]
  );

  const persistCurrentBoardSnapshot = React.useCallback(
    async (label: string) => {
      if (!currentBoardSnapshot) return true;
      return persistBoardSnapshot({ ...currentBoardSnapshot, updatedAt: Date.now() }, label);
    },
    [currentBoardSnapshot, persistBoardSnapshot]
  );

  const persistCurrentBoardSnapshotImmediately = React.useCallback(
    async (label: string) => {
      const snapshot = buildImmediateBoardSnapshot();
      if (!snapshot) return true;
      return persistBoardSnapshot({ ...snapshot, updatedAt: Date.now() }, label, true);
    },
    [buildImmediateBoardSnapshot, persistBoardSnapshot]
  );

  const flushCurrentBoardSnapshot = React.useCallback(
    async (label: string, expectedBoardId?: string | null) => {
      if (expectedBoardId && boardId !== expectedBoardId) return false;
      return persistCurrentBoardSnapshot(label);
    },
    [boardId, persistCurrentBoardSnapshot]
  );

  const finishInFlightRef = React.useRef(false);
  const pauseInFlightRef = React.useRef(false);
  const persistSessionSnapshot = React.useCallback(
    (snapshot: PersistedSessionV1, label: string, immediate = false) => {
      // A late autosave or pagehide must never supersede the queued finish.
      if (finishInFlightRef.current && !snapshot.recording.completedAt && !snapshot.recording.studyRound?.completedAt) {
        return Promise.resolve(true);
      }
      if (pauseInFlightRef.current && snapshot.recording.events?.at(-1)?.type !== 'pause') return Promise.resolve(true);
      const revision = sessionSaveRevisionRef.current + 1;
      sessionSaveRevisionRef.current = revision;
      latestSessionSaveRevisionRef.current.set(snapshot.id, revision);
      latestSessionSnapshotRef.current.set(snapshot.id, snapshot);
      const task = () => {
        if (discardedSessionIdsRef.current.has(snapshot.id)) return Promise.resolve(true);
        if (latestSessionSaveRevisionRef.current.get(snapshot.id) !== revision) return Promise.resolve(true);
        return runSafePersistence(label, async () => {
          await persistPutSession(snapshot);
          const completedRevision = completedSessionSaveRevisionRef.current.get(snapshot.id) || 0;
          let authoritative = snapshot;
          if (completedRevision > revision && !discardedSessionIdsRef.current.has(snapshot.id)) {
            authoritative = latestSessionSnapshotRef.current.get(snapshot.id) || snapshot;
            await persistPutSession(authoritative);
          }
          completedSessionSaveRevisionRef.current.set(snapshot.id, Math.max(completedRevision, revision));
          acknowledgeCameraTrack(authoritative.boardId, authoritative.recording);

          if (discardedSessionIdsRef.current.has(snapshot.id)) return;
          if (latestSessionSaveRevisionRef.current.get(snapshot.id) !== revision) return;
          if (activeProjectIdRef.current !== snapshot.boardId) return;
          clearRecordingJournal(authoritative.boardId, authoritative.recording);
          const savedSession: SessionItem = {
            id: snapshot.id,
            updatedAt: snapshot.updatedAt,
            recording: snapshot.recording,
          };
          setSessions((previous) =>
            [savedSession, ...previous.filter((session) => session.id !== snapshot.id)].sort(
              (a, b) => b.updatedAt - a.updatedAt
            )
          );
        }).then(ok => {
          if (activeProjectIdRef.current === snapshot.boardId && !discardedSessionIdsRef.current.has(snapshot.id)
              && latestSessionSaveRevisionRef.current.get(snapshot.id) === revision) {
            setUnsavedId(ok ? null : snapshot.id);
          }
          return ok;
        });
      };
      return immediate ? task() : enqueuePersistenceTask(sessionSaveInFlightRef, task);
    },
    [enqueuePersistenceTask, runSafePersistence]
  );

  const persistCurrentRecordingSession = React.useCallback(
    async (label: string) => {
      if (mode !== 'sort' || !isRecording) return true;
      if (!boardId || !isProjectHydrated || !recordingSession) return true;
      if (discardedSessionIdsRef.current.has(sessionKey(recordingSession))) return true;

      const updatedAt = Date.now();
      const sanitized = sanitizeRecording(recordingSession);
      return persistSessionSnapshot({
        version: 1,
        id: sessionKey(recordingSession),
        boardId,
        updatedAt,
        recording: sanitized,
      }, label);
    },
    [boardId, isProjectHydrated, isRecording, mode, persistSessionSnapshot, recordingSession]
  );

  const persistCurrentRecordingSessionImmediately = React.useCallback(
    async (label: string) => {
      cancelPendingCameraSave();
      if (mode !== 'sort' || !isRecording) return true;
      if (!boardId || !isProjectHydrated || !recordingSession) return true;
      if (discardedSessionIdsRef.current.has(sessionKey(recordingSession))) return true;
      return persistSessionSnapshot({
        version: 1,
        id: sessionKey(recordingSession),
        boardId,
        updatedAt: Date.now(),
        recording: sanitizeRecording(recordingSession),
      }, label, true);
    },
    [boardId, cancelPendingCameraSave, isProjectHydrated, isRecording, mode, persistSessionSnapshot, recordingSession]
  );

  const flushCurrentRecordingSession = React.useCallback(
    async (label: string) => {
      cancelPendingCameraSave();
      return persistCurrentRecordingSession(label);
    },
    [cancelPendingCameraSave, persistCurrentRecordingSession]
  );

  // Track a monotonically increasing z for predictable stacking.
  const zTop = React.useRef<number>(Math.max(...cards.map((c) => c.z), 0));

  type HydratableCard = Omit<CardData, 'src' | 'posterSrc'>;

  const hydrateCardsFromPersisted = React.useCallback(
    async (persistedCards: HydratableCard[]) => {
      const assetIds = new Set<string>();
      for (const card of persistedCards) {
        if ((card.kind === 'image' || card.kind === 'video') && card.assetId) {
          assetIds.add(card.assetId);
        }
        if (card.kind === 'video' && card.posterAssetId) {
          assetIds.add(card.posterAssetId);
        }
      }
      await Promise.all(Array.from(assetIds, (assetId) => getOrCreateObjectUrlForAsset(assetId)));

      return persistedCards.map((pc, i): CardData => {
        const kind = pc.kind;
        const meta = normalizeCardMetadata(pc.meta, fallbackCardNameForKind(kind, i), kind);
        const src =
          (kind === 'image' || kind === 'video') && pc.assetId
            ? assetUrlRef.current.get(pc.assetId)
            : undefined;
        const posterSrc =
          kind === 'video' && pc.posterAssetId
            ? assetUrlRef.current.get(pc.posterAssetId)
            : undefined;
        return {
          ...pc,
          kind,
          sizeScale: normalizeCardSizeScale(pc.sizeScale),
          meta,
          assetId: kind === 'image' || kind === 'video' ? pc.assetId : undefined,
          src,
          posterAssetId: kind === 'video' ? pc.posterAssetId : undefined,
          posterSrc,
        };
      });
    },
    [getOrCreateObjectUrlForAsset]
  );

  const aspectProbeInFlightRef = React.useRef<Set<string>>(new Set());

  const probeMissingImageAspectRatios = React.useCallback(
    async (projectId: string, sourceCards: CardData[]) => {
      const candidates = sourceCards.filter(
        (card) => card.kind === 'image' && card.assetId && !isValidAspectRatio(card.meta.aspectRatio)
      );
      if (candidates.length === 0) return;

      for (const card of candidates) {
        const key = `${projectId}:${card.id}`;
        if (aspectProbeInFlightRef.current.has(key)) continue;
        aspectProbeInFlightRef.current.add(key);

        try {
          const asset = card.assetId ? await persistGetAsset(card.assetId) : undefined;
          if (!asset) continue;
          const aspectRatio = await readAspectRatioFromBlob(asset.blob);
          if (!isValidAspectRatio(aspectRatio)) continue;
          if (activeProjectIdRef.current !== projectId) continue;

          setCards((prev) =>
            prev.map((current) => {
              if (current.id !== card.id || current.kind !== 'image') return current;
              if (isValidAspectRatio(current.meta.aspectRatio)) return current;
              return {
                ...current,
                meta: {
                  ...current.meta,
                  aspectRatio,
                },
              };
            })
          );
        } finally {
          aspectProbeInFlightRef.current.delete(key);
        }
      }
    },
    []
  );

  const getCardDims = React.useCallback(
    (card: CardData, baseWidth = cardWidth, layoutMode = cardLayoutMode) =>
      getCardDimensions(card, layoutMode, baseWidth),
    [cardLayoutMode, cardWidth]
  );

  const getCardBounds = React.useCallback(
    (card: CardData): WidgetCardBounds => {
      const dims = getCardDims(card);
      return { x: card.x, y: card.y, w: dims.w, h: dims.h };
    },
    [getCardDims]
  );

  const getClosedCardBounds = getCardBounds;
  const getQSortCardBounds = React.useCallback(
    (card: CardData): WidgetCardBounds => {
      const dims = getCardDims(card, cardWidth, 'as-is');
      return { x: card.x, y: card.y, w: dims.w, h: dims.h };
    },
    [cardWidth, getCardDims]
  );

  const boardViewport = React.useMemo(
    () => ({
      width: boardSize.width || 1200,
      height: boardSize.height || 800,
    }),
    [boardSize.height, boardSize.width]
  );

  const surfaceViewport = React.useMemo(() => mode === 'sort' && recordingSession
    ? { width: recordingSession.boardW, height: recordingSession.boardH }
    : boardViewport, [mode, recordingSession?.boardW, recordingSession?.boardH, boardViewport]);

  const currentSurfaceLayoutVersion = mode === 'sort' ? recordingSession?.surfaceLayoutVersion || 1 : sortConfig.type === 'qsort' ? 4 : 3;

  const reflowCardsForStage = React.useCallback(
    (nextCards: CardData[], nextWorkflow: SortWorkflowData, stageId: string, nextMode = modeRef.current, viewport = surfaceViewport, layoutVersion?: 1 | 2 | 3 | 4) => {
      const isQSortStage = nextWorkflow.stages.find((stage) => stage.id === stageId)?.kind === 'qsort';
      return reflowStageSurfaceCards(
        nextCards,
        nextWorkflow,
        stageId,
        isQSortStage ? getQSortCardBounds : getClosedCardBounds,
        viewport,
        nextMode,
        layoutVersion ?? currentSurfaceLayoutVersion
      );
    },
    [surfaceViewport, getClosedCardBounds, getQSortCardBounds, currentSurfaceLayoutVersion]
  );

  const commitBoardState = React.useCallback((nextCards: CardData[], nextStacks: StackData[]) => {
    cardsRef.current = nextCards;
    stacksRef.current = nextStacks;
    setCards(nextCards);
    setStacks(nextStacks);
    let maxZ = 0;
    for (const card of nextCards) maxZ = Math.max(maxZ, card.z);
    zTop.current = maxZ;
  }, []);

  const captureSetupSnapshot = React.useCallback(
    (): SetupSnapshotV1 => ({
      cardLayoutMode,
      sortConfig: { ...sortConfig },
      stacks: toPersistedStacks(stacks),
      workflow: toPersistedWorkflow(workflow),
      activeStageId: activeStageId || undefined,
      cards: toPersistedCards(cards),
    }),
    [activeStageId, cardLayoutMode, cards, sortConfig, stacks, workflow]
  );

  const setSetupUndoPastForProject = React.useCallback(
    (projectId: string, past: SetupSnapshotV1[], persist = true, cleanupAssets = false) => {
      setupUndoPastByProjectRef.current.set(projectId, past);
      if (activeProjectIdRef.current === projectId) {
        setSetupUndoPast(past);
      }
      if (!persist) return;

      void (async () => {
        try {
          if (past.length === 0) {
            await persistClearSetupUndo(projectId);
          } else {
            await persistPutSetupUndo(projectId, past);
          }
          if (cleanupAssets) scheduleAssetGc('setup undo history rotation');
        } catch (err) {
          console.error('[setup-undo] failed to persist undo stack', {
            projectId,
            size: past.length,
            err,
          });
        }
      })();
    },
    [scheduleAssetGc]
  );

  const pushSetupUndoSnapshotIfNeeded = React.useCallback(
    (projectId: string) => {
      if (modeRef.current !== 'setup') return;
      if (activeProjectIdRef.current !== projectId) return;
      const past = setupUndoPastByProjectRef.current.get(projectId) || [];
      const next = appendSetupSnapshot(past, captureSetupSnapshot());
      if (next === past) return;
      const evictedSnapshot = past.length >= MAX_SETUP_UNDO_SNAPSHOTS && next[0] !== past[0];
      setSetupUndoPastForProject(projectId, next, true, evictedSnapshot);
    },
    [captureSetupSnapshot, setSetupUndoPastForProject]
  );

  const applySetupSnapshot = React.useCallback(
    async (projectId: string, snapshot: SetupSnapshotV1) => {
      const hydratedCards = await hydrateCardsFromPersisted(
        snapshot.cards.map((c) => ({ ...c, src: undefined }))
      );
      if (activeProjectIdRef.current !== projectId || materialLockedRef.current || modeRef.current !== 'setup') return;
      const runtimeState = resolveRuntimeWorkflowState(
        snapshot.sortConfig,
        snapshot.workflow,
        snapshot.activeStageId || null,
        hydratedCards
      );
      setCardLayoutMode(normalizeCardLayoutMode(snapshot.cardLayoutMode));
      setSortConfig({ ...snapshot.sortConfig });
      setStacks(snapshot.stacks);
      setWorkflow(runtimeState.workflow);
      setActiveStageId(runtimeState.activeStageId);
      setCards(runtimeState.cards);
      zTop.current = Math.max(...runtimeState.cards.map((c) => c.z), 0);
    },
    [hydrateCardsFromPersisted]
  );

  const undoSetup = React.useCallback(() => {
    if (modeRef.current !== 'setup') return;
    const projectId = activeProjectIdRef.current;
    if (!projectId) return;

    const past = setupUndoPastByProjectRef.current.get(projectId) || [];
    const snapshot = past[past.length - 1];
    if (!snapshot) return;

    const nextPast = past.slice(0, -1);
    setSetupUndoPastForProject(projectId, nextPast, true);
    void applySetupSnapshot(projectId, snapshot);
  }, [applySetupSnapshot, setSetupUndoPastForProject]);

  const refreshProjects = React.useCallback(async () => {
    const listed = await persistListProjects();
    setProjects(listed);
    return listed;
  }, []);

  const stopReplayImmediate = React.useCallback(() => {
    cancelReplayFrame();
    replaySelectionRequestRef.current += 1;
    setIsReplaying(false);
    setReplayTimeMs(0);
    replayRef.current.startPerf = performance.now();
    replayRef.current.index = null;
    replayViewRef.current = null;
    setReplayView(null);
    setReplayViewMode('recorded');
    setReplayPresentationMode('fit');
    setReplayWindowChanged(false);
    setReplayResizeWarningDismissed(false);
  }, [cancelReplayFrame]);

  // Keep latest cards for unmount cleanup.
  const cardsRef = React.useRef<CardData[]>(cards);
  React.useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);
  const stacksRef = React.useRef<StackData[]>(stacks);
  React.useEffect(() => {
    stacksRef.current = stacks;
  }, [stacks]);
  const workflowRef = React.useRef<SortWorkflowData>(workflow);
  React.useEffect(() => {
    workflowRef.current = workflow;
  }, [workflow]);

  // Boot project metadata (projects list + active project id).
  React.useEffect(() => {
    let cancelled = false;

    (async () => {
      const { projects: listed, activeProjectId: active, firstVisit, handoff: lock } = await bootstrapProjectsOnce();

      if (!cancelled) {
        setProjects(listed);
        setHandoff(lock);
        if (lock) setIsStudyLoading(false);
        setProjectBootstrapped(true);
        activateProject(active);
        if (firstVisit) setIsFirstVisit(true);
      }
    })().catch(error => {
      if (cancelled) return;
      console.error('[storage] Could not load the workspace', error);
      setStorageFailure(true);
    });

    return () => {
      cancelled = true;
    };
  }, [activateProject]);

  React.useEffect(() => {
    if (!activeProjectId) {
      setSetupUndoPast([]);
      return;
    }

    let cancelled = false;
    void (async () => {
      const persisted = await persistGetSetupUndo(activeProjectId);
      if (cancelled) return;
      setSetupUndoPastForProject(activeProjectId, persisted?.past || [], false);
    })().catch(error => {
      if (cancelled) return;
      console.error('[storage] Could not load the workspace', error);
      setStorageFailure(true);
    });

    return () => {
      cancelled = true;
    };
  }, [activeProjectId, setSetupUndoPastForProject]);

  // Load board + sessions for current active project.
  React.useEffect(() => {
    if (!boardId) return;
    let cancelled = false;
    setIsProjectHydrated(false);
    setSelectedCardIds([]);
    setSelectedStackId(null);
    setSelectedWidgetId(null);
    setIsDetailsDrawerOpen(false);
    discardedSessionIdsRef.current.clear();

    (async () => {
      let [persisted, persistedSessions] = await Promise.all([
        persistGetBoard(boardId),
        persistListSessions(boardId),
      ]);
      if (cancelled) return;

      const restored = await recoverRecording(boardId, persistedSessions);
      if (cancelled) return;
      if (restored) setProjectStatus('Recovered unsaved recording from this tab.');
      for (const session of persistedSessions) {
        if (session.recording.completedAt || session.recording.studyRound?.completedAt) {
          discardCameraJournal(boardId, session.id);
          continue;
        }
        const recovered = recoverCameraTrack(boardId, session.recording);
        if (recovered !== session.recording) {
          session.recording = recovered;
          const saved = await runSafePersistence('pending camera recovery', () => persistPutSession(session));
          if (!saved) throw new Error('Camera recovery failed.');
          acknowledgeCameraTrack(boardId, recovered);
          if (cancelled) return;
        } else acknowledgeCameraTrack(boardId, session.recording);
      }

      const pendingEdit = readPendingCardMetaEdit(boardId);
      const locked = activeProject?.study && studyRecordings(activeProject.study, persistedSessions).some(Boolean);
      const pendingCardIndex = pendingEdit && persisted && !locked
        ? persisted.cards.findIndex((card) => card.id === pendingEdit.edit.cardId)
        : -1;
      if (pendingEdit && persisted && pendingCardIndex >= 0 && pendingEdit.edit.updatedAt >= persisted.updatedAt) {
        persisted = {
          ...persisted,
          updatedAt: pendingEdit.edit.updatedAt,
          cards: persisted.cards.map((card, index) =>
            index === pendingCardIndex ? { ...card, meta: pendingEdit.edit.meta } : card
          ),
        };
        const recovered = await runSafePersistence('pending card edit recovery', async () => {
          await persistPutBoard(persisted!);
          await persistTouchProject(boardId, pendingEdit.edit.updatedAt);
        });
        if (recovered) clearPendingCardMetaEdit(pendingEdit.serialized);
        if (cancelled) return;
      } else if (pendingEdit) {
        clearPendingCardMetaEdit(pendingEdit.serialized);
      }

      if (!persisted) {
        const starter: CardData[] = [];
        await persistPutBoard({
          version: 2,
          id: boardId,
          updatedAt: Date.now(),
          sortConfig: DEFAULT_SORT_CONFIG,
          cardW: DEFAULT_CARD_W,
          cardH: fixedCardHeightFromWidth(DEFAULT_CARD_W),
          cardLayoutMode: DEFAULT_CARD_LAYOUT_MODE,
          stacks: [],
          workflow: createWorkflowForTemplate('open', 1200, 800, starter.length),
          activeStageId: undefined,
          cards: toPersistedCards(starter),
        });
        if (cancelled) return;
        setSortConfig(DEFAULT_SORT_CONFIG);
        setCardWidth(DEFAULT_CARD_W);
        setCardLayoutMode(DEFAULT_CARD_LAYOUT_MODE);
        setStacks([]);
        setWorkflow(createWorkflowForTemplate('open', 1200, 800, starter.length));
        setActiveStageId(null);
        setCards(starter);
        zTop.current = Math.max(...starter.map((c) => c.z), 0);
        setSessions([]);
        setRecordingSession(null);
        setIsRecording(false);
        recordingRef.current.activeSeg = null;
        stopSampler();
        stopReplayImmediate();
        setIsProjectHydrated(true);
        return;
      }

      const sessionItems = persistedSessions
        .map((s) => ({ id: s.id, updatedAt: s.updatedAt, recording: s.recording }))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      const latest = sessionItems[0];
      const interrupted = latest?.recording.events && !latest.recording.completedAt && !latest.recording.studyRound;
      const activeSession = interrupted ? latest :
        (persisted.activeSessionId && sessionItems.find((s) => s.id === persisted.activeSessionId)) || latest;

      const hydratedCards = await hydrateCardsFromPersisted(
        persisted.cards.map((c) => ({ ...c, src: undefined }))
      );
      if (cancelled) return;
      const runtimeState = resolveRuntimeWorkflowState(
        persisted.sortConfig,
        persisted.workflow,
        persisted.activeStageId || null,
        hydratedCards
      );

      setSortConfig(persisted.sortConfig);
      setCardWidth(clampCardWidth(persisted.cardW || DEFAULT_CARD_W));
      setCardLayoutMode(normalizeCardLayoutMode(persisted.cardLayoutMode));
      setStacks(persisted.stacks);
      setWorkflow(runtimeState.workflow);
      setActiveStageId(runtimeState.activeStageId);
      setCards(runtimeState.cards);
      zTop.current = Math.max(...runtimeState.cards.map((c) => c.z), 0);
      setSessions(sessionItems);
      void probeMissingImageAspectRatios(boardId, runtimeState.cards);

      if (activeSession?.recording) {
        const cardsAtStart = await hydrateCardsFromPersisted(
          activeSession.recording.cardsAtStart.map((card) => ({ ...card, src: undefined, posterSrc: undefined }))
        );
        if (cancelled) return;
        setRecordingSession({ ...activeSession.recording, cardsAtStart });
      } else {
        setRecordingSession(null);
      }

      isRecordingRef.current = false;
      setIsRecording(false);
      recordingRef.current.activeSeg = null;
      stopSampler();
      stopReplayImmediate();
      setIsProjectHydrated(true);
    })().catch(error => {
      if (cancelled) return;
      console.error('[storage] Could not load the workspace', error);
      setStorageFailure(true);
    });

    return () => {
      cancelled = true;
    };
  }, [
    boardId,
    hydrateCardsFromPersisted,
    probeMissingImageAspectRatios,
    runSafePersistence,
    stopReplayImmediate,
    stopSampler,
  ]);

  // Revoke object URLs on unmount.
  React.useEffect(() => {
    return () => {
      for (const url of assetUrlRef.current.values()) {
        URL.revokeObjectURL(url);
      }
      assetUrlRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const bringToFront = React.useCallback((id: string) => {
    zTop.current += 1;
    const nextCards = cardsRef.current.map(card => card.id === id ? { ...card, z: zTop.current } : card);
    cardsRef.current = nextCards;
    setCards(nextCards);
    if (modeRef.current === 'sort' && isRecordingRef.current) {
      const frame = stackFrame(nextCards, stacksRef.current, nowRecMs());
      setRecordingSession(previous => previous ? { ...previous, stackTrack: [...(previous.stackTrack || []), frame] } : previous);
    }
  }, [nowRecMs]);

  const recordEvent = React.useCallback((event: RecordingEvent) => {
    if (modeRef.current !== 'sort' || !isRecordingRef.current || finishInFlightRef.current) return;
    setRecordingSession(prev => prev ? { ...prev, events: [...(prev.events || []), event] } : prev);
  }, []);
  const openMediaPreview = React.useCallback((cardId: string) => {
    const source = modeRef.current === 'end' ? replayViewRef.current?.recording.cardsAtStart : cardsRef.current;
    const card = source?.find(entry => entry.id === cardId && entry.kind !== 'text');
    if (!card || previewCard) return;
    recordEvent({ type: 'preview-open', tMs: nowRecMs(), cardId });
    setPreviewCard(card);
  }, [nowRecMs, recordEvent, previewCard]);
  const closeMediaPreview = React.useCallback(() => {
    if (previewCard) recordEvent({ type: 'preview-close', tMs: nowRecMs(), cardId: previewCard.id });
    setPreviewCard(null);
  }, [nowRecMs, recordEvent, previewCard]);

  const bringStackToFront = React.useCallback((stackId: string) => {
    setCards((prev) => {
      const members = getStackCards(prev, stackId);
      if (members.length === 0) return prev;
      const zBase = prev.reduce((max, card) => (card.stackId === stackId ? max : Math.max(max, card.z)), zTop.current);
      zTop.current = zBase + members.length;
      const nextZById = new Map<string, number>();
      members.forEach((member, index) => {
        nextZById.set(member.id, zBase + members.length - index);
      });
      return prev.map((card) => (nextZById.has(card.id) ? { ...card, z: nextZById.get(card.id)! } : card));
    });
  }, []);

  const handleSelectCard = React.useCallback(
    (cardId: string, options?: { toggle?: boolean }) => {
      if (modeRef.current !== 'setup') return;
      setSelectedStackId(null);
      setSelectedWidgetId(null);
      setSelectedCardIds((prev) => {
        if (!options?.toggle) return [cardId];
        if (prev.includes(cardId)) return prev.filter((id) => id !== cardId);
        return [...prev, cardId];
      });
      setIsDetailsDrawerOpen(true);
    },
    []
  );

  const handleClearSelection = React.useCallback(() => {
    setSelectedCardIds([]);
    setSelectedStackId(null);
    setSelectedWidgetId(null);
    setIsDetailsDrawerOpen(false);
  }, []);

  const handleSelectStack = React.useCallback((stackId: string) => {
    if (modeRef.current !== 'setup') return;
    setSelectedCardIds([]);
    setSelectedWidgetId(null);
    setSelectedStackId(stackId);
    setIsDetailsDrawerOpen(true);
  }, []);

  const handleSelectWidget = React.useCallback((widgetId: string) => {
    if (modeRef.current !== 'setup') return;
    setSelectedCardIds([]);
    setSelectedStackId(null);
    setSelectedWidgetId(widgetId);
    setIsDetailsDrawerOpen(true);
  }, []);

  const handleLassoSelect = React.useCallback((ids: string[], append: boolean) => {
    setSelectedStackId(null);
    setSelectedWidgetId(null);
    setSelectedCardIds((prev) => {
      const unique = Array.from(new Set(ids));
      if (!append) return unique;
      const set = new Set(prev);
      for (const id of unique) set.add(id);
      return Array.from(set);
    });
    if (ids.length > 0) {
      setIsDetailsDrawerOpen(true);
    }
  }, []);

  const cardMetaEditRef = React.useRef<{ key: string; snapshotCaptured: boolean } | null>(null);
  const handleBeginSelectedCardMetaEdit = React.useCallback(() => {
    const projectId = activeProjectIdRef.current;
    if (modeRef.current !== 'setup' || materialLockedRef.current || !projectId || selectedCards.length !== 1) return;
    cardMetaEditRef.current = {
      key: `${projectId}\u0000${selectedCards[0].id}`,
      snapshotCaptured: false,
    };
  }, [selectedCards]);
  const handleEndSelectedCardMetaEdit = React.useCallback(() => {
    cardMetaEditRef.current = null;
  }, []);

  const handleUpdateSelectedCardMeta = React.useCallback(
    (patch: Partial<CardMetadataV1>) => {
      const projectId = activeProjectIdRef.current;
      if (modeRef.current !== 'setup' || materialLockedRef.current || !projectId || selectedCards.length !== 1) return;
      const selectedId = selectedCards[0].id;
      const currentCards = cardsRef.current;
      const idx = currentCards.findIndex((card) => card.id === selectedId);
      if (idx < 0) return;
      const current = currentCards[idx];
      const shouldFollowName =
        current.kind === 'text' &&
        (!current.meta.frontText || current.meta.frontText.trim() === '' || current.meta.frontText === current.meta.name) &&
        patch.frontText == null;
      const mergedName = patch.name ?? current.meta.name;
      const nextMeta = normalizeCardMetadata(
        {
          name: mergedName,
          notes: patch.notes ?? current.meta.notes,
          tags: patch.tags ?? current.meta.tags,
          frontText: patch.frontText ?? (shouldFollowName ? mergedName : current.meta.frontText),
          color: patch.color ?? current.meta.color,
          aspectRatio: patch.aspectRatio ?? current.meta.aspectRatio,
          durationSec: patch.durationSec ?? current.meta.durationSec,
          originalFileName: patch.originalFileName ?? current.meta.originalFileName,
        },
        fallbackCardNameForKind(current.kind, idx),
        current.kind
      );
      // Preserve spaces while typing; normalization must not eat the separator
      // before the user has entered the next word.
      if (patch.name !== undefined) nextMeta.name = patch.name;
      if (patch.notes !== undefined) nextMeta.notes = patch.notes;
      if (patch.frontText !== undefined) nextMeta.frontText = patch.frontText;
      const unchanged =
        current.meta.name === nextMeta.name &&
        current.meta.notes === nextMeta.notes &&
        current.meta.tags.length === nextMeta.tags.length &&
        current.meta.tags.every((tag, tagIndex) => tag === nextMeta.tags[tagIndex]) &&
        (current.meta.frontText || '') === (nextMeta.frontText || '') &&
        (current.meta.color || '') === (nextMeta.color || '') &&
        (current.meta.aspectRatio || 0) === (nextMeta.aspectRatio || 0) &&
        (current.meta.durationSec || 0) === (nextMeta.durationSec || 0) &&
        (current.meta.originalFileName || '') === (nextMeta.originalFileName || '');
      if (unchanged) return;

      const editKey = `${projectId}\u0000${selectedId}`;
      const activeEdit = cardMetaEditRef.current;
      if (!activeEdit || activeEdit.key !== editKey) {
        pushSetupUndoSnapshotIfNeeded(projectId);
        if (activeEdit) cardMetaEditRef.current = { key: editKey, snapshotCaptured: true };
      } else if (!activeEdit.snapshotCaptured) {
        pushSetupUndoSnapshotIfNeeded(projectId);
        activeEdit.snapshotCaptured = true;
      }
      const nextCards = cardsRef.current.map((card) =>
        card.id === selectedId ? { ...card, meta: nextMeta } : card
      );
      cardsRef.current = nextCards;
      latestBoardStateRef.current.cards = nextCards;
      setCards(nextCards);
      const pendingEdit = stagePendingCardMetaEdit({
        boardId: projectId,
        cardId: selectedId,
        updatedAt: Date.now(),
        meta: nextMeta,
      });
      const promise = persistCurrentBoardSnapshotImmediately('board save after card metadata edit');
      immediateCardSaveRef.current = { cards: nextCards, promise };
      void promise.then((saved) => {
        if (saved && pendingEdit) clearPendingCardMetaEdit(pendingEdit);
      });
    },
    [persistCurrentBoardSnapshotImmediately, pushSetupUndoSnapshotIfNeeded, selectedCards]
  );

  const createFreshSortingSession = React.useCallback(
    (startCards: CardData[], startWorkflow: SortWorkflowData, startStageId: string | null, startStacks: StackData[]) => {
      const createdAt = new Date().toISOString();
      const viewport = currentBrowserViewport();
      const initialCamera = defaultCameraView(viewport.width, viewport.height);
      const session: RecordingSession = {
        version: 5,
        createdAt,
        sessionId: createdAt + ':' + nanoid(),
        cardW: cardWidth,
        cardH: cardHeight,
        boardW: viewport.width,
        boardH: viewport.height,
        sortConfig,
        cardLayoutModeAtStart: cardLayoutMode,
        workflowAtStart: toPersistedWorkflow(startWorkflow),
        activeStageIdAtStart: startStageId || undefined,
        surfaceLayoutVersion: 3,
        cardsAtStart: startCards.map((card) => ({ ...card })),
        segments: [],
        events: [],
        cameraTrack: [cameraFrame(initialCamera, 0, 'initial')],
        stackTrack: [stackFrame(startCards, startStacks, 0)],
      };
      return session;
    },
    [cardHeight, cardLayoutMode, cardWidth, sortConfig]
  );

  const resumable = mode === 'setup' && isProjectHydrated && sortConfig.type !== 'qsort' &&
    recordingSession?.events && !recordingSession.completedAt && !recordingSession.studyRound &&
    recordingSession.sortConfig.type === sortConfig.type && recordingSession.cardW === cardWidth &&
    recordingSession.cardLayoutModeAtStart === cardLayoutMode &&
    JSON.stringify(recordingSession.workflowAtStart) === JSON.stringify(toPersistedWorkflow(workflow)) &&
    sameStudyMaterial(recordingSession.cardsAtStart, cards) ? recordingSession : null;

  const beginSortingWorkflow = React.useCallback((resume?: RecordingSession) => {
    stopReplayImmediate();
    stopSampler();

    if (mode === 'setup') {
      sessionSetupSnapshotRef.current = {
        projectId: activeProjectId,
        cards: cards.map(card => ({ ...card })),
        stacks: stacks.map(stack => ({ ...stack })),
        workflow: toPersistedWorkflow(workflow),
        activeStageId,
      };
    }
    const setup = sessionSetupSnapshotRef.current;
    const sourceCards = setup?.cards || cards;
    const sourceWorkflow = setup?.workflow || workflow;
    const startWorkflow = toPersistedWorkflow(sourceWorkflow);
    let startStageId = setup?.activeStageId || activeStageId;
    let startCards = sourceCards.map(card => ({ ...card }));
    let startStacks = (setup?.stacks || stacks).map(stack => ({ ...stack }));
    let offset = 0;
    if (resume) {
      const index = buildReplayIndex(resume);
      offset = index.durationMs + 1;
      startCards = replayCardsAt(resume, index, offset);
      startStacks = stackFrameAt(resume.stackTrack, offset)?.stacks || [];
      startStageId = replayStageIdAt(resume, index, offset);
    } else if (sortConfig.type !== 'open' && sourceWorkflow.templateId === sortConfig.type) {
      const firstStageId = getDefaultActiveStageId(startWorkflow);
      if (firstStageId) {
        startStageId = firstStageId;
        setActiveStageId(firstStageId);
        const sourceWidget = getSourceWidget(startWorkflow, firstStageId);
        const seededCards = sourceWidget
          ? assignUnassignedCardsToWidgetZone(
              sourceCards.map((card) => ({ ...card, stackId: undefined, stackOrder: undefined })),
              firstStageId,
              sourceWidget.id,
              WIDGET_ZONE_CONTENT
            )
          : sourceCards.map((card) => ({ ...card, stackId: undefined, stackOrder: undefined }));
        startCards = reflowCardsForStage(seededCards, startWorkflow, firstStageId, 'sort', currentBrowserViewport());
        startStacks = [];
      }
    }

    commitBoardState(startCards, startStacks);
    setWorkflow(startWorkflow);
    setActiveStageId(startStageId);

    const session: RecordingSession = resume
      ? { ...resume, events: [...(resume.events || []), { type: 'resume', tMs: offset, at: new Date().toISOString() }] }
      : createFreshSortingSession(startCards, startWorkflow, startStageId, startStacks);
    const sessionItem: SessionItem = { id: sessionKey(session), updatedAt: Date.now(), recording: sanitizeRecording(session) };
    const initialCamera = cameraAt(
      session.cameraTrack,
      offset,
      defaultCameraView(session.boardW, session.boardH)
    );
    resumeCenterRef.current = resume ? { x: initialCamera.centerX, y: initialCamera.centerY } : undefined;
    lastSortCameraRef.current = initialCamera;
    setSortViewScale(initialCamera.scale);
    recordingRef.current.startPerf = performance.now() - offset;
    recordingRef.current.lastSampleMs = -1;
    recordingRef.current.activeSeg = null;

    setProjectStatus('');
    setRecordingSession(session);
    setSessions((prev) => [sessionItem, ...prev.filter((s) => s.id !== sessionKey(session))]);
    setIsRecording(true);
    setSelectedCardIds([]);
    setSelectedStackId(null);
    setSelectedWidgetId(null);
    setIsDetailsDrawerOpen(false);
    setMode('sort');
  }, [
    activeProjectId,
    activeStageId,
    cards,
    commitBoardState,
    createFreshSortingSession,
    mode,
    reflowCardsForStage,
    sortConfig.type,
    stacks,
    stopReplayImmediate,
    stopSampler,
    workflow,
  ]);

  const sortStartInFlightRef = React.useRef(false);
  const startSortingWorkflow = React.useCallback((resume?: RecordingSession) => {
    if (!activeProjectId || !isProjectHydrated || isReplaying || sortStartInFlightRef.current) return;

    sortStartInFlightRef.current = true;
    setIsProjectBusy(true);
    fullscreen.clearMessage();
    const alreadyFullscreen = document.fullscreenElement === appFullscreenRef.current;
    const fullscreenRequest = startInFullscreen ? fullscreen.enter(appFullscreenRef.current) : Promise.resolve(false);
    void (async () => {
      try {
        const [flushed, enteredFullscreen] = await Promise.all([
          flushCurrentBoardSnapshot('board save before sorting', activeProjectId),
          fullscreenRequest,
        ]);
        if (!flushed) {
          if (enteredFullscreen && !alreadyFullscreen) await fullscreen.exit(appFullscreenRef.current);
          setProjectStatus('Could not save the latest board changes before sorting.');
          return;
        }
        beginSortingWorkflow(resume);
      } finally {
        sortStartInFlightRef.current = false;
        setIsProjectBusy(false);
      }
    })();
  }, [activeProjectId, beginSortingWorkflow, flushCurrentBoardSnapshot, fullscreen.clearMessage, fullscreen.enter, fullscreen.exit, isProjectHydrated, isReplaying, startInFullscreen]);

  const discardInProgressSortingSession = React.useCallback(async () => {
    cancelPendingCameraSave();
    const current = recordingSession;
    if (!current) {
      isRecordingRef.current = false;
      setIsRecording(false);
      recordingRef.current.activeSeg = null;
      stopSampler();
      stopReplayImmediate();
      return;
    }

    discardedSessionIdsRef.current.add(sessionKey(current));
    if (boardId) {
      discardCameraJournal(boardId, sessionKey(current));
      clearRecordingJournal(boardId);
    }
    isRecordingRef.current = false;

    setIsRecording(false);
    recordingRef.current.activeSeg = null;
    stopSampler();
    stopReplayImmediate();
    setSessions((prev) => prev.filter((s) => s.id !== sessionKey(current)));
    setRecordingSession(null);

    try {
      await sessionSaveInFlightRef.current;
      await persistDeleteSession(sessionKey(current));
    } catch (err) {
      console.error('[sorting] failed to delete discarded session', { sessionId: sessionKey(current), err });
      setProjectStatus('Could not discard the unfinished recording. It may still be available after reloading.');
    }
  }, [boardId, cancelPendingCameraSave, recordingSession, stopReplayImmediate, stopSampler]);

  const handleBackToSetupFromSort = React.useCallback(() => {
    const ok = window.confirm('Leave sorting? This unfinished session will not be available for replay.');
    if (!ok) return;
    void (async () => {
      setIsProjectBusy(true);
      await discardInProgressSortingSession();
      await fullscreen.exit(appFullscreenRef.current);
      if (sessionSetupSnapshotRef.current && sessionSetupSnapshotRef.current.projectId === activeProjectIdRef.current) {
        commitBoardState(
          sessionSetupSnapshotRef.current.cards.map((card) => ({ ...card })),
          sessionSetupSnapshotRef.current.stacks.map((stack) => ({ ...stack }))
        );
        setWorkflow(toPersistedWorkflow(sessionSetupSnapshotRef.current.workflow));
        setActiveStageId(sessionSetupSnapshotRef.current.activeStageId);
      }
      setMode('setup');
      setIsProjectBusy(false);
    })();
  }, [commitBoardState, discardInProgressSortingSession, fullscreen.exit, sortConfig.type]);

  const showReplaySession = React.useCallback(
    (recording: RecordingSession) => {
      cancelReplayFrame();
      const index = buildReplayIndex(recording);
      const initialCamera = cameraAt(
        index.cameraTrack,
        index.durationMs,
        defaultCameraView(recording.boardW, recording.boardH)
      );
      replayRef.current.startPerf = performance.now();
      replayRef.current.index = index;
      replayWindowAtOpenRef.current = currentBrowserViewport();
      const nextView = { recording, index };
      replayViewRef.current = nextView;
      setReplayView(nextView);
      setReplayTimeMs(index.durationMs);
      setReplayFreeCamera(initialCamera);
      setReplayViewMode('recorded');
      setReplayPresentationMode('fit');
      setReplayWindowChanged(false);
      setReplayResizeWarningDismissed(false);
      setIsReplaying(false);
    },
    [cancelReplayFrame]
  );

  const startReplay = React.useCallback(() => {
    if (
      !replayView ||
      (!replayView.recording.events?.length && replayView.recording.segments.length === 0 && (replayView.recording.cameraTrack?.length || 0) <= 1 && (replayView.recording.stackTrack?.length || 0) <= 1)
    ) return;

    cancelReplayFrame();
    const startTime = replayTimeMs >= replayView.index.durationMs ? 0 : replayTimeMs;
    replayRef.current.index = replayView.index;
    replayRef.current.startPerf = performance.now() - startTime;
    setReplayTimeMs(startTime);
    setIsReplaying(true);
  }, [cancelReplayFrame, replayTimeMs, replayView]);

  const stopReplay = React.useCallback(() => {
    cancelReplayFrame();
    setIsReplaying(false);
    setReplayTimeMs(0);
    replayRef.current.startPerf = performance.now();
    replayRef.current.index = replayView?.index || null;
  }, [cancelReplayFrame, replayView]);

  const pauseReplay = React.useCallback(() => {
    cancelReplayFrame();
    setIsReplaying(false);
  }, [cancelReplayFrame]);

  React.useEffect(() => {
    const onWindowResize = () => {
      const viewport = currentBrowserViewport();
      if (modeRef.current === 'sort' && isRecordingRef.current && !isReplayingRef.current) {
        const nextView: CameraView = {
          ...lastSortCameraRef.current,
          viewportW: viewport.width,
          viewportH: viewport.height,
        };
        lastSortCameraRef.current = nextView;
        appendCameraKeyframe(nextView, 'resize');
      }

      if (modeRef.current !== 'end' || !replayViewRef.current) return;
      const openedAt = replayWindowAtOpenRef.current;
      if (Math.abs(openedAt.width - viewport.width) > 2 || Math.abs(openedAt.height - viewport.height) > 2) {
        setReplayWindowChanged(true);
      }
    };

    window.addEventListener('resize', onWindowResize);
    return () => window.removeEventListener('resize', onWindowResize);
  }, [appendCameraKeyframe]);

  const endSorting = React.useCallback(async () => {
    if (finishInFlightRef.current || pauseInFlightRef.current) return;
    finishInFlightRef.current = true;
    setIsProjectBusy(true);
    try {
      if (guidedStudy && recordingSession?.studyRound && boardId) {
        const completed = { ...sanitizeRecording(recordingSession), elapsedMs: nowRecMs(), studyRound: {
          ...recordingSession.studyRound, completedAt: new Date().toISOString(),
        } };
        cancelPendingCameraSave();
        if (!(await persistSessionSnapshot({ version: 1, id: sessionKey(completed), boardId,
          updatedAt: Date.now(), recording: completed }, 'save completed study round'))) {
          setProjectStatus('Could not save this round. Keep this tab open and try Finish round again.');
          return;
        }
        clearRecordingJournal(boardId);
        isRecordingRef.current = false;
        setIsRecording(false);
        stopSampler();
        stopReplayImmediate();
        setRecordingSession(completed);
        if (sessionSetupSnapshotRef.current && sessionSetupSnapshotRef.current.projectId === activeProjectIdRef.current) {
          const setup = sessionSetupSnapshotRef.current;
          commitBoardState(setup.cards.map(c => ({ ...c })), []);
          setWorkflow(setup.workflow);
          setActiveStageId(setup.activeStageId);
        }
        await fullscreen.exit(appFullscreenRef.current);
        setMode('setup');
        setProjectStatus('Round saved in this browser.');
        return;
      }
      cancelPendingCameraSave();
      if (!boardId || !recordingSession) return;
      const finished = { ...recordingSession, elapsedMs: nowRecMs(), completedAt: new Date().toISOString() };
      if (!(await persistSessionSnapshot({ version: 1, id: sessionKey(finished), boardId,
        updatedAt: Date.now(), recording: sanitizeRecording(finished) }, 'save finished recording'))) {
        setProjectStatus('Could not save the recording. Please try finishing again.');
        return;
      }
      isRecordingRef.current = false;
      setIsRecording(false);
      recordingRef.current.activeSeg = null;
      stopSampler();
      stopReplay();
      setSelectedCardIds([]);
      setSelectedStackId(null);
      setSelectedWidgetId(null);
      setActiveWidgetDropIndicator(null);
      await fullscreen.exit(appFullscreenRef.current);
      setRecordingSession(finished);
      showReplaySession(finished);
      setProjectStatus('Saved in this browser.');
      setMode('end');
    } finally {
      finishInFlightRef.current = false;
      setIsProjectBusy(false);
    }
  }, [guidedStudy, boardId, cancelPendingCameraSave, persistSessionSnapshot, commitBoardState, stopReplayImmediate, fullscreen.exit, recordingSession, showReplaySession, stopReplay, stopSampler]);

  const returnToSetupFromReplay = React.useCallback(() => {
    stopReplayImmediate();
    const snapshot = sessionSetupSnapshotRef.current;
    sessionSetupSnapshotRef.current = null;
    if (snapshot && snapshot.projectId === activeProjectIdRef.current) {
      commitBoardState(snapshot.cards.map(card => ({ ...card })), snapshot.stacks.map(stack => ({ ...stack })));
      setWorkflow(toPersistedWorkflow(snapshot.workflow));
      setActiveStageId(snapshot.activeStageId);
    }
    setMode('setup');
    setProjectStatus('Your recording is saved in this browser.');
  }, [commitBoardState, sortConfig.type, stopReplayImmediate]);

  const handleAdvanceSortStage = React.useCallback(() => {
    if (sortConfig.type !== 'qsort') {
      endSorting();
      return;
    }
    const currentStageId = activeStageIdRef.current;
    if (!currentStageId) return;
    const nextStageId = getNextStageId(workflowRef.current, currentStageId);
    if (!nextStageId) {
      endSorting();
      return;
    }
    const presortWidget = workflowRef.current.widgets.find(
      (widget): widget is Extract<BoardWidgetData, { kind: 'pre-sort' }> =>
        widget.kind === 'pre-sort' && widget.stageId === currentStageId
    );
    const qsortWidget = getQSortWidget(workflowRef.current, nextStageId);
    if (!presortWidget || !qsortWidget) return;

    const transitioned = transitionPreSortToQSort(cardsRef.current, currentStageId, nextStageId, presortWidget, qsortWidget);
    const reflowed = reflowCardsForStage(transitioned, workflowRef.current, nextStageId);
    const members = collectStaticMoveMembers(cardsRef.current, reflowed);
    commitBoardState(reflowed, []);
    setActiveStageId(nextStageId);
    setSelectedCardIds([]);
    setSelectedWidgetId(null);
    setActiveWidgetDropIndicator(null);

    if (isRecordingRef.current && !isReplayingRef.current && members.length > 0) {
      const t = nowRecMs();
      setRecordingSession((prev) =>
        prev
          ? {
              ...prev,
              segments: [
                ...prev.segments,
                {
                  type: 'stage-transition',
                  id: nanoid(),
                  fromStageId: currentStageId,
                  toStageId: nextStageId,
                  t0: t,
                  t1: t,
                  members,
                  widgetAssignmentChanges: reflowed.map((card) => ({
                    cardId: card.id,
                    stageId: nextStageId,
                    assignment: card.widgetAssignments?.[nextStageId],
                  })),
                  settleMs: 220,
                },
              ],
            }
          : prev
      );
    }
  }, [endSorting, nowRecMs, reflowCardsForStage, sortConfig.type]);

  const selectSession = React.useCallback(
    async (sessionId: string) => {
      const s = sessions.find((x) => x.id === sessionId);
      if (!s) return;

      const rec = s.recording;
      const requestId = replaySelectionRequestRef.current + 1;
      replaySelectionRequestRef.current = requestId;
      showReplaySession(rec);

      // Text cards render immediately; persisted media URLs are filled in-place
      // once IndexedDB hydration completes. A later selection wins the race.
      const cardsAtStart = await hydrateCardsFromPersisted(rec.cardsAtStart.map((c) => ({ ...c, src: undefined })));
      if (replaySelectionRequestRef.current !== requestId) return;

      const currentView = replayViewRef.current;
      if (!currentView || sessionKey(currentView.recording) !== sessionKey(rec)) return;
      const hydratedRecording = { ...rec, cardsAtStart };
      const nextView = { recording: hydratedRecording, index: buildReplayIndex(hydratedRecording) };
      replayViewRef.current = nextView;
      replayRef.current.index = nextView.index;
      setReplayView(nextView);
    },
    [hydrateCardsFromPersisted, sessions, showReplaySession]
  );

  const openRecordings = React.useCallback(async () => {
    if (isProjectBusy || mode !== 'setup') return;
    setIsProjectBusy(true);
    try {
      if (!(await flushCurrentBoardSnapshot('save setup before recordings', activeProjectId))) return;
      sessionSetupSnapshotRef.current = {
        projectId: activeProjectId,
        cards: cards.map(card => ({ ...card })), stacks: stacks.map(stack => ({ ...stack })),
        workflow: toPersistedWorkflow(workflow), activeStageId,
      };
      if (sessions[0]) await selectSession(sessions[0].id);
      else stopReplayImmediate();
      setProjectStatus('');
      setMode('end');
    } finally { setIsProjectBusy(false); }
  }, [activeProjectId, activeStageId, cards, flushCurrentBoardSnapshot, isProjectBusy, mode, selectSession, sessions, stacks, stopReplayImmediate, workflow]);

  const addTextCard = React.useCallback(async () => {
    if (mode !== 'setup' || !activeProjectId || materialLockedRef.current) return;
    pushSetupUndoSnapshotIfNeeded(activeProjectId);
    zTop.current += 1;
    setSelectedStackId(null);
    const prev = cardsRef.current;
    const idx = prev.length;
    const seedSource =
      sortConfig.type !== 'open' && workflowRef.current.templateId === sortConfig.type
        ? getSeedSourceWidget(workflowRef.current, activeStageIdRef.current)
        : null;
    const nextCard: CardData = {
      id: nanoid(),
      kind: 'text',
      createdAt: nextCreatedAt(idx),
      meta: defaultTextMeta(idx),
      x: 28 + idx * 16,
      y: 28 + idx * 16,
      z: zTop.current,
    };
    let nextCards = [...prev, nextCard];
    if (seedSource) {
      nextCards = assignCardsToWidgetZone(
        nextCards,
        seedSource.stageId,
        seedSource.widget.id,
        WIDGET_ZONE_CONTENT,
        [nextCard.id],
        { insertAt: 'back' }
      );
      nextCards = reflowCardsForStage(nextCards, workflowRef.current, seedSource.stageId);
      if (activeStageIdRef.current !== seedSource.stageId) {
        setActiveStageId(seedSource.stageId);
      }
      setSelectedWidgetId(seedSource.widget.id);
    }
    const snapshot = buildImmediateBoardSnapshot();
    if (!snapshot || !(await persistBoardSnapshot({ ...snapshot, cards: toPersistedCards(nextCards),
      activeStageId: seedSource?.stageId || snapshot.activeStageId, updatedAt: Date.now() }, 'save new text card', true))) return;
    if (activeProjectIdRef.current === activeProjectId) commitBoardState(nextCards, stacksRef.current);
  }, [activeProjectId, buildImmediateBoardSnapshot, persistBoardSnapshot, commitBoardState, mode, pushSetupUndoSnapshotIfNeeded, reflowCardsForStage, sortConfig.type]);

  const addLocalMedia = React.useCallback((files: File[]) => {
    if (modeRef.current !== 'setup' || materialLockedRef.current) return;
    const targetProjectId = activeProjectIdRef.current;
    if (!targetProjectId) return;
    const mediaFiles = files
      .map((file, i) => ({ file, i, kind: detectMediaKind(file) }))
      .filter((item): item is { file: File; i: number; kind: 'image' | 'video' } => item.kind === 'image' || item.kind === 'video');
    if (mediaFiles.length === 0) return;

    void (async () => {
      const persistedAssetIds: string[] = [];
      try {
        const planned = await Promise.all(
          mediaFiles.map(async ({ file, i, kind }) => {
            if (kind === 'video') {
              const videoMeta = await readVideoMetadataFromBlob(file).catch(
                () => ({}) as Awaited<ReturnType<typeof readVideoMetadataFromBlob>>
              );
              return {
                file,
                i,
                kind,
                assetId: nanoid(),
                posterAssetId: videoMeta.posterBlob ? nanoid() : undefined,
                cardId: nanoid(),
                aspectRatio: videoMeta.aspectRatio,
                durationSec: videoMeta.durationSec,
                posterBlob: videoMeta.posterBlob,
              };
            }
            const aspectRatio = await readAspectRatioFromBlob(file).catch(() => undefined);
            return {
              file,
              i,
              kind,
              assetId: nanoid(),
              posterAssetId: undefined,
              cardId: nanoid(),
              aspectRatio,
              durationSec: undefined,
              posterBlob: undefined,
            };
          })
        );

        const persisted = await runSafePersistence('media ingest', async () => {
          await Promise.all(
            planned.flatMap((item) => {
              const operations = [persistPutAsset(item.assetId, item.file, item.file.type)];
              if (item.posterAssetId && item.posterBlob) {
                operations.push(persistPutAsset(item.posterAssetId, item.posterBlob, item.posterBlob.type || 'image/jpeg'));
              }
              return operations;
            })
          );
        });
        if (!persisted) return;

        persistedAssetIds.push(
          ...planned.flatMap((item) => [item.assetId, item.posterAssetId].filter((value): value is string => !!value))
        );

        if (modeRef.current !== 'setup' || materialLockedRef.current || activeProjectIdRef.current !== targetProjectId) {
          await runSafePersistence('media ingest rollback', async () => {
            await Promise.all(persistedAssetIds.map((assetId) => persistDeleteAsset(assetId)));
          });
          return;
        }

        pushSetupUndoSnapshotIfNeeded(targetProjectId);
        setSelectedStackId(null);
        const prev = cardsRef.current;
        const seedSource =
          sortConfig.type !== 'open' && workflowRef.current.templateId === sortConfig.type
            ? getSeedSourceWidget(workflowRef.current, activeStageIdRef.current)
            : null;
        const addedCards: CardData[] = [];

        for (const item of planned) {
          zTop.current += 1;
          const src = URL.createObjectURL(item.file);
          assetUrlRef.current.set(item.assetId, src);
          const posterSrc = item.posterBlob ? URL.createObjectURL(item.posterBlob) : undefined;
          if (item.posterAssetId && posterSrc) {
            assetUrlRef.current.set(item.posterAssetId, posterSrc);
          }
          const cardIndex = prev.length + item.i;
          addedCards.push({
            id: item.cardId,
            kind: item.kind,
            createdAt: nextCreatedAt(cardIndex),
            assetId: item.assetId,
            src,
            posterAssetId: item.kind === 'video' ? item.posterAssetId : undefined,
            posterSrc: item.kind === 'video' ? posterSrc : undefined,
            meta:
              item.kind === 'video'
                ? defaultVideoMeta(cardIndex, item.file.name, {
                    aspectRatio: item.aspectRatio,
                    durationSec: item.durationSec,
                  })
                : defaultImageMeta(cardIndex, item.file.name, item.aspectRatio),
            x: 28 + cardIndex * 16,
            y: 28 + cardIndex * 16,
            z: zTop.current,
          });
        }

        let nextCards = [...prev, ...addedCards];
        if (seedSource) {
          nextCards = assignCardsToWidgetZone(
            nextCards,
            seedSource.stageId,
            seedSource.widget.id,
            WIDGET_ZONE_CONTENT,
            addedCards.map((card) => card.id),
            { insertAt: 'back' }
          );
          nextCards = reflowCardsForStage(nextCards, workflowRef.current, seedSource.stageId);
          if (activeStageIdRef.current !== seedSource.stageId) {
            setActiveStageId(seedSource.stageId);
          }
          setSelectedWidgetId(seedSource.widget.id);
        }
        commitBoardState(nextCards, stacksRef.current);
      } catch (err) {
        console.error('[cards] add local media failed', err);
        if (persistedAssetIds.length > 0) {
          await runSafePersistence('media ingest cleanup', async () => {
            await Promise.all(persistedAssetIds.map((assetId) => persistDeleteAsset(assetId)));
          });
        }
        setProjectStatus('Adding media failed.');
      }
    })();
  }, [commitBoardState, pushSetupUndoSnapshotIfNeeded, reflowCardsForStage, runSafePersistence, sortConfig.type]);

  const deleteCards = React.useCallback((ids: string[]) => {
    if (mode !== 'setup' || !activeProjectId || materialLockedRef.current) return;
    const idSet = new Set(ids);
    if (idSet.size === 0) return;
    if (!cards.some((c) => idSet.has(c.id))) return;
    pushSetupUndoSnapshotIfNeeded(activeProjectId);
    for (const target of cards) {
      if (!idSet.has(target.id)) continue;
      if (target.kind === 'image' || target.kind === 'video') {
        if (target.src?.startsWith('blob:')) {
          URL.revokeObjectURL(target.src);
        }
        if (target.assetId) {
          const cached = assetUrlRef.current.get(target.assetId);
          if (cached) {
            URL.revokeObjectURL(cached);
            assetUrlRef.current.delete(target.assetId);
          }
        }
      }
      if (target.kind === 'video' && target.posterAssetId) {
        if (target.posterSrc?.startsWith('blob:')) {
          URL.revokeObjectURL(target.posterSrc);
        }
        const cachedPoster = assetUrlRef.current.get(target.posterAssetId);
        if (cachedPoster) {
          URL.revokeObjectURL(cachedPoster);
          assetUrlRef.current.delete(target.posterAssetId);
        }
      }
    }
    const filteredCards = cards.filter((card) => !idSet.has(card.id));
    let nextStacks = stacksRef.current;
    if (sortConfig.type !== 'open' && workflowRef.current.templateId === sortConfig.type && activeStageIdRef.current) {
      const nextCards = reflowCardsForStage(filteredCards, workflowRef.current, activeStageIdRef.current);
      commitBoardState(nextCards, nextStacks);
    } else {
      const normalized = dissolveSmallStacks(filteredCards, stacksRef.current);
      commitBoardState(normalized.cards, normalized.stacks);
      nextStacks = normalized.stacks;
    }
    setSelectedCardIds((prev) => prev.filter((id) => !idSet.has(id)));
    setPreviewCard(prev => prev && idSet.has(prev.id) ? null : prev);
    if (selectedStackIdRef.current && !nextStacks.some((stack) => stack.id === selectedStackIdRef.current)) {
      setSelectedStackId(null);
    }
    setIsDetailsDrawerOpen(false);
    scheduleAssetGc('delete cards');
  }, [
    activeProjectId,
    cards,
    commitBoardState,
    mode,
    pushSetupUndoSnapshotIfNeeded,
    reflowCardsForStage,
    scheduleAssetGc,
    sortConfig.type,
  ]);

  const deleteCard = React.useCallback((id: string) => {
    deleteCards([id]);
  }, [deleteCards]);

  const handleDeleteSelectedCard = React.useCallback(() => {
    if (!selectedCard) return;
    const ok = window.confirm(`Delete "${selectedCard.meta.name || 'this card'}"?`);
    if (!ok) return;
    deleteCard(selectedCard.id);
  }, [deleteCard, selectedCard]);

  const handleDeleteSelectedCards = React.useCallback(() => {
    if (selectedCardCount <= 1) return;
    const ok = window.confirm(`Delete ${selectedCardCount} selected cards?`);
    if (!ok) return;
    deleteCards(selectedCardIds);
  }, [deleteCards, selectedCardCount, selectedCardIds]);

  const createProjectWithCards = React.useCallback(
    async (name: string, nextCards: CardData[], nextSortConfig: SortConfig = DEFAULT_SORT_CONFIG) => {
      const projectId = nanoid();
      const now = Date.now();
      const project: PersistedProjectV1 = {
        version: 1,
        id: projectId,
        name,
        createdAt: now,
        updatedAt: now,
      };
      console.info('[projects] create start', {
        projectId,
        name,
        cards: nextCards.length,
        sortType: nextSortConfig.type,
      });
      await persistPutProject(project);
      await persistPutBoard({
        version: 2,
        id: projectId,
        updatedAt: now,
        sortConfig: nextSortConfig,
        cardW: DEFAULT_CARD_W,
        cardH: fixedCardHeightFromWidth(DEFAULT_CARD_W),
        cardLayoutMode: DEFAULT_CARD_LAYOUT_MODE,
        stacks: [],
        workflow: createWorkflowForTemplate('open', 1200, 800, nextCards.length),
        activeStageId: undefined,
        cards: toPersistedCards(nextCards),
      });
      await persistSetActiveProjectId(projectId);
      setSetupUndoPastForProject(projectId, [], true);
      activateProject(projectId);
      setProjects((prev) => [...prev, project].sort((a, b) => b.updatedAt - a.updatedAt));

      try {
        await refreshProjects();
      } catch (err) {
        console.error('[projects] create refresh failed; using optimistic local state', { projectId, err });
      }

      console.info('[projects] create success', { projectId, name });
      return projectId;
    },
    [activateProject, refreshProjects, setSetupUndoPastForProject]
  );

  const switchProject = React.useCallback(
    async (projectId: string) => {
      if (!projectId || projectId === activeProjectId || isProjectBusy) return;
      setIsProjectBusy(true);
      setProjectStatus('Saving current project...');
      try {
        const flushed = await flushCurrentBoardSnapshot('board save before project switch', activeProjectId);
        if (!flushed) {
          throw new Error('Could not save the latest board changes');
        }
        setIsRecording(false);
        recordingRef.current.activeSeg = null;
        stopSampler();
        stopReplayImmediate();
        await persistSetActiveProjectId(projectId);
        setSelectedCardIds([]);
        setSelectedStackId(null);
        setIsDetailsDrawerOpen(false);
        activateProject(projectId);
        setProjectStatus('');
      } catch (err) {
        setProjectStatus(`Project switch failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
      } finally {
        setIsProjectBusy(false);
      }
    },
    [activateProject, activeProjectId, flushCurrentBoardSnapshot, isProjectBusy, stopReplayImmediate, stopSampler]
  );

  const handleCreateProject = React.useCallback(() => {
    if (isProjectBusy) {
      console.info('[projects] create ignored: project flow busy');
      setProjectStatus('Project action in progress. Please wait.');
      return;
    }
    setIsProjectBusy(true);
    setProjectStatus('Creating new project...');
    void (async () => {
      try {
        const flushed = await flushCurrentBoardSnapshot('board save before new project', activeProjectId);
        if (!flushed) {
          throw new Error('Could not save the latest board changes');
        }
        const projectName = `Project ${projects.length + 1}`;
        await createProjectWithCards(projectName, [], DEFAULT_SORT_CONFIG);
        setIsFirstVisit(false);
        setMode('setup');
        setProjectStatus(`Created "${projectName}".`);
      } catch (err) {
        console.error('[projects] create failed', err);
        setProjectStatus(`Create failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
      } finally {
        setIsProjectBusy(false);
      }
    })();
  }, [activeProjectId, createProjectWithCards, flushCurrentBoardSnapshot, isProjectBusy, projects.length]);

  const handleRenameProject = React.useCallback(() => {
    if (!activeProject || isProjectBusy) return;
    const next = window.prompt('Rename project', activeProject.name);
    if (next == null) return;
    const trimmed = next.trim();
    if (!trimmed) {
      setProjectStatus('Project name cannot be empty.');
      return;
    }

    setIsProjectBusy(true);
    void (async () => {
      try {
        await persistPutProject({
          ...activeProject,
          name: trimmed,
          ...(activeProject.study ? { study: { ...activeProject.study, title: trimmed } } : {}),
          updatedAt: Date.now(),
        });
        await refreshProjects();
        setProjectStatus('Project renamed.');
      } catch (err) {
        setProjectStatus(`Rename failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
      } finally {
        setIsProjectBusy(false);
      }
    })();
  }, [activeProject, isProjectBusy, refreshProjects]);

  const handleDeleteProject = React.useCallback(() => {
    if (!activeProject || !activeProjectId || isProjectBusy) return;
    const ok = window.confirm(`Permanently delete “${activeProject.name}” and its replay sessions? This cannot be undone.`);
    if (!ok) return;

    setIsProjectBusy(true);
    void (async () => {
      try {
        const deleted = await persistDeleteProject(activeProjectId);
        setupUndoPastByProjectRef.current.delete(activeProjectId);
        const listed = await persistListProjects();
        let nextActive = deleted.activeProjectId;

        if (listed.length === 0) {
          nextActive = null;
          setCards([]);
          setStacks([]);
          setSessions([]);
          setRecordingSession(null);
          setWorkflow(createWorkflowForTemplate('open', 1200, 800, 0));
          setActiveStageId(null);
          setSortConfig({ ...DEFAULT_SORT_CONFIG });
          setIsFirstVisit(true);
        } else if (!nextActive || !listed.some((p) => p.id === nextActive)) {
          nextActive = listed[0].id;
          await persistSetActiveProjectId(nextActive);
        }

        setProjects(listed);
        activateProject(nextActive);
        setMode('setup');
        setProjectStatus('Project deleted.');
      } catch (err) {
        setProjectStatus(`Delete failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
      } finally {
        setIsProjectBusy(false);
      }
    })();
  }, [activateProject, activeProject, activeProjectId, isProjectBusy]);

  const handleExportProject = React.useCallback(() => {
    if (!activeProject || !activeProjectId || isProjectBusy) return;
    setIsProjectBusy(true);
    setProjectStatus('Exporting project...');
    void (async () => {
      try {
        const boardFlushed = await flushCurrentBoardSnapshot('board save before export', activeProjectId);
        if (!boardFlushed) {
          throw new Error('Could not save the latest board changes before export');
        }
        const sessionFlushed = await flushCurrentRecordingSession('session save before export');
        if (!sessionFlushed) {
          throw new Error('Could not save the latest recording before export');
        }
        const blob = await persistExportProjectZip(activeProjectId);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${sanitizeFileName(activeProject.name)}.sortboard.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        setProjectStatus('Project exported.');
      } catch (err) {
        setProjectStatus(`Export failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
      } finally {
        setIsProjectBusy(false);
      }
    })();
  }, [activeProject, activeProjectId, flushCurrentBoardSnapshot, flushCurrentRecordingSession, isProjectBusy]);

  const projectImportInputRef = React.useRef<HTMLInputElement>(null);
  const handleImportProject = React.useCallback(() => {
    if (isProjectBusy) return;
    projectImportInputRef.current?.click();
  }, [isProjectBusy]);

  const importProjectArchive = React.useCallback(
    async (file: Blob) => {
      if (isProjectBusy) throw new Error('Another project action is in progress. Please try again.');
      setIsProjectBusy(true);
      setProjectStatus('Importing project...');
      try {
        const flushed = await flushCurrentBoardSnapshot('board save before project import', activeProjectId);
        if (!flushed) throw new Error('Could not save the latest board changes');
        const { projectId } = await persistImportProjectZip(file);
        await refreshProjects();
        await persistSetActiveProjectId(projectId);
        activateProject(projectId);
        setMode('setup');
        setProjectStatus('Project imported.');
        setIsFirstVisit(false);
        setNeedsStudyImport(false);
      } catch (err) {
        setProjectStatus(`Import failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
        throw err;
      } finally {
        setIsProjectBusy(false);
      }
    },
    [activateProject, activeProjectId, flushCurrentBoardSnapshot, isProjectBusy, refreshProjects]
  );

  const handleImportProjectFile = React.useCallback((file: File) => {
    void importProjectArchive(file).catch(() => { /* The project status contains the error. */ });
  }, [importProjectArchive]);

  const studyActionRef = React.useRef(false);
  const startStudyRound = async (roundIndex: number) => {
    if (!guidedStudy || !boardId || materialIssue || studyActionRef.current || isProjectBusy) return;
    studyActionRef.current = true;
    setIsProjectBusy(true);
    try {
      if (startInFullscreen) await fullscreen.enter(appFullscreenRef.current);
      if (!(await flushCurrentBoardSnapshot('save before study round', boardId))) {
        setProjectStatus('Could not save the latest changes. Please try starting the round again.');
        return;
      }
      const saved = studyRounds[roundIndex];
      let nextCards: CardData[];
      let nextWorkflow: SortWorkflowData;
      let stageId: string;
      let session: RecordingSession;
      let offset = 0;
      if (saved && !saved.studyRound?.completedAt) {
        const hydrated = await hydrateCardsFromPersisted(saved.cardsAtStart);
        session = { ...saved, cardsAtStart: hydrated };
        const index = buildReplayIndex(session);
        offset = Math.max(1, index.durationMs + 1);
        session.events = [...(session.events || []), { type: 'resume', tMs: offset, at: new Date().toISOString() }];
        nextCards = replayCardsAt(session, index, offset);
        nextWorkflow = session.workflowAtStart;
        stageId = replayStageIdAt(session, index, offset)!;
      } else {
        const viewport = currentBrowserViewport();
        const prepared = prepareStudyRound(guidedStudy, cardsRef.current, viewport.width, viewport.height);
        stageId = prepared.activeStageId;
        nextWorkflow = prepared.workflow;
        nextCards = reflowCardsForStage(prepared.cards, nextWorkflow, stageId, 'sort', viewport, 4);
        session = createFreshSortingSession(nextCards, nextWorkflow, stageId, []);
        session.surfaceLayoutVersion = 4;
        session.studyRound = { ...guidedStudy.rounds[roundIndex], design: normalizeStudy(guidedStudy) };
        const snapshot = buildImmediateBoardSnapshot();
        if (!snapshot) throw new Error('The study has not finished loading.');
        await persistStudyRoundStart({ ...snapshot, cards: toPersistedCards(nextCards), stacks: [],
          workflow: toPersistedWorkflow(nextWorkflow), activeStageId: stageId,
          activeSessionId: sessionKey(session), updatedAt: Date.now() }, sanitizeRecording(session));
      }
      stopReplayImmediate();
      stopSampler();
      sessionSetupSnapshotRef.current = { projectId: boardId, cards: session.cardsAtStart.map(c => ({ ...c })), stacks: [],
        workflow: nextWorkflow, activeStageId: stageId };
      commitBoardState(nextCards, []);
      setWorkflow(nextWorkflow);
      setActiveStageId(stageId);
      setRecordingSession(session);
      setSessions(previous => [{ id: sessionKey(session), updatedAt: Date.now(), recording: sanitizeRecording(session) },
        ...previous.filter(s => s.id !== sessionKey(session))]);
      recordingRef.current.startPerf = performance.now() - offset;
      recordingRef.current.lastSampleMs = -1;
      recordingRef.current.activeSeg = null;
      const camera = cameraAt(session.cameraTrack, offset, defaultCameraView(session.boardW, session.boardH));
      lastSortCameraRef.current = camera;
      setSortViewScale(camera.scale);
      isRecordingRef.current = true;
      setIsRecording(true);
      setSelectedCardIds([]);
      setSelectedWidgetId(null);
      setProjectStatus('Saved in this browser.');
      setShowStudyWorkspace(false);
      setMode('sort');
    } catch (error) {
      setProjectStatus(`Could not start the round: ${error instanceof Error ? error.message : 'Please try again.'}`);
    } finally { studyActionRef.current = false; setIsProjectBusy(false); }
  };
  const pauseStudyRound = async () => {
    if (isProjectBusy || pauseInFlightRef.current || finishInFlightRef.current) return;
    pauseInFlightRef.current = true;
    setIsProjectBusy(true);
    try {
      if (!boardId || !recordingSession) return;
      const paused: RecordingSession = { ...recordingSession, events: [...(recordingSession.events || []),
        { type: 'pause', tMs: nowRecMs(), at: new Date().toISOString() }] };
      cancelPendingCameraSave();
      const checkpoint = sanitizeRecording(paused);
      journalRecording(boardId, checkpoint);
      if (!(await persistSessionSnapshot({ version: 1, id: sessionKey(paused), boardId, updatedAt: Date.now(),
        recording: checkpoint }, 'pause study round', true))) {
        journalRecording(boardId, sanitizeRecording(recordingSession));
        setProjectStatus('Could not save your progress. Keep this tab open and try Pause again.');
        return;
      }
      setRecordingSession(paused);
      isRecordingRef.current = false;
      setIsRecording(false);
      stopSampler();
      if (sessionSetupSnapshotRef.current && sessionSetupSnapshotRef.current.projectId === activeProjectIdRef.current) {
        const setup = sessionSetupSnapshotRef.current;
        commitBoardState(setup.cards.map(c => ({ ...c })), []);
        setWorkflow(setup.workflow);
        setActiveStageId(setup.activeStageId);
      }
      await fullscreen.exit(appFullscreenRef.current);
      setMode('setup');
      setProjectStatus('Your progress is saved. Resume whenever you are ready.');
    } finally { pauseInFlightRef.current = false; setIsProjectBusy(false); }
  };
  const openStudyReplay = async (recording: RecordingSession) => {
    if (isProjectBusy) return;
    setIsProjectBusy(true);
    // Study replay starts from an already restored board. There is no live
    // sorting pose to undo when returning to the study.
    sessionSetupSnapshotRef.current = null;
    try { await selectSession(sessionKey(recording)); setMode('end'); }
    catch { setProjectStatus('Could not open the replay. Please try again.'); }
    finally { setIsProjectBusy(false); }
  };
  const saveStudyDesign = async (definition: StudyDefinition) => {
    if (!activeProject || !boardId || isProjectBusy) throw new Error('Wait for the project to finish loading.');
    if (JSON.stringify(definition) === JSON.stringify(activeProject.study)) return;
    setIsProjectBusy(true);
    try {
      if (!(await flushCurrentBoardSnapshot('save before design change', boardId))) throw new Error('Could not save the current board. Please try again.');
      const snapshot = buildImmediateBoardSnapshot();
      if (!snapshot) throw new Error('The project has not finished loading.');
      // A changed design starts a fresh set of rounds; earlier recordings remain available.
      const study = { ...definition, rounds: definition.rounds.map(r => ({ ...r, id: nanoid() })) };
      const project = { ...activeProject, study, updatedAt: Date.now() };
      const viewport = currentBrowserViewport();
      const prepared = prepareStudyRound(study, cardsRef.current, viewport.width, viewport.height);
      const nextCards = reflowCardsForStage(prepared.cards, prepared.workflow, prepared.activeStageId, 'setup', boardViewport, 4);
      await persistStudyDesign(project, { ...snapshot, updatedAt: Date.now(), activeSessionId: undefined,
        cards: toPersistedCards(nextCards), stacks: [], workflow: prepared.workflow, activeStageId: prepared.activeStageId });
      setProjects(items => items.map(p => p.id === project.id ? project : p));
      commitBoardState(nextCards, []);
      setWorkflow(prepared.workflow);
      setActiveStageId(prepared.activeStageId);
      setRecordingSession(null);
      sessionSetupSnapshotRef.current = null;
      setSetupUndoPastForProject(boardId, [], true);
      setSelectedCardIds([]); setSelectedWidgetId(null); setIsDetailsDrawerOpen(false);
      setShowStudyWorkspace(true);
      setProjectStatus('Q-Sort design saved.');
    } finally { setIsProjectBusy(false); }
  };
  const newStudyParticipant = async (editableCopy: boolean, proof?: Omit<Handoff, 'projectId'>) => {
    if (!activeProject?.study || !boardId || isProjectBusy) return;
    setIsProjectBusy(true);
    try {
      if (!(await flushCurrentBoardSnapshot('save before new participant', boardId))) throw new Error('Could not save this project.');
      const snapshot = buildImmediateBoardSnapshot();
      if (!snapshot) throw new Error('The study has not finished loading.');
      const id = nanoid();
      const now = Date.now();
      const project = { ...activeProject, id, name: editableCopy ? activeProject.name + ' (copy)' : `${activeProject.study.title} / ${new Date(now).toLocaleString('en-GB')}`,
        createdAt: now, updatedAt: now };
      const prepared = prepareStudyRound(project.study!, cardsRef.current, 1200, 800);
      const lock = proof ? { ...proof, projectId: id } : undefined;
      await persistCreateStudyParticipant(project, { ...snapshot, id, updatedAt: now, activeSessionId: undefined,
        cards: toPersistedCards(prepared.cards), stacks: [], workflow: prepared.workflow, activeStageId: prepared.activeStageId }, lock);
      if (lock) setHandoff(lock);
      setProjects(previous => [project, ...previous]);
      if (editableCopy) editableCopyRef.current = id;
      activateProject(id);
      setProjectStatus(editableCopy ? 'Editable copy created without recordings.' : 'Ready for a new participant.');
      setMode('setup');
    } catch (error) {
      if (proof) throw error;
      setProjectStatus(`Could not prepare a new participant: ${String(error)}`);
    }
    finally { setIsProjectBusy(false); }
  };
  const confirmAccess = async (proof: Omit<Handoff, 'projectId'>) => {
    if (!activeProjectId || !accessAction || isProjectBusy) return;
    if (accessAction === 'new') {
      await newStudyParticipant(false, proof);
    } else if (accessAction === 'current') {
      if (materialLocked) throw new Error('Start a new participant to keep previous results separate.');
      if (!(await flushCurrentBoardSnapshot('save before handover', activeProjectId))) throw new Error('Could not save this project.');
      const lock = { ...proof, projectId: activeProjectId };
      await persistHandoff(lock);
      setHandoff(lock);
      setShowStudyWorkspace(false);
    } else if (accessAction === 'end') {
      await persistHandoff(null);
      setHandoff(null);
    }
    setReview(accessAction === 'review');
    setProjectStatus('');
    setAccessAction(null);
  };
  const studyLinkHandled = React.useRef(false);
  React.useEffect(() => {
    const slug = new URLSearchParams(window.location.search).get('study');
    if (handoff) { studyLinkHandled.current = true; return; }
    if (!projectBootstrapped || isProjectBusy || studyLinkHandled.current || !slug || !/^[a-z0-9-]+$/.test(slug)) return;
    studyLinkHandled.current = true;
    const existing = projects.find(p => p.id === activeProjectId && p.study?.id === slug) || projects.find(p => p.study?.id === slug);
    if (existing) {
      void persistSetActiveProjectId(existing.id);
      activateProject(existing.id);
      setIsFirstVisit(false);
      setIsStudyLoading(false);
    } else {
      setNeedsStudyImport(true);
      setIsFirstVisit(false);
      setIsStudyLoading(false);
    }
  }, [projectBootstrapped, activeProjectId, isProjectBusy, projects, activateProject, handoff]);


  // Start IndexedDB writes as part of the commit. A page navigation cannot
  // reliably wait for asynchronous work first started from pagehide.
  React.useLayoutEffect(() => {
    if (!boardId || !isProjectHydrated) return;
    if (mode !== 'setup') return;
    const immediateSave = immediateCardSaveRef.current;
    if (immediateSave?.cards === cards) {
      immediateCardSaveRef.current = null;
      void immediateSave.promise.then((saved) => {
        if (!saved) void persistCurrentBoardSnapshot('board autosave retry');
      });
      return;
    }
    void persistCurrentBoardSnapshot('board autosave');
  }, [
    boardId,
    cards,
    isProjectHydrated,
    mode,
    persistCurrentBoardSnapshot,
    sortConfig.type,
  ]);

  // Keep completed actions eager. Camera-only changes use a small recovery
  // journal and bounded checkpoints instead of rewriting the session per frame.
  React.useLayoutEffect(() => {
    const previous = previousAutosaveRecordingRef.current;
    previousAutosaveRecordingRef.current = recordingSession;
    if (!boardId || !isProjectHydrated || mode !== 'sort' || !isRecording || !recordingSession) {
      cancelPendingCameraSave();
      return;
    }
    const sessionId = sessionKey(recordingSession);
    if (discardedSessionIdsRef.current.has(sessionId)) return;
    const cameraOnly = previous && previous.cameraTrack !== recordingSession.cameraTrack &&
      (Object.keys(recordingSession) as Array<keyof RecordingSession>).every(key =>
        key === 'cameraTrack' || previous[key] === recordingSession[key]);
    if (cameraOnly && journalCameraTrack(boardId, recordingSession, previous.cameraTrack?.length || 0)) {
      pendingCameraSaveRef.current = () => persistCurrentRecordingSession('camera checkpoint');
      if (cameraSaveIdleRef.current !== null) window.clearTimeout(cameraSaveIdleRef.current);
      cameraSaveIdleRef.current = window.setTimeout(flushPendingCameraSave, 150);
      if (cameraSaveDeadlineRef.current === null) {
        cameraSaveDeadlineRef.current = window.setTimeout(flushPendingCameraSave, 1000);
      }
      return;
    }
    cancelPendingCameraSave();
    // Journal completed actions before yielding. Camera-only frames already
    // have a separate, incremental checkpoint above.
    journalRecording(boardId, sanitizeRecording(recordingSession));
    void persistCurrentRecordingSession('session autosave');
  }, [boardId, cancelPendingCameraSave, flushPendingCameraSave, isProjectHydrated, isRecording, mode, persistCurrentRecordingSession, recordingSession]);

  React.useLayoutEffect(() => {
    const flushForPageLifecycle = (reason: string) => {
      void persistCurrentBoardSnapshotImmediately(`board save on ${reason}`);
      void persistCurrentRecordingSessionImmediately(`session save on ${reason}`);
    };
    const onPageHide = () => flushForPageLifecycle('pagehide');
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushForPageLifecycle('visibility change');
      }
    };

    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [persistCurrentBoardSnapshotImmediately, persistCurrentRecordingSessionImmediately]);

  const clampToBoardWithDims = React.useCallback(
    (x: number, y: number, w: number, h: number) => {
      const recordedOpenWorld =
        modeRef.current === 'sort' &&
        sortConfig.type === 'open' &&
        recordingSession
          ? { width: recordingSession.boardW, height: recordingSession.boardH }
          : null;
      const viewport = {
        width: recordedOpenWorld?.width || boardSize.width || 1200,
        height: recordedOpenWorld?.height || boardSize.height || 800,
      };
      if (sortConfig.type === 'open') {
        const gutter = boardPanGutter(viewport.width, viewport.height);
        const placed = clampToBoardPure(x + gutter.x, y + gutter.y, {
          boardW: viewport.width + gutter.x * 2,
          boardH: viewport.height + gutter.y * 2,
          cardW: w,
          cardH: h,
        });
        return { x: placed.x - gutter.x, y: placed.y - gutter.y };
      }
      const scene =
        workflowRef.current.templateId === sortConfig.type && activeStageIdRef.current
          ? buildStageSurfaceScene(
              workflowRef.current,
              activeStageIdRef.current,
              cardsRef.current,
              selectedWidgetId,
              modeRef.current,
              modeRef.current === 'sort' && recordingSession ? { width: recordingSession.boardW, height: recordingSession.boardH } : viewport,
              null, currentSurfaceLayoutVersion
            )
          : null;
      return clampToBoardPure(x, y, {
        boardW: scene?.canvasW ?? viewport.width,
        boardH: scene?.canvasH ?? viewport.height,
        cardW: w,
        cardH: h,
      });
    },
    [boardSize.height, boardSize.width, recordingSession, selectedWidgetId, sortConfig.type, currentSurfaceLayoutVersion]
  );

  const resolveCardPlacement = React.useCallback(
    (
      card: CardData,
      x: number,
      y: number,
      options?: {
        baseWidth?: number;
        layoutMode?: CardLayoutMode;
        snap?: boolean;
      }
    ) => {
      const baseWidth = options?.baseWidth ?? cardWidth;
      const layoutMode = options?.layoutMode ?? cardLayoutMode;
      const raw = getCardDimensions(card, layoutMode, baseWidth);
      const stageId = activeStageIdRef.current;
      const scene = sortConfig.type !== 'open' && stageId ? buildStageSurfaceScene(workflowRef.current, stageId, cardsRef.current, null, modeRef.current, surfaceViewport, null, currentSurfaceLayoutVersion) : null;
      const dims = getSurfaceCardDimensions(card, scene, () => ({ x: card.x, y: card.y, ...raw }));
      const clamped = clampToBoardWithDims(x, y, dims.w, dims.h);
      return { x: clamped.x, y: scene?.cardFrame && modeRef.current === 'sort' ? Math.max(76, clamped.y) : clamped.y, w: dims.w, h: dims.h };
    },
    [cardLayoutMode, cardWidth, clampToBoardWithDims, sortConfig.type, surfaceViewport, currentSurfaceLayoutVersion]
  );

  const getBoardFitScaleMax = React.useCallback(
    (card: CardData, baseWidth = cardWidth, layoutMode = cardLayoutMode) => {
      if (boardSize.width <= 0 || boardSize.height <= 0) {
        return CARD_SIZE_SCALE_MAX;
      }
      const dimsAtScaleOne = getCardDimensions(
        {
          ...card,
          sizeScale: 1,
        },
        layoutMode,
        baseWidth
      );
      const maxByWidth = boardSize.width / Math.max(1, dimsAtScaleOne.w);
      const maxByHeight = boardSize.height / Math.max(1, dimsAtScaleOne.h);
      const fitMax = Math.min(CARD_SIZE_SCALE_MAX, maxByWidth, maxByHeight);
      return Math.max(CARD_SIZE_SCALE_MIN, fitMax);
    },
    [boardSize.height, boardSize.width, cardLayoutMode, cardWidth]
  );

  const hasWidgetWorkflow = sortConfig.type !== 'open' && workflow.templateId === sortConfig.type;

  const buildSurfaceScene = React.useCallback(
    (
      stageId: string,
      nextCards = cardsRef.current,
      nextWorkflow = workflowRef.current,
      nextMode = modeRef.current,
      selectedWidgetIdArg: string | null = selectedWidgetId,
      activeDrop?: WidgetDropIndicator | null
    ) =>
      buildStageSurfaceScene(
        nextWorkflow,
        stageId,
        nextCards,
        selectedWidgetIdArg,
        nextMode,
        surfaceViewport,
        activeDrop,
        currentSurfaceLayoutVersion
      ),
    [surfaceViewport, selectedWidgetId, currentSurfaceLayoutVersion]
  );

  const reflowActiveWidgetStageCards = React.useCallback(
    (nextCards: CardData[], nextWorkflow = workflowRef.current, stageId = activeStageIdRef.current) => {
      if (!hasWidgetWorkflow || !stageId) return nextCards;
      return reflowCardsForStage(nextCards, nextWorkflow, stageId);
    },
    [hasWidgetWorkflow, reflowCardsForStage]
  );

  React.useEffect(() => {
    if (!isProjectHydrated) return;
    if (mode !== 'setup') return;
    if (!hasWidgetWorkflow || !activeStageIdRef.current) return;
    if (boardViewport.width <= 0 || boardViewport.height <= 0) return;

    const reflowed = reflowCardsForStage(cardsRef.current, workflowRef.current, activeStageIdRef.current, modeRef.current);
    if (reflowed === cardsRef.current) return;
    commitBoardState(reflowed, stacksRef.current);
  }, [activeStageId, boardViewport.height, boardViewport.width, hasWidgetWorkflow, isProjectHydrated, mode, reflowCardsForStage, workflow]);

  function createStackRecord(name?: string): StackData {
    const trimmed = name?.trim();
    return {
      id: nanoid(),
      name: trimmed || createStackName(stacksRef.current),
      createdAt: Date.now(),
    };
  }

  function collectStaticMoveMembers(previousCards: CardData[], nextCards: CardData[]) {
    const previousById = new Map(previousCards.map((card) => [card.id, card]));
    return nextCards
      .map((card) => {
        const previous = previousById.get(card.id);
        if (!previous) return null;
        if (previous.x === card.x && previous.y === card.y) return null;
        return {
          cardId: card.id,
          from: { x: previous.x, y: previous.y },
          final: { x: card.x, y: card.y },
        };
      })
      .filter((member): member is NonNullable<typeof member> => !!member);
  }

  const compactAllStacks = React.useCallback(
    (sourceCards: CardData[], sourceStacks: StackData[], snap = sortConfig.type === 'closed') => {
      let nextCards = sourceCards;
      for (const stack of sourceStacks) {
        const topCard = getTopCardForStack(nextCards, stack.id);
        const count = getStackCount(nextCards, stack.id);
        if (!topCard || count < 2) continue;
        nextCards = compactStackLayout(nextCards, stack.id, resolveCardPlacement, {
          anchor: { x: topCard.x, y: topCard.y },
          snap,
          orderedIds: getStackCards(nextCards, stack.id).map((card) => card.id),
          zBase: zTop.current,
        });
      }
      return nextCards;
    },
    [resolveCardPlacement, sortConfig.type]
  );

  const startCardResize = React.useCallback(
    (cardId: string, pointer: { pointerId: number; clientX: number; clientY: number; edge: ResizeEdge }) => {
      if (modeRef.current !== 'setup') return;
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;

      const selectedIds = selectedCardIdsRef.current;
      const selectedSet = new Set(selectedIds);
      const shouldResizeSelection = selectedIds.length > 1 && selectedSet.has(cardId);
      const resizeIds = shouldResizeSelection ? selectedIds : [cardId];
      const resizeIdSet = new Set(resizeIds);
      const startById = new Map<string, SetupResizeCardStart>();

      for (const card of cards) {
        if (!resizeIdSet.has(card.id)) continue;
        const startScale = normalizeCardSizeScale(card.sizeScale);
        const dims = getCardDimensions(
          {
            ...card,
            sizeScale: startScale,
          },
          cardLayoutMode,
          cardWidth
        );
        const fitMax = getBoardFitScaleMax(card, cardWidth, cardLayoutMode);
        startById.set(card.id, {
          startScale,
          centerX: card.x + dims.w / 2,
          centerY: card.y + dims.h / 2,
          minRatio: CARD_SIZE_SCALE_MIN / startScale,
          maxRatio: Math.min(CARD_SIZE_SCALE_MAX, fitMax) / startScale,
        });
      }

      const leaderStart = startById.get(cardId);
      if (!leaderStart) return;
      if (startById.size === 0) return;

      let ratioMin = 0;
      let ratioMax = Number.POSITIVE_INFINITY;
      for (const start of startById.values()) {
        ratioMin = Math.max(ratioMin, start.minRatio);
        ratioMax = Math.min(ratioMax, start.maxRatio);
      }
      if (!Number.isFinite(ratioMin) || !Number.isFinite(ratioMax) || ratioMin > ratioMax) return;

      cancelCardResize();
      setupGroupDragRef.current = null;
      setIsResizingCard(true);
      const previousBodyCursor =
        typeof document !== 'undefined' && document.body ? document.body.style.cursor : '';
      if (typeof document !== 'undefined' && document.body) {
        document.body.style.cursor = cursorForResizeEdge(pointer.edge);
      }

      let undoPushed = false;

      const finalizeResize = () => {
        if (!hasWidgetWorkflow) return;
        setCards((prev) => {
          const snapped = prev.map((card) => {
            if (!startById.has(card.id)) return card;
            const placed = resolveCardPlacement(card, card.x, card.y, { snap: true });
            if (card.x === placed.x && card.y === placed.y) return card;
            return { ...card, x: placed.x, y: placed.y };
          });
          return reflowActiveWidgetStageCards(snapped);
        });
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerStop);
        window.removeEventListener('pointercancel', handlePointerStop);
        if (typeof document !== 'undefined' && document.body) {
          document.body.style.cursor = previousBodyCursor;
        }
        if (cardResizeCleanupRef.current === cleanup) {
          cardResizeCleanupRef.current = null;
        }
        setIsResizingCard(false);
      };

      const handlePointerStop = (event: PointerEvent) => {
        if (event.pointerId !== pointer.pointerId) return;
        if (modeRef.current === 'setup' && activeProjectIdRef.current === projectId) {
          finalizeResize();
        }
        cleanup();
      };

      const handlePointerMove = (event: PointerEvent) => {
        if (event.pointerId !== pointer.pointerId) return;
        if (modeRef.current !== 'setup' || activeProjectIdRef.current !== projectId) {
          cleanup();
          return;
        }

        const dx = event.clientX - pointer.clientX;
        const dy = event.clientY - pointer.clientY;
        const edgeDelta = resizeDeltaForEdge(pointer.edge, dx, dy);
        const rawLeaderScale = leaderStart.startScale + edgeDelta / Math.max(1, cardWidth);
        const rawRatio = rawLeaderScale / Math.max(0.001, leaderStart.startScale);
        const nextRatio = clamp(rawRatio, ratioMin, ratioMax);

        setCards((prev) => {
          let changed = false;
          const next = prev.map((card) => {
            const start = startById.get(card.id);
            if (!start) return card;
            const scaled = Math.round(start.startScale * nextRatio * 1000) / 1000;
            const nextScale = normalizeCardSizeScale(scaled);
            const resized = { ...card, sizeScale: nextScale };
            const dims = getCardDimensions(resized, cardLayoutMode, cardWidth);
            const rawX = start.centerX - dims.w / 2;
            const rawY = start.centerY - dims.h / 2;
            const clamped = resolveCardPlacement(resized, rawX, rawY, { snap: false });
            if (
              Math.abs(normalizeCardSizeScale(card.sizeScale) - nextScale) < 0.001 &&
              card.x === clamped.x &&
              card.y === clamped.y
            ) {
              return card;
            }
            changed = true;
            return {
              ...resized,
              x: clamped.x,
              y: clamped.y,
            };
          });
          if (!changed) return prev;
          if (!undoPushed) {
            pushSetupUndoSnapshotIfNeeded(projectId);
            undoPushed = true;
          }
          return next;
        });
      };

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerStop);
      window.addEventListener('pointercancel', handlePointerStop);
      cardResizeCleanupRef.current = cleanup;
    },
    [
      cancelCardResize,
      cardLayoutMode,
      cardWidth,
      cards,
      getBoardFitScaleMax,
      hasWidgetWorkflow,
      pushSetupUndoSnapshotIfNeeded,
      reflowActiveWidgetStageCards,
    ]
  );

  const setLayoutMode = React.useCallback(
    (nextMode: CardLayoutMode) => {
      if (nextMode === cardLayoutMode) return;
      if (mode === 'setup' && activeProjectId) {
        pushSetupUndoSnapshotIfNeeded(activeProjectId);
      }
      setCardLayoutMode(nextMode);
      setCards((prev) => {
        const resized = prev.map((card) => {
          const next = resolveCardPlacement(card, card.x, card.y, {
            layoutMode: nextMode,
          });
          return { ...card, x: next.x, y: next.y };
        });
        return hasWidgetWorkflow
          ? reflowActiveWidgetStageCards(resized)
          : compactAllStacks(resized, stacksRef.current, sortConfig.type === 'closed');
      });
    },
    [
      activeProjectId,
      cardLayoutMode,
      compactAllStacks,
      hasWidgetWorkflow,
      mode,
      pushSetupUndoSnapshotIfNeeded,
      reflowActiveWidgetStageCards,
      resolveCardPlacement,
      sortConfig.type,
    ]
  );

  const handleCardWidthChange = React.useCallback(
    (nextWidthRaw: number) => {
      if (mode !== 'setup' || !activeProjectId) return;
      const nextWidth = clampCardWidth(nextWidthRaw);
      if (nextWidth === cardWidth) return;
      setCardWidth(nextWidth);
      setCards((prev) => {
        const resized = prev.map((card) => {
          const next = resolveCardPlacement(card, card.x, card.y, {
            baseWidth: nextWidth,
          });
          return { ...card, x: next.x, y: next.y };
        });
        return hasWidgetWorkflow
          ? reflowActiveWidgetStageCards(resized)
          : compactAllStacks(resized, stacksRef.current, sortConfig.type === 'closed');
      });
    },
    [activeProjectId, cardWidth, compactAllStacks, hasWidgetWorkflow, mode, reflowActiveWidgetStageCards, resolveCardPlacement, sortConfig.type]
  );

  const reconcileStacksAfterDrop = React.useCallback(
    (sourceCards: CardData[], sourceStacks: StackData[], movedIds: string[], placedCards: CardData[]) => {
      if (!stacksEnabled) {
        return { cards: placedCards, stacks: sourceStacks };
      }
      if (movedIds.length === 0) {
        return { cards: placedCards, stacks: sourceStacks };
      }

      let workingCards = placedCards;
      let workingStacks = sourceStacks;
      const draggedCards = sourceCards.filter((card) => movedIds.includes(card.id));
      const cameFromStack = draggedCards.some((card) => !!card.stackId);
      if (cameFromStack) {
        const removed = removeCardsFromStack(workingCards, workingStacks, movedIds);
        workingCards = removed.cards;
        workingStacks = removed.stacks;
      }

      const target = findDropStackTarget(workingCards, movedIds, getCardBounds);
      if (!target) {
        return { cards: workingCards, stacks: workingStacks };
      }

      if (target.type === 'stack') {
        return addCardsToStack(workingCards, workingStacks, target.stackId, movedIds, resolveCardPlacement, {
          snap: sortConfig.type === 'closed',
          zBase: zTop.current,
        });
      }

      const targetCard = workingCards.find((card) => card.id === target.cardId);
      if (!targetCard) {
        return { cards: workingCards, stacks: workingStacks };
      }

      if (targetCard.stackId) {
        return addCardsToStack(workingCards, workingStacks, targetCard.stackId, movedIds, resolveCardPlacement, {
          snap: sortConfig.type === 'closed',
          zBase: zTop.current,
        });
      }

      const nextStack: StackData = {
        id: nanoid(),
        name: createStackName(workingStacks),
        createdAt: Date.now(),
      };

      return createStack(workingCards, workingStacks, [targetCard.id, ...movedIds], nextStack, resolveCardPlacement, {
        snap: sortConfig.type === 'closed',
        zBase: zTop.current,
      });
    },
    [getCardBounds, resolveCardPlacement, sortConfig.type, stacksEnabled]
  );

  const handleStackDragStart = React.useCallback(
    (stackId: string, clientX: number, clientY: number) => {
      if (modeRef.current === 'end') return;
      const sourceCards = cardsRef.current;
      const stackCards = getStackCards(sourceCards, stackId);
      if (stackCards.length < 2) return;
      const leader = stackCards[0];
      const startById = new Map(stackCards.map((card) => [card.id, { x: card.x, y: card.y }]));
      stackDragRef.current = {
        stackId,
        leaderId: leader.id,
        leaderStart: { x: leader.x, y: leader.y },
        pointerStart: { x: clientX, y: clientY },
        memberIds: stackCards.map((card) => card.id),
        startById,
      };
      bringStackToFront(stackId);

      if (modeRef.current === 'setup') {
        setSelectedCardIds([]);
        setSelectedStackId(stackId);
        setIsDetailsDrawerOpen(true);
      }

      if (!isRecordingRef.current || isReplayingRef.current || !recordingSession || modeRef.current !== 'sort') return;

      const t = nowRecMs();
      recordingRef.current.activeSeg = {
        type: 'drag',
        id: nanoid(),
        cardId: leader.id,
        input: 'pointer',
        t0: t,
        t1: t,
        from: { x: Math.round(leader.x), y: Math.round(leader.y) },
        path: [[t, Math.round(leader.x), Math.round(leader.y)] satisfies TraceSample],
        drop: { x: Math.round(leader.x), y: Math.round(leader.y) },
        final: { x: Math.round(leader.x), y: Math.round(leader.y) },
        groupMembers: stackCards.slice(1).map((card) => ({
          cardId: card.id,
          from: { x: Math.round(card.x), y: Math.round(card.y) },
          drop: { x: Math.round(card.x), y: Math.round(card.y) },
          final: { x: Math.round(card.x), y: Math.round(card.y) },
        })),
        settleMs: 180,
      };
      recordingRef.current.lastSampleMs = t;
      latestDragRef.current = { cardId: leader.id, x: leader.x, y: leader.y };
      startSampler();
    },
    [bringStackToFront, nowRecMs, recordingSession, startSampler]
  );

  const handleStackDragMove = React.useCallback(
    (stackId: string, clientX: number, clientY: number) => {
      const drag = stackDragRef.current;
      if (!drag || drag.stackId !== stackId) return;
      const interactionScale =
        modeRef.current === 'sort' && sortConfig.type === 'open' && zoomEnabled
          ? Math.max(0.01, sortViewScale)
          : 1;
      const deltaX = (clientX - drag.pointerStart.x) / interactionScale;
      const deltaY = (clientY - drag.pointerStart.y) / interactionScale;

      setCards((prev) => {
        let changed = false;
        const next = prev.map((card) => {
          const start = drag.startById.get(card.id);
          if (!start) return card;
          const placed = resolveCardPlacement(card, start.x + deltaX, start.y + deltaY, { snap: false });
          if (card.x === placed.x && card.y === placed.y) return card;
          changed = true;
          return { ...card, x: placed.x, y: placed.y };
        });
        return changed ? next : prev;
      });

      if (isRecordingRef.current && !isReplayingRef.current && modeRef.current === 'sort') {
        latestDragRef.current = {
          cardId: drag.leaderId,
          x: drag.leaderStart.x + deltaX,
          y: drag.leaderStart.y + deltaY,
        };
      }
    },
    [resolveCardPlacement, sortConfig.type, sortViewScale, zoomEnabled]
  );

  const handleStackDragEnd = React.useCallback(
    (stackId: string, clientX: number, clientY: number) => {
      const drag = stackDragRef.current;
      if (!drag || drag.stackId !== stackId) return;
      stackDragRef.current = null;

      const currentCards = cardsRef.current;
      const leader = currentCards.find((card) => card.id === drag.leaderId);
      if (!leader) return;

      const interactionScale =
        modeRef.current === 'sort' && sortConfig.type === 'open' && zoomEnabled
          ? Math.max(0.01, sortViewScale)
          : 1;
      const deltaX = (clientX - drag.pointerStart.x) / interactionScale;
      const deltaY = (clientY - drag.pointerStart.y) / interactionScale;
      const dropPos = resolveCardPlacement(leader, drag.leaderStart.x + deltaX, drag.leaderStart.y + deltaY, { snap: false });
      const finalPos = resolveCardPlacement(leader, drag.leaderStart.x + deltaX, drag.leaderStart.y + deltaY, {
        snap: sortConfig.type === 'closed',
      });
      const orderedIds = getStackCards(currentCards, stackId).map((card) => card.id);
      const nextCards = compactStackLayout(currentCards, stackId, resolveCardPlacement, {
        anchor: { x: finalPos.x, y: finalPos.y },
        snap: sortConfig.type === 'closed',
        orderedIds,
        zBase: zTop.current,
      });
      const didMove = dropPos.x !== drag.leaderStart.x || dropPos.y !== drag.leaderStart.y;

      if (modeRef.current === 'setup' && activeProjectIdRef.current && didMove) {
        pushSetupUndoSnapshotIfNeeded(activeProjectIdRef.current);
      }

      if (!didMove) {
        recordingRef.current.activeSeg = null;
        stopSampler();
        return;
      }
      commitBoardState(nextCards, stacksRef.current);

      if (isRecordingRef.current && !isReplayingRef.current && recordingSession) {
        const seg = recordingRef.current.activeSeg;
        if (seg && seg.cardId === drag.leaderId) {
          const t = nowRecMs();
          seg.t1 = t;
          seg.drop = { x: dropPos.x, y: dropPos.y };
          seg.final = { x: finalPos.x, y: finalPos.y };
          const dropCards = currentCards;
          seg.groupMembers = (seg.groupMembers || []).map((member) => {
            const dropCard = dropCards.find((card) => card.id === member.cardId);
            const finalCard = nextCards.find((card) => card.id === member.cardId);
            return {
              cardId: member.cardId,
              from: member.from,
              drop: dropCard ? { x: dropCard.x, y: dropCard.y } : member.drop,
              final: finalCard ? { x: finalCard.x, y: finalCard.y } : member.final,
            };
          });
          sampleDrag(seg.path, t, seg.drop.x, seg.drop.y);
          setRecordingSession((prev) => (prev ? { ...prev, segments: [...prev.segments, seg], stackTrack: prev.stackTrack ? [...prev.stackTrack, stackFrame(cardsRef.current, stacksRef.current, seg.t1)] : undefined } : prev));
          recordingRef.current.activeSeg = null;
          stopSampler();
        }
      }
    },
    [
      commitBoardState,
      nowRecMs,
      pushSetupUndoSnapshotIfNeeded,
      recordingSession,
      resolveCardPlacement,
      sortConfig.type,
      sortViewScale,
      stopSampler,
      zoomEnabled,
    ]
  );

  const applyWorkflowWidgetRect = React.useCallback(
    (widgetId: string, rect: { x: number; y: number; w: number; h: number }) => {
      const stageId = activeStageIdRef.current;
      if (!stageId) return;
      const currentWidget = workflowRef.current.widgets.find((widget) => widget.id === widgetId);
      const minSize = currentWidget ? getMinimumWidgetSize(currentWidget) : { minW: 220, minH: 180 };
      const clampedRect = clampWidgetRect(
        rect,
        boardSize.width || 1200,
        boardSize.height || 800,
        minSize.minW,
        minSize.minH
      );
      const nextWorkflow = patchWorkflowWidget(workflowRef.current, widgetId, clampedRect);
      workflowRef.current = nextWorkflow;
      setWorkflow(nextWorkflow);
      commitBoardState(reflowCardsForStage(cardsRef.current, nextWorkflow, stageId), stacksRef.current);
    },
    [boardSize.height, boardSize.width, commitBoardState, reflowCardsForStage]
  );

  const handleWidgetDragStart = React.useCallback(
    (widgetId: string, pointer: { pointerId: number; clientX: number; clientY: number }) => {
      if (modeRef.current !== 'setup' || !hasWidgetWorkflow) return;
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;
      const widget = workflowRef.current.widgets.find((entry) => entry.id === widgetId);
      if (!widget || widget.kind !== 'qsort') return;

      cancelWidgetInteraction();
      setSelectedCardIds([]);
      setSelectedStackId(null);
      setSelectedWidgetId(widgetId);
      setIsDetailsDrawerOpen(true);
      widgetDragRef.current = {
        widgetId,
        pointerStart: { x: pointer.clientX, y: pointer.clientY },
        rectStart: { x: widget.x, y: widget.y, w: widget.w, h: widget.h },
      };

      const previousBodyCursor = typeof document !== 'undefined' && document.body ? document.body.style.cursor : '';
      if (typeof document !== 'undefined' && document.body) {
        document.body.style.cursor = 'grabbing';
      }
      let didMutate = false;

      const cleanup = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerStop);
        window.removeEventListener('pointercancel', handlePointerStop);
        if (typeof document !== 'undefined' && document.body) {
          document.body.style.cursor = previousBodyCursor;
        }
        if (widgetInteractionCleanupRef.current === cleanup) {
          widgetInteractionCleanupRef.current = null;
        }
        widgetDragRef.current = null;
      };

      const handlePointerStop = (event: PointerEvent) => {
        if (event.pointerId !== pointer.pointerId) return;
        cleanup();
      };

      const handlePointerMove = (event: PointerEvent) => {
        if (event.pointerId !== pointer.pointerId) return;
        const drag = widgetDragRef.current;
        if (!drag || drag.widgetId !== widgetId) return;
        if (modeRef.current !== 'setup' || activeProjectIdRef.current !== projectId) {
          cleanup();
          return;
        }
        const dx = event.clientX - drag.pointerStart.x;
        const dy = event.clientY - drag.pointerStart.y;
        if (!didMutate && (dx !== 0 || dy !== 0)) {
          pushSetupUndoSnapshotIfNeeded(projectId);
          didMutate = true;
        }
        applyWorkflowWidgetRect(widgetId, {
          x: drag.rectStart.x + dx,
          y: drag.rectStart.y + dy,
          w: drag.rectStart.w,
          h: drag.rectStart.h,
        });
      };

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerStop);
      window.addEventListener('pointercancel', handlePointerStop);
      widgetInteractionCleanupRef.current = cleanup;
    },
    [applyWorkflowWidgetRect, cancelWidgetInteraction, hasWidgetWorkflow, pushSetupUndoSnapshotIfNeeded]
  );

  const handleWidgetResizeStart = React.useCallback(
    (widgetId: string, pointer: { pointerId: number; clientX: number; clientY: number; edge: ResizeEdge }) => {
      if (modeRef.current !== 'setup' || !hasWidgetWorkflow) return;
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;
      const widget = workflowRef.current.widgets.find((entry) => entry.id === widgetId);
      if (!widget || widget.kind !== 'qsort') return;

      cancelWidgetInteraction();
      setSelectedCardIds([]);
      setSelectedStackId(null);
      setSelectedWidgetId(widgetId);
      setIsDetailsDrawerOpen(true);
      widgetResizeRef.current = {
        widgetId,
        edge: pointer.edge,
        pointerStart: { x: pointer.clientX, y: pointer.clientY },
        rectStart: { x: widget.x, y: widget.y, w: widget.w, h: widget.h },
      };

      const previousBodyCursor = typeof document !== 'undefined' && document.body ? document.body.style.cursor : '';
      if (typeof document !== 'undefined' && document.body) {
        document.body.style.cursor = cursorForResizeEdge(pointer.edge);
      }
      let didMutate = false;

      const cleanup = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerStop);
        window.removeEventListener('pointercancel', handlePointerStop);
        if (typeof document !== 'undefined' && document.body) {
          document.body.style.cursor = previousBodyCursor;
        }
        if (widgetInteractionCleanupRef.current === cleanup) {
          widgetInteractionCleanupRef.current = null;
        }
        widgetResizeRef.current = null;
      };

      const handlePointerStop = (event: PointerEvent) => {
        if (event.pointerId !== pointer.pointerId) return;
        cleanup();
      };

      const handlePointerMove = (event: PointerEvent) => {
        if (event.pointerId !== pointer.pointerId) return;
        const resize = widgetResizeRef.current;
        if (!resize || resize.widgetId !== widgetId) return;
        if (modeRef.current !== 'setup' || activeProjectIdRef.current !== projectId) {
          cleanup();
          return;
        }
        const dx = event.clientX - resize.pointerStart.x;
        const dy = event.clientY - resize.pointerStart.y;
        if (!didMutate && (dx !== 0 || dy !== 0)) {
          pushSetupUndoSnapshotIfNeeded(projectId);
          didMutate = true;
        }
        applyWorkflowWidgetRect(widgetId, resizeRectForEdge(resize.rectStart, resize.edge, dx, dy));
      };

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerStop);
      window.addEventListener('pointercancel', handlePointerStop);
      widgetInteractionCleanupRef.current = cleanup;
    },
    [applyWorkflowWidgetRect, cancelWidgetInteraction, hasWidgetWorkflow, pushSetupUndoSnapshotIfNeeded]
  );

  const handleCreateClosedTarget = React.useCallback(() => {
    if (mode !== 'setup' || !activeProjectId || sortConfig.type !== 'closed') return;
    const stageId = activeStageIdRef.current || getDefaultActiveStageId(workflowRef.current);
    if (!stageId) return;
    if (getClosedCategoryWidgets(workflowRef.current, stageId).length >= 5) return;
    pushSetupUndoSnapshotIfNeeded(activeProjectId);
    const nextWorkflow = addClosedCategoryWidget(
      workflowRef.current,
      stageId,
      boardSize.width || 1200,
      boardSize.height || 800
    );
    workflowRef.current = nextWorkflow;
    setWorkflow(nextWorkflow);
    const nextTarget = getClosedCategoryWidgets(nextWorkflow, stageId).at(-1);
    const nextCards = reflowCardsForStage(cardsRef.current, nextWorkflow, stageId);
    commitBoardState(nextCards, []);
    setSelectedCardIds([]);
    setSelectedStackId(null);
    setSelectedWidgetId(nextTarget?.id || null);
    setIsDetailsDrawerOpen(true);
  }, [
    activeProjectId,
    boardSize.height,
    boardSize.width,
    mode,
    pushSetupUndoSnapshotIfNeeded,
    reflowCardsForStage,
    sortConfig.type,
  ]);

  const handlePatchSelectedWidget = React.useCallback(
    (updater: (widget: BoardWidgetData) => BoardWidgetData) => {
      if (mode !== 'setup' || !activeProjectId || !selectedWidgetId) return;
      const current = workflowRef.current.widgets.find((widget) => widget.id === selectedWidgetId);
      if (!current) return;
      pushSetupUndoSnapshotIfNeeded(activeProjectId);
      const nextWorkflow = {
        ...toPersistedWorkflow(workflowRef.current),
        widgets: workflowRef.current.widgets.map((widget) => {
          if (widget.id !== selectedWidgetId) return widget;
          const patched = updater(widget);
          const minSize = getMinimumWidgetSize(patched);
          return {
            ...patched,
            ...clampWidgetRect(
              patched,
              boardSize.width || 1200,
              boardSize.height || 800,
              minSize.minW,
              minSize.minH
            ),
          } as BoardWidgetData;
        }),
      };
      workflowRef.current = nextWorkflow;
      setWorkflow(nextWorkflow);
      if (sortConfig.type !== 'open' && activeStageIdRef.current) {
        const nextCards = reflowCardsForStage(cardsRef.current, nextWorkflow, activeStageIdRef.current);
        commitBoardState(nextCards, stacksRef.current);
      }
    },
    [
      activeProjectId,
      boardSize.height,
      boardSize.width,
      mode,
      pushSetupUndoSnapshotIfNeeded,
      reflowCardsForStage,
      selectedWidgetId,
      sortConfig.type,
    ]
  );

  const handleDeleteSelectedWidget = React.useCallback(() => {
    if (mode !== 'setup' || !activeProjectId || !selectedWidgetId) return;
    const selected = workflowRef.current.widgets.find((widget) => widget.id === selectedWidgetId);
    if (!selected || selected.kind === 'source' || selected.kind === 'pre-sort' || selected.kind === 'qsort') return;
    pushSetupUndoSnapshotIfNeeded(activeProjectId);
    const sourceWidget = getSourceWidget(workflowRef.current, selected.stageId);
    const reassignedCards =
      sourceWidget && sourceWidget.id !== selected.id
        ? moveAssignedCardsToWidgetZone(
            cardsRef.current,
            selected.stageId,
            selected.id,
            sourceWidget.id,
            WIDGET_ZONE_CONTENT
          )
        : cardsRef.current;
    const nextWorkflow = removeWidgetFromWorkflow(workflowRef.current, selectedWidgetId);
    workflowRef.current = nextWorkflow;
    setWorkflow(nextWorkflow);
    const nextCards = reflowCardsForStage(reassignedCards, nextWorkflow, selected.stageId);
    commitBoardState(nextCards, stacksRef.current);
    const nextSelected =
      selected.kind === 'category'
        ? getClosedCategoryWidgets(nextWorkflow, selected.stageId)[0]?.id || null
        : null;
    setSelectedWidgetId(nextSelected);
  }, [
    activeProjectId,
    commitBoardState,
    mode,
    pushSetupUndoSnapshotIfNeeded,
    reflowCardsForStage,
    selectedWidgetId,
  ]);

  const handleGenerateQSortDistribution = React.useCallback(() => {
    if (mode !== 'setup' || !selectedWidgetId) return;
    const selected = workflowRef.current.widgets.find((widget) => widget.id === selectedWidgetId);
    if (!selected || selected.kind !== 'qsort') return;
    const generatedBuckets = buildNormalDistributionBuckets(cardsRef.current.length, selected.buckets.length || 7);
    const nextBuckets = generatedBuckets.map((generated, index) => ({
      ...generated,
      id: selected.buckets[index]?.id ?? generated.id,
      label: selected.buckets[index]?.label ?? generated.label,
    }));
    handlePatchSelectedWidget((widget) => (widget.kind === 'qsort' ? { ...widget, buckets: nextBuckets } : widget));
  }, [handlePatchSelectedWidget, mode, selectedWidgetId]);

  const handleDragTraceStart = React.useCallback(
    (id: string, x: number, y: number, input: 'keyboard' | 'pointer' = 'pointer') => {
      if (modeRef.current === 'setup') {
        const selection = selectedCardIdsRef.current;
        if (!hasWidgetWorkflow && selection.length > 1 && selection.includes(id)) {
          const selectedSet = new Set(selection);
          const startById = new Map<string, { x: number; y: number }>();
          for (const card of cards) {
            if (!selectedSet.has(card.id)) continue;
            startById.set(card.id, { x: card.x, y: card.y });
          }
          setupGroupDragRef.current = {
            leaderId: id,
            leaderStart: { x, y },
            selectedIds: [...selection],
            startById,
          };
        } else {
          setupGroupDragRef.current = null;
        }
      }

      if (hasWidgetWorkflow) {
        setActiveWidgetDropIndicator(null);
        const stageId = activeStageIdRef.current;
        dragSurfaceSceneRef.current = stageId
          ? buildSurfaceScene(stageId, cardsRef.current, workflowRef.current, modeRef.current, null)
          : null;
      } else {
        dragSurfaceSceneRef.current = null;
      }

      if (!isRecording || isReplaying) return;
      if (!recordingSession) return;

      const t = nowRecMs();
      const sx = Math.round(x);
      const sy = Math.round(y);

      recordingRef.current.activeSeg = {
        type: 'drag',
        input,
        id: nanoid(),
        cardId: id,
        t0: t,
        t1: t,
        from: { x: sx, y: sy },
        path: [[t, sx, sy] satisfies TraceSample],
        drop: { x: sx, y: sy },
        final: { x: sx, y: sy },
        settleMs: 180,
      };
      recordingRef.current.lastSampleMs = t;

      latestDragRef.current = { cardId: id, x, y };
      startSampler();
    },
    [buildSurfaceScene, cards, hasWidgetWorkflow, isRecording, isReplaying, nowRecMs, recordingSession, startSampler]
  );

  const handleDragTraceSample = React.useCallback(
    (id: string, x: number, y: number, dragPoint?: { x: number; y: number }) => {
      if (modeRef.current === 'setup') {
        const setupDrag = setupGroupDragRef.current;
        if (setupDrag && setupDrag.leaderId === id) {
          const selectedSet = new Set(setupDrag.selectedIds);
          const deltaX = x - setupDrag.leaderStart.x;
          const deltaY = y - setupDrag.leaderStart.y;

          setCards((prev) => {
            let changed = false;
            const next = prev.map((card) => {
              if (!selectedSet.has(card.id) || card.id === id) return card;
              const startPos = setupDrag.startById.get(card.id);
              if (!startPos) return card;
              const clamped = resolveCardPlacement(card, startPos.x + deltaX, startPos.y + deltaY, { snap: false });
              if (card.x === clamped.x && card.y === clamped.y) return card;
              changed = true;
              return { ...card, x: clamped.x, y: clamped.y };
            });
            return changed ? next : prev;
          });
        }
      }

      if (!hasWidgetWorkflow && stacksEnabled) {
        const movedIds = setupGroupDragRef.current?.selectedIds || [id];
        let placed = cardsRef.current.map(card => card.id === id ? { ...card, x, y } : card);
        placed = removeCardsFromStack(placed, stacksRef.current, movedIds).cards;
        const target = findDropStackTarget(placed, movedIds, getCardBounds);
        const targets = target ? placed.filter(card => target.type === 'card' ? card.id === target.cardId : card.stackId === target.stackId) : [];
        if (targets.length) {
          const bounds = targets.map(getCardBounds);
          const left = Math.min(...bounds.map(rect => rect.x));
          const top = Math.min(...bounds.map(rect => rect.y));
          setStackDropPreview({ x: left, y: top,
            w: Math.max(...bounds.map(rect => rect.x + rect.w)) - left,
            h: Math.max(...bounds.map(rect => rect.y + rect.h)) - top,
            label: target?.type === 'stack' ? `Add to ${stacksRef.current.find(stack => stack.id === target.stackId)?.name || 'stack'}` : 'Create stack',
          });
        } else setStackDropPreview(null);
      }

      if (hasWidgetWorkflow && modeRef.current === 'sort') {
        const stageId = activeStageIdRef.current;
        const card = cardsRef.current.find((entry) => entry.id === id);
        if (card && stageId) {
          const scene = dragSurfaceSceneRef.current || buildSurfaceScene(stageId, cardsRef.current, workflowRef.current, 'sort', null);
          const target = dragPoint
            ? findStageSurfaceDropTarget(scene, { x: dragPoint.x, y: dragPoint.y, w: 0, h: 0 })
            : (() => {
                const dims = getCardDims(card);
                return findStageSurfaceDropTarget(scene, { x, y, w: dims.w, h: dims.h });
              })();
          if (target) {
            const validation = validateWidgetDrop(workflowRef.current, stageId, target, card, cardsRef.current);
            setActiveWidgetDropIndicator((previous) =>
              previous?.widgetId === target.widgetId &&
              previous.zoneId === target.zoneId &&
              previous.state === validation.state
                ? previous
                : {
                    widgetId: target.widgetId,
                    zoneId: target.zoneId,
                    state: validation.state,
                  }
            );
          } else {
            setActiveWidgetDropIndicator((previous) => (previous === null ? previous : null));
          }
        }
      }

      if (!isRecording || isReplaying) return;
      const seg = recordingRef.current.activeSeg;
      if (!seg || seg.cardId !== id) return;

      // rAF sampler will pick this up.
      latestDragRef.current = { cardId: id, x, y };
    },
    [buildSurfaceScene, getCardBounds, getCardDims, hasWidgetWorkflow, isRecording, isReplaying, resolveCardPlacement, stacksEnabled]
  );

  const handleMoveEnd = React.useCallback(
    (id: string, newX: number, newY: number, dropPoint?: { x: number; y: number }) => {
      if (isResizingCardRef.current) {
        return;
      }
      const sourceCards = cardsRef.current;
      const sourceStacks = stacksRef.current;
      const card = sourceCards.find((c) => c.id === id);
      const dropPos = card
        ? resolveCardPlacement(card, newX, newY, { snap: false })
        : { x: newX, y: newY, w: cardWidth, h: cardHeight };
      const finalPos = card
        ? resolveCardPlacement(card, newX, newY, { snap: sortConfig.type === 'closed' })
        : { x: newX, y: newY, w: cardWidth, h: cardHeight };
      const isSetup = mode === 'setup';
      const setupDrag = setupGroupDragRef.current;
      const selectionAtDrop = selectedCardIdsRef.current;
      const selectedIdsForMove =
        isSetup && !hasWidgetWorkflow && setupDrag && setupDrag.leaderId === id && setupDrag.selectedIds.length > 1
          ? setupDrag.selectedIds
          : selectionAtDrop;
      const shouldMoveSelection =
        isSetup && !hasWidgetWorkflow && !!card && selectedIdsForMove.length > 1 && selectedIdsForMove.includes(id);

      const movedIds = shouldMoveSelection ? selectedIdsForMove : [id];
      let didMove = false;
      let accepted = !hasWidgetWorkflow;
      let occupiedByOther = false;
      let nextState: { cards: CardData[]; stacks: StackData[] } = { cards: sourceCards, stacks: sourceStacks };

      if (hasWidgetWorkflow && card) {
        const stageId = activeStageIdRef.current;
        let nextCards = sourceCards;
        if (stageId) {
          const scene = buildSurfaceScene(stageId, sourceCards, workflowRef.current, mode === 'setup' ? 'setup' : 'sort', null);
          const hit = dropPoint
            ? findStageSurfaceDropTarget(scene, { x: dropPoint.x, y: dropPoint.y, w: 0, h: 0 })
            : findStageSurfaceDropTarget(scene, { x: dropPos.x, y: dropPos.y, w: finalPos.w, h: finalPos.h });
          occupiedByOther = hit?.occupiedSlotIndex !== undefined &&
            hit.occupiedSlotIndex !== card.widgetAssignments?.[stageId]?.slotIndex;
          const isLooseStage = scene.stageKind !== 'qsort';
          const source = getSourceWidget(workflowRef.current, stageId);
          const target = hit || (isLooseStage && source ? { widgetId: source.id, widgetKind: 'source' as const, zoneId: WIDGET_ZONE_CONTENT, zoneKind: 'content' as const } : null);
          if (target) {
            const validation = validateWidgetDrop(workflowRef.current, stageId, target, card, sourceCards);
            if (validation.accepted) {
              if (isLooseStage) {
                const previous = card.widgetAssignments?.[stageId];
                const assignment = previous?.widgetId === target.widgetId && previous.zoneId === target.zoneId
                  ? previous
                  : { widgetId: target.widgetId, zoneId: target.zoneId, order: Math.max(-1, ...sourceCards.map(entry => entry.widgetAssignments?.[stageId]?.order ?? -1)) + 1 };
                nextCards = sourceCards.map(entry => entry.id === id ? {
                  ...entry, x: finalPos.x, y: finalPos.y,
                  widgetAssignments: { ...entry.widgetAssignments, [stageId]: assignment },
                } : entry);
              } else {
                const widget = getQSortWidget(workflowRef.current, stageId);
                if (widget) nextCards = reflowCardsForStage(
                  assignCardToQSortZone(sourceCards, stageId, widget, target.zoneId, id, target.slotIndex),
                  workflowRef.current,
                  stageId
                );
              }
              accepted = true;
            }
          }
        }
        didMove =
          accepted &&
          nextCards.some((current, idx) => {
            const previous = sourceCards[idx];
            const currentAssignment = stageId ? current.widgetAssignments?.[stageId] : undefined;
            const previousAssignment = stageId ? previous.widgetAssignments?.[stageId] : undefined;
            return (
              current.x !== previous.x ||
              current.y !== previous.y ||
              currentAssignment?.widgetId !== previousAssignment?.widgetId ||
              currentAssignment?.zoneId !== previousAssignment?.zoneId ||
              currentAssignment?.order !== previousAssignment?.order ||
              currentAssignment?.slotIndex !== previousAssignment?.slotIndex
            );
          });
        nextState = { cards: didMove ? nextCards : sourceCards, stacks: [] };
      } else {
        const placedCards =
          shouldMoveSelection && card
            ? (() => {
                const selectedSet = new Set(selectedIdsForMove);
                const anchorX = setupDrag && setupDrag.leaderId === id ? setupDrag.leaderStart.x : card.x;
                const anchorY = setupDrag && setupDrag.leaderId === id ? setupDrag.leaderStart.y : card.y;
                const deltaX = finalPos.x - anchorX;
                const deltaY = finalPos.y - anchorY;
                return sourceCards.map((current) => {
                  if (!selectedSet.has(current.id)) return current;
                  const startPos = setupDrag?.startById.get(current.id);
                  const rawX = current.id === id ? finalPos.x : (startPos?.x ?? current.x) + deltaX;
                  const rawY = current.id === id ? finalPos.y : (startPos?.y ?? current.y) + deltaY;
                  const snappedCurrent = resolveCardPlacement(current, rawX, rawY);
                  return { ...current, x: snappedCurrent.x, y: snappedCurrent.y };
                });
              })()
            : sourceCards.map((current) => (current.id === id ? { ...current, x: finalPos.x, y: finalPos.y } : current));
        didMove = placedCards.some((current, idx) => current.x !== sourceCards[idx].x || current.y !== sourceCards[idx].y);
        nextState = didMove
          ? reconcileStacksAfterDrop(sourceCards, sourceStacks, movedIds, placedCards)
          : { cards: sourceCards, stacks: sourceStacks };
      }

      if (isSetup && activeProjectId && didMove) {
        pushSetupUndoSnapshotIfNeeded(activeProjectId);
      }

      if (didMove) {
        commitBoardState(nextState.cards, nextState.stacks);
      }
      if (setupDrag && setupDrag.leaderId === id) {
        setupGroupDragRef.current = null;
      }
      setActiveWidgetDropIndicator(null);
      dragSurfaceSceneRef.current = null;

      // A rejected, full, or unchanged drop is not an action. In particular,
      // keyboard moves create the same provisional trace as pointer drags and
      // must not leave a replay segment behind when validation rejects them.
      if (!didMove) {
        const seg = recordingRef.current.activeSeg;
        if (seg?.cardId === id) {
          const tMs = nowRecMs();
          sampleDrag(seg.path, tMs, newX, newY);
          recordEvent({ type: accepted && !occupiedByOther ? 'drop-unchanged' : 'drop-rejected', cardId: id,
            tMs, input: seg.input || 'pointer', path: seg.path });
          recordingRef.current.activeSeg = null;
          stopSampler();
        }
        return false;
      }

      // Finalize active segment (record drop + final).
      if (isRecording && !isReplaying && recordingSession) {
        const seg = recordingRef.current.activeSeg;
        if (seg && seg.cardId === id) {
          const t = nowRecMs();
          seg.t1 = t;
          const finalCard = nextState.cards.find((current) => current.id === id);

          // drop: clamped release position
          seg.drop = { x: dropPos.x, y: dropPos.y };
          // final: snapped+clamped end position
          seg.final = finalCard ? { x: finalCard.x, y: finalCard.y } : { x: finalPos.x, y: finalPos.y };
          // Free placement has no post-drop snap to animate in the replay.
          if (hasWidgetWorkflow && workflowRef.current.stages.find(stage => stage.id === activeStageIdRef.current)?.kind !== 'qsort') {
            seg.settleMs = 0;
          }

          // Ensure last keyframe exists at drop moment (use drop as the last path point).
          sampleDrag(seg.path, t, seg.drop.x, seg.drop.y);

          if (seg.groupMembers) {
            seg.groupMembers = seg.groupMembers.map((member) => {
              const finalMember = nextState.cards.find((current) => current.id === member.cardId);
              return {
                ...member,
                final: finalMember ? { x: finalMember.x, y: finalMember.y } : member.final,
              };
            });
          }

          if (hasWidgetWorkflow) {
            const stageId = activeStageIdRef.current;
            if (stageId) {
              const previousAssignments = new Map(sourceCards.map(current => [current.id, current.widgetAssignments?.[stageId]]));
              seg.widgetAssignmentChanges = nextState.cards.flatMap(current => {
                const previous = previousAssignments.get(current.id);
                const final = current.widgetAssignments?.[stageId];
                return previous?.widgetId !== final?.widgetId || previous?.zoneId !== final?.zoneId || previous?.order !== final?.order || previous?.slotIndex !== final?.slotIndex
                  ? [{ cardId: current.id, stageId, assignment: final }] : [];
              });
            }
          }
          const movedIdsExcludingLeader = new Set([id, ...(seg.groupMembers || []).map((member) => member.cardId)]);
          seg.settleMembers = collectStaticMoveMembers(sourceCards, nextState.cards).filter(
            member => !movedIdsExcludingLeader.has(member.cardId)
          );

          setRecordingSession((prev) => (prev ? { ...prev, segments: [...prev.segments, seg], stackTrack: prev.stackTrack ? [...prev.stackTrack, stackFrame(cardsRef.current, stacksRef.current, seg.t1)] : undefined } : prev));
          recordingRef.current.activeSeg = null;
          stopSampler();
        }
      }
      return true;
    },
    [
      recordEvent,
      activeProjectId,
      buildSurfaceScene,
      commitBoardState,
      cardHeight,
      cardWidth,
      hasWidgetWorkflow,
      isRecording,
      isReplaying,
      mode,
      nowRecMs,
      pushSetupUndoSnapshotIfNeeded,
      reconcileStacksAfterDrop,
      recordingSession,
      reflowCardsForStage,
      resolveCardPlacement,
      sortConfig.type,
      stopSampler,
    ]
  );

  const setSortType = React.useCallback(
    (type: SortType) => {
      if (type === sortConfig.type) return;
      if (mode !== 'setup') {
        setSortConfig((current) => ({ ...current, type }));
        return;
      }

      if (activeProjectId) {
        pushSetupUndoSnapshotIfNeeded(activeProjectId);
      }

      if (type === 'closed') {
        const nextWorkflow = createWorkflowForTemplate(
          'closed',
          boardSize.width || 1200,
          boardSize.height || 800,
          cardsRef.current.length
        );
        const stageId = getDefaultActiveStageId(nextWorkflow);
        const sourceWidget = stageId ? getSourceWidget(nextWorkflow, stageId) : null;
        const seeded = sourceWidget
          ? seedStageAssignments(
              cardsRef.current.map((card) => ({ ...card, stackId: undefined, stackOrder: undefined })),
              stageId!,
              sourceWidget.id,
              WIDGET_ZONE_CONTENT
            )
          : cardsRef.current.map((card) => ({ ...card, stackId: undefined, stackOrder: undefined }));
        const nextCards = stageId ? reflowCardsForStage(seeded, nextWorkflow, stageId) : seeded;
        const firstCategory = stageId ? getClosedCategoryWidgets(nextWorkflow, stageId)[0] : null;
        commitBoardState(nextCards, []);
        setWorkflow(nextWorkflow);
        setActiveStageId(stageId);
        setSelectedStackId(null);
        setSelectedCardIds([]);
        setSelectedWidgetId(firstCategory?.id || null);
      } else if (type === 'qsort') {
        const study = activeProject?.study;
        if (study && study.scale.reduce((sum, s) => sum + s.capacity, 0) === cardsRef.current.length) {
          const prepared = prepareStudyRound(study, cardsRef.current, boardViewport.width, boardViewport.height);
          commitBoardState(reflowCardsForStage(prepared.cards, prepared.workflow, prepared.activeStageId, 'setup', boardViewport, 4), []);
          setWorkflow(prepared.workflow); setActiveStageId(prepared.activeStageId);
          setSelectedStackId(null); setSelectedCardIds([]); setSelectedWidgetId(null);
          setSortConfig(current => ({ ...current, type }));
          return;
        }
        const nextWorkflow = createWorkflowForTemplate(
          'qsort',
          boardSize.width || 1200,
          boardSize.height || 800,
          cardsRef.current.length
        );
        const grid = nextWorkflow.widgets.find(widget => widget.kind === 'qsort')!;
        if (grid.kind !== 'qsort') return;
        nextWorkflow.stages = nextWorkflow.stages.filter(stage => stage.kind === 'qsort').map(stage => ({ ...stage, order: 0 }));
        nextWorkflow.widgets = [grid];
        grid.title = 'Q-Sort';
        grid.lanes = [{ id: 'images', label: 'Cards to place' }];
        const stageId = getDefaultActiveStageId(nextWorkflow);
        const seeded = seedStageAssignments(
          cardsRef.current.map(card => ({ ...card, stackId: undefined, stackOrder: undefined })),
          stageId!, grid.id, 'images'
        );
        const nextCards = reflowCardsForStage(seeded, nextWorkflow, stageId!, 'setup', boardViewport, 4);
        commitBoardState(nextCards, []);
        setWorkflow(nextWorkflow);
        setActiveStageId(stageId);
        setSelectedStackId(null);
        setSelectedCardIds([]);
        setSelectedWidgetId(null);
      } else {
        setWorkflow(createWorkflowForTemplate('open', boardSize.width || 1200, boardSize.height || 800, cardsRef.current.length));
        setActiveStageId(null);
        setSelectedWidgetId(null);
      }

      setSortConfig((current) => ({ ...current, type }));
    },
    [
      activeProjectId,
      activeProject?.study,
      boardViewport,
      boardSize.height,
      boardSize.width,
      commitBoardState,
      mode,
      pushSetupUndoSnapshotIfNeeded,
      reflowCardsForStage,
      sortConfig.type,
    ]
  );

  const handleStartInFullscreenChange = React.useCallback((enabled: boolean) => {
    if (mode !== 'setup' || enabled === startInFullscreen) return;
    if (activeProjectId) pushSetupUndoSnapshotIfNeeded(activeProjectId);
    setSortConfig(current => ({ ...current, startInFullscreen: enabled }));
  }, [activeProjectId, mode, pushSetupUndoSnapshotIfNeeded, startInFullscreen]);

  const handleStacksEnabledChange = React.useCallback(
    (enabled: boolean) => {
      if (mode !== 'setup' || sortConfig.type !== 'open' || enabled === stacksEnabled) return;
      if (activeProjectId) pushSetupUndoSnapshotIfNeeded(activeProjectId);

      if (!enabled) {
        const looseCards = cardsRef.current.map((card) => ({
          ...card,
          stackId: undefined,
          stackOrder: undefined,
        }));
        commitBoardState(looseCards, []);
        setSelectedStackId(null);
      }

      setSortConfig((current) => ({ ...current, stacksEnabled: enabled }));
    },
    [activeProjectId, commitBoardState, mode, pushSetupUndoSnapshotIfNeeded, sortConfig.type, stacksEnabled]
  );

  const handleZoomEnabledChange = React.useCallback(
    (enabled: boolean) => {
      if (mode !== 'setup' || sortConfig.type !== 'open' || enabled === zoomEnabled) return;
      if (activeProjectId) pushSetupUndoSnapshotIfNeeded(activeProjectId);
      setSortConfig((current) => ({ ...current, zoomEnabled: enabled }));
    },
    [activeProjectId, mode, pushSetupUndoSnapshotIfNeeded, sortConfig.type, zoomEnabled]
  );

  React.useEffect(() => {
    if (!isReplaying) return;

    const tick = () => {
      const idx = replayRef.current.index;
      if (!idx) {
        replayRef.current.raf = null;
        setIsReplaying(false);
        return;
      }

      const t = performance.now() - replayRef.current.startPerf;
      const clampedT = Math.min(idx.durationMs, Math.max(0, t));

      setReplayTimeMs(Math.round(clampedT));

      if (clampedT >= idx.durationMs) {
        replayRef.current.raf = null;
        setIsReplaying(false);
        return;
      }

      replayRef.current.raf = requestAnimationFrame(tick);
    };

    replayRef.current.raf = requestAnimationFrame(tick);
    return () => {
      cancelReplayFrame();
    };
  }, [cancelReplayFrame, isReplaying]);

  const sharedSelectionStackId = React.useMemo(() => {
    if (selectedCards.length === 0) return null;
    const firstStackId = selectedCards[0]?.stackId;
    if (!firstStackId) return null;
    return selectedCards.every((card) => card.stackId === firstStackId) ? firstStackId : null;
  }, [selectedCards]);

  const handleCreateStackFromSelection = React.useCallback(() => {
    if (mode !== 'setup' || !activeProjectId || sortConfig.type !== 'open' || !stacksEnabled) return;
    if (selectedCardIds.length < 2) return;
    const stack = createStackRecord();
    const result = createStack(cards, stacks, selectedCardIds, stack, resolveCardPlacement, {
      snap: false,
      zBase: zTop.current,
    });
    pushSetupUndoSnapshotIfNeeded(activeProjectId);
    commitBoardState(result.cards, result.stacks);
    setSelectedCardIds([]);
    setSelectedStackId(stack.id);
    setIsDetailsDrawerOpen(true);
  }, [
    activeProjectId,
    cards,
    commitBoardState,
    createStackRecord,
    mode,
    pushSetupUndoSnapshotIfNeeded,
    resolveCardPlacement,
    selectedCardIds,
    sortConfig.type,
    stacksEnabled,
    stacks,
  ]);

  const handleAddSelectionToStack = React.useCallback(
    (stackId: string) => {
      if (mode !== 'setup' || !activeProjectId || sortConfig.type !== 'open' || !stacksEnabled) return;
      if (selectedCardIds.length === 0) return;
      const result = addCardsToStack(cards, stacks, stackId, selectedCardIds, resolveCardPlacement, {
        snap: false,
        zBase: zTop.current,
      });
      pushSetupUndoSnapshotIfNeeded(activeProjectId);
      commitBoardState(result.cards, result.stacks);
      setSelectedCardIds([]);
      setSelectedStackId(stackId);
      setIsDetailsDrawerOpen(true);
    },
    [
      activeProjectId,
      cards,
      commitBoardState,
      mode,
      pushSetupUndoSnapshotIfNeeded,
      resolveCardPlacement,
      selectedCardIds,
      sortConfig.type,
      stacksEnabled,
      stacks,
    ]
  );

  const handleRemoveSelectionFromStack = React.useCallback(() => {
    if (mode !== 'setup' || !activeProjectId || sortConfig.type !== 'open' || !stacksEnabled) return;
    if (selectedCardIds.length === 0) return;
    const result = removeCardsFromStack(cards, stacks, selectedCardIds);
    pushSetupUndoSnapshotIfNeeded(activeProjectId);
    commitBoardState(result.cards, result.stacks);
    setSelectedStackId(null);
  }, [activeProjectId, cards, commitBoardState, mode, pushSetupUndoSnapshotIfNeeded, selectedCardIds, sortConfig.type, stacks, stacksEnabled]);

  const handleRenameStack = React.useCallback((stackId: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed || mode === 'end' || sortConfig.type !== 'open') return;
    const target = stacksRef.current.find(stack => stack.id === stackId);
    if (!target || target.name === trimmed) return;
    if (mode === 'setup' && activeProjectId) pushSetupUndoSnapshotIfNeeded(activeProjectId);
    const next = stacksRef.current.map(stack => stack.id === stackId ? { ...stack, name: trimmed } : stack);
    stacksRef.current = next;
    setStacks(next);
    if (mode === 'sort' && isRecordingRef.current) {
      const frame = stackFrame(cardsRef.current, next, nowRecMs());
      setRecordingSession(current => current ? { ...current, stackTrack: [...(current.stackTrack || []), frame] } : current);
    }
  }, [activeProjectId, mode, nowRecMs, pushSetupUndoSnapshotIfNeeded, sortConfig.type]);

  const handleRenameSelectedStack = React.useCallback(
    (name: string) => {
      if (mode !== 'setup' || !activeProjectId || !selectedStack || sortConfig.type !== 'open') return;
      const trimmed = name.trim();
      if (!trimmed || trimmed === selectedStack.name) return;
      pushSetupUndoSnapshotIfNeeded(activeProjectId);
      setStacks((prev) => prev.map((stack) => (stack.id === selectedStack.id ? { ...stack, name: trimmed } : stack)));
    },
    [activeProjectId, mode, pushSetupUndoSnapshotIfNeeded, selectedStack, sortConfig.type]
  );

  const handleSortSelectedStack = React.useCallback(() => {
    if (mode !== 'setup' || !activeProjectId || !selectedStack || sortConfig.type !== 'open') return;
    const result = sortStack(cards, stacks, selectedStack.id, stackSortKey, resolveCardPlacement, {
      snap: false,
      zBase: zTop.current,
    });
    pushSetupUndoSnapshotIfNeeded(activeProjectId);
    commitBoardState(result.cards, result.stacks);
  }, [
    activeProjectId,
    cards,
    commitBoardState,
    mode,
    pushSetupUndoSnapshotIfNeeded,
    resolveCardPlacement,
    selectedStack,
    sortConfig.type,
    stackSortKey,
    stacks,
  ]);

  const handleShuffleSelectedStack = React.useCallback(() => {
    if (mode !== 'setup' || !activeProjectId || !selectedStack || sortConfig.type !== 'open') return;
    const result = shuffleStack(cards, stacks, selectedStack.id, resolveCardPlacement, {
      snap: false,
      zBase: zTop.current,
    });
    pushSetupUndoSnapshotIfNeeded(activeProjectId);
    commitBoardState(result.cards, result.stacks);
  }, [activeProjectId, cards, commitBoardState, mode, pushSetupUndoSnapshotIfNeeded, resolveCardPlacement, selectedStack, sortConfig.type, stacks]);

  const handleSplitSelectedStack = React.useCallback(() => {
    if (mode !== 'setup' || !activeProjectId || !selectedStack || sortConfig.type !== 'open') return;
    const result = splitStack(cards, stacks, selectedStack.id, createStackRecord(), resolveCardPlacement, {
      snap: false,
      zBase: zTop.current,
      splitOffset: STACK_SPLIT_OFFSET_PX,
    });
    pushSetupUndoSnapshotIfNeeded(activeProjectId);
    commitBoardState(result.cards, result.stacks);
  }, [
    activeProjectId,
    cards,
    commitBoardState,
    createStackRecord,
    mode,
    pushSetupUndoSnapshotIfNeeded,
    resolveCardPlacement,
    selectedStack,
    sortConfig.type,
    stacks,
  ]);

  const handleRemoveCardFromStack = React.useCallback(() => {
    if (mode !== 'setup' || !activeProjectId || !selectedCard?.stackId || sortConfig.type !== 'open') return;
    const result = removeCardsFromStack(cards, stacks, [selectedCard.id]);
    pushSetupUndoSnapshotIfNeeded(activeProjectId);
    commitBoardState(result.cards, result.stacks);
  }, [activeProjectId, cards, commitBoardState, mode, pushSetupUndoSnapshotIfNeeded, selectedCard, sortConfig.type, stacks]);

  // Setup-mode file picker
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const projectInteractionDisabled = isProjectBusy || isRecording || isReplaying || (!!activeProjectId && !isProjectHydrated);
  const sortMoveCount = recordingSession?.segments.length ?? 0;
  const sortCameraChangeCount = countRecordedViewChanges(recordingSession?.cameraTrack);
  const replayRecording = replayView?.recording || null;
  const replayCameraChangeCount = countRecordedViewChanges(replayRecording?.cameraTrack);
  const replayIndex = replayView?.index || null;
  const sortWorldSize = React.useMemo(
    () =>
      mode === 'sort' && sortConfig.type === 'open' && recordingSession
        ? { width: recordingSession.boardW, height: recordingSession.boardH }
        : undefined,
    [mode, recordingSession?.boardH, recordingSession?.boardW, sortConfig.type]
  );
  const handleSortZoomChange = React.useCallback((scale: number) => {
    setSortViewScale(clampBoardZoom(scale));
  }, []);
  const handleSortZoomFit = React.useCallback(() => {
    if (!recordingSession) return;
    const fitScale = Math.min(
      1,
      (boardSize.width || recordingSession.boardW) / Math.max(1, recordingSession.boardW),
      (boardSize.height || recordingSession.boardH) / Math.max(1, recordingSession.boardH)
    );
    setSortViewScale(clampBoardZoom(fitScale));
  }, [boardSize.height, boardSize.width, recordingSession]);
  const replayFallbackCamera = React.useMemo(
    () =>
      replayRecording
        ? defaultCameraView(replayRecording.boardW, replayRecording.boardH)
        : defaultCameraView(1200, 800),
    [replayRecording]
  );
  const replayRecordedCamera = React.useMemo(
    () => cameraAt(replayIndex?.cameraTrack, replayTimeMs, replayFallbackCamera),
    [replayFallbackCamera, replayIndex, replayTimeMs]
  );
  const replayCamera = replayViewMode === 'recorded' ? replayRecordedCamera : replayFreeCamera;
  const replayViewport = React.useMemo(
    () => ({
      width: Math.max(1, Math.round(replayRecordedCamera.viewportW)),
      height: Math.max(1, Math.round(replayRecordedCamera.viewportH)),
    }),
    [replayRecordedCamera.viewportH, replayRecordedCamera.viewportW]
  );
  const replayWorldSize = React.useMemo(
    () =>
      replayRecording?.sortConfig.type === 'open'
        ? { width: replayRecording.boardW, height: replayRecording.boardH }
        : undefined,
    [replayRecording]
  );
  const replayPresentationScale = React.useMemo(() => {
    if (replayPresentationMode === 'actual' || replayBoardHostSize.width <= 0 || replayBoardHostSize.height <= 0) {
      return 1;
    }
    return Math.max(
      0.1,
      Math.min(
        1,
        Math.max(1, replayBoardHostSize.width - 32) / replayViewport.width,
        Math.max(1, replayBoardHostSize.height - 32) / replayViewport.height
      )
    );
  }, [replayBoardHostSize.height, replayBoardHostSize.width, replayPresentationMode, replayViewport]);
  const replayFrameSize = React.useMemo(
    () => ({
      width: Math.round(replayViewport.width * replayPresentationScale),
      height: Math.round(replayViewport.height * replayPresentationScale),
    }),
    [replayPresentationScale, replayViewport]
  );
  const hasReplayActivity =
    !!replayRecording &&
    (!!replayRecording.events?.length || replayRecording.segments.length > 0 || (replayRecording.cameraTrack?.length || 0) > 1 || (replayRecording.stackTrack?.length || 0) > 1);
  const handleReplayFreeZoomChange = React.useCallback((scale: number) => {
    setReplayFreeCamera((current) => ({ ...current, scale: clampBoardZoom(scale) }));
  }, []);
  const handleReplayFreeZoomFit = React.useCallback(() => {
    setReplayFreeCamera((current) => ({
      ...current,
      scale: replayWorldSize
        ? clampBoardZoom(
            Math.min(
              1,
              replayViewport.width / Math.max(1, replayWorldSize.width),
              replayViewport.height / Math.max(1, replayWorldSize.height)
            )
          )
        : 1,
      centerX: replayWorldSize ? replayWorldSize.width / 2 : current.centerX,
      centerY: replayWorldSize ? replayWorldSize.height / 2 : current.centerY,
    }));
  }, [replayViewport.height, replayViewport.width, replayWorldSize]);
  const handleSortFullscreen = React.useCallback(() => {
    const target = appFullscreenRef.current;
    if (document.fullscreenElement === target) void fullscreen.exit(target);
    else void fullscreen.enter(target);
  }, [fullscreen.enter, fullscreen.exit]);
  const handleReplayFullscreen = React.useCallback(() => {
    const target = replayFullscreenRef.current;
    replayWindowAtOpenRef.current = currentBrowserViewport();
    setReplayResizeWarningDismissed(true);
    if (document.fullscreenElement === target) void fullscreen.exit(target);
    else void fullscreen.enter(target);
  }, [fullscreen.enter, fullscreen.exit]);
  const replayWorkflow = React.useMemo(() => {
    if (!replayRecording) return null;
    return toPersistedWorkflow(replayRecording.workflowAtStart);
  }, [replayRecording]);
  const replayActiveStageId = React.useMemo(
    () => (replayRecording && replayIndex ? replayStageIdAt(replayRecording, replayIndex, replayTimeMs) : null),
    [replayIndex, replayRecording, replayTimeMs]
  );
  const replayCards = React.useMemo(
    () =>
      replayRecording && replayIndex
        ? replayCardsAt(replayRecording, replayIndex, replayTimeMs)
        : [],
    [replayIndex, replayRecording, replayTimeMs]
  );
  const replayHasWidgetWorkflow =
    !!replayRecording &&
    !!replayWorkflow &&
    replayRecording.sortConfig.type !== 'open' &&
    replayWorkflow.templateId === replayRecording.sortConfig.type;
  const replayVisibleCards = React.useMemo(
    () =>
      replayHasWidgetWorkflow && replayWorkflow && replayActiveStageId
        ? visibleCardsForStage(replayCards, replayWorkflow, replayActiveStageId)
        : replayCards,
    [replayActiveStageId, replayCards, replayHasWidgetWorkflow, replayWorkflow]
  );
  const replaySurfaceScene = React.useMemo<StageSurfaceScene | null>(
    () =>
      replayHasWidgetWorkflow && replayWorkflow && replayActiveStageId
        ? buildStageSurfaceScene(
            replayWorkflow,
            replayActiveStageId,
            replayCards,
            null,
            'sort',
            replayViewport,
            null,
            replayRecording?.surfaceLayoutVersion || 1
          )
        : null,
    [replayActiveStageId, replayCards, replayHasWidgetWorkflow, replayViewport, replayWorkflow, replayRecording?.surfaceLayoutVersion]
  );
  const replayClusterMarkers = React.useMemo(() => replayIndex?.markers || [], [replayIndex]);
  const replayActivityMarkers = React.useMemo(
    () => replayClusterMarkers.filter((marker) => marker.score >= 6),
    [replayClusterMarkers]
  );
  const replayLiftedCardIds = React.useMemo(() => {
    if (!replayIndex) return [];
    const lifted = new Set<string>();
    for (const segment of replayIndex.segments) {
      if (segment.type !== 'drag' || replayTimeMs < segment.t0 || replayTimeMs >= segment.t1) continue;
      lifted.add(segment.cardId);
      for (const member of segment.groupMembers || []) lifted.add(member.cardId);
    }
    return [...lifted];
  }, [replayIndex, replayTimeMs]);
  const ignoreReplayInteraction = React.useCallback(() => undefined, []);
  const canUndoSetup = mode === 'setup' && !materialLocked && (!guidedStudy || showStudyWorkspace) && !projectInteractionDisabled && !!activeProjectId && setupUndoPast.length > 0;
  const canAdjustCardSize =
    mode === 'setup' &&
    !projectInteractionDisabled &&
    !!activeProjectId &&
    boardSize.width > 0 &&
    boardSize.height > 0 &&
    sortConfig.type !== 'closed';
  const stackOptions = React.useMemo<StackOption[]>(
    () =>
      sortConfig.type !== 'open' || !stacksEnabled
        ? []
        : stacks
        .map((stack) => ({ id: stack.id, name: stack.name, count: getStackCount(cards, stack.id) }))
        .filter((stack) => stack.count >= 2),
    [cards, sortConfig.type, stacks, stacksEnabled]
  );
  const activeWorkflowStageId = activeStageId || getDefaultActiveStageId(workflow);
  const stageVisibleCards = React.useMemo(
    () =>
      hasWidgetWorkflow && activeWorkflowStageId
        ? visibleCardsForStage(cards, workflow, activeWorkflowStageId)
        : cards,
    [activeWorkflowStageId, cards, hasWidgetWorkflow, workflow]
  );
  const boardSurfaceScene = React.useMemo<StageSurfaceScene | null>(
    () =>
      hasWidgetWorkflow && activeWorkflowStageId
        ? buildStageSurfaceScene(
            workflow,
            activeWorkflowStageId,
            cards,
            selectedWidgetId,
            mode,
            surfaceViewport,
            activeWidgetDropIndicator,
            currentSurfaceLayoutVersion
          )
        : null,
    [activeWidgetDropIndicator, activeWorkflowStageId, surfaceViewport, cards, hasWidgetWorkflow, mode, selectedWidgetId, workflow, currentSurfaceLayoutVersion]
  );
  const closedCategoryWidgets = React.useMemo(
    () => (sortConfig.type === 'closed' ? getClosedCategoryWidgets(workflow, activeWorkflowStageId) : []),
    [activeWorkflowStageId, sortConfig.type, workflow]
  );
  const stackBadges = React.useMemo(
    () => mode === 'end' || sortConfig.type !== 'open' || !stacksEnabled ? [] : buildStackBadges(cards, stacks, cardWidth, cardLayoutMode, selectedStackId),
    [cards, stacks, cardWidth, cardLayoutMode, mode, selectedStackId, sortConfig.type, stacksEnabled]
  );
  const replayStackBadges = React.useMemo(() => replayRecording?.sortConfig.type === 'open'
    ? buildStackBadges(replayCards, stackFrameAt(replayRecording.stackTrack, replayTimeMs)?.stacks || [], replayRecording.cardW, replayRecording.cardLayoutModeAtStart)
    : [], [replayCards, replayRecording, replayTimeMs]);
  const detailsPanelContext = React.useMemo<DetailsPanelContext>(() => {
    if (sortConfig.type === 'closed' && selectedWidget) {
      if (selectedWidget.kind === 'category') {
        return {
          kind: 'closed-target',
          widget: selectedWidget,
          count: countCardsInWidgetZone(cards, selectedWidget.stageId, selectedWidget.id, WIDGET_ZONE_CONTENT),
          onUpdateName: (name) => handlePatchSelectedWidget((widget) => ({ ...widget, title: name })),
          onUpdateDescription: (description) =>
            handlePatchSelectedWidget((widget) => (widget.kind === 'category' ? { ...widget, description } : widget)),
          onUpdateCapacityMode: (capacityMode) =>
            handlePatchSelectedWidget((widget) => (widget.kind === 'category' ? { ...widget, capacityMode } : widget)),
          onUpdateCapacity: (capacity) =>
            handlePatchSelectedWidget((widget) =>
              widget.kind === 'category' ? { ...widget, capacity: Math.max(1, Math.floor(capacity)) } : widget
            ),
          onUpdateAllowedTags: (allowedTags) =>
            handlePatchSelectedWidget((widget) => (widget.kind === 'category' ? { ...widget, allowedTags } : widget)),
          onUpdateLayout: (layout) =>
            handlePatchSelectedWidget((widget) => (widget.kind === 'category' ? { ...widget, layout } : widget)),
          onDelete: handleDeleteSelectedWidget,
        };
      }
    }

    if (sortConfig.type !== 'open' && selectedWidget) {
      if (selectedWidget.kind === 'pre-sort') {
        return {
          kind: 'pre-sort-widget',
          widget: selectedWidget,
          counts: [
            countCardsInWidgetZone(cards, selectedWidget.stageId, selectedWidget.id, selectedWidget.zones[0]?.id || ''),
            countCardsInWidgetZone(cards, selectedWidget.stageId, selectedWidget.id, selectedWidget.zones[1]?.id || ''),
          ],
          onUpdateTitle: (title) => handlePatchSelectedWidget((widget) => ({ ...widget, title })),
          onUpdateZoneLabel: (zoneId, label) =>
            handlePatchSelectedWidget((widget) =>
              widget.kind !== 'pre-sort'
                ? widget
                : {
                    ...widget,
                    zones: widget.zones.map((zone) => (zone.id === zoneId ? { ...zone, label } : zone)) as typeof widget.zones,
                  }
            ),
        };
      }
      if (selectedWidget.kind === 'qsort') {
        return {
          kind: 'qsort-widget',
          widget: selectedWidget,
          laneCounts: selectedWidget.lanes.map((lane) =>
            countCardsInWidgetZone(cards, selectedWidget.stageId, selectedWidget.id, lane.id)
          ),
          bucketCounts: selectedWidget.buckets.map((bucket) =>
            countCardsInWidgetZone(cards, selectedWidget.stageId, selectedWidget.id, bucket.id)
          ),
          onUpdateTitle: (title) => handlePatchSelectedWidget((widget) => ({ ...widget, title })),
          onUpdateLaneLabel: (laneId, label) =>
            handlePatchSelectedWidget((widget) =>
              widget.kind !== 'qsort'
                ? widget
                : {
                    ...widget,
                    lanes: widget.lanes.map((lane) => (lane.id === laneId ? { ...lane, label } : lane)),
                  }
            ),
          onUpdateBucketLabel: (bucketId, label) =>
            handlePatchSelectedWidget((widget) =>
              widget.kind !== 'qsort'
                ? widget
                : {
                    ...widget,
                    buckets: widget.buckets.map((bucket) => (bucket.id === bucketId ? { ...bucket, label } : bucket)),
                  }
            ),
          onUpdateBucketCapacity: (bucketId, capacity) =>
            handlePatchSelectedWidget((widget) =>
              widget.kind !== 'qsort'
                ? widget
                : {
                    ...widget,
                    buckets: widget.buckets.map((bucket) =>
                      bucket.id === bucketId ? { ...bucket, capacity: Math.max(0, Math.floor(capacity)) } : bucket
                    ),
                  }
            ),
          onGenerateNormalDistribution: handleGenerateQSortDistribution,
        };
      }
    }

    if (selectedStack && selectedStackCount >= 2) {
      return {
        kind: 'stack',
        stack: selectedStack,
        count: selectedStackCount,
        sortKey: stackSortKey,
        onUpdateName: handleRenameSelectedStack,
        onChangeSortKey: setStackSortKey,
        onSort: handleSortSelectedStack,
        onShuffle: handleShuffleSelectedStack,
        onSplit: handleSplitSelectedStack,
      };
    }

    if (selectedCard) {
      const availableStackOptions = stackOptions.filter((option) => option.id !== selectedCard.stackId);
      const selectedCardAssignment =
        activeWorkflowStageId && sortConfig.type !== 'open'
          ? selectedCard.widgetAssignments?.[activeWorkflowStageId]
          : undefined;
      const selectedCardWidget =
        selectedCardAssignment && sortConfig.type === 'closed'
          ? workflow.widgets.find((widget) => widget.id === selectedCardAssignment.widgetId) || null
          : null;
      return {
        kind: 'card',
        card: selectedCard,
        stack: selectedCard.stackId ? stackOptions.find((option) => option.id === selectedCard.stackId) || null : null,
        stackOptions: sortConfig.type === 'open' && stacksEnabled ? availableStackOptions : [],
        closedContainer:
          selectedCardWidget && (selectedCardWidget.kind === 'source' || selectedCardWidget.kind === 'category')
          ? {
              id: selectedCardWidget.id,
              name: selectedCardWidget.kind === 'source' ? 'Cards' : selectedCardWidget.title,
              count: countCardsInWidgetZone(
                cards,
                activeWorkflowStageId!,
                selectedCardWidget.id,
                selectedCardAssignment?.zoneId || WIDGET_ZONE_CONTENT
              ),
              kind: selectedCardWidget.kind === 'source' ? 'source' : 'target',
            }
          : null,
        onUpdateMeta: handleUpdateSelectedCardMeta,
        onBeginMetaEdit: handleBeginSelectedCardMetaEdit,
        onEndMetaEdit: handleEndSelectedCardMetaEdit,
        onDeleteCard: handleDeleteSelectedCard,
        onBringToFront: () => bringToFront(selectedCard.id),
        onOpenPreview: selectedCard.kind !== 'text' ? () => openMediaPreview(selectedCard.id) : undefined,
        onAddToStack:
          sortConfig.type === 'open' && stacksEnabled && availableStackOptions.length > 0
            ? handleAddSelectionToStack
            : undefined,
        onRemoveFromStack:
          sortConfig.type === 'open' && stacksEnabled && selectedCard.stackId ? handleRemoveCardFromStack : undefined,
      };
    }

    if (selectedCardCount > 1) {
      return {
        kind: 'multi',
        selectedCount: selectedCardCount,
        stackOptions,
        sharedStackId: sharedSelectionStackId,
        onCreateStack: sortConfig.type === 'open' && stacksEnabled ? handleCreateStackFromSelection : undefined,
        onAddToStack: sortConfig.type === 'open' && stacksEnabled ? handleAddSelectionToStack : undefined,
        onRemoveFromStack:
          sortConfig.type === 'open' && stacksEnabled && sharedSelectionStackId
            ? handleRemoveSelectionFromStack
            : undefined,
        onDeleteSelectedCards: handleDeleteSelectedCards,
      };
    }

    return { kind: 'none' };
  }, [
    bringToFront,
    handleAddSelectionToStack,
    handleCreateStackFromSelection,
    handleDeleteSelectedWidget,
    handleDeleteSelectedCard,
    handleDeleteSelectedCards,
    handleBeginSelectedCardMetaEdit,
    handleEndSelectedCardMetaEdit,
    handleGenerateQSortDistribution,
    handlePatchSelectedWidget,
    handleRemoveCardFromStack,
    handleRemoveSelectionFromStack,
    handleRenameSelectedStack,
    handleShuffleSelectedStack,
    handleSortSelectedStack,
    handleSplitSelectedStack,
    handleUpdateSelectedCardMeta,
    activeWorkflowStageId,
    cards,
    openMediaPreview,
    selectedCard,
    selectedCardCount,
    selectedStack,
    selectedStackCount,
    selectedWidget,
    sharedSelectionStackId,
    sortConfig.type,
    stacksEnabled,
    stackOptions,
    stackSortKey,
    workflow.widgets,
  ]);
  const showSetupDetailsDrawer =
    mode === 'setup' &&
    (selectedCardCount > 0 || selectedStackCount > 0 || !!selectedWidgetId) &&
    isDetailsDrawerOpen;
  const boardDragEnabled = !isReplaying && !isResizingCard;
  const closedTargetCount = React.useMemo(
    () => (sortConfig.type === 'closed' ? closedCategoryWidgets.length : 0),
    [closedCategoryWidgets.length, sortConfig.type]
  );
  const canAddClosedTarget = closedTargetCount < 5;
  const workflowConfiguredForSorting = isWorkflowConfiguredForSorting(workflow, sortConfig.type);
  const qSortSetupCapacity = React.useMemo(() => {
    if (sortConfig.type !== 'qsort') return null;
    const qSortStage = workflow.stages.find((stage) => stage.kind === 'qsort');
    const qSortWidget = getQSortWidget(workflow, qSortStage?.id);
    return qSortWidget ? qSortWidget.buckets.reduce((sum, bucket) => sum + bucket.capacity, 0) : null;
  }, [sortConfig.type, workflow]);
  const closedSetupCapacity = React.useMemo(() => {
    if (sortConfig.type !== 'closed' || closedCategoryWidgets.some((widget) => widget.capacityMode === 'unlimited')) {
      return null;
    }
    return closedCategoryWidgets.reduce((sum, widget) => sum + (widget.capacity || 0), 0);
  }, [closedCategoryWidgets, sortConfig.type]);
  const sortingSetupIssue = materialIssue || (
    cards.length === 0
      ? 'Add at least one card to begin.'
      : !workflowConfiguredForSorting
        ? sortConfig.type === 'closed'
          ? 'Add at least one category before starting.'
          : 'Finish configuring this sort before starting.'
        : qSortSetupCapacity != null && (guidedStudy ? guidedStudy.scale.reduce((sum, s) => sum + s.capacity, 0) !== cards.length : qSortSetupCapacity < cards.length)
          ? `The distribution has ${countLabel(qSortSetupCapacity, 'place')} for ${countLabel(cards.length, 'card')}. Open the Q-Sort design editor and fit the distribution.`
          : closedSetupCapacity != null && closedSetupCapacity < cards.length
            ? `The categories have ${countLabel(closedSetupCapacity, 'place')} for ${countLabel(cards.length, 'card')}. Increase a capacity before starting.`
            : null);
  const canStartSorting =
    !!activeProjectId &&
    isProjectHydrated &&
    !isProjectBusy &&
    !sortingSetupIssue;
  const startPreparedSort = () => {
    if (sortConfig.type !== 'qsort') { startSortingWorkflow(); return; }
    // All live Q-Sorts use the task-based flow. Restore preparation before
    // leaving a replay so its displayed positions never become the setup.
    if (mode === 'end') {
      returnToSetupFromReplay();
      if (guidedStudy) setShowStudyWorkspace(false);
      else setShowStudySetup(true);
    } else if (!guidedStudy) setShowStudySetup(true);
    else {
      const next = studyRounds.findIndex(round => !round?.studyRound?.completedAt);
      if (next < 0) setShowStudyWorkspace(false);
      else void startStudyRound(next);
    }
  };
  const hasNextWorkflowStage =
    sortConfig.type === 'qsort' && activeWorkflowStageId ? !!getNextStageId(workflow, activeWorkflowStageId) : false;
  const isCurrentWorkflowStageComplete =
    hasWidgetWorkflow && activeWorkflowStageId ? isStageComplete(workflow, activeWorkflowStageId, cards) : true;
  const canEndSorting = hasWidgetWorkflow ? isCurrentWorkflowStageComplete : true;
  const incompleteStageCardCount = React.useMemo(() => {
    if (!hasWidgetWorkflow || !activeWorkflowStageId) return 0;
    const source = getSourceWidget(workflow, activeWorkflowStageId);
    if (source) {
      return countCardsInWidgetZone(cards, activeWorkflowStageId, source.id, WIDGET_ZONE_CONTENT);
    }
    const qSortWidget = getQSortWidget(workflow, activeWorkflowStageId);
    return qSortWidget
      ? qSortWidget.lanes.reduce(
          (sum, lane) => sum + countCardsInWidgetZone(cards, activeWorkflowStageId, qSortWidget.id, lane.id),
          0
        )
      : 0;
  }, [activeWorkflowStageId, cards, hasWidgetWorkflow, workflow]);
  const sortCompletionHint =
    !canEndSorting && incompleteStageCardCount > 0
      ? incompleteStageCardCount === 1
        ? 'Place the remaining card before continuing.'
        : `Place all ${incompleteStageCardCount} remaining cards before continuing.`
      : null;
  const activeSortStageLabel =
    sortConfig.type === 'qsort' && activeWorkflowStageId
      ? workflow.stages.find((stage) => stage.id === activeWorkflowStageId)?.name || null
      : null;
  const showSortStagePill = !!activeSortStageLabel && activeSortStageLabel !== getTemplateLabel(sortConfig.type);
  const cleanStudySort = !!guidedStudy && recordingSession?.surfaceLayoutVersion === 4 && !hasNextWorkflowStage;
  const studyPlacedCount = boardSurfaceScene?.surfaces.reduce((total, surface) => total + (surface.kind === 'qsort-stage' ? surface.buckets.reduce((sum, bucket) => sum + bucket.count, 0) : 0), 0) || 0;
  const sortCompletionMessage =
    sortConfig.type === 'qsort' && hasNextWorkflowStage
      ? 'First impressions sorted.'
      : sortConfig.type === 'qsort'
        ? 'Distribution complete.'
        : 'All cards placed.';
  React.useEffect(() => {
    if (mode !== 'setup' || showDemoProjects || isFirstVisit) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'z') return;
      if (isEditableTarget(event.target)) return;
      if (!canUndoSetup) return;

      event.preventDefault();
      undoSetup();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canUndoSetup, isFirstVisit, mode, showDemoProjects, undoSetup]);

  const renderProjectControls = () => (
    <div className="projectTools projectTools--compact">
      <div className="projectTools__row projectTools__row--select">
        <select
          className="projectTools__select"
          value={activeProjectId || ''}
          disabled={projectInteractionDisabled || projects.length === 0}
          onChange={(e) => void switchProject(e.currentTarget.value)}
          aria-label="Select project"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <div className="projectTools__row projectTools__row--actions">
        <button className="btn btn--ghost btn--tiny" type="button" disabled={projectInteractionDisabled} onClick={handleCreateProject}>
          <FilePlus2 />New
        </button>
        <button
          className="btn btn--ghost btn--tiny"
          type="button"
          disabled={projectInteractionDisabled || !activeProject}
          onClick={handleRenameProject}
        >
          <Pencil />Rename
        </button>
        <button
          className="btn btn--ghost btn--tiny btn--dangerSoft"
          type="button"
          disabled={projectInteractionDisabled || !activeProject}
          onClick={handleDeleteProject}
        >
          <Trash2 />Delete
        </button>
      </div>
      <div className="projectTools__row projectTools__row--actions projectTools__row--transfer">
        <button className="btn btn--ghost btn--tiny" type="button" disabled={projectInteractionDisabled} onClick={handleImportProject}>
          <Upload />Import
        </button>
        <button
          className="btn btn--ghost btn--tiny"
          type="button"
          disabled={projectInteractionDisabled || !activeProject}
          onClick={handleExportProject}
        >
          <Download />Export
        </button>
      </div>

    </div>
  );

  if (storageFailure) return <main className="studyPage" role="alert">
    <h1>Could not load your workspace</h1>
    <p>Keep this tab open. Check that browser storage is enabled and has space, then retry to recover pending changes.</p>
    <button className="btn" onClick={() => window.location.reload()}>Try again</button>
  </main>;

  if (!projectBootstrapped || isStudyLoading) return <div className="app app--study"><div className="studyShell"><main className="studyPage" role="status"><h1>Preparing study…</h1><p>Checking for a prepared project in this browser.</p></main></div></div>;

  const saveAlert = mode === 'sort' && (unsavedId === recordingId || projectStatus.startsWith('Could not save')) ?
    <div className="recordingSaveAlert" role="alert">
      {projectStatus.startsWith('Could not save') ? projectStatus :
        'Could not save the latest recording. Keep this tab open. Check browser storage and retry.'}
      <button className="btn btn--tiny" disabled={isProjectBusy} onClick={async () => {
        if (await flushCurrentRecordingSession('retry recording save')) setProjectStatus('Progress saved. You can continue sorting.');
      }}>Retry save</button>
    </div> : null;

  if (needsStudyImport) return <div className="app app--study"><div className="studyShell">
    <header className="studyHeader"><span><PanelsTopLeft />SortBoard / Study setup</span><a href={import.meta.env.BASE_URL}>Open workspace</a></header>
    <main className="studyPage" lang="de"><p className="studyEyebrow">Am Seminarrechner vorbereiten</p><h1>Sortierprojekt öffnen</h1>
      <p className="studyIntro">Importiere die vorbereitete Projekt-ZIP. Sie enthält die Bilder, beide Aufgaben und das Raster. Du musst nichts einstellen.</p>
      <p>Danach öffnet sich die Einführung. Mit <strong>Start sorting</strong> beginnt die Übung; dann kann die Gruppe selbstständig weiterarbeiten.</p>
      <p className="hint">Die Daten bleiben in diesem Browser. Am Ende sichert die Gruppe ihre Ergebnisse mit Export study.</p>
      <button className="btn studyPrimary" disabled={isProjectBusy} onClick={handleImportProject}><Upload />Import project</button>
      <input ref={projectImportInputRef} data-testid="project-import-input" type="file" className="srOnly" aria-hidden="true" tabIndex={-1} accept=".zip,.sortboard.zip,application/zip"
        onChange={e => { const file = e.currentTarget.files?.[0]; if (file) handleImportProjectFile(file); e.currentTarget.value = ''; }} />
      {projectStatus ? <p className="studyStatus" role={/failed|could not/i.test(projectStatus) ? 'alert' : 'status'}>{projectStatus}</p> : null}
    </main>
  </div></div>;

  if (activeProjectId && !isProjectHydrated) return <main className="studyPage" role="status">Loading project…</main>;

  const accessDialog = accessAction ? <HandoffDialog action={accessAction} lock={handoff}
    onCancel={() => setAccessAction(null)} onConfirm={confirmAccess} /> : null;
  if (handoff && (activeProjectId !== handoff.projectId || !guidedStudy || materialIssue || showStudyWorkspace)) {
    return <main className="studyPage"><h1>Study unavailable</h1><p role="alert">Ask your facilitator to check this study.</p>
      <button className="btn" onClick={() => setAccessAction('end')}>End handover</button>{accessDialog}</main>;
  }
  if (guidedStudy && !materialIssue && !showStudyWorkspace && mode === 'setup' && isProjectHydrated) return <div className="app app--study" ref={appFullscreenRef}>
    {accessDialog}
    <StudyScreens study={guidedStudy} recordings={studyRounds} cards={cards} busy={isProjectBusy} status={projectStatus}
      role={handoff ? review ? 'review' : 'participant' : 'facilitator'} onAccess={setAccessAction} onReturn={() => setReview(false)}
      onStart={index => void startStudyRound(index)} onReplay={recording => void openStudyReplay(recording)}
      onExport={() => void handleExportProject()}
      onWorkspace={() => setShowStudyWorkspace(true)} onPreview={card => openMediaPreview(card.id)} />
    {previewCard ? <VideoPreviewDialog card={previewCard} onClose={closeMediaPreview} showMetadata={false} /> : null}
  </div>;

  return (
    <div className={`app app--${mode}`} ref={appFullscreenRef}>
      {accessDialog}
      {showStudySetup && activeProject ? <StudySetupDialog study={activeProject.study} projectName={activeProject.name} instructions={activeProject.instructions}
        workflow={workflow} cardCount={cards.length} onSave={saveStudyDesign} onClose={() => setShowStudySetup(false)} /> : null}
      {isFirstVisit && !showDemoProjects ? <WelcomeDialog busy={isProjectBusy} status={projectStatus}
        onBlank={handleCreateProject} onDemo={() => setShowDemoProjects(true)} onImport={handleImportProject} /> : null}
      {showDemoProjects ? (
        <React.Suspense fallback={<div className="demoLoading" role="status">Opening demo library...</div>}>
          <DemoProjectDialog firstVisit={isFirstVisit}
            onClose={() => setShowDemoProjects(false)} onImport={importProjectArchive} />
        </React.Suspense>
      ) : null}
      {!handoff && <input
        ref={projectImportInputRef}
        data-testid="project-import-input"
        className="srOnly"
        aria-hidden="true"
        tabIndex={-1}
        type="file"
        accept=".zip,.sortboard.zip,application/zip"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          if (file) {
            handleImportProjectFile(file);
          }
          e.currentTarget.value = '';
        }}
      />}
      {guidedStudy && !showStudyWorkspace && mode === 'end' ? <header className="studyHeader"><button className="btn btn--ghost" onClick={returnToSetupFromReplay}><ArrowLeft />Back to study</button><strong>{replayRecording?.studyRound?.title}</strong></header> : mode !== 'sort' ? <header className="appHeader">
        <span className="appHeader__brand"><PanelsTopLeft /><span>SortBoard</span></span>
        <ProjectMenu name={activeProject?.name || 'No project yet'} disabled={projectInteractionDisabled}>
          {renderProjectControls()}
        </ProjectMenu>
        <nav className="appHeader__nav" aria-label="Project views">
          <button type="button" className={mode === 'setup' ? 'isActive' : ''} aria-current={mode === 'setup' ? 'page' : undefined} disabled={projectInteractionDisabled} onClick={() => { if (mode === 'end') returnToSetupFromReplay(); }}><LayoutDashboard />Setup</button>
          <button type="button" className={mode === 'end' ? 'isActive' : ''} aria-label={`Recordings (${sessions.length})`} aria-current={mode === 'end' ? 'page' : undefined} disabled={projectInteractionDisabled} onClick={() => { if (mode === 'setup') void openRecordings(); }}><History />Recordings<span className="navCount">{sessions.length}</span></button>
        </nav>
        <div className="appHeader__tools">
          {guidedStudy && !materialIssue && mode === 'setup' ? <button className="btn btn--ghost" disabled={projectInteractionDisabled}
            onClick={() => setShowStudyWorkspace(false)}>Study overview</button> : null}
          {activeProject?.instructions ? <details className="projectInstructions"><summary aria-label="Instructions" title="Instructions"><BookOpen /><span className="toolbarLabel">Instructions</span></summary><p>{activeProject.instructions}</p></details> : null}
          <button className="btn btn--ghost btn--tiny" type="button" aria-label="Controls" title="Controls" onClick={() => setShowControls(true)}><HelpCircle /><span className="toolbarLabel">Controls</span></button>
          {mode === 'setup' ? <>
            <button className="btn btn--ghost btn--icon" type="button" aria-label="Undo" title="Undo" onClick={undoSetup} disabled={!canUndoSetup}><Undo2 /></button>
            <button className="btn appHeader__start" type="button" onClick={startPreparedSort} disabled={!canStartSorting} aria-describedby={sortingSetupIssue ? 'sorting-setup-issue' : undefined}>Start sorting<ArrowRight /></button>
          </> : null}
        </div>
      </header> : null}
      {mode === 'setup' ? (
        <div className="layout layout--setupThreePane">
          <aside className="panel">
            <div className="panel__demos"><button className="btn btn--ghost" type="button" disabled={projectInteractionDisabled} onClick={() => setShowDemoProjects(true)}><FolderOpen />Demo projects<ArrowRight /></button></div>
            {resumable && <div className="panel__top">
              <strong>Unfinished recording</strong>
              <p className="hint">{countLabel(resumable.segments.length, 'action')} saved. Starting a new sort keeps this recording.</p>
              <button className="btn" disabled={projectInteractionDisabled}
                onClick={() => startSortingWorkflow(resumable)}>Resume sorting</button>
            </div>}
            {sortingSetupIssue ? <div className="panel__top">
              {sortingSetupIssue ? (
                <div className="actionHint" id="sorting-setup-issue" role="status">
                  {sortingSetupIssue}
                </div>
              ) : null}
            </div> : null}

            <div className="panel__section">
              <div className="sectionTitle">Cards<span className="sectionCount">{cards.length}</span></div>

              {materialLocked ? <>
                <strong>Study cards are locked.</strong>
                <p className="hint">To change these cards, create a copy without recordings.</p>
                <button className="btn btn--ghost" disabled={projectInteractionDisabled || !!materialIssue}
                  onClick={() => void newStudyParticipant(true)}>Create editable copy</button>
              </> : <>
              <div
                className="dropzone"
                onDragOver={(e) => {
                  const hasFiles = Array.from(e.dataTransfer.types).includes('Files');
                  if (!hasFiles) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                }}
                onDrop={(e) => {
                  if (!Array.from(e.dataTransfer.types).includes('Files')) return;
                  e.preventDefault();
                  const files = Array.from(e.dataTransfer.files || []).filter(isSupportedMediaFile);
                  if (files.length > 0) addLocalMedia(files);
                }}
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
              >
                <ImagePlus className="dropzone__icon" />
                <div className="dropzone__title">Add images or videos</div>
                <div className="dropzone__sub">Choose files or drop them here.</div>
                <input
                  ref={fileInputRef}
                  data-testid="media-input"
                  className="srOnly"
                  aria-hidden="true"
                  tabIndex={-1}
                  type="file"
                  accept={SUPPORTED_MEDIA_ACCEPT}
                  multiple
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []).filter(isSupportedMediaFile);
                    if (files.length) addLocalMedia(files);
                    // reset input so selecting same file again triggers change
                    e.currentTarget.value = '';
                  }}
                />
              </div>

              <div className="panel__row">
                <button className="btn btn--ghost" type="button" onClick={addTextCard}>
                  <Type />Text card
                </button>
              </div>
              </>}
            </div>

            <div className="panel__section">
              <div className="sectionTitle">Sort type</div>
              <div className="segmented segmented--sortTypes" role="group" aria-label="Sort type">
                <button
                  type="button"
                  className={`segmented__btn ${sortConfig.type === 'open' ? 'isActive' : ''}`}
                  aria-pressed={sortConfig.type === 'open'}
                  disabled={materialLocked}
                  onClick={() => setSortType('open')}
                >
                  Open sort
                </button>
                <button
                  type="button"
                  className={`segmented__btn ${sortConfig.type === 'closed' ? 'isActive' : ''}`}
                  aria-pressed={sortConfig.type === 'closed'}
                  disabled={materialLocked}
                  onClick={() => setSortType('closed')}
                >
                  Closed sort
                </button>
                <button
                  type="button"
                  className={`segmented__btn ${sortConfig.type === 'qsort' ? 'isActive' : ''}`}
                  aria-pressed={sortConfig.type === 'qsort'}
                  disabled={materialLocked}
                  onClick={() => setSortType('qsort')}
                >
                  Q-Sort
                </button>
              </div>
              <div className="sortTypeDescription">{sortTypeDescription(sortConfig.type)}</div>
              {sortConfig.type === 'qsort' ? <div className="qSortDesignSummary">
                <button className="btn btn--ghost" disabled={projectInteractionDisabled} onClick={() => setShowStudySetup(true)}><Settings2 />{guidedStudy ? 'Edit Q-Sort design' : 'Set up tasks and rounds'}</button>
                {guidedStudy ? <span className="hint">{countLabel(guidedStudy.rounds.length, 'round')} · Pre-sort {guidedStudy.preSort ? 'on' : 'off'}</span> : null}
              </div> : null}

              {sortConfig.type === 'open' ? (
                <div className="toggleSettingGroup">
                  <div className="toggleSetting">
                    <div className="toggleSetting__copy">
                      <label className="toggleSetting__label" htmlFor="allow-stacks-switch">
                        Allow stacks
                      </label>
                      <div className="toggleSetting__help" id="allow-stacks-help">
                        Drop cards together to group them. Turning this off separates existing stacks.
                      </div>
                    </div>
                    <label className="toggleSwitch">
                      <input
                        id="allow-stacks-switch"
                        type="checkbox"
                        role="switch"
                        checked={stacksEnabled}
                        disabled={projectInteractionDisabled}
                        aria-describedby="allow-stacks-help"
                        onChange={(event) => handleStacksEnabledChange(event.currentTarget.checked)}
                      />
                      <span className="toggleSwitch__track" aria-hidden>
                        <span className="toggleSwitch__thumb" />
                      </span>
                    </label>
                  </div>

                  <div className="toggleSetting">
                    <div className="toggleSetting__copy">
                      <label className="toggleSetting__label" htmlFor="allow-board-zoom-switch">
                        Allow board zoom
                      </label>
                      <div className="toggleSetting__help" id="allow-board-zoom-help">
                        Let participants change the board zoom.
                      </div>
                    </div>
                    <label className="toggleSwitch">
                      <input
                        id="allow-board-zoom-switch"
                        type="checkbox"
                        role="switch"
                        checked={zoomEnabled}
                        disabled={projectInteractionDisabled}
                        aria-describedby="allow-board-zoom-help"
                        onChange={(event) => handleZoomEnabledChange(event.currentTarget.checked)}
                      />
                      <span className="toggleSwitch__track" aria-hidden>
                        <span className="toggleSwitch__thumb" />
                      </span>
                    </label>
                  </div>
                </div>
              ) : null}

              {sortConfig.type === 'closed' ? (
                <div className="columns">
                  <div className="columns__label">Categories</div>
                  <div className="columns__controls">
                    <button className="btn btn--ghost btn--tiny" type="button" onClick={handleCreateClosedTarget} disabled={!canAddClosedTarget}>
                      <Plus />Add category
                    </button>
                    <div className="columns__value">{closedTargetCount} / 5</div>
                  </div>
                </div>
              ) : null}

              {sortConfig.type === 'qsort' && guidedStudy && workflow.stages.length > 1 ? (
                <div className="columns">
                  <div className="columns__label">Preview</div>
                  <div className="segmented segmented--compact" role="group" aria-label="Setup stage">
                    {workflow.stages
                      .slice()
                      .sort((a, b) => a.order - b.order)
                      .map((stage) => (
                        <button
                          key={stage.id}
                          type="button"
                          className={`segmented__btn ${activeWorkflowStageId === stage.id ? 'isActive' : ''}`}
                          aria-pressed={activeWorkflowStageId === stage.id}
                          onClick={() => {
                            setActiveStageId(stage.id);
                            const stageWidget = workflow.widgets.find(
                              (widget) =>
                                widget.stageId === stage.id && (widget.kind === 'pre-sort' || widget.kind === 'qsort')
                            );
                            setSelectedWidgetId(stageWidget?.id || null);
                          }}
                        >
                          {stage.name}
                        </button>
                      ))}
                  </div>
                </div>
              ) : null}
            </div>

            <details className="panel__section displaySettings">
              <summary><Settings2 />Display</summary>
              <label className="fullscreenStartOption">
                <input
                  type="checkbox"
                  role="switch"
                  checked={startInFullscreen}
                  disabled={projectInteractionDisabled || !fullscreen.supported}
                  aria-describedby="start-fullscreen-help"
                  onChange={event => handleStartInFullscreenChange(event.currentTarget.checked)}
                />
                Start in full screen
              </label>
              <div className="hint" id="start-fullscreen-help">
                {fullscreen.supported ? 'Press Esc to leave full screen.' : 'Full screen is unavailable in this browser.'}
              </div>

              <div className="layoutModeControl">
                <div className="layoutModeControl__label">Layout</div>
                <div className="segmented segmented--compact segmented--layoutModes" role="group" aria-label="Card proportions">
                  <button
                    type="button"
                    className={`segmented__btn ${cardLayoutMode === 'as-is' ? 'isActive' : ''}`}
                    aria-pressed={cardLayoutMode === 'as-is'}
                    onClick={() => setLayoutMode('as-is')}
                  >
                    Original ratio
                  </button>
                  <button
                    type="button"
                    className={`segmented__btn ${cardLayoutMode === 'fixed-16-9' ? 'isActive' : ''}`}
                    aria-pressed={cardLayoutMode === 'fixed-16-9'}
                    onClick={() => setLayoutMode('fixed-16-9')}
                  >
                    Fixed 16:9
                  </button>
                  <button
                    type="button"
                    className={`segmented__btn ${cardLayoutMode === 'fixed-9-16' ? 'isActive' : ''}`}
                    aria-pressed={cardLayoutMode === 'fixed-9-16'}
                    onClick={() => setLayoutMode('fixed-9-16')}
                  >
                    Fixed 9:16
                  </button>
                </div>
              </div>
              {sortConfig.type === 'open' ? (
                <div className="cardSizeControl">
                  <label className="cardSizeControl__label" htmlFor="card-size-slider">
                    Card size <span className="mono">{cardWidth}px</span>
                  </label>
                  <input
                    id="card-size-slider"
                    className="cardSizeControl__range"
                    type="range"
                    aria-label="Card size"
                    min={CARD_W_MIN}
                    max={CARD_W_MAX}
                    step={CARD_W_STEP}
                    value={cardWidth}
                    disabled={!canAdjustCardSize}
                    onChange={(event) => handleCardWidthChange(Number(event.currentTarget.value))}
                  />
                </div>
              ) : null}
            </details>
            <div className="panel__footer"><span className="saveStatus" data-testid="project-status" role="status">{!projectStatus || /saved|imported|exported|renamed|created|deleted/i.test(projectStatus) ? <Check /> : /failed|could not|cannot/i.test(projectStatus) ? <CircleAlert /> : null}{projectStatus || 'Saved in this browser'}</span></div>
          </aside>

          <main className="main" {...(projectInteractionDisabled || materialLocked ? { inert: '' } : {})}>
            <Board
              key={`${activeProjectId}:setup`}
              mode={mode}
              studyPrompt={guidedStudy ? { text: guidedStudy.rounds[0].prompt, language: guidedStudy.taskLanguage || 'en', scale: studyCopy(guidedStudy).scale } : undefined}
              sortConfig={sortConfig}
              cards={hasWidgetWorkflow ? stageVisibleCards : cards}
              stackBadges={stackBadges}
              onRenameStack={isProjectBusy ? undefined : handleRenameStack}
              stackDropPreview={stackDropPreview}
              surfaceScene={boardSurfaceScene}
              baseCardWidth={cardWidth}
              cardLayoutMode={cardLayoutMode}
              selectedCardIds={selectedCardIds}
              worldSize={sortConfig.type === 'open' ? boardViewport : undefined}
              panEnabled={sortConfig.type === 'open'}
              boardRef={boardRef}
              dragEnabled={boardDragEnabled}
              onBringToFront={bringToFront}
              onMoveEnd={handleMoveEnd}
              onResizeStart={startCardResize}
              onSelectCard={handleSelectCard}
              onSelectStack={handleSelectStack}
              onSelectWidget={handleSelectWidget}
              onStackDragStart={handleStackDragStart}
              onStackDragMove={handleStackDragMove}
              onStackDragEnd={handleStackDragEnd}
              onWidgetDragStart={handleWidgetDragStart}
              onWidgetResizeStart={handleWidgetResizeStart}
              onClearSelection={handleClearSelection}
              onLassoSelect={handleLassoSelect}
              onDragTraceStart={handleDragTraceStart}
              onDragTraceSample={handleDragTraceSample}
              onOpenPreview={openMediaPreview}
              onFilesAdded={addLocalMedia}
            />
            {showSetupDetailsDrawer ? <>
              {isNarrowSetupLayout ? <button className="detailsDrawerBackdrop" type="button" tabIndex={-1} aria-label="Close details panel" onClick={() => setIsDetailsDrawerOpen(false)} /> : null}
              <CardDetailsPanel context={detailsPanelContext} onEditQSortDesign={sortConfig.type === 'qsort' ? () => setShowStudySetup(true) : undefined} isDrawer={isNarrowSetupLayout} floating={!isNarrowSetupLayout} onClose={() => setIsDetailsDrawerOpen(false)} />
            </> : null}
            {!isDetailsDrawerOpen && (selectedCardCount > 0 || selectedStackCount > 0 || selectedWidgetId) ? <button className="btn btn--ghost detailsOpenButton" onClick={() => setIsDetailsDrawerOpen(true)}><PanelRightOpen />Details</button> : null}
          </main>
        </div>
      ) : mode === 'sort' ? (
        <div className="layout layout--sort">
          <div className={`sortBar ${guidedStudy ? 'sortBar--study' : ''} ${cleanStudySort ? 'sortBar--studyClean' : ''}`}>
            {guidedStudy && cleanStudySort ? <>
              <button className="btn btn--ghost sortBar__icon" aria-label="Pause" title="Pause" disabled={isProjectBusy} onClick={() => void pauseStudyRound()}><Pause /></button>
              <span className="studyRoundIndicator" title={recordingSession?.studyRound?.title} aria-label={`Round ${guidedStudy.rounds.findIndex(r => r.id === recordingSession?.studyRound?.id) + 1} of ${guidedStudy.rounds.length}`}>
                {guidedStudy.rounds.findIndex(r => r.id === recordingSession?.studyRound?.id) + 1}<span>/</span>{guidedStudy.rounds.length}
              </span>
              <span className="studyToolbarSpacer" />
              <button className="btn btn--ghost sortBar__icon" aria-label="Controls" title="Controls" onClick={() => setShowControls(true)}><HelpCircle /></button>
              <span className="sortBar__recIndicator" data-testid="recording-status" role="status" aria-label="Recording sorting movements" title={`Recording · ${countLabel(sortMoveCount, 'action')}`}><span className="srOnly">Recording</span></span>
              <button className="btn btn--ghost sortBar__icon" aria-label={isSortFullscreen ? 'Exit full screen' : 'Full screen'} title={isSortFullscreen ? 'Exit full screen' : 'Full screen'} disabled={isProjectBusy || !fullscreen.supported} onClick={handleSortFullscreen}>{isSortFullscreen ? <Minimize /> : <Maximize />}</button>
              <span className="studyProgress" aria-label={`${studyPlacedCount} of ${cards.length} placed`} title={`${studyPlacedCount} of ${cards.length} placed`}>{studyPlacedCount}<span>/</span>{cards.length}</span>
              <button className="btn sortBar__finish" disabled={isProjectBusy || !canEndSorting} onClick={hasNextWorkflowStage ? handleAdvanceSortStage : () => void endSorting()}>{hasNextWorkflowStage ? 'Continue to Q-Sort' : 'Finish round'}<ArrowRight /></button>
            </> : guidedStudy ? <>
              <button className="btn btn--ghost btn--tiny" disabled={isProjectBusy} onClick={() => void pauseStudyRound()}>Pause</button>
              <div className="studySortPrompt" lang={guidedStudy.taskLanguage || 'en'}><small>Round {guidedStudy.rounds.findIndex(r => r.id === recordingSession?.studyRound?.id) + 1} of {guidedStudy.rounds.length} · {recordingSession?.studyRound?.title}</small>
                <strong>{recordingSession?.studyRound?.prompt}</strong></div>
              <button className="btn btn--ghost btn--tiny" onClick={() => setShowControls(true)}>Controls</button>
              <span className="sortBar__recIndicator" data-testid="recording-status" title={`Recording · ${countLabel(sortMoveCount, 'action')}`}>Recording</span>
              <button className="btn btn--ghost sortBar__icon" aria-label={isSortFullscreen ? 'Exit full screen' : 'Full screen'} disabled={isProjectBusy || !fullscreen.supported} onClick={handleSortFullscreen}>{isSortFullscreen ? <Minimize /> : <Maximize />}</button>
              <button className="btn sortBar__finish" disabled={isProjectBusy || !canEndSorting} onClick={hasNextWorkflowStage ? handleAdvanceSortStage : () => void endSorting()}>{hasNextWorkflowStage ? 'Continue to Q-Sort' : 'Finish round'}<ArrowRight /></button>
            </> : <>

            <button className="btn btn--ghost sortBar__icon" type="button" aria-label="Leave sorting" title="Leave sorting"
              disabled={isProjectBusy || isReplaying || fullscreen.pending} onClick={handleBackToSetupFromSort}>
              <ArrowLeft />
            </button>
            <div className="sortBar__identity">
              <span className="sortProjectName" title={activeProject?.name}>{activeProject?.name}</span>
              {hasWidgetWorkflow && isCurrentWorkflowStageComplete
                ? <span className="sortReady" data-testid="sort-completion" role="status">{sortCompletionMessage}</span>
                : showSortStagePill ? <span className="sortBar__stage">{activeSortStageLabel}</span> : null}
            </div>
            {activeProject?.instructions ? (
              <details className="projectInstructions projectInstructions--sort"><summary><BookOpen />Instructions</summary><p>{activeProject.instructions}</p></details>
            ) : null}
            <button className="btn btn--ghost btn--tiny" type="button" onClick={() => setShowControls(true)}><HelpCircle />Controls</button>
            <span className="sortBar__recIndicator" data-testid="recording-status" data-camera-changes={sortCameraChangeCount}
              title={`Recording · ${countLabel(sortMoveCount, 'action')}`}>
              Recording<span className="srOnly"> · {countLabel(sortMoveCount, 'action')}</span>
            </span>
            <button className="btn btn--ghost sortBar__icon" type="button"
              disabled={isProjectBusy || !fullscreen.supported || fullscreen.pending}
              aria-pressed={isSortFullscreen} aria-label={isSortFullscreen ? 'Exit full screen' : 'Full screen'}
              title={isSortFullscreen ? 'Exit full screen (Esc)' : 'Full screen'} onClick={handleSortFullscreen}>
              {isSortFullscreen ? <Minimize /> : <Maximize />}
            </button>
            <button className="btn btn--tiny sortBar__finish" type="button"
              disabled={isProjectBusy || isReplaying || fullscreen.pending || !canEndSorting}
              title={sortCompletionHint || undefined} aria-describedby={sortCompletionHint ? 'sort-completion-hint' : undefined}
              onClick={sortConfig.type === 'qsort' && hasNextWorkflowStage ? handleAdvanceSortStage : endSorting}>
              {sortConfig.type === 'qsort' && hasNextWorkflowStage ? 'Continue to Q-Sort' : 'Finish sorting'}<ArrowRight />
            </button>
            {sortCompletionHint ? <span className="srOnly" id="sort-completion-hint">{sortCompletionHint}</span> : null}
            {fullscreen.message ? <span className="fullscreenStatus" role="status">{fullscreen.message}</span> : null}
            </>}
          </div>

          {saveAlert}
          <main className="main" {...(isProjectBusy ? { inert: '' } : {})}>
            <Board
              key={`${activeProjectId}:sort:${recordingId}`}
              mode={mode}
              studyPrompt={guidedStudy && recordingSession?.studyRound ? { text: recordingSession.studyRound.prompt, language: (recordingSession.studyRound.design || guidedStudy).taskLanguage || 'en', scale: studyCopy(recordingSession.studyRound.design || guidedStudy).scale } : undefined}
              sortConfig={sortConfig}
              cards={hasWidgetWorkflow ? stageVisibleCards : cards}
              stackBadges={stackBadges}
              onRenameStack={isProjectBusy ? undefined : handleRenameStack}
              stackDropPreview={stackDropPreview}
              surfaceScene={boardSurfaceScene}
              baseCardWidth={cardWidth}
              cardLayoutMode={cardLayoutMode}
              boardRef={boardRef}
              dragEnabled={boardDragEnabled}
              worldSize={sortWorldSize}
              viewScale={sortWorldSize ? sortViewScale : 1}
              initialViewCenter={sortWorldSize ? resumeCenterRef.current : undefined}
              panEnabled={!!sortWorldSize}
              onViewChange={sortWorldSize ? handleSortBoardViewChange : undefined}
              onBringToFront={bringToFront}
              onMoveEnd={handleMoveEnd}
              onStackDragStart={handleStackDragStart}
              onStackDragMove={handleStackDragMove}
              onStackDragEnd={handleStackDragEnd}
              onDragTraceStart={handleDragTraceStart}
              onDragTraceSample={handleDragTraceSample}
              onOpenPreview={openMediaPreview}
              onFilesAdded={addLocalMedia}
            />
            {sortWorldSize && zoomEnabled ? (
              <div className="sortZoomDock">
                <ZoomControls disabled={isProjectBusy} scale={sortViewScale} onChange={handleSortZoomChange} onFit={handleSortZoomFit} />
              </div>
            ) : null}
          </main>
        </div>
      ) : (
        <div className="layout layout--sort layout--replay">
          {guidedStudy && !showStudyWorkspace ? <p className="studyReplayHint" lang={guidedStudy.taskLanguage || 'en'}>{studyCopy(guidedStudy).replayHint}</p> : <div className="recordingsHeader">
            <div><strong>{replayRecording ? 'Recording' : 'Recordings'}</strong>{replayRecording ? <span className="hint">{countLabel(replayRecording.segments.length, 'recorded action')}{replayCameraChangeCount ? ` · ${countLabel(replayCameraChangeCount, 'view change')}` : ''}</span> : null}</div>
            <button className="btn btn--ghost" type="button" disabled={!canStartSorting || isReplaying} onClick={startPreparedSort}><Plus />New sorting session</button>
            <div className="recordingsHeader__save">
              <span className="hint" role="status" data-testid="project-status">{projectStatus || 'Saved in this browser.'}</span>
              <button className="btn btn--ghost" type="button" disabled={projectInteractionDisabled} onClick={handleExportProject}><Download />Export project</button>
            </div>
          </div>}

          <main className="main main--replay">
            {!replayRecording ? <section className="recordingsEmpty"><h2>No recordings yet</h2><p>Finish a sort to create a replay.</p><button className="btn" onClick={returnToSetupFromReplay}>Prepare a sort</button></section> : <section className="replayStage">
              <div className="replayPresentation" ref={replayFullscreenRef}>
                <div className="replayPlayback">
                  {isReplaying ? <button className="btn" onClick={pauseReplay}><Pause />Pause</button> : <button className="btn" disabled={!hasReplayActivity} onClick={startReplay}><Play />Play recording</button>}
                  <button className="btn btn--ghost btn--tiny" disabled={!replayRecording} onClick={stopReplay}><SkipBack />Go to start</button>
                  <button className="btn btn--ghost btn--tiny" disabled={!replayIndex} onClick={() => { pauseReplay(); if (replayIndex) setReplayTimeMs(replayIndex.durationMs); }}><CheckCheck />Show result</button>
                  <span className="replayPlayback__state">{isReplaying ? 'Playing' : replayIndex && replayTimeMs >= replayIndex.durationMs ? 'Result' : 'Paused'}</span>
                  <ProjectMenu name="View" label="View" disabled={!replayRecording}>
                <div className="replayViewOptions">
                  <div className="replayViewportToolbar__group" role="group" aria-label="Replay camera">
                    <button
                      type="button"
                      className={`btn btn--ghost btn--tiny ${replayViewMode === 'recorded' ? 'isActive' : ''}`}
                      aria-pressed={replayViewMode === 'recorded'}
                      onClick={() => setReplayViewMode('recorded')}
                    >
                      Follow recording
                    </button>
                    <button
                      type="button"
                      className={`btn btn--ghost btn--tiny ${replayViewMode === 'free' ? 'isActive' : ''}`}
                      aria-pressed={replayViewMode === 'free'}
                      onClick={() => {
                        setReplayFreeCamera(replayRecordedCamera);
                        setReplayViewMode('free');
                      }}
                    >
                      Free view
                    </button>
                  </div>

                  <div className="replayViewportToolbar__meta" aria-live="polite">
                    Recorded viewport {replayViewport.width} × {replayViewport.height}
                    {replayPresentationMode === 'fit' && replayPresentationScale < 0.999
                      ? ` · fitted to ${Math.round(replayPresentationScale * 100)}%`
                      : ''}
                    {fullscreen.message ? <div className="fullscreenStatus" role="status">{fullscreen.message}</div> : null}
                  </div>

                  <div className="replayViewportToolbar__group" role="group" aria-label="Replay size">
                    <button
                      type="button"
                      className={`btn btn--ghost btn--tiny ${replayPresentationMode === 'fit' ? 'isActive' : ''}`}
                      aria-pressed={replayPresentationMode === 'fit'}
                      onClick={() => setReplayPresentationMode('fit')}
                    >
                      Fit
                    </button>
                    <button
                      type="button"
                      className={`btn btn--ghost btn--tiny ${replayPresentationMode === 'actual' ? 'isActive' : ''}`}
                      aria-pressed={replayPresentationMode === 'actual'}
                      onClick={() => setReplayPresentationMode('actual')}
                    >
                      1:1
                    </button>

                  </div>
                </div>

                    {replayRecording?.events?.length ? <div className="recordedEvents" aria-label="Recorded events" role="group">
                      <strong>Recorded events</strong>
                      {replayRecording.events.map((event, i) => <button key={i} className="btn btn--ghost btn--tiny"
                        onClick={() => { pauseReplay(); setReplayTimeMs(event.tMs); }}>
                        {formatTimeMs(event.tMs)} {eventLabels[event.type]}{'cardId' in event
                          ? ' / ' + replayRecording.cardsAtStart.find(c => c.id === event.cardId)?.meta.name : ''}
                      </button>)}
                    </div> : null}
                    <div className="replayViewOptions__activity">
                      <button className="btn btn--ghost btn--tiny" disabled={!replayActivityMarkers.length} onClick={() => { const previous = replayActivityMarkers.filter(marker => marker.t < replayTimeMs).at(-1) || replayActivityMarkers.at(-1); if (previous) { pauseReplay(); setReplayTimeMs(previous.t); } }}><SkipBack />Previous activity</button>
                      <button className="btn btn--ghost btn--tiny" disabled={!replayActivityMarkers.length} onClick={() => { const next = replayActivityMarkers.find(marker => marker.t > replayTimeMs) || replayActivityMarkers[0]; if (next) { pauseReplay(); setReplayTimeMs(next.t); } }}><SkipForward />Next activity</button>
                    </div>
                    {isReplayFullscreen ? <button className="btn btn--ghost btn--tiny" onClick={() => setShowControls(true)}><HelpCircle />Controls</button> : null}
                  </ProjectMenu>
                    <button
                      type="button"
                      className="btn btn--ghost btn--tiny"
                      disabled={isProjectBusy || !fullscreen.supported || fullscreen.pending}
                      aria-pressed={isReplayFullscreen}
                      onClick={handleReplayFullscreen}
                    >
                      {isReplayFullscreen ? <Minimize /> : <Maximize />}{isReplayFullscreen ? 'Exit full screen' : 'Full screen'}
                    </button>
                </div>
              <div className="replayTimelineBar">
                {replayRecording && replayIndex ? (
                  <ReplayTimeline
                    recordingSession={replayRecording}
                    durationMs={replayIndex.durationMs}
                    timeMs={replayTimeMs}
                    clusterMarkers={replayClusterMarkers}
                    onTimeChange={(t) => {
                      pauseReplay();
                      setReplayTimeMs(t);
                    }}
                  />
                ) : (
                  <div className="hint">This session has no recorded actions.</div>
                )}

                <div className="replayTimeLabel">{formatTimeMs(replayTimeMs)}</div>
              </div>
                {mode === 'end' && previewCard ? <VideoPreviewDialog card={previewCard} onClose={closeMediaPreview} showMetadata={false} /> : null}
                {mode === 'end' && showControls ? <ControlsDialog mode={mode} taskLanguage={(replayRecording?.studyRound?.design || guidedStudy)?.taskLanguage} stacksEnabled={replayRecording?.sortConfig.stacksEnabled !== false} sortType={replayRecording?.sortConfig.type || sortConfig.type} onClose={() => setShowControls(false)} /> : null}
                <div className="replayBoard" ref={replayBoardHostRef}>
                  {replayWindowChanged && !replayResizeWarningDismissed ? (
                    <div className="replayResizeWarning" role="alert">
                      <span>
                        Replay fitted to the resized window.
                      </span>
                      <button
                        type="button"
                        className="replayResizeWarning__dismiss"
                        aria-label="Dismiss window size warning"
                        onClick={() => setReplayResizeWarningDismissed(true)}
                      >
                        <X />
                      </button>
                    </div>
                  ) : null}

                  <div
                    className="replayViewportLayout"
                    style={{
                      width: Math.max(replayBoardHostSize.width, replayFrameSize.width + 32),
                      height: Math.max(replayBoardHostSize.height, replayFrameSize.height + 32),
                    }}
                  >
                    <div
                      className="replayViewportFrame"
                      style={{ width: replayFrameSize.width, height: replayFrameSize.height }}
                    >
                      <div
                        className="replayViewportPlane"
                        style={{
                          width: replayViewport.width,
                          height: replayViewport.height,
                          transform: `scale(${replayPresentationScale})`,
                        }}
                      >
                        <Board
                          mode="end"
                          studyPrompt={replayRecording?.studyRound ? { text: replayRecording.studyRound.prompt, language: (replayRecording.studyRound.design || activeProject?.study)?.taskLanguage || 'en', scale: studyCopy(replayRecording.studyRound.design || activeProject?.study || {}).scale } : undefined}
                          sortConfig={replayRecording?.sortConfig || sortConfig}
                          cards={replayVisibleCards}
                          stackBadges={replayStackBadges}
                          surfaceScene={replaySurfaceScene}
                          liftedCardIds={replayLiftedCardIds}
                          baseCardWidth={replayRecording?.cardW || cardWidth}
                          cardLayoutMode={replayRecording?.cardLayoutModeAtStart || cardLayoutMode}
                          boardRef={boardRef}
                          dragEnabled={false}
                          worldSize={replayWorldSize}
                          viewScale={replayWorldSize ? replayCamera.scale : 1}
                          viewCenter={replayWorldSize ? { x: replayCamera.centerX, y: replayCamera.centerY } : undefined}
                          panEnabled={!!replayWorldSize && replayViewMode === 'free'}
                          onViewChange={
                            replayWorldSize && replayViewMode === 'free' ? handleReplayFreeCameraChange : undefined
                          }
                          onBringToFront={ignoreReplayInteraction}
                          onMoveEnd={ignoreReplayInteraction}
                          onFilesAdded={ignoreReplayInteraction}
                          onOpenPreview={openMediaPreview}
                        />
                      </div>
                    </div>
                  </div>

                  {replayWorldSize && replayViewMode === 'free' ? (
                    <div className="replayZoomDock">
                      <ZoomControls
                        label="Replay zoom"
                        scale={replayFreeCamera.scale}
                        onChange={handleReplayFreeZoomChange}
                        onFit={handleReplayFreeZoomFit}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            </section>}

            {sessions.length > 0 && !handoff ? <aside className="panel panel--sessions" aria-label="Replay sessions">
              <div className="panel--sessions__header">
                <div className="sectionTitle">Sessions</div>
              </div>
              <div className="replaySessionList" data-testid="replay-sessions">
                {sessions.length === 0 ? (
                  <div className="hint">Finish a sort to create a replay.</div>
                ) : (
                  sessions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`btn btn--ghost btn--tiny ${!!replayRecording && sessionKey(replayRecording) === s.id ? 'isActive' : ''}`}
                      aria-pressed={!!replayRecording && sessionKey(replayRecording) === s.id}
                      onClick={() => void selectSession(s.id)}
                      title={s.recording.createdAt}
                    >
                      <span className="replaySession__date">{s.recording.studyRound?.title || new Date(s.recording.createdAt).toLocaleString('en-GB')}</span>
                      <span className="replaySession__meta">
                        {getTemplateLabel(s.recording.sortConfig.type)} · {countLabel(s.recording.segments.length, 'action')}
                        {countRecordedViewChanges(s.recording.cameraTrack) > 0
                          ? ` · ${countLabel(countRecordedViewChanges(s.recording.cameraTrack), 'view change')}`
                          : ''}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </aside> : null}
          </main>
        </div>
      )}
      {showControls && (mode !== 'end' || !replayRecording) ? <ControlsDialog mode={mode} taskLanguage={guidedStudy?.taskLanguage} stacksEnabled={stacksEnabled} sortType={mode === 'end' ? replayRecording?.sortConfig.type || sortConfig.type : sortConfig.type} onClose={() => setShowControls(false)} /> : null}
      {previewCard && mode !== 'end' ? <VideoPreviewDialog card={previewCard} onClose={closeMediaPreview} showMetadata={mode === 'setup'} /> : null}
    </div>
  );
}
