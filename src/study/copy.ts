import type { StudyDefinition } from './model';

const english = {
  scale: { disagree: 'Disagree', undecided: 'Undecided', agree: 'Agree' },
  introduction: 'Sorting exercise',
  reflection: 'Review this round', comparison: 'Compare both rounds',
  saved: 'Round saved in this browser.', discuss: 'Discussion questions',
  roundQuestions: ['Why these images at the two extremes?', 'Which placement was hardest to decide? What was your reason?'],
  local: 'During each round, SortBoard saves your card movements, attempted drops, preview activity and changes of view in this browser. It records no audio or screen video. It does not send results automatically.',
  nextRound: 'The cards will be shuffled. Use the new task for this round.',
  handBack: 'Hand the device back to the facilitator for review.',
  continue: 'Continue when you are ready. To review this round first, ask the facilitator to select “Review together”.',
  released: 'The facilitator has released the next round. Start when you are ready.',
  releaseHint: 'Release the next task to show it on this device. The participant starts the round. Reloading before the start requires approval again.',
  shared: 'Sharing this device? Select “Hand over to participant” before starting. “Start sorting” keeps facilitator controls available.',
  paused: 'Round paused',
  resume: 'Your progress is saved in this browser.',
  compareQuestions: ['Which cards changed position most, and why?', 'How did the different tasks affect your choices?'],
  exportTitle: 'Download results',
  exported: 'Download started. Check that the ZIP file finished saving before leaving this device.',
  newParticipant: '“New participant” creates a separate project after you set a return code. This project and its results stay in this browser.',
  about: 'Study information and credits',
  replayHint: '“Play recording” replays the round. Use “Pause” or the timeline to inspect a step. “Back to study” returns to the results.',
};

const german: typeof english = {
  scale: { disagree: 'Stimme nicht zu', undecided: 'Unentschieden', agree: 'Stimme zu' },
  introduction: 'Sortierübung',
  reflection: 'Runde besprechen', comparison: 'Beide Runden vergleichen',
  saved: 'Runde in diesem Browser gespeichert.', discuss: 'Fragen zur Besprechung',
  roundQuestions: ['Warum liegen diese Bilder an den beiden Extremen?', 'Welche Platzierung war besonders schwierig? Was war deine Überlegung dabei?'],
  local: 'SortBoard speichert in diesem Browser deine Kartenbewegungen, Ablageversuche, das Öffnen und Schließen der Vorschau sowie Änderungen der Ansicht. SortBoard nimmt weder Ton noch Bildschirm auf. Es versendet keine Ergebnisse automatisch.',
  nextRound: 'Die Karten werden neu gemischt. Sortiere sie nach der neuen Aufgabe.',
  handBack: 'Bitte gib das Gerät zur Besprechung an die Studienleitung zurück.',
  continue: 'Du kannst direkt weitermachen. Wenn du die Runde zuerst besprechen möchtest, bitte die Studienleitung, „Review together“ zu wählen.',
  released: 'Die Studienleitung hat die nächste Runde freigegeben. Du kannst beginnen, sobald du bereit bist.',
  releaseHint: 'Die Freigabe zeigt die nächste Aufgabe auf diesem Gerät. Die teilnehmende Person startet die Runde selbst. Wenn die Seite vorher neu geladen wird, ist eine erneute Freigabe nötig.',
  shared: 'Gibst du dieses Gerät weiter? Wähle vorher „Hand over to participant“. „Start sorting“ lässt die Funktionen der Studienleitung zugänglich.',
  paused: 'Runde unterbrochen',
  resume: 'Dein Fortschritt ist in diesem Browser gespeichert.',
  compareQuestions: ['Welche Karten haben ihre Position besonders stark verändert? Warum?', 'Wie haben die unterschiedlichen Aufgaben eure Entscheidungen beeinflusst?'],
  exportTitle: 'Ergebnisse herunterladen',
  exported: 'Download gestartet. Prüfe, ob die ZIP-Datei vollständig gespeichert wurde.',
  newParticipant: 'Mit „New participant“ legst du nach Eingabe eines Codes ein separates Projekt für die nächste Person an. Die bisherigen Ergebnisse bleiben im aktuellen Projekt.',
  about: 'Informationen und Quellen zur Studie',
  replayHint: '„Play recording“ spielt die Runde ab. Mit „Pause“ oder der Zeitleiste kannst du einzelne Schritte ansehen. „Back to study“ führt zurück zu den Ergebnissen.',
};

export function studyCopy(study: Pick<StudyDefinition, 'taskLanguage'> & Partial<StudyDefinition>) {
  const de = study.taskLanguage === 'de';
  const base = de ? german : english;
  const multiple = (study.rounds?.length || 1) > 1;
  const groups = study.preSort?.labels;
  const preSort = groups && (de
    ? `Ordne zuerst jede Karte einer der beiden Gruppen „${groups[0]}“ oder „${groups[1]}“ zu. Sobald alle Karten zugeordnet sind, wähle Continue to Q-Sort.`
    : `First sort every card into either “${groups[0]}” or “${groups[1]}”. Once all cards are grouped, select Continue to Q-Sort.`);
  const steps = [
    ...(groups ? [de ? 'Karten vorsortieren' : 'Pre-sort the cards'] : []),
    de ? 'Karten auf der Skala einordnen' : 'Rank the cards on the scale',
    de ? 'Runde abschließen' : 'Finish the round',
    ...(multiple ? [de ? 'Nächste Aufgabe bearbeiten' : 'Start the next task'] : []),
  ];
  return { ...base,
    scale: study.anchors || base.scale,
    completed: de ? 'Runde gespeichert' : 'Round saved',
    comparison: study.rounds?.length === 2 ? base.comparison : multiple ? (de ? 'Sortierungen vergleichen' : 'Compare your sorts') : (de ? 'Deine Sortierung' : 'Review your sort'),
    steps: steps.map((step, index) => `${index + 1}. ${step}`),
    nextRound: preSort ? `${base.nextRound} ${preSort}` : base.nextRound,
    instructions: [
      ...(preSort ? [preSort] : []),
      de ? 'Ziehe jede Karte auf einen freien Platz der Skala. Alle Plätze in einer Spalte haben denselben Wert. Ein Doppelklick öffnet die Vorschau.'
        : 'Drag each card to an empty place on the scale. All places in one column have the same value. Double-click a card to preview it.',
      de ? 'Es gibt keine richtige oder falsche Lösung. Belege alle Plätze. Bis zum Abschluss kannst du noch umsortieren. Mit „Finish round“ schließt du die Runde ab.'
        : 'There is no right or wrong answer. Fill every place. You can still move cards until you select “Finish round”.',
    ],
    roundQuestions: study.discussionQuestions || base.roundQuestions,
    compareQuestions: multiple ? study.comparisonQuestions || base.compareQuestions : study.discussionQuestions || base.roundQuestions,
    rolesTitle: de ? 'Für die Studienleitung' : 'For facilitators',
    roles: de ? 'Überlasse die Platzierung der teilnehmenden Person. Erkläre bei Bedarf die Bedienung. Frage bei der Besprechung offen nach, ohne eine Antwort vorzugeben.'
      : 'Let the participant decide where to place each card. Explain the controls if needed. Ask open questions during the review.',
    export: de ? '„Export study“ lädt eine ZIP-Datei mit den Karten, Quellen, Aufzeichnungen und Ergebnissen (results.csv) herunter. Die Daten bleiben auch im Browser.'
      : '“Export study” downloads a ZIP file with the cards, credits, recordings and results (results.csv). The data also stays in this browser.',
  };
}
