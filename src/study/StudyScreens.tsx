import type { HandoffAction, StudyRole } from './Handoff';
import { sessionKey } from '../types';
import { ArrowRight, Download, Play, Check, PanelsTopLeft } from 'lucide-react';
import type { CardData, RecordingSession } from '../types';
import { studyScores, type StudyDefinition } from './model';
import { studyCopy } from './copy';
import { CardPreview } from '../CardPreview';
import { StudyComparison } from './StudyComparison';
import './study.css';

export function StudyScreens({ study, recordings, cards, busy, status, onStart, onReplay, onExport, role, onAccess, onReturn, onWorkspace, onPreview }: {
  study: StudyDefinition; recordings: Array<RecordingSession | undefined>; cards: CardData[]; busy: boolean; status: string;
  onStart: (index: number) => void; onReplay: (recording: RecordingSession) => void; onExport: () => void;
  role: StudyRole; onAccess: (action: HandoffAction) => void; onReturn: () => void;
  onWorkspace: () => void; onPreview: (card: CardData) => void;
}) {
  const facilitator = role === 'facilitator';
  const participant = role === 'participant';
  const reviewing = role === 'review';
  const next = recordings.findIndex(r => !r?.studyRound?.completedAt);
  const finished = next < 0;
  const previous = next > 0 ? recordings[next - 1] : undefined;
  const copy = studyCopy(study);
  const previousScores = previous && !finished ? studyScores(study, previous) : new Map<string, number>();
  return <div className="studyShell">
    <header className="studyHeader"><span><PanelsTopLeft />SortBoard <span className="studyHeader__divider">/</span> Q-Sort</span>
      <div className="handoffActions">
        {facilitator ? <>
          <span className="studyEyebrow">Facilitator</span>
          {!recordings.some(Boolean) && <button className="btn btn--tiny" disabled={busy} onClick={() => onAccess('current')}>Hand over to participant</button>}
          <button className="btn btn--ghost btn--tiny" onClick={onWorkspace} disabled={busy}>Workspace</button>
        </> : <>
          <span className="studyEyebrow">{participant ? 'Participant' : 'Review'}</span>
          {reviewing && <button className="btn btn--tiny" disabled={busy} onClick={onReturn}>Back to participant</button>}
          {participant && (finished || next > 0) && <button className="btn btn--tiny" disabled={busy} onClick={() => onAccess('review')}>Review together</button>}
          <button className="btn btn--ghost btn--tiny" disabled={busy} onClick={() => onAccess('end')}>End handover</button>
        </>}
      </div></header>
    <main className={`studyPage${finished ? ' studyPage--comparison' : ''}`} lang={study.taskLanguage || 'en'} aria-busy={busy}>
      <p className="studyEyebrow">{finished ? copy.completed : next > 0 ? `Round ${next} of ${study.rounds.length} · ${copy.saved}` : copy.introduction}</p>
      <h1>{participant && (finished || next > 0) ? copy.completed : finished ? copy.comparison : next > 0 ? copy.reflection : study.title}</h1>
      {participant && (finished || next > 0) ? <p>{study.taskLanguage === 'de' ? 'Bitte gib das Gerät zur Besprechung an die Studienleitung zurück.' : 'Hand the device back to the facilitator for review.'}</p> : previous && !finished ? <section className="studyReflection" aria-label="Discuss this round">
        <p><Check />{previous.studyRound?.title} {copy.saved}</p>
        <div className="studyResultHeading"><h2>{previous.studyRound?.title}: {copy.result}</h2>
          <button className="btn btn--ghost" disabled={busy} onClick={() => onReplay(previous)}><Play />Replay round {next}</button>
        </div>
        <p>{previous.studyRound?.prompt}</p>
        <div className="studyRoundResult" role="group" aria-label="Saved round result" style={{ gridTemplateColumns: `repeat(${study.scale.length}, minmax(0, 1fr))` }}>
          {study.scale.map(position => <div key={position.value}><strong>{position.label}</strong>
            {cards.filter(card => previousScores.get(card.id) === position.value).map(card => <button key={card.id}
              className="studyResultImage" aria-label={`Enlarge ${card.kind === 'text' ? 'card' : card.kind} ${card.meta.name}`} onClick={() => onPreview(card)}>
              <CardPreview card={card} showPreviewButton={false} /><span>{card.meta.name}</span></button>)}
          </div>)}
        </div>
        {facilitator && copy.roundQuestions.length > 0 && <><h2>{copy.discuss}</h2>
        <ul>{copy.roundQuestions.map(q => <li key={q}>{q}</li>)}</ul></>}
      </section> : !finished ? <>
        <p className="studyIntro">{study.introduction}</p>
        <div className="studySteps">{copy.steps.map(step => <span key={step}>{step}</span>)}</div>
        {copy.instructions.map(text => <p key={text}>{text}</p>)}
        {facilitator && <details className="studyCompanions"><summary>{copy.rolesTitle}</summary><p>{copy.roles}</p></details>}
        <p className="hint">{copy.local}</p>
        {facilitator && !recordings.some(Boolean) && <p className="hint">For a shared device, choose Hand over to participant first. Starting here keeps facilitator controls available.</p>}
      </> : null}
      {!finished && !reviewing ? <section className="studyNext">
        <p className="studyEyebrow">Round {next + 1} of {study.rounds.length} · {study.rounds[next].title}</p>
        <h2>{study.rounds[next].prompt}</h2>
        {next > 0 ? <p>{copy.nextRound}</p> : null}
        <button className="btn studyPrimary" disabled={busy} onClick={() => onStart(next)}>
          {recordings[next] ? `Resume round ${next + 1}` : next ? `Continue to round ${next + 1}` : 'Start sorting'}<ArrowRight /></button>
      </section> : finished && !participant ? <>
        <StudyComparison key={`${study.id}:${recordings.map(r => r && sessionKey(r)).join(':')}`} study={study} recordings={recordings} cards={cards} busy={busy} onReplay={onReplay} onPreview={onPreview} />
        {facilitator && <>
        {copy.compareQuestions.length ? <details className="studyComparisonQuestions"><summary>Discussion prompts</summary>
          <ul>{copy.compareQuestions.map(q => <li key={q}>{q}</li>)}</ul>
        </details> : null}
        <section className="studyReviewStep"><h2>{copy.exportTitle}</h2><p>{copy.export}</p>
          <button className="btn studyPrimary" disabled={busy} onClick={onExport}><Download />Export study</button>
          {status === 'Project exported.' ? <p className="studyExported" role="status"><Check />{copy.exported}</p> : null}
        </section>
        <div className="studyResultsActions"><button className="btn btn--ghost" disabled={busy} onClick={() => onAccess('new')}>New participant</button></div>
        <p className="hint">{copy.newParticipant}</p>
        </>}
      </> : null}
      {status ? <p className="studyStatus" role={/could not|failed|invalid/i.test(status) ? 'alert' : 'status'}>{status}</p> : null}
      <details className="studyCredits"><summary>{copy.about}</summary><p>{study.reference}</p><p className="studyCreditText">{study.credits}</p></details>
    </main>
  </div>;
}
