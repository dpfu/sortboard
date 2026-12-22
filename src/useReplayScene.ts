import * as React from 'react';
import { cameraAt, defaultCameraView, type CameraView } from './camera';
import { toPersistedWorkflow } from './boardSnapshot';
import { replayStageIdAt, replayCardsAt, type ReplayIndex } from './replayIndex';
import { visibleCardsForStage } from './widgetSort';
import { buildStageSurfaceScene, type StageSurfaceScene } from './stageSurface';
import { buildStackBadges, stackFrameAt } from './stackRecording';
import type { RecordingSession } from './types';

// Derive the entire replay scene from its recording, independent of the live board.
export function useReplayScene(
  replayRecording: RecordingSession | null, replayIndex: ReplayIndex | null, replayTimeMs: number,
  replayViewMode: 'recorded' | 'free', replayFreeCamera: CameraView, replayPresentationMode: 'fit' | 'actual',
  replayBoardHostSize: { width: number; height: number }
) {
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
      studyTextLayout: replayRecording?.studyTextLayout,
      width: Math.max(1, Math.round(replayRecordedCamera.viewportW)),
      height: Math.max(1, Math.round(replayRecordedCamera.viewportH)),
    }),
    [replayRecordedCamera.viewportH, replayRecordedCamera.viewportW, replayRecording?.studyTextLayout]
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
  const replayStackBadges = React.useMemo(() => replayRecording?.sortConfig.type === 'open'
    ? buildStackBadges(replayCards, stackFrameAt(replayRecording.stackTrack, replayTimeMs)?.stacks || [], replayRecording.cardW, replayRecording.cardLayoutModeAtStart)
    : [], [replayCards, replayRecording, replayTimeMs]);
  return {
    replayRecordedCamera, replayCamera, replayViewport, replayWorldSize, replayPresentationScale,
    replayFrameSize, hasReplayActivity, replayVisibleCards, replaySurfaceScene, replayClusterMarkers,
    replayActivityMarkers, replayLiftedCardIds, replayStackBadges
  };
}
