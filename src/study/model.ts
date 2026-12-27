import { buildReplayIndex, replayCardsAt } from '../replayIndex';
import { createQSortWorkflow, WIDGET_ZONE_CONTENT } from '../workflow';
import { getQSortBucketCardSlots } from '../widgetSort';
import { sessionKey } from '../types';
import type { CardData, RecordingSession } from '../types';

export interface StudyDefinition {
  version: 1;
  taskLanguage?: 'de';
  requireReview?: boolean;
  id: string;
  title: string;
  introduction: string;
  reference: string;
  credits: string;
  anchors?: { disagree: string; undecided: string; agree: string };
  preSort?: { labels: [string, string] };
  discussionQuestions?: string[];
  comparisonQuestions?: string[];
  scale: Array<{ value: number; label: string; capacity: number }>;
  rounds: Array<{ id: string; title: string; prompt: string }>;
}

export interface StudyRoundRecording {
  id: string;
  title: string;
  prompt: string;
  completedAt?: string;
  reflection?: string;
  comparisonNotes?: string;
  design?: StudyDefinition;
}

export class StudyDataError extends Error {}

export function normalizeStudy(value: unknown): StudyDefinition | undefined {
  if (value == null) return undefined;
  const v = value as StudyDefinition;
  if (v.version !== 1 || (v.taskLanguage !== undefined && v.taskLanguage !== 'de') ||
      (v.requireReview !== undefined && typeof v.requireReview !== 'boolean') ||
      typeof v.id !== 'string' || !v.id.trim() || typeof v.title !== 'string' || !v.title.trim() ||
      typeof v.introduction !== 'string' ||
      typeof v.reference !== 'string' || typeof v.credits !== 'string' ||
      !Array.isArray(v.scale) || v.scale.length < 3 || v.scale.length > 15 ||
      !Array.isArray(v.rounds) || v.rounds.length < 1 ||
      v.rounds.some(r => !r || [r.id, r.title, r.prompt].some(x => typeof x !== 'string' || !x.trim())) ||
      v.scale.some(s => !s || !Number.isFinite(s.value) || typeof s.label !== 'string' || !s.label.trim() ||
        !Number.isSafeInteger(s.capacity) || s.capacity < 0) ||
      new Set(v.rounds.map(r => r.id)).size !== v.rounds.length ||
      new Set(v.scale.map(s => s.value)).size !== v.scale.length ||
      (v.anchors !== undefined && ['disagree', 'undecided', 'agree'].some(k => typeof v.anchors?.[k as keyof NonNullable<StudyDefinition['anchors']>] !== 'string')) ||
      (v.preSort !== undefined && (!Array.isArray(v.preSort.labels) || v.preSort.labels.length !== 2 || v.preSort.labels.some(s => typeof s !== 'string' || !s.trim()))) ||
      [v.discussionQuestions, v.comparisonQuestions].some(q => q !== undefined && (!Array.isArray(q) || q.some(s => typeof s !== 'string')))) {
    throw new StudyDataError('Invalid study design. Check the tasks, scale and group labels in the original project.');
  }
  return { version: 1, ...(v.taskLanguage ? { taskLanguage: v.taskLanguage } : {}), id: v.id, title: v.title, introduction: v.introduction, reference: v.reference,
    credits: v.credits, scale: v.scale.map(s => ({ value: s.value, label: s.label, capacity: s.capacity })),
    ...(v.requireReview ? { requireReview: true } : {}),
    ...(v.anchors ? { anchors: { ...v.anchors } } : {}),
    ...(v.preSort ? { preSort: { labels: [...v.preSort.labels] as [string, string] } } : {}),
    ...(v.discussionQuestions ? { discussionQuestions: [...v.discussionQuestions] } : {}),
    ...(v.comparisonQuestions ? { comparisonQuestions: [...v.comparisonQuestions] } : {}),
    rounds: v.rounds.map(r => ({ id: r.id, title: r.title, prompt: r.prompt })) };
}

