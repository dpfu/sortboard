import * as React from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { nanoid } from 'nanoid';
import { buildNormalDistributionBuckets } from '../workflow';
import type { SortWorkflowData } from '../types';
import { normalizeStudy, type StudyDefinition } from './model';
import { displayLabel } from './layout';
import { studyCopy } from './copy';
import './study.css';

function cleanQuestions(lines?: string[]) {
  return lines?.map(line => line.trim()).filter(Boolean);
}


export function StudySetupDialog({ study, projectName, instructions, workflow, cardCount, onSave, onClose }: {
  study?: StudyDefinition; projectName: string; instructions?: string; workflow: SortWorkflowData; cardCount: number;
  onSave: (study: StudyDefinition) => Promise<void>; onClose: () => void;
}) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const legacyPreSort = !study ? workflow.widgets.find(w => w.kind === 'pre-sort') : undefined;
  const initialPreSort = study?.preSort || (legacyPreSort?.kind === 'pre-sort'
    ? { labels: legacyPreSort.zones.map(zone => zone.label) as [string, string] } : undefined);
  const [draft, setDraft] = React.useState<StudyDefinition>(() => {
    if (study) return normalizeStudy(study)!;
    const widget = workflow.widgets.find(w => w.kind === 'qsort');
    const buckets = widget?.buckets || buildNormalDistributionBuckets(cardCount, 7);
    return { version: 1, id: nanoid(), title: projectName, introduction: '', reference: '', credits: '',
      ...(initialPreSort ? { preSort: initialPreSort } : {}),
      scale: buckets.map((b, i) => ({ value: Number.isFinite(Number(b.label)) ? Number(b.label) : i - Math.floor(buckets.length / 2), label: b.label, capacity: b.capacity })),
      rounds: [{ id: nanoid(), title: 'Round 1', prompt: instructions || '' }] };
  });
  const scaleDrafts = React.useRef(new Map<number, StudyDefinition['scale']>());
  const [groupEdits, setGroupEdits] = React.useState<[string?, string?]>(initialPreSort?.labels || []);
  const [anchorEdits, setAnchorEdits] = React.useState<Partial<NonNullable<StudyDefinition['anchors']>>>(study?.anchors || {});
  const preSortLabels: [string, string] = [
    groupEdits[0] ?? (draft.taskLanguage === 'de' ? 'Mehr' : 'More'),
    groupEdits[1] ?? (draft.taskLanguage === 'de' ? 'Weniger' : 'Less'),
  ];
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const anchors = { ...studyCopy(draft).scale, ...anchorEdits };
  const capacity = draft.scale.reduce((sum, s) => sum + (s.capacity || 0), 0);
  React.useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.showModal();
    const element = dialog.current;
    return () => {
      element?.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  const patch = (value: Partial<StudyDefinition>) => { setError(''); setDraft(d => ({ ...d, ...value })); };
  const focusTask = (index: number) => requestAnimationFrame(() => {
    dialog.current?.querySelectorAll<HTMLTextAreaElement>('.studySetup__round textarea').item(index)?.focus();
  });
  const changeScaleLength = (count: number) => {
    scaleDrafts.current.set(draft.scale.length, draft.scale);
    patch({ scale: scaleDrafts.current.get(count) ?? buildNormalDistributionBuckets(cardCount, count).map(b => ({
      value: Number(b.label), label: b.label, capacity: b.capacity,
    })) });
  };
  const updateScale = (index: number, value: Partial<StudyDefinition['scale'][number]>) => patch({ scale: draft.scale.map((s, i) => i === index ? { ...s, ...value } : s) });
  async function save(event: React.FormEvent) {
    event.preventDefault(); setError('');
    if (capacity !== cardCount) { setError(`The grid has ${capacity} places for ${cardCount} cards. Choose “Fit to ${cardCount} cards” or edit Places.`); return; }
    if (draft.rounds.some(r => !r.prompt.trim())) { setError('Enter a task for every round.'); return; }
    if (draft.rounds.some(r => !r.title.trim())) { setError('Enter a title for every round.'); return; }
    const titles = draft.rounds.map(r => r.title.trim().replace(/\s+/g, ' '));
    const repeatedTitle = titles.findIndex((title, i) => titles.indexOf(title) !== i);
    if (repeatedTitle >= 0) { setError(`Round ${repeatedTitle + 1} needs a different title from round ${titles.indexOf(titles[repeatedTitle]) + 1}.`); return; }
    if (draft.scale.some(position => !position.label.trim())) { setError('Enter a label for every scale position.'); return; }
    const labels = draft.scale.map(s => displayLabel(s.label.trim().replace(/\s+/g, ' ')));
    const repeatedLabel = labels.findIndex((label, i) => labels.indexOf(label) !== i);
    if (repeatedLabel >= 0) { setError(`Position ${repeatedLabel + 1} needs a different label from position ${labels.indexOf(labels[repeatedLabel]) + 1}.`); return; }
    if (new Set(draft.scale.map(s => s.value)).size !== draft.scale.length) { setError('Each scale position needs a different value.'); return; }
    setBusy(true);
    try {
      await onSave(normalizeStudy({
        ...draft,
        anchors: Object.keys(anchorEdits).length ? anchors : undefined,
        requireReview: draft.rounds.length > 1 && draft.requireReview,
        discussionQuestions: cleanQuestions(draft.discussionQuestions),
        comparisonQuestions: cleanQuestions(draft.comparisonQuestions),
        ...(draft.preSort ? { preSort: { labels: preSortLabels } } : {}),
      })!);
      onClose();
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save the design. Please try again.'); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="studySetup" aria-labelledby="qsort-design-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={event => void save(event)}>
      <header><h2 id="qsort-design-title">Q-Sort design</h2><button type="button" className="btn btn--ghost btn--icon" aria-label="Close" disabled={busy} onClick={onClose}><X /></button></header>
      <div className="studySetup__body">
      <fieldset disabled={busy} aria-label="Study settings">
        <section><h3>Tasks</h3>
          <p className="hint">Each round uses the same cards. Participants see the task while sorting. The title identifies the round in results.csv.</p>
          {draft.rounds.map((round, index) => <div key={round.id} className="studySetup__round">
            <div className="studySetup__row"><label>Round {index + 1} title<input aria-label={`Round ${index + 1} title`} value={round.title} required onChange={e => patch({ rounds: draft.rounds.map((r, i) => i === index ? { ...r, title: e.target.value } : r) })} /></label>
              <button className="btn btn--ghost btn--icon" type="button" aria-label={`Remove round ${index + 1}`} disabled={draft.rounds.length === 1} onClick={() => {
                patch({ rounds: draft.rounds.filter((_, i) => i !== index) });
                focusTask(Math.min(index, draft.rounds.length - 2));
              }}><Trash2 /></button></div>
            <label>Task<textarea aria-label={`Task for round ${index + 1}`} rows={2} value={round.prompt} required placeholder="What should participants sort by?" onChange={e => patch({ rounds: draft.rounds.map((r, i) => i === index ? { ...r, prompt: e.target.value } : r) })} /></label>
          </div>)}
          <button className="btn btn--ghost btn--tiny" type="button" onClick={() => {
            let number = draft.rounds.length + 1;
            while (draft.rounds.some(r => r.title.trim() === `Round ${number}`)) number++;
            patch({ rounds: [...draft.rounds, { id: nanoid(), title: `Round ${number}`, prompt: '' }] });
            focusTask(draft.rounds.length);
          }}><Plus />Add round</button>
        </section>
        <section><h3>Scale</h3>
          <p className="hint">Each row defines one column. Participants see the label. The value goes into results.csv. Places sets how many cards fit.</p>
          <div className="studySetup__anchors">{(['disagree', 'undecided', 'agree'] as const).map((key, i) =>
            key === 'undecided' && draft.scale.length % 2 === 0 ? null : <label key={key}>{['Left label', 'Middle label', 'Right label'][i]}<input value={anchors[key]} onChange={e => setAnchorEdits({ ...anchorEdits, [key]: e.target.value })} /></label>)}</div>
          <div className="studySetup__row"><label>Scale positions<select aria-label="Scale positions" value={draft.scale.length} onChange={e => changeScaleLength(Number(e.target.value))}>{Array.from({ length: 13 }, (_, i) => i + 3).map(n => <option key={n} value={n}>{n}</option>)}</select></label>
            <button type="button" className="btn btn--ghost btn--tiny" onClick={() => {
              const fitted = buildNormalDistributionBuckets(cardCount, draft.scale.length);
              patch({ scale: draft.scale.map((s, i) => ({ ...s, capacity: fitted[i].capacity })) });
            }}>Fit to {cardCount} cards</button><output className={capacity === cardCount ? '' : 'studySetup__invalid'}>{capacity} / {cardCount} places</output></div>
          {scaleDrafts.current.size > 0 && <p className="hint" role="status">Only the current scale will be saved. Switch back to a previous size to recover your edits.</p>}
          {draft.scale.length % 2 === 0 && <p className="hint" role="status">This scale has no middle position. The left and right labels still appear.</p>}
          <table className="studySetup__scale" aria-label="Scale positions and places"><thead><tr><th>Value</th><th>Label</th><th>Places</th></tr></thead><tbody>{draft.scale.map((s, i) => <tr key={i}>
            <td><input type="number" step="any" aria-label={`Value at position ${i + 1}`} value={Number.isNaN(s.value) ? '' : s.value} required onChange={e => updateScale(i, { value: e.currentTarget.valueAsNumber })} /></td>
            <td><input aria-label={`Label at position ${i + 1}`} value={s.label} required onChange={e => updateScale(i, { label: e.target.value })} /></td>
            <td><input type="number" min={0} step={1} aria-label={`Places at position ${i + 1}`} value={Number.isNaN(s.capacity) ? '' : s.capacity} required onChange={e => updateScale(i, { capacity: e.currentTarget.valueAsNumber })} /></td>
          </tr>)}</tbody></table>
        </section>
        <section><h3>Round settings</h3><label className="studySetup__check"><input type="checkbox" checked={!!draft.preSort} onChange={e => patch({ preSort: e.target.checked ? { labels: preSortLabels } : undefined })} />Pre-sort before each round</label>
          {draft.preSort ? <div className="studySetup__anchors">{preSortLabels.map((value, i) => <label key={i}>Group {i + 1}<input required value={value} onChange={e => setGroupEdits(i === 0 ? [e.target.value, groupEdits[1]] : [groupEdits[0], e.target.value])} /></label>)}</div> : null}
          {draft.rounds.length > 1 && <label className="studySetup__check"><input type="checkbox" checked={!!draft.requireReview} onChange={e => patch({ requireReview: e.target.checked })} />Require facilitator approval between rounds on a shared device</label>}
          {draft.requireReview && draft.rounds.length > 1 && <p className="hint">In participant mode, “Review together” requires the return code. Release each new task from the review screen.</p>}
          <label>Exercise language<select aria-label="Exercise language" value={draft.taskLanguage || 'en'} onChange={e => patch({ taskLanguage: e.target.value === 'de' ? 'de' : undefined })}><option value="en">English</option><option value="de">German</option></select></label>
          <p className="hint">This changes the instructions and default questions. Controls stay in English. Your text stays as written.</p>
          <details><summary>Introduction and discussion</summary>
            <label>Introduction<textarea rows={3} value={draft.introduction} onChange={e => patch({ introduction: e.target.value })} /></label>
            <label>Discussion questions <span className="hint">One per line</span><textarea rows={3} value={(draft.discussionQuestions || studyCopy(draft).roundQuestions).join('\n')} onChange={e => patch({ discussionQuestions: e.target.value.split('\n') })} /></label>
            {draft.rounds.length > 1 ? <label>Comparison questions <span className="hint">One per line</span><textarea rows={3} value={(draft.comparisonQuestions || studyCopy(draft).compareQuestions).join('\n')} onChange={e => patch({ comparisonQuestions: e.target.value.split('\n') })} /></label> : null}
          </details>
        </section>
      </fieldset>
      </div>
      <footer>{error ? <p role="alert">{error}</p> : study ? <span className="hint">Saving changes starts a fresh set of rounds. Earlier recordings stay in Recordings.</span> : null}<button type="button" className="btn btn--ghost" disabled={busy} onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save design'}</button></footer>
    </form>
  </dialog>;
}
