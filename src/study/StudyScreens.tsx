import { downloadStarted, isProjectError, roundSaved } from '../projectStatus';
import { useState } from 'react';
import type { HandoffAction, StudyRole } from './Handoff';
import { sessionKey } from '../types';
import { ArrowRight, Download, Play, Check, PanelsTopLeft } from 'lucide-react';
import type { CardData, RecordingSession } from '../types';
import { studyDistribution, type StudyDefinition } from './model';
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
  const [releasedAfter, setReleasedAfter] = useState<string>();
  const needsRelease = study.requireReview && previous && !recordings[next] && releasedAfter !== sessionKey(previous);
  const waiting = participant && (finished || needsRelease);
  const roundNumber = (n: number) => study.taskLanguage === 'de' ? `Runde ${n} von ${study.rounds.length}` : `Round ${n} of ${study.rounds.length}`;
  const paused = !finished && !!recordings[next] && !reviewing;
  const exported = status === downloadStarted;
  const saved = status === roundSaved;
  const previousColumns = previous && !participant ? studyDistribution(study, previous) : [];
  const cardsById = new Map(cards.map(card => [card.id, card]));
  return <div className="studyShell">
    <header className="studyHeader"><span><PanelsTopLeft />SortBoard <span className="studyHeader__divider">/</span> Q-Sort</span>
      <div className="handoffActions">
        {facilitator ? <>
          <span className="studyEyebrow">Facilitator</span>
          {!recordings.some(Boolean) && <button className="btn btn--tiny" disabled={busy} onClick={() => onAccess('current')}>Hand over to participant</button>}
          <button className="btn btn--ghost btn--tiny" onClick={onWorkspace} disabled={busy}>Workspace</button>
        </> : <>
          <span className="studyEyebrow">{participant ? 'Participant' : 'Review'}</span>
          {reviewing && <button className={needsRelease ? 'btn btn--ghost btn--tiny' : 'btn btn--tiny'} disabled={busy} onClick={onReturn}>Back to participant</button>}
          {participant && (finished || next > 0) && <button className={waiting ? 'btn btn--tiny' : 'btn btn--ghost btn--tiny'} disabled={busy} onClick={() => onAccess('review')}>Review together</button>}
          <button className="btn btn--ghost btn--tiny" disabled={busy} onClick={() => onAccess('end')}>End handover</button>
        </>}
      </div></header>
    <main className={`studyPage${finished ? ' studyPage--comparison' : ''}`} lang={study.taskLanguage || 'en'} aria-busy={busy}>
      <p className="studyEyebrow">{paused ? study.title : finished ? roundNumber(study.rounds.length) : next > 0 ? roundNumber(next) : copy.introduction}</p>
      <h1>{paused ? copy.paused : participant && (finished || next > 0) ? copy.completed : finished ? copy.comparison : next > 0 ? copy.reflection : study.title}</h1>
      {paused ? <p>{copy.resume}</p> : participant && (finished || next > 0) ? <p>{waiting ? copy.handBack : study.requireReview ? copy.released : copy.continue}</p> : previous && !finished ? <section className="studyReflection" aria-label="Discuss this round">
        <p><Check />{copy.saved}</p>
        <div className="studyResultHeading"><h2>{previous.studyRound?.title}</h2>
          <button className="btn btn--ghost" disabled={busy} onClick={() => onReplay(previous)}><Play />Replay round {next}</button>
        </div>
        <p>{previous.studyRound?.prompt}</p>
        <div className="studyRoundResult" role="group" aria-label="Saved round result" style={{ gridTemplateColumns: `repeat(${previousColumns.length}, minmax(0, 1fr))` }}>
          {previousColumns.map(position => <div key={position.value}><strong>{position.label}</strong>
            {position.cardIds.map(id => cardsById.get(id)!).map(card => <button key={card.id}
              className="studyResultImage" aria-label={`Enlarge ${card.kind === 'text' ? 'card' : card.kind} ${card.meta.name}`} onClick={() => onPreview(card)}>
              <CardPreview card={card} showPreviewButton={false} /><span>{card.meta.name}</span></button>)}
          </div>)}
        </div>
        {facilitator && copy.roundQuestions.length > 0 && <><h2>{copy.discuss}</h2>
        <ul>{copy.roundQuestions.map(q => <li key={q}>{q}</li>)}</ul></>}
        {reviewing && needsRelease && <><p>{copy.releaseHint}</p><button className="btn studyPrimary" disabled={busy} onClick={() => {
          setReleasedAfter(sessionKey(previous));
          onReturn();
        }}>Release round {next + 1}<ArrowRight /></button></>}
      </section> : !finished ? <>
        {study.introduction && <p className="studyIntro">{study.introduction}</p>}
        <div className="studySteps">{copy.steps.map(step => <span key={step}>{step}</span>)}</div>
        {copy.instructions.map(text => <p key={text}>{text}</p>)}
        {facilitator && <details className="studyCompanions"><summary>{copy.rolesTitle}</summary><p>{copy.roles}</p></details>}
        <p className="hint">{copy.local}</p>
        {facilitator && !recordings.some(Boolean) && <p className="hint">{copy.shared}</p>}
      </> : null}
      {!finished && !reviewing && !waiting ? <section className="studyNext">
        <p className="studyEyebrow">{roundNumber(next + 1)}{study.rounds[next].title !== `Round ${next + 1}` && ` / ${study.rounds[next].title}`}</p>
        <h2>{study.rounds[next].prompt}</h2>
        {next > 0 && !recordings[next] ? <p>{copy.nextRound}</p> : null}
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
          {exported ? <p className="studyExported" role="status"><Check />{copy.exported}</p> : null}
        </section>
        <div className="studyResultsActions"><button className="btn btn--ghost" disabled={busy} onClick={() => onAccess('new')}>New participant</button></div>
        <p className="hint">{copy.newParticipant}</p>
        </>}
      </> : null}
      {status && !exported && (!saved || (finished && !participant)) ? <p className="studyStatus" role={isProjectError(status) ? 'alert' : 'status'}>{saved ? copy.saved : status}</p> : null}
      {(study.reference || study.credits) && <details className="studyCredits"><summary>{copy.about}</summary><p>{study.reference}</p><p className="studyCreditText">{study.credits}</p></details>}
    </main>
  </div>;
}
