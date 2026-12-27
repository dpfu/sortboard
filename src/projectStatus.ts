export const downloadStarted = 'Download started. Check that the ZIP file finishes saving.';
export const roundSaved = 'Round saved in this browser.';
export const saveBeforeActionFailed = 'Could not save your changes. Keep this tab open, check browser storage and try again.';

export function isProjectError(status: string) {
  return /^(Could not|Couldn’t|Cannot |Import failed|Export failed|Another project|Enter a name)/.test(status);
}

export function projectFailure(action: string, error: unknown) {
  console.error(`[projects] ${action}`, error);
  if (error instanceof Error && error.message === saveBeforeActionFailed) return saveBeforeActionFailed;
  if (error instanceof Error && error.name === 'QuotaExceededError') {
    return `${action} Browser storage is full. Keep this tab open and free up space without clearing SortBoard data.`;
  }
  return `${action} Check that this browser allows storage for SortBoard and has space available. Then try again.`;
}
