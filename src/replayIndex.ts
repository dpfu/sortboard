import { getCardDimensions } from './cardLayout';
import { applyStackFrame, stackFrameAt } from './stackRecording';
import type { CameraKeyframe, CardData, DragSegment, RecordingSession, RecordingSegment } from './types';
import { getDefaultActiveStageId } from './workflow';

export type Keyframe = {
  t: number;
  x: number;
  y: number;
};

export type Track = {
  frames: Keyframe[];
};

export type TimelineMarker = {
  t: number;
  score: number;
};

export type ReplayIndex = {
  durationMs: number;
  segments: RecordingSegment[];
  stageTransitions: Array<{ t: number; toStageId: string }>;
  assignmentFrames: Array<{
    t: number;
    changes: NonNullable<DragSegment['widgetAssignmentChanges']>;
  }>;
  cameraTrack: CameraKeyframe[];
  tracks: Map<string, Track>;
  markers: TimelineMarker[];
};

function lerp(a: number, b: number, u: number) {
  return a + (b - a) * u;
}

function binarySearchFrameIndex(frames: Keyframe[], t: number) {
  // returns i such that frames[i].t <= t < frames[i+1].t (clamped)
  let lo = 0;
  let hi = frames.length - 1;
  if (hi <= 0) return 0;
  if (t <= frames[0].t) return 0;
  if (t >= frames[hi].t) return hi;

  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid;
  }
  return lo;
}

function pushFrame(track: Track, frame: Keyframe) {
  const last = track.frames[track.frames.length - 1];
  if (last && last.t === frame.t && last.x === frame.x && last.y === frame.y) return;
  track.frames.push(frame);
}

function addSegmentToTrack(track: Track, seg: DragSegment, member: NonNullable<DragSegment['groupMembers']>[number] = seg) {
  const offsetX = member.from.x - seg.from.x;
  const offsetY = member.from.y - seg.from.y;
  for (const [t, x, y] of seg.path) {
    pushFrame(track, { t, x: x + offsetX, y: y + offsetY });
  }
  pushFrame(track, { t: seg.t1, ...member.drop });
  pushFrame(track, { t: seg.t1 + (seg.settleMs ?? 0), ...member.final });
}

export function buildReplayIndex(rec: RecordingSession): ReplayIndex {
  const tracks = new Map<string, Track>();
  const lastDrop = new Map<string, number>();

  function trackFor(cardId: string, from: { x: number; y: number }, start: number, dropTime = start) {
    let track = tracks.get(cardId);
    if (!track) {
      track = { frames: [{ t: 0, x: from.x, y: from.y }] };
      tracks.set(cardId, track);
    }
    // A new interaction supersedes the tail of a pending settle animation.
    const last = track.frames.at(-1)!;
    if (last.t > start && (lastDrop.get(cardId) ?? 0) <= start) last.t = start;
    lastDrop.set(cardId, dropTime);
    return track;
  }
  for (const card of rec.cardsAtStart) trackFor(card.id, card, 0);

  let durationMs = Math.max(rec.events?.at(-1)?.tMs ?? 0, rec.elapsedMs ?? 0);
  const segs = [...rec.segments].sort((a, b) => a.t0 - b.t0);
  const cameraTrack = [...(rec.cameraTrack || [])].sort((a, b) => a.tMs - b.tMs);
  const stageTransitions = segs
    .filter((segment) => segment.type === 'stage-transition')
    .map((segment) => ({ t: segment.t0, toStageId: segment.toStageId }));
  const assignmentFrames = segs
    .flatMap(segment => segment.widgetAssignmentChanges?.length ? [{
      t: segment.type === 'stage-transition' ? segment.t0 : segment.t1,
      changes: segment.widgetAssignmentChanges,
    }] : [])
    .sort((a, b) => a.t - b.t);
  for (const seg of segs) {
    if (seg.type === 'drag') {
      addSegmentToTrack(trackFor(seg.cardId, seg.from, seg.t0, seg.t1), seg);
      for (const member of seg.groupMembers || []) {
        addSegmentToTrack(trackFor(member.cardId, member.from, seg.t0, seg.t1), seg, member);
      }
    }
    const stationary = seg.type === 'drag' ? seg.settleMembers : seg.members;
    for (const member of stationary || []) {
      const track = trackFor(member.cardId, member.from, seg.t1);
      pushFrame(track, { t: seg.t1, ...member.from });
      pushFrame(track, { t: seg.t1 + (seg.settleMs ?? 0), ...member.final });
    }

    const segEnd = seg.t1 + (seg.settleMs ?? 0);
    if (segEnd > durationMs) durationMs = segEnd;
  }
  const lastCameraFrame = cameraTrack.at(-1);
  if (lastCameraFrame && lastCameraFrame.tMs > durationMs) durationMs = lastCameraFrame.tMs;

  durationMs = Math.max(durationMs, rec.stackTrack?.at(-1)?.tMs || 0);

  // Ensure monotonic by sorting frames for each track.
  for (const tr of tracks.values()) {
    tr.frames.sort((a, b) => a.t - b.t);
  }

  // Keep duration at least 1ms to avoid weird slider ranges.
  durationMs = Math.max(1, Math.round(durationMs));

  // ---- Derived timeline markers: cluster-change spikes (edgeDiff) ----
  // Heuristic: adjacency edges based on center-distance threshold.
  const threshold = 0.85 * rec.cardW;
  const sizes = new Map(rec.cardsAtStart.map(card =>
    [card.id, getCardDimensions(card, rec.cardLayoutModeAtStart, rec.cardW)]));

  function edgeKey(a: string, b: string) {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  }

  function edgesForPose(pose: Map<string, { x: number; y: number }>) {
    const ids = Array.from(pose.keys());
    const centers = ids.map((id) => {
      const p = pose.get(id)!;
      const size = sizes.get(id);
      return { id, cx: p.x + (size?.w ?? rec.cardW) / 2, cy: p.y + (size?.h ?? rec.cardH) / 2 };
    });

    const edges = new Set<string>();
    for (let i = 0; i < centers.length; i++) {
      for (let j = i + 1; j < centers.length; j++) {
        const dx = centers[i].cx - centers[j].cx;
        const dy = centers[i].cy - centers[j].cy;
        if (dx * dx + dy * dy < threshold * threshold) {
          edges.add(edgeKey(centers[i].id, centers[j].id));
        }
      }
    }
    return edges;
  }

  function symDiffSize(a: Set<string>, b: Set<string>) {
    let n = 0;
    for (const k of a) if (!b.has(k)) n += 1;
    for (const k of b) if (!a.has(k)) n += 1;
    return n;
  }

  // Use poseAt() after we've built tracks.
  const index: ReplayIndex = {
    durationMs,
    segments: segs,
    stageTransitions,
    assignmentFrames,
    cameraTrack,
    tracks,
    markers: [],
  };
  let prevEdges = edgesForPose(new Map(rec.cardsAtStart.map(card => [card.id, card])));
  const times = segs.map(seg => Math.round(seg.t1 + (seg.settleMs ?? 0))).sort((a, b) => a - b);
  for (const t of times) {
    const edges = edgesForPose(poseAt(index, t));
    index.markers.push({ t, score: symDiffSize(edges, prevEdges) });
    prevEdges = edges;
  }
  return index;
}

