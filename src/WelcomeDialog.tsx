import * as React from 'react';
import { isProjectError } from './projectStatus';
import { ArrowRight, FilePlus2, FolderOpen, PanelsTopLeft, Upload } from 'lucide-react';

export function WelcomeDialog({ busy, status, onBlank, onDemo, onImport }: {
  busy: boolean;
  status: string;
  onBlank: () => void;
  onDemo: () => void;
  onImport: () => void;
}) {
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  return <dialog className="welcomeDialog" ref={dialogRef} aria-labelledby="welcome-title" aria-describedby="welcome-intro welcome-storage"
    onCancel={event => event.preventDefault()}>
    <div className="welcomeDialog__brand"><PanelsTopLeft aria-hidden="true" />SortBoard</div>
    <h1 id="welcome-title">Welcome to SortBoard</h1>
    <p className="welcomeDialog__intro" id="welcome-intro">SortBoard records how you move cards so you can replay each sort.</p>
    <p className="welcomeDialog__privacy" id="welcome-storage">Projects and recordings stay in this browser. SortBoard never uploads your files. Export a project to back it up or share it.</p>
    <div className="welcomeDialog__choices">
      <button className="welcomeChoice" type="button" disabled={busy} onClick={onBlank}
        aria-labelledby="welcome-blank" aria-describedby="welcome-blank-help">
        <FilePlus2 aria-hidden="true" />
        <strong id="welcome-blank">Start with a blank project</strong>
        <span id="welcome-blank-help">Add your own text, images or videos.</span>
        <ArrowRight aria-hidden="true" />
      </button>
      <button className="welcomeChoice welcomeChoice--demo" type="button" disabled={busy} onClick={onDemo}
        aria-labelledby="welcome-demo" aria-describedby="welcome-demo-help">
        <FolderOpen aria-hidden="true" />
        <strong id="welcome-demo">Start with a demo project</strong>
        <span id="welcome-demo-help">Group or rank a set of sample images.</span>
        <ArrowRight aria-hidden="true" />
      </button>
    </div>
    <footer className="welcomeDialog__footer">
      <button className="btn btn--ghost btn--tiny" type="button" disabled={busy} onClick={onImport} aria-describedby="welcome-import"><Upload aria-hidden="true" />Import project</button>
      {status ? <p id="welcome-import" role={isProjectError(status) ? 'alert' : 'status'}>{status}</p>
        : <span className="hint" id="welcome-import">Choose a SortBoard ZIP file.</span>}
    </footer>
  </dialog>;
}