export function normalizeStudyRound(value: unknown): StudyRoundRecording | undefined {
  if (value == null) return undefined;
  const v = value as StudyRoundRecording;
  if (!v.id || !v.title || !v.prompt || [v.id, v.title, v.prompt].some(x => typeof x !== 'string') ||
      (v.completedAt !== undefined && (typeof v.completedAt !== 'string' || !Number.isFinite(Date.parse(v.completedAt)))) ||
      (v.reflection !== undefined && typeof v.reflection !== 'string') ||
      (v.comparisonNotes !== undefined && typeof v.comparisonNotes !== 'string')) throw new StudyDataError('Invalid study round.');
  return { id: v.id, title: v.title, prompt: v.prompt, completedAt: v.completedAt, reflection: v.reflection, comparisonNotes: v.comparisonNotes,
    ...(v.design ? { design: normalizeStudy(v.design) } : {}) };
}

// Legacy projects can contain multiple attempts at the same task. Never let
// an unfinished attempt hide a result, or let IndexedDB row order pick a winner.
export function studyRecordings(study: StudyDefinition, sessions: Array<{ recording: RecordingSession }>) {
  const selected = new Map<string, RecordingSession>();
  const time = (iso?: string) => iso ? Date.parse(iso) || 0 : 0;
  function compare(a: RecordingSession, b: RecordingSession) {
    const endA = a.studyRound?.completedAt, endB = b.studyRound?.completedAt;
    return Number(!!endA) - Number(!!endB) || time(endA) - time(endB) ||
      time(a.createdAt) - time(b.createdAt) || (sessionKey(a) > sessionKey(b) ? 1 : -1);
  }
  for (const { recording } of sessions) {
    const id = recording.studyRound?.id;
    if (!id) continue;
    const current = selected.get(id);
    if (!current || compare(recording, current) > 0) selected.set(id, recording);
  }
  return study.rounds.map(round => selected.get(round.id));
}

// Layout, shuffle order and runtime blob URLs vary between rounds.
export function sameStudyMaterial(a: CardData[], b: CardData[]) {
  if (a.length !== b.length) return false;
  const byId = new Map(a.map(c => [c.id, c]));
  if (byId.size !== a.length) return false;
  return b.every(c => {
    const original = byId.get(c.id);
    byId.delete(c.id);
    return original && original.kind === c.kind && original.assetId === c.assetId &&
      original.posterAssetId === c.posterAssetId && original.meta.name === c.meta.name &&
      original.meta.frontText === c.meta.frontText && original.meta.color === c.meta.color;
  });
}

export function studyMaterialIssue(cards: CardData[], rounds: Array<RecordingSession | undefined>, study?: StudyDefinition) {
  if (rounds.some(r => r && !sameStudyMaterial(cards, r.cardsAtStart))) {
    return 'The study material differs across rounds or from the current board. SortBoard cannot combine these results. Open Recordings in the workspace to review each round.';
  }
  if (study) {
    for (const round of rounds) {
      if (!round?.studyRound?.completedAt) continue;
      const issue = placementIssue(studyDistribution(study, round), cards);
      if (issue) return issue;
    }
  }
  return '';
}

export function prepareStudyRound(study: StudyDefinition, cards: CardData[], width: number, height: number,
  random: () => number = Math.random) {
  if (study.scale.reduce((sum, s) => sum + s.capacity, 0) !== cards.length) {
    throw new StudyDataError('The scale needs exactly one place per card. Open the Q-Sort design and adjust Places.');
  }
  const original = cards.map(c => c.id).join(',');
  const shuffled = [...cards];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  // A fresh round must never accidentally retain the previous tray order.
  if (shuffled.length > 1 && shuffled.map(c => c.id).join(',') === original) shuffled.push(shuffled.shift()!);
  const workflow = createQSortWorkflow(width, height, cards.length);
  const stage = workflow.stages.find(s => s.kind === 'qsort')!;
  stage.order = study.preSort ? 1 : 0;
  const widget = workflow.widgets.find(w => w.kind === 'qsort')!;
  const preSort = workflow.widgets.find(w => w.kind === 'pre-sort')!;
  if (study.preSort && preSort.kind === 'pre-sort') {
    preSort.zones = preSort.zones.map((zone, i) => ({ ...zone, label: study.preSort!.labels[i] })) as typeof preSort.zones;
    widget.lanes = preSort.zones.map(z => ({ ...z }));
  } else widget.lanes = [{ id: 'images', label: study.taskLanguage === 'de' ? 'Karten zum Einordnen' : 'Cards to place' }];
  widget.buckets = study.scale.map((s, i) => ({ id: `score-${i}`, label: s.label, capacity: s.capacity }));
  if (!study.preSort) { workflow.stages = [stage]; workflow.widgets = [widget]; }
  const firstStage = workflow.stages[0];
  const firstWidget = study.preSort ? workflow.widgets.find(w => w.kind === 'source')! : widget;
  return { workflow, activeStageId: firstStage.id, cards: shuffled.map((card, order) => ({
    ...card, z: order + 1, stackId: undefined, stackOrder: undefined,
    widgetAssignments: { [firstStage.id]: { widgetId: firstWidget.id, zoneId: study.preSort ? WIDGET_ZONE_CONTENT : 'images', order } },
  })) };
}

