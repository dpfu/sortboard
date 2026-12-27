import type { SetupSnapshotV1 } from './persist';

export const MAX_SETUP_UNDO_SNAPSHOTS = 50;

function isStructurallyEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, index) => isStructurallyEqual(value, b[index]));
  }

  const aRecord = a as Record<string, unknown>;
  const bRecord = b as Record<string, unknown>;
  const aKeys = Object.keys(aRecord).filter((key) => aRecord[key] !== undefined).sort();
  const bKeys = Object.keys(bRecord).filter((key) => bRecord[key] !== undefined).sort();
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every(
    (key, index) => key === bKeys[index] && isStructurallyEqual(aRecord[key], bRecord[key])
  );
}

export function isSetupSnapshotEqual(a: SetupSnapshotV1, b: SetupSnapshotV1) {
  return isStructurallyEqual(a, b);
}

export function appendSetupSnapshot(past: SetupSnapshotV1[], next: SetupSnapshotV1) {
  const last = past[past.length - 1];
  if (last && isSetupSnapshotEqual(last, next)) return past;
  const appended = [...past, next];
  return appended.length > MAX_SETUP_UNDO_SNAPSHOTS
    ? appended.slice(-MAX_SETUP_UNDO_SNAPSHOTS)
    : appended;
}

export function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function setupChange(before: SetupSnapshotV1, after: SetupSnapshotV1) {
  if (before.cards.length !== after.cards.length) {
    const adding = before.cards.length < after.cards.length;
    const ids = new Set((adding ? before : after).cards.map(c => c.id));
    return { label: adding ? 'add cards' : 'delete cards', id: (adding ? after : before).cards.find(c => !ids.has(c.id))?.id };
  }
  if (before.sortConfig.type !== after.sortConfig.type) return { label: 'change sort type' };
  if (before.stacks.length !== after.stacks.length) return { label: 'change stacks' };
  if (before.stacks.some((stack, i) => stack.name !== after.stacks[i].name)) return { label: 'rename stack' };
  if (before.cardW && after.cardW && before.cardW !== after.cardW) return { label: 'resize cards' };
  if (before.sortConfig.zoomEnabled !== after.sortConfig.zoomEnabled) return { label: 'zoom setting' };
  if (before.sortConfig.startInFullscreen !== after.sortConfig.startInFullscreen) return { label: 'full screen setting' };
  if (before.sortConfig.stacksEnabled !== after.sortConfig.stacksEnabled) return { label: 'stack setting' };
  if (before.cardLayoutMode !== after.cardLayoutMode) return { label: 'change card layout' };
  const changed = after.cards.find((card, i) => !isStructurallyEqual(card, before.cards[i]));
  const old = changed && before.cards.find(c => c.id === changed.id);
  if (!changed || !old) return { label: 'setup change' };
  if (old.sizeScale !== changed.sizeScale) return { label: 'resize card', id: changed.id };
  const label = !isStructurallyEqual(changed.meta, old.meta) ? 'edit card' :
    changed.x !== old.x || changed.y !== old.y ? 'move card' : 'change card';
  return { label, id: changed.id };
}
