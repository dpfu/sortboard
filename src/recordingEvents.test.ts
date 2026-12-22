import { describe, expect, it } from 'vitest';
import { normalizeEvents, sampleDrag } from './recordingEvents';
import type { RecordingEvent, TraceSample } from './types';

describe('drag trace', () => {
  it('retains the start and end of a stationary interval in constant space', () => {
    const path: TraceSample[] = [[0, 0, 0]];
    for (let t = 33; t <= 3300; t += 33) sampleDrag(path, t, 14.1, 25.9);
    sampleDrag(path, 3333, 100, 26);
    expect(path).toEqual([[0, 0, 0], [33, 14, 26], [3300, 14, 26], [3333, 100, 26]]);
  });

  it('bounds interpolation over a sampling gap and ignores old frames', () => {
    const path: TraceSample[] = [[100, 10, 20]];
    sampleDrag(path, 1600, 100, 200);
    sampleDrag(path, 1500, 130, 120);
    expect(path).toEqual([[100, 10, 20], [1567, 10, 20], [1600, 100, 200]]);
  });
});

describe('recorded interactions', () => {
  const ids = new Set(['a']);
  const attempt = { type: 'drop-unchanged', tMs: 42, cardId: 'a', input: 'keyboard', path: [[40, 4, 5], [42, 4, 5]] } as RecordingEvent;
  it('preserves order at equal timestamps and removes unrelated properties', () => {
    const close = { type: 'preview-close', tMs: 42, cardId: 'a' } as const;
    const untrusted = { ...close, extra: true };
    expect(normalizeEvents([attempt, untrusted], ids)).toEqual([attempt, close]);
  });

  it.each([
    { type: 'preview-open', tMs: 43, cardId: 'absent' },
    { type: 'preview-close', tMs: 41, cardId: 'a' },
    { type: 'pause', tMs: 43, at: 'invalid' },
    { type: 'resume', tMs: NaN, at: '2026-01-01' },
    { ...attempt, type: 'unknown' },
    { ...attempt, path: [] },
    { ...attempt, path: [[43, 4, 5]] },
    { ...attempt, path: [[40, 4, 5], [39, 3, 2]] },
    { ...attempt, path: [[40, 4, Infinity]] },
    { ...attempt, input: 'unknown' },
  ])('rejects invalid event %#', event => {
    expect(() => normalizeEvents([attempt, event as RecordingEvent], ids)).toThrow();
  });
});
