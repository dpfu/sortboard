import * as React from 'react';

export interface MediaImportStatus {
  total: number;
  checked: number;
  skipped: { name: string; error: string }[];
}

export function MediaImportDialog({ status, onClose }: { status: MediaImportStatus; onClose: () => void }) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const review = React.useRef<HTMLButtonElement>(null);
  const done = status.checked === status.total;
  const added = status.total - status.skipped.length;
  React.useEffect(() => { dialog.current?.showModal(); }, []);
  React.useEffect(() => { if (done) review.current?.focus(); }, [done]);
  return <dialog className="welcomeDialog" ref={dialog} aria-labelledby="media-import-title" aria-describedby="media-import-summary"
    onCancel={event => event.preventDefault()}>
    <h2 id="media-import-title">{!done ? 'Adding media' : added ? 'Some files were skipped' : 'No files were added'}</h2>
    {done ? <>
      <p id="media-import-summary">{added ? `Added ${added} of ${status.total} files. The others are listed below.` : 'Your cards are unchanged. Check the files below and try again.'}</p>
      <ul style={{ overflowWrap: 'anywhere' }}>
        {status.skipped.map(({ name, error }, i) => <li key={i}><strong>{name}</strong> {error}</li>)}
      </ul>
      <button ref={review} className="btn" type="button" onClick={onClose} aria-describedby="media-import-summary">{added ? 'Review cards' : 'Back to Setup'}</button>
    </> : <p id="media-import-summary" role="status">Checking {status.total === 1 ? 'one file' : `files (${status.checked} of ${status.total} complete)`}…</p>}
  </dialog>;
}
