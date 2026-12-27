import * as React from 'react';
import { ArrowLeft, ArrowRight, Check, LayoutDashboard, Columns3, SlidersHorizontal, Table2, X } from 'lucide-react';
import { createDemoArchive, demoAssetUrl, demoDistribution, loadDemoCatalog, type DemoCatalog } from './demoProjects';

export function DemoProjectDialog({ onClose, onImport, firstVisit = false }: {
  onClose: () => void; onImport: (archive: Blob) => Promise<void>; firstVisit?: boolean;
}) {
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const [catalog, setCatalog] = React.useState<DemoCatalog | null>(null);
  const [presetId, setPresetId] = React.useState('closed-sort-15');
  const [customize, setCustomize] = React.useState(false);
  const [selected, setSelected] = React.useState(new Set<string>());
  const [busy, setBusy] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  const [progress, setProgress] = React.useState('');
  const [error, setError] = React.useState('');
  const [attempt, setAttempt] = React.useState(0);
  const requestRef = React.useRef<AbortController | null>(null);
  const imageCount = selected.size === 1 ? '1 image' : `${selected.size} images`;
  const preset = catalog?.presets.find(item => item.id === presetId);
  const customSelection = preset && (selected.size !== preset.imageIds.length || preset.imageIds.some(id => !selected.has(id)));

  React.useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.showModal();
    return () => { requestRef.current?.abort(); previous?.focus(); };
  }, []);

  React.useEffect(() => {
    const controller = new AbortController();
    setError('');
    void loadDemoCatalog(controller.signal).then(value => {
      setCatalog(value);
      const suggested = value.presets.find(preset => preset.type === 'closed') || value.presets[0];
      setPresetId(suggested.id);
      setSelected(new Set(suggested.imageIds));
    }).catch(reason => {
      if (controller.signal.aborted) return;
      setError(reason instanceof SyntaxError
        ? 'The demo library is unreadable. Reload SortBoard and try again.'
        : 'Could not load the demo library. Check your connection and try again.');
    });
    return () => controller.abort();
  }, [attempt]);

  async function createProject() {
    if (!catalog || !preset || busy) return;
    setBusy(true); setError(''); setProgress('Preparing demo…');
    const controller = new AbortController();
    requestRef.current = controller;
    let downloading = true;
    try {
      const archive = await createDemoArchive(catalog, preset, selected, controller.signal, setProgress);
      downloading = false;
      setImporting(true);
      await onImport(archive);
      onClose();
    } catch (reason) {
      if (controller.signal.aborted) setError('Cancelled. No demo project was created.');
      else if (downloading && reason instanceof TypeError) setError('Could not load the demo images. Check your connection and try again.');
      else setError(reason instanceof Error ? reason.message : 'Could not create the demo. Try again.');
    } finally { setBusy(false); setImporting(false); setProgress(''); }
  }

  return (
    <dialog className="demoDialog" ref={dialogRef} aria-labelledby="demo-title" aria-describedby="demo-intro" onCancel={event => {
      event.preventDefault(); if (!busy) onClose();
    }}>
      <header className="demoDialog__header">
        <div><h2 id="demo-title">Demo projects</h2><p id="demo-intro">Choose a sort type. Each demo opens in a new project.</p></div>
        <button className={`btn btn--ghost ${firstVisit ? '' : 'btn--icon'}`} type="button" aria-label={firstVisit ? 'Back to welcome' : 'Close'} title={firstVisit ? undefined : 'Close'} onClick={onClose} disabled={busy}>{firstVisit ? <><ArrowLeft />Back</> : <X />}</button>
      </header>
      <div className="demoDialog__body" aria-busy={busy}>
        {!catalog && !error ? <p role="status">Loading demo library…</p> : null}
        {catalog && preset ? <>
          <fieldset className="demoDialog__presets" disabled={busy} aria-describedby={customSelection ? 'demo-reset' : undefined}>
            <legend>Sort type</legend>
            {catalog.presets.map(item => <label className={`demoPreset ${item.id === presetId ? 'isActive' : ''}`} key={item.id}>
              <input type="radio" name="demo-preset" value={item.id} checked={item.id === presetId} onChange={() => {
                setPresetId(item.id); setSelected(new Set(item.imageIds)); setError('');
              }} />
              <span><strong>{item.type === 'open' ? <LayoutDashboard /> : item.type === 'closed' ? <Columns3 /> : <Table2 />}{item.type === 'open' ? 'Open sort' : item.type === 'closed' ? 'Closed sort' : 'Q-Sort'}</strong><small>{item.name.split(' - ')[1]} ({item.imageIds.length} images)</small>{item.type === 'closed' ? <small className="demoPreset__suggested">Try this first</small> : null}</span>
            </label>)}
          </fieldset>
          {customSelection && <p className="hint" id="demo-reset">Changing the sort type resets your selection.</p>}
          <p className="demoDialog__instructions">{preset.instructions}</p>
          <div className="demoDialog__customizeRow"><span role="status"><strong>{imageCount} selected</strong></span><button className="btn btn--ghost btn--tiny" type="button" disabled={busy} aria-expanded={customize} onClick={() => setCustomize(value => !value)}>{customize ? <Check /> : <SlidersHorizontal />}{customize ? 'Hide image choices' : 'Customize images'}</button></div>
          {!customize ? <div className="demoDialog__preview" role="group" aria-label="Sample of selected images">{catalog.images.filter(image => selected.has(image.id)).slice(0, 6).map(image => <img key={image.id} src={demoAssetUrl(image.file)} alt={image.title} />)}</div> : <>
          <div className="demoDialog__selection">
            <button className="btn btn--ghost btn--tiny" disabled={busy} onClick={() => setSelected(new Set(preset.imageIds))}>Reset to suggested images</button>
            <button className="btn btn--ghost btn--tiny" disabled={busy} onClick={() => setSelected(new Set(catalog.images.map(image => image.id)))}>Select all</button>
            <button className="btn btn--ghost btn--tiny" disabled={busy} onClick={() => setSelected(new Set())}>Clear selection</button>
          </div>
          <p className="hint">Clear the selection to use your own images.</p>
          {preset.type === 'qsort' && selected.size > 0 ? <p className="hint">Places per column for this selection ({demoDistribution(preset, selected.size).join(' / ')}).</p> : null}
          <details className="demoDialog__provenance"><summary>About these images</summary><p>All 60 images are AI-generated. Each pair uses the same prompt for a DiffusionDB image from 2022 and an Imagegen image from 2026. Closed sort asks how the images look to you. In Setup, open a card’s Notes for its prompt and source. The WebP copies are resized without cropping.</p><a href={demoAssetUrl('README.md')} target="_blank" rel="noreferrer">Sources and image preparation (opens in a new tab)</a></details>
          <fieldset className="demoDialog__images" disabled={busy}>
            <legend>Include images</legend>
            {catalog.images.map(image => <label key={image.id} className={`demoImage ${selected.has(image.id) ? 'isSelected' : ''}`}>
              <img src={demoAssetUrl(image.file)} alt="" loading="lazy" />
              <span><input type="checkbox" checked={selected.has(image.id)} aria-label={`Include ${image.meta.name}`} aria-describedby={`demo-caption-${image.id}`} onChange={event => {
                const checked = event.currentTarget.checked;
                setSelected(previous => { const next = new Set(previous); if (checked) next.add(image.id); else next.delete(image.id); return next; });
              }} /><strong>{image.meta.name}</strong></span>
              <small id={`demo-caption-${image.id}`}>{image.title}</small><small>{image.source} / Pair {image.pairId}</small>
            </label>)}
          </fieldset>
          </>}
        </> : null}
      </div>
      <footer className="demoDialog__footer">
        {error ? <p role="alert">{error}</p> : <p role="status">{progress || (catalog ? 'Export the project to keep a backup.' : '')}</p>}
        <div>{busy && !importing ? <button className="btn btn--ghost" onClick={() => requestRef.current?.abort()}>Cancel</button> : null}{!catalog && error ? <button className="btn" onClick={() => setAttempt(value => value + 1)}>Retry</button> : null}
          {catalog ? <button className="btn" disabled={busy} onClick={() => void createProject()}>{busy ? 'Creating demo…' : selected.size ? `Open demo with ${imageCount}` : 'Create empty template'}{!busy ? <ArrowRight /> : null}</button> : null}</div>
      </footer>
    </dialog>
  );
}
