import * as React from 'react';

export type Handoff = { projectId: string; salt: string; verifier: string };
export type StudyRole = 'facilitator' | 'participant' | 'review';
export type HandoffAction = 'current' | 'new' | 'review' | 'end';

// Local UI guard only. No account, project encryption or remote verification.
async function verifier(code: string, salt: string) {
  if (!crypto.subtle) throw new Error('Open SortBoard over HTTPS or on localhost to hand over this device.');
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: 600_000,
  }, key, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

const titles = {
  current: 'Hand over to participant',
  new: 'New participant',
  review: 'Review together',
  end: 'End handover',
};

export function HandoffDialog({ action, lock, onCancel, onConfirm }: {
  action: HandoffAction;
  lock: Handoff | null;
  onCancel: () => void;
  onConfirm: (proof: Omit<Handoff, 'projectId'>) => Promise<void>;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  React.useEffect(() => { ref.current?.showModal(); }, []);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const code = String(form.get('code'));
    if (!lock && (code.trim().length < 6 || code !== form.get('repeat'))) {
      setError(code.trim().length < 6 ? 'Use at least 6 characters, excluding spaces at the start and end.' : 'The codes do not match. Enter the same code in both fields.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const salt = lock?.salt ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
      const proof = await verifier(code, salt);
      if (lock && proof !== lock.verifier) throw new Error('Incorrect return code. Ask the facilitator to try again.');
      await onConfirm({ salt, verifier: proof });
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Access did not change. Try again.');
    } finally { setBusy(false); }
  };
  return <dialog ref={ref} className="handoffDialog" aria-labelledby="handoff-title"
    onCancel={e => { e.preventDefault(); if (!busy) onCancel(); }}>
    <form onSubmit={submit} autoComplete="off">
      <h2 id="handoff-title">{titles[action]}</h2>
      {lock ? <p>{action === 'review'
        ? 'Ask the facilitator to enter the return code to view the results and replay together. The workspace stays hidden.'
        : 'Ask the facilitator to enter the return code. This restores access to the workspace, other projects and exports.'}</p> : <>
        {action === 'new' && <p>Starting handover creates a separate project with the same cards and tasks. Earlier results stay in the current project.</p>}
        <p>Choose a return code of at least 6 characters. Keep it with the facilitator. You need it to review results or end handover, even after reloading. You cannot reset this code.</p>
        <p>Handover hides the workspace on this device. It does not encrypt browser data. Export a backup first.</p>
      </>}
      <label>Return code<input type="password" autoComplete="new-password" name="code" required autoFocus /></label>
      {!lock && <label>Repeat code<input type="password" autoComplete="new-password" name="repeat" required /></label>}
      {error && <p role="alert">{error}</p>}
      <div className="handoffActions">
        <button type="button" className="btn btn--ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button className="btn" disabled={busy}>{action === 'review' ? 'Open review' : action === 'end' ? 'Restore facilitator access' : 'Start handover'}</button>
      </div>
    </form>
  </dialog>;
}
