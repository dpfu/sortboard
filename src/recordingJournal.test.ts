/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { persistPutSession, type PersistedSessionV1 } from './persist';
import { clearRecordingJournal, journalRecording, recoverRecording } from './recordingJournal';
import type { RecordingSession } from './types';

vi.mock('./persist', async original => ({ ...await original<typeof import('./persist')>(), persistPutSession: vi.fn() }));

function draft(...ids: string[]): RecordingSession {
  return {
    version: 5, sessionId: 'session', createdAt: '2026-01-01T10:00:00Z',
    cardW: 200, cardH: 150, boardW: 1200, boardH: 800, sortConfig: { type: 'open' },
    cardLayoutModeAtStart: 'as-is', workflowAtStart: { templateId: 'open', stages: [], widgets: [] },
    cardsAtStart: [{ id: 'a', createdAt: 1, kind: 'text', x: 0, y: 0, z: 1, meta: { name: 'A', tags: [], notes: '' } }],
    events: [],
    segments: ids.map((id, i) => ({
      id, type: 'drag', cardId: 'a', t0: i, t1: i + 1, path: [],
      from: { x: i, y: 0 }, drop: { x: i + 1, y: 0 }, final: { x: i + 1, y: 0 },
    })),
  };
}
const row = (recording: RecordingSession): PersistedSessionV1 =>
  ({ version: 1, id: 'session', boardId: 'board', updatedAt: 1, recording });

beforeEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('pending recordings', () => {
  it('retains the first snapshot if the initial write and first recovery both fail', async () => {
    const rows: PersistedSessionV1[] = [];
    const pending = draft('one', 'two');
    journalRecording('board', pending);
    vi.mocked(persistPutSession).mockRejectedValueOnce(new Error('full'));
    await expect(recoverRecording('board', rows)).rejects.toThrow('full');
    expect(rows).toEqual([]);
    expect(await recoverRecording('board', rows)).toBe(true);
    expect(rows.map(r => r.recording)).toEqual([pending]);
    expect(await recoverRecording('board', rows)).toBe(false);
  });

  it('leaves a more recent snapshot intact when an older save finishes', async () => {
    const rows = [row(draft('one'))];
    journalRecording('board', draft('one', 'two'));
    clearRecordingJournal('board', draft('one'));
    expect(await recoverRecording('other', [])).toBe(false);
    expect(await recoverRecording('board', rows)).toBe(true);
    expect(rows[0].recording).toEqual(draft('one', 'two'));
  });

  it('does not replace newer or sealed recordings or recreate deleted rounds', async () => {
    const pending = draft('one');
    for (const saved of [draft('one', 'two'), { ...draft(), completedAt: 'done' },
      { ...draft(), events: [{ type: 'preview-open', tMs: 1, cardId: 'a' }] } as RecordingSession]) {
      journalRecording('board', pending);
      expect(await recoverRecording('board', [row(saved)])).toBe(false);
    }
    journalRecording('board', { ...pending, studyRound: { id: 'r', title: 'R', prompt: 'Rank' } });
    expect(await recoverRecording('board', [])).toBe(false);
    expect(persistPutSession).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });

  it('preserves conflicting progress for diagnosis without attempting a write', async () => {
    journalRecording('board', draft('one', 'two'));
    await expect(recoverRecording('board', [row(draft('different'))])).rejects.toThrow(/differs/);
    expect(sessionStorage.length).toBe(1);
    expect(persistPutSession).not.toHaveBeenCalled();
  });

  it('quarantines malformed snapshots without blocking the saved workspace on reload', async () => {
    const key = 'sortboard.pending-study.v1:board';
    for (const raw of ['{', 'null', '{}', JSON.stringify({ ...draft(), segments: [null] })]) {
      sessionStorage.setItem(key, raw);
      expect(await recoverRecording('board', [])).toBe(false);
      expect(sessionStorage.getItem(key)).toBeNull();
      expect(sessionStorage.getItem(key + ':invalid')).toBe(raw);
    }
    expect(persistPutSession).not.toHaveBeenCalled();
  });

  it('leaves newer stack changes intact even when actions are identical', async () => {
    const saved = { ...draft(), stackTrack: [{ tMs: 42, cards: [], stacks: [] }] };
    journalRecording('board', draft());
    expect(await recoverRecording('board', [row(saved)])).toBe(false);
    expect(persistPutSession).not.toHaveBeenCalled();
  });

  it('signals unavailable recovery storage without interrupting the caller', () => {
    vi.spyOn(Object.getPrototypeOf(window.sessionStorage), 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    expect(journalRecording('board', draft())).toBe(false);
  });
});
