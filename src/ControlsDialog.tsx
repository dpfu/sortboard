import * as React from 'react';
import { X } from 'lucide-react';
import type { Mode, SortType } from './types';

export function ControlsDialog({ mode, sortType, preSort, stacksEnabled = true, taskLanguage, onClose }: { mode: Mode; sortType: SortType; preSort?: boolean; stacksEnabled?: boolean; taskLanguage?: 'de'; onClose: () => void }) {
  const closeButton = React.useRef<HTMLButtonElement>(null);
  const close = React.useRef(onClose);
  close.current = onClose;
  React.useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close.current(); }
      if (event.key === 'Tab') { event.preventDefault(); closeButton.current?.focus(); }
    };
    window.addEventListener('keydown', keyDown);
    return () => { window.removeEventListener('keydown', keyDown); previous?.focus(); };
  }, []);
  const german = mode !== 'setup' && taskLanguage === 'de';
  const rows: [string, string][] = [];
  if (mode === 'setup') {
    rows.push(
      ['Edit a card', 'Click a card or press Enter for details. Double-click or press Alt+Enter to preview.'],
      ['Select several cards', 'Shift+drag around the cards. Shift+click or Shift+Enter adds or removes one card.'],
      ['Undo or redo', 'Undo with ⌘Z on Mac or Ctrl+Z elsewhere. Add Shift to redo.'],
    );
    if (sortType === 'closed') rows.push(['Edit a category', 'Select a category to edit its name, capacity or allowed tags.']);
    if (sortType === 'qsort') rows.push(['Set up a round', 'In Q-Sort design, enter a task and allow one place per card.']);
  } else if (mode === 'end') {
    if (german) {
      rows.push(
        ['Aufzeichnung ansehen', '„Play recording“ startet die Wiedergabe. Mit dem Zeitregler springst du zu einer Stelle, mit „Show result“ zur fertigen Sortierung.'],
        ['Karte ansehen', 'Ein Doppelklick öffnet die Vorschau. „Close“ schließt sie.'],
      );
    } else {
      rows.push(
        ['Review a sort', 'Choose Play recording or drag the timeline to a specific moment. Show result jumps to the end.'],
        ['Preview a card', 'Double-click a card to preview it. Choose Close to return to the recording.'],
      );
      if (sortType === 'open') rows.push(['Explore the board', 'In View, choose Free view to pan and zoom. Choose Follow recording to restore the recorded view.']);
    }
  } else if (german) {
    if (preSort) {
      rows.push(['Vorsortieren', 'Ziehe jede Karte in eine der beiden Gruppen. Wähle danach „Continue to Q-Sort“.']);
    } else {
      rows.push(
        ['Karten einordnen', 'Ziehe jede Karte auf einen freien Platz der Skala. Alle Plätze einer Spalte haben denselben Wert.'],
        ['Umsortieren', 'Ziehe eine Karte auf einen anderen freien Platz oder zurück in die Ablage. Ist die Spalte voll, springt die Karte zurück.'],
        ['Runde abschließen', 'Sobald alle Plätze belegt sind, wähle „Finish round“.'],
      );
    }
    rows.push(
      ['Karte ansehen', 'Ein Doppelklick öffnet die Vorschau. „Close“ schließt sie.'],
      ['Tastatur', 'Gehe mit Tab zur Karte. Die Pfeiltasten bewegen sie. Enter öffnet die Vorschau.'],
      ['Beim Ziehen scrollen', 'Halte die Karte am oberen oder unteren Rand der Sortierfläche.'],
      ['Unterbrechen', '„Pause“ speichert deinen Fortschritt in diesem Browser. Mit „Resume round“ setzt du die Runde fort.'],
    );
  } else {
    if (sortType === 'open') {
      rows.push(['Move a card', 'Drag a card across the board, or use Tab to reach it and the arrow keys to move it.']);
    } else {
      if (preSort) {
        rows.push(['Pre-sort the cards', 'Drag each card into one of the two groups. Then choose Continue to Q-Sort.']);
      } else if (sortType === 'closed') {
        rows.push(['Sort into categories', 'Drop each card inside a category. Cards outside categories count as unsorted. Assign every card to enable Finish sorting.']);
      } else {
        rows.push(
          ['Fill the scale', 'Fill every place with one card, then choose Finish round. All places in a column have the same value.'],
          ['Rearrange cards', 'Drag a card to an empty place or back to its tray. If the column is full, the card moves back.'],
        );
      }
      rows.push(
        ['Move a card by keyboard', 'Press Tab to reach the card, then use the arrow keys to move it.'],
        ['Scroll while dragging', 'Hold the card near the top or bottom edge of the board.'],
      );
    }
    rows.push(
      ['Preview a card', 'Double-click a card or press Enter. Choose Close to return to the board.'],
      ['Pause and resume', sortType === 'qsort'
        ? 'Pause saves your progress in this browser. Choose Resume round to continue.'
        : 'Pause saves your progress in this browser. In Setup, choose Resume sorting to continue. Confirming “Discard this sort” deletes this attempt.'],
    );
  }
  if (sortType === 'open' && mode !== 'end') {
    rows.push(['Pan the board', 'Drag an empty area, hold Space and drag over cards, or use the middle mouse button.']);
    if (stacksEnabled) {
      rows.push(
        ['Group cards', 'Drop one card onto another to create a stack. Drag a card away to remove it.'],
        ['Name or move a stack', 'Double-click the name or press F2 to rename a stack. Drag its name or border to move it.'],
      );
      if (mode === 'sort') rows.push(['Group by keyboard', 'Press Shift+Enter on two cards in turn. Use Tab to switch cards or Esc to cancel. Arrows move the stack. Shift+arrow moves one card out.']);
    }
  }
  rows.push(german
    ? ['Vollbild', 'Das Symbol mit den vier Ecken schaltet das Vollbild ein oder aus. Mit Esc kehrst du zum Fenster zurück.']
    : ['Full screen', mode === 'setup'
      ? 'In Display, turn on Start in full screen.'
      : 'Press Esc to exit full screen. To close a preview without leaving full screen, choose Close.']);
  return <div className="videoDialog" role="dialog" aria-modal="true" aria-labelledby="controls-title">
    <button className="videoDialog__backdrop" type="button" tabIndex={-1} aria-label="Close controls" onClick={onClose} />
    <div className="controlsDialog">
    <header><h2 id="controls-title">Controls</h2><button ref={closeButton} className="btn btn--ghost btn--icon" aria-label="Close" title="Close" onClick={onClose}><X /></button></header>
    <dl lang={german ? 'de' : 'en'}>{rows.map(([term, description]) => <div key={term}><dt>{term}</dt><dd>{description}</dd></div>)}</dl>
    </div>
  </div>;
}
