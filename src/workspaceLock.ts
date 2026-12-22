// The active project, setup history and media store are shared across projects.
// Acquire before mounting App, so a second tab cannot even trigger an autosave.
const name = 'sortboard-mvp:writer';

export async function openWorkspace(start: () => void, blocked: () => void) {
  // A page restored from the navigation cache must never reuse a stale board.
  window.addEventListener('pageshow', event => {
    if (event.persisted) window.location.reload();
  });

  if (navigator.locks) {
    await navigator.locks.request(name, { ifAvailable: true }, lock => {
      if (!lock) return blocked();
      start();
      return new Promise<void>(release => {
        window.addEventListener('pagehide', () => release(), { once: true });
      });
    });
    return;
  }

  // HTTP mirrors may lack Web Locks. An empty, separate IndexedDB database
  // grants an exclusive version change only after all older connections close.
  // Keep the winning connection open. No project data or schema is involved.
  const owner = await claimWriterConnection();
  if (!owner) return blocked();
  window.addEventListener('pagehide', () => owner.close(), { once: true });
  start();
}

function claimWriterConnection(): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      resolve(null);
    };
    // A third request can queue behind a blocked upgrade. A timeout only
    // denies access. It never gives ownership to an unconfirmed candidate.
    const timeout = window.setTimeout(cancel, 2000);
    const open = (version?: number) => {
      const request = indexedDB.open(name, version);
      let upgraded = false;
      request.onblocked = cancel;
      request.onupgradeneeded = () => {
        if (cancelled) request.transaction?.abort();
        else upgraded = true;
      };
      request.onerror = () => {
        clearTimeout(timeout);
        reject(request.error);
      };
      request.onsuccess = () => {
        const db = request.result;
        if (upgraded && !cancelled) {
          clearTimeout(timeout);
          resolve(db);
          return;
        }
        db.close();
        if (!cancelled && version === undefined) open(db.version + 1);
        else cancel();
      };
    };
    open();
  });
}
