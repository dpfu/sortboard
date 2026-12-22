import * as React from 'react';

export type Handoff = { projectId: string; salt: string; verifier: string };
export type StudyRole = 'facilitator' | 'participant' | 'review';
export type HandoffAction = 'current' | 'new' | 'review' | 'end';

// Local UI guard only. No account, project encryption or remote verification.
async function verifier(code: string, salt: string) {
  if (!crypto.subtle) throw new Error('Use HTTPS or localhost for participant handover.');
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: 600_000,
  }, key, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

const titles = {
  current: 'Hand over to participant',
  new: 'Prepare a new participant',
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
      setError('Enter the same code twice using at least six characters.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const salt = lock?.salt ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
      const proof = await verifier(code, salt);
      if (lock && proof !== lock.verifier) throw new Error('Incorrect return code.');
      await onConfirm({ salt, verifier: proof });
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not change study access. Please retry.');
    } finally { setBusy(false); }
  };
  return <dialog ref={ref} className="handoffDialog" aria-labelledby="handoff-title"
    onCancel={e => { e.preventDefault(); if (!busy) onCancel(); }}>
    <form onSubmit={submit} autoComplete="off">
      <h2 id="handoff-title">{titles[action]}</h2>
      {lock ? <p>Ask the facilitator to enter the return code for this browser.</p> :
        <p>Keep this code with the facilitator. You need it to review results or return to the workspace, even after reloading. There is no code reset. Export a backup before handing over a shared device.</p>}
      <label>Return code<input type="password" autoComplete="new-password" name="code" required autoFocus /></label>
      {!lock && <label>Repeat code<input type="password" autoComplete="new-password" name="repeat" required /></label>}
      {error && <p role="alert">{error}</p>}
      <div className="handoffActions">
        <button type="button" className="btn btn--ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button className="btn" disabled={busy}>{lock ? 'Confirm' : 'Start handover'}</button>
      </div>
    </form>
  </dialog>;
}