export function poseAt(index: ReplayIndex, tMs: number) {
  const t = Math.max(0, Math.min(index.durationMs, tMs));
  const pose = new Map<string, { x: number; y: number }>();

  for (const [cardId, track] of index.tracks.entries()) {
    const frames = track.frames;
    if (frames.length === 0) continue;

    const i = binarySearchFrameIndex(frames, t);
    const a = frames[i];
    const b = frames[Math.min(i + 1, frames.length - 1)];

    if (!a || !b) continue;
    if (a.t === b.t) {
      pose.set(cardId, { x: a.x, y: a.y });
      continue;
    }

    const u = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
    pose.set(cardId, { x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u) });
  }

  return pose;
}

export function applyPoseToCards(cards: CardData[], pose: Map<string, { x: number; y: number }>) {
  return cards.map((c) => {
    const p = pose.get(c.id);
    return p && (c.x !== p.x || c.y !== p.y) ? { ...c, x: p.x, y: p.y } : c;
  });
}

function applyAssignmentChanges(
  cards: CardData[],
  changes: NonNullable<DragSegment['widgetAssignmentChanges']>
) {
  if (changes.length === 0) return cards;
  const byCardId = new Map<string, typeof changes>();
  for (const change of changes) {
    const cardChanges = byCardId.get(change.cardId);
    if (cardChanges) cardChanges.push(change);
    else byCardId.set(change.cardId, [change]);
  }
  return cards.map((card) => {
    const cardChanges = byCardId.get(card.id);
    if (!cardChanges) return card;
    const nextAssignments = { ...(card.widgetAssignments || {}) };
    for (const change of cardChanges) {
      if (change.assignment) nextAssignments[change.stageId] = { ...change.assignment };
      else delete nextAssignments[change.stageId];
    }
    return {
      ...card,
      widgetAssignments: Object.keys(nextAssignments).length > 0 ? nextAssignments : undefined,
    };
  });
}

export function replayStageIdAt(recording: RecordingSession, index: ReplayIndex, tMs: number) {
  let stageId = recording.activeStageIdAtStart || getDefaultActiveStageId(recording.workflowAtStart);
  if (tMs <= 0) return stageId || null;
  for (const transition of index.stageTransitions) {
    if (transition.t > tMs) break;
    stageId = transition.toStageId;
  }
  return stageId || null;
}

export function replayCardsAt(recording: RecordingSession, index: ReplayIndex, tMs: number) {
  if (tMs <= 0) return applyStackFrame(recording.cardsAtStart, stackFrameAt(recording.stackTrack, 0));
  const latestChanges = new Map<string, NonNullable<DragSegment['widgetAssignmentChanges']>[number]>();
  for (const frame of index.assignmentFrames) {
    if (frame.t > tMs) break;
    for (const change of frame.changes) {
      latestChanges.set(`${change.cardId}\u0000${change.stageId}`, change);
    }
  }
  const cardsWithAssignments = applyAssignmentChanges(
    recording.cardsAtStart,
    Array.from(latestChanges.values())
  );
  return applyStackFrame(applyPoseToCards(cardsWithAssignments, poseAt(index, tMs)), stackFrameAt(recording.stackTrack, tMs));
}
