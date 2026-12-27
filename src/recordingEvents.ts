import type { RecordingEvent, TraceSample } from './types';

// Retain both ends of a hold. Extending its final point keeps a long pause
// constant in size and prevents interpolation from starting at the first point.
export function sampleDrag(path: TraceSample[], t: number, x: number, y: number) {
  const last = path.at(-1);
  if (last && t < last[0]) return;
  const sample: TraceSample = [t, Math.round(x), Math.round(y)];
  const same = (p?: TraceSample) => p && p[1] === sample[1] && p[2] === sample[2];
  if (same(last) && same(path.at(-2))) {
    path[path.length - 1] = sample;
    return;
  }
  if (last && !same(last) && t - last[0] > 80) path.push([t - 33, last[1], last[2]]);
  path.push(sample);
}

export const eventLabels: Record<RecordingEvent['type'], string> = {
  'preview-open': 'Preview opened',
  'preview-close': 'Preview closed',
  'drop-rejected': 'Drop rejected',
  'drop-unchanged': 'Unchanged drop',
  pause: 'Sorting paused',
  resume: 'Sorting resumed',
};

export function normalizePath(path: TraceSample[], start: number, end: number): TraceSample[] {
  return path.map((point, index) => {
    if (!Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite) ||
        point[0] < start || point[0] > end || (index && point[0] < path[index - 1][0])) throw new Error('Invalid drop path.');
    return [point[0], point[1], point[2]];
  });
}

export function normalizeEvents(events: RecordingEvent[], ids: Set<string>) {
  if (!Array.isArray(events)) throw new Error('Invalid recording events.');
  return events.map((e, i): RecordingEvent => {
    if (!e || typeof e.type !== 'string' || !Object.hasOwn(eventLabels, e.type) || !Number.isFinite(e.tMs) || e.tMs < 0 ||
        (i > 0 && e.tMs < events[i - 1].tMs)) throw new Error('Invalid recording event.');
    const { type, tMs } = e;
    if (type === 'pause' || type === 'resume') {
      if (typeof e.at !== 'string' || !Number.isFinite(Date.parse(e.at))) throw new Error('Invalid round timestamp.');
      return { type, tMs, at: e.at };
    }
    if (!('cardId' in e) || !ids.has(e.cardId)) throw new Error('Unknown event card.');
    if (type === 'preview-open' || type === 'preview-close') return { type, tMs, cardId: e.cardId };
    if (!('path' in e) || !Array.isArray(e.path) || !e.path.length ||
        (e.input !== 'keyboard' && e.input !== 'pointer')) throw new Error('Invalid drop attempt.');
    const path = normalizePath(e.path, 0, tMs);
    return { type, tMs, cardId: e.cardId, input: e.input, path };
  });
}
