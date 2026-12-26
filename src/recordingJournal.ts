import { sessionKey, type RecordingSession } from './types';
import { normalizeRecording, persistPutSession, type PersistedSessionV1 } from './persist';

// Keep the original key so an interrupted guided round can still be recovered.
const key = (boardId: string) => 'sortboard.pending-study.v1:' + boardId;

export function journalRecording(boardId: string, snapshot: RecordingSession) {
  try {
    sessionStorage.setItem(key(boardId), JSON.stringify(snapshot));
    return true;
  } catch { return false; }
}

function read(boardId: string, validate = false): RecordingSession | null {
  let raw: string | null;
  try { raw = sessionStorage.getItem(key(boardId)); } catch { return null; }
  if (raw === null) return null;
  try {
    const rec = JSON.parse(raw) as RecordingSession;
    if (validate) normalizeRecording(rec);
    return rec;
  } catch {
    // Preserve malformed data for inspection without blocking every subsequent reload.
    try {
      sessionStorage.setItem(key(boardId) + ':invalid', raw);
      sessionStorage.removeItem(key(boardId));
    } catch { /* Leave the original intact if there is no space for a copy. */ }
    return null;
  }
}

export function clearRecordingJournal(boardId: string, saved?: RecordingSession) {
  try {
    const pending = read(boardId);
    if (!saved || (pending && sessionKey(pending) === sessionKey(saved) &&
        (saved.completedAt || saved.studyRound?.completedAt || JSON.stringify(pending) === JSON.stringify(saved)))) {
      sessionStorage.removeItem(key(boardId));
    }
  } catch { /* The latest confirmed recording is still in IndexedDB. */ }
}

export async function recoverRecording(boardId: string, rows: PersistedSessionV1[]) {
  const pending = read(boardId, true);
  if (!pending) return false;
  const id = sessionKey(pending);
  const existing = rows.find(row => row.id === id);
  const current = existing?.recording;
  // Guided rounds are committed before use. Never recreate a removed one.
  if ((!current && pending.studyRound) || current?.completedAt || current?.studyRound?.completedAt ||
      (current && (current.segments.length > pending.segments.length ||
        (current.events?.length || 0) > (pending.events?.length || 0) ||
        (current.stackTrack?.length || 0) > (pending.stackTrack?.length || 0) ||
        (current.cameraTrack?.length || 0) > (pending.cameraTrack?.length || 0)))) {
    clearRecordingJournal(boardId, pending);
    return false;
  }
  if (current?.segments.some((segment, i) => segment.id !== pending.segments[i]?.id)) {
    throw new Error('Saved progress differs from the pending recording.');
  }
  const recovered: PersistedSessionV1 = { version: 1, id, boardId, recording: pending, updatedAt: Date.now() };
  await persistPutSession(recovered);
  if (existing) Object.assign(existing, recovered);
  else rows.push(recovered);
  clearRecordingJournal(boardId, pending);
  return true;
}