export function studyDistribution(study: StudyDefinition, recording: RecordingSession) {
  const scale = recording.studyRound?.design?.scale || study.scale;
  const index = buildReplayIndex(recording);
  const final = replayCardsAt(recording, index, Math.max(1, index.durationMs + 1));
  const widget = recording.workflowAtStart.widgets.find(w => w.kind === 'qsort');
  return scale.map((position, i) => {
    const bucket = widget?.buckets[i];
    if (!widget || !bucket) return { ...position, cardIds: [] };
    // Retain overflow cards so placement validation can flag a damaged recording.
    const slots = getQSortBucketCardSlots(final, widget.stageId, widget.id, bucket.id, Math.max(bucket.capacity, final.length));
    return { ...position, cardIds: [...slots].sort((a, b) => a[1] - b[1]).map(([id]) => id) };
  });
}

function placementIssue(columns: ReturnType<typeof studyDistribution>, cards: CardData[]) {
  const assigned = new Set(columns.flatMap(column => column.cardIds));
  if (cards.some(card => !assigned.has(card.id))) {
    return 'A completed round has missing placements. Check the round in Recordings before exporting.';
  }
  return columns.some(column => column.capacity !== column.cardIds.length)
    ? 'The card counts in a completed round do not match its saved column capacities. Check the round in Recordings.' : '';
}

export function studyScores(study: StudyDefinition, recording: RecordingSession): Map<string, number> {
  const columns = studyDistribution(study, recording);
  const issue = recording.studyRound?.completedAt && placementIssue(columns, recording.cardsAtStart);
  if (issue) throw new StudyDataError(issue);
  return new Map(columns.flatMap(position => position.cardIds.map(id => [id, position.value] as const)));
}

// Older projects can contain duplicate titles or titles matching a metadata column.
function resultHeaders(study: StudyDefinition) {
  const metadata = ['image_id', 'image_number'];
  const titles = study.rounds.map(round => round.title.trim());
  const reserved = new Set([...metadata, ...titles]);
  const columns = study.rounds.map((round, index) => {
    const name = titles[index];
    if (!metadata.includes(name) && titles.indexOf(name) === titles.lastIndexOf(name)) return round.title;
    let header = name;
    do { header += ' (' + (index + 1) + ')'; } while (reserved.has(header));
    reserved.add(header);
    return header;
  });
  return [...metadata, ...columns];
}

export function studyResultsCsv(study: StudyDefinition, recordings: RecordingSession[]) {
  const selected = studyRecordings(study, recordings.map(recording => ({ recording })));
  const completed = selected.map(r => r?.studyRound?.completedAt ? r : undefined);
  const cards = completed.find(Boolean)?.cardsAtStart || [];
  const issue = studyMaterialIssue(cards, completed);
  if (issue) throw new StudyDataError(issue);
  const scores = completed.map(r => r ? studyScores(study, r) : new Map<string, number>());
  const quote = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [resultHeaders(study),
    ...[...cards].sort((a, b) => a.meta.name.localeCompare(b.meta.name)).map(c =>
      [c.id, c.meta.name, ...scores.map(s => s.get(c.id) ?? '')])].map(row => row.map(quote).join(',')).join('\r\n');
}
