import { describe, it, expect } from 'vitest';
import { createTestProject } from '../testFixtures/project';
import { studyCopy } from './copy';
import { testStudy } from '../testFixtures/study';
import { studyMaterialIssue, studyResultsCsv, normalizeStudy, normalizeStudyRound, prepareStudyRound, studyRecordings, studyScores, studyDistribution } from './model';
import type { CardData, RecordingSession } from '../types';
import { buildStageSurfaceScene, reflowCardsForStage, getQSortCardDisplayDimensions } from '../stageSurface';

function ranked(createdAt: string, scoreIndex: number, done = true): RecordingSession {
  const { workflow, cards, activeStageId } = prepareStudyRound(testStudy, createTestProject().board.cards.slice(0, 12), 1200, 800);
  const slots = [0, 1, 2, 2, 3, 3, 3, 3, 4, 4, 5, 6];
  const selected = slots.indexOf(scoreIndex);
  [slots[0], slots[selected]] = [slots[selected], slots[0]];
  return {
    version: 5, createdAt, cardW: 240, cardH: 135, boardW: 1200, boardH: 800, sortConfig: { type: 'qsort' },
    cardLayoutModeAtStart: 'as-is', workflowAtStart: workflow, activeStageIdAtStart: activeStageId, segments: [],
    cardsAtStart: cards.sort((a,b) => a.id.localeCompare(b.id)).map((c, i) => ({ ...c,
      widgetAssignments: { [activeStageId]: { widgetId: workflow.widgets[0].id, zoneId: 'score-' + slots[i], order: i } } })),
    studyRound: { ...testStudy.rounds[0], design: normalizeStudy(testStudy), completedAt: done ? createdAt : undefined },
  };
}

describe('guided study data', () => {
  it('accepts one or several tasks and snapshots the design independently of later setup edits', () => {
    for (const count of [1, 3]) {
      const study = normalizeStudy({ ...testStudy, rounds: Array.from({ length: count }, (_, i) => ({ id: `round-${i}`, title: `Task ${i}`, prompt: 'Rank by usefulness.' })),
        anchors: { disagree: 'Discard', undecided: 'Unsure', agree: 'Keep' }, preSort: { labels: ['Useful', 'Less useful'] } })!;
      expect(study.rounds).toHaveLength(count);
      const frozen = normalizeStudyRound({ ...study.rounds[0], design: study })!;
      study.scale[6].value = 99;
      study.anchors!.agree = 'Changed';
      expect(frozen.design!.scale[6].value).toBe(3);
      expect(frozen.design!.anchors!.agree).toBe('Keep');
    }
    expect(() => normalizeStudy({ ...testStudy, rounds: [] })).toThrow();
    expect(() => normalizeStudy({ ...testStudy, preSort: { labels: ['Only one'] } })).toThrow();
  });
  it('prepares optional pre-sort groups without assigning cards to the ranking stage early', () => {
    const study = { ...testStudy, preSort: { labels: ['Keep', 'Discard'] as [string, string] } };
    const prepared = prepareStudyRound(study, createTestProject().board.cards.slice(0, 12) as CardData[], 1280, 800);
    expect(prepared.workflow.stages.map(s => s.kind)).toEqual(['presort', 'qsort']);
    const source = prepared.workflow.widgets.find(w => w.kind === 'source')!;
    const grid = prepared.workflow.widgets.find(w => w.kind === 'qsort')!;
    expect(prepared.cards.every(c => c.widgetAssignments?.[prepared.activeStageId]?.widgetId === source.id)).toBe(true);
    expect(prepared.cards).toHaveLength(12);
    for (const card of prepared.cards) expect(card.widgetAssignments[grid.stageId]).toBeUndefined();
    expect(grid.lanes.map(l => l.label)).toEqual(['Keep', 'Discard']);
    const surface = buildStageSurfaceScene(prepared.workflow, grid.stageId, prepared.cards, null, 'sort', {width:1280,height:900}, null, 4).surfaces[0];
    expect(surface.kind === 'qsort-stage' && surface.promptRect).toBeTruthy();
  });
  it('fits the new study board without moving the layout used by earlier recordings', () => {
    const prepared = prepareStudyRound(testStudy, createTestProject().board.cards.slice(0, 12) as CardData[], 1280, 800);
    const scene = (version: 3 | 4) => buildStageSurfaceScene(prepared.workflow, prepared.activeStageId, prepared.cards, null, 'sort', { width:1280, height:800 }, null, version);
    const old = scene(3);
    const surface = scene(4).surfaces.find(s => s.kind === 'qsort-stage')!;
    expect(surface.kind).toBe('qsort-stage');
    const previous = old.surfaces.find(s => s.kind === 'qsort-stage')!;
    expect(previous.promptRect).toBeFalsy();
    expect(previous.lanes[0].y).toBe(124);
    expect(surface.promptRect!.y).toBeGreaterThanOrEqual(surface.lanes[0].y + surface.lanes[0].h);
    expect(surface.buckets[0].y).toBeGreaterThanOrEqual(surface.promptRect!.y + surface.promptRect!.h);
    expect(surface.buckets.flatMap(b => b.slots)).toHaveLength(12);
    expect(surface.buckets.every(b => b.slots.every(s => s.y + s.h <= 800))).toBe(true);
    const bounds = (card: CardData) => ({ x:card.x, y:card.y, w:200, h:140 });
    const cards = reflowCardsForStage(prepared.cards, prepared.workflow, prepared.activeStageId, bounds, { width:1280, height:800 }, 'sort', 4);
    expect(cards.map(card => card.id)).toEqual(prepared.cards.map(card => card.id));
    expect(cards.every(card => {
      const dims = getQSortCardDisplayDimensions(card, surface, () => bounds(card));
      return card.y >= surface.lanes[0].y && card.y + dims.h <= surface.lanes[0].y + surface.lanes[0].h;
    })).toBe(true);
    expect(scene(3)).toEqual(old);
  });
  it('preserves German task language and comparison notes without changing English studies', () => {
    expect(normalizeStudy({ ...testStudy, taskLanguage: 'de' })?.taskLanguage).toBe('de');
    expect(normalizeStudy(testStudy)?.taskLanguage).toBeUndefined();
    const round = { ...testStudy.rounds[1], comparisonNotes: 'Wichtigkeit ist nicht gleich Handlungsmöglichkeit.' };
    expect(normalizeStudyRound(round)?.comparisonNotes).toBe(round.comparisonNotes);
    expect(() => normalizeStudyRound({ ...round, comparisonNotes: [] })).toThrow('Invalid study round');
  });
  it('clears assignments and reshuffles the same identities without modifying the preceding sort', () => {
    const cards = createTestProject().board.cards.slice(0, 12) as CardData[];
    const first = prepareStudyRound(testStudy, cards, 1280, 800, () => .5);
    first.cards[0].widgetAssignments[first.activeStageId].zoneId = 'score-0';
    Object.assign(first.cards[0], { stackId: 'old', stackOrder: 1 });
    const before = JSON.stringify(first);
    const second = prepareStudyRound(testStudy, first.cards, 1280, 800, () => .999);
    expect(JSON.stringify(first)).toBe(before);
    expect(second.cards.map(c => c.id).sort()).toEqual(first.cards.map(c => c.id).sort());
    expect(second.cards.map(c => c.id)).not.toEqual(first.cards.map(c => c.id));
    expect(second.workflow.stages.map(s => s.kind)).toEqual(['qsort']);
    for (const card of second.cards) {
      expect(Object.keys(card.widgetAssignments)).toEqual([second.activeStageId]);
      expect(card.widgetAssignments[second.activeStageId].zoneId).toBe('images');
      expect(card.stackId).toBeUndefined();
      expect(card.stackOrder).toBeUndefined();
    }
    expect(() => prepareStudyRound(testStudy, cards.slice(1), 1280, 800)).toThrow('exactly one place');
  });
  it('rejects invalid capacity and duplicate round identifiers instead of silently changing a study', () => {
    expect(normalizeStudy(testStudy)).toEqual(testStudy);
    expect(() => normalizeStudy({ ...testStudy, rounds: [testStudy.rounds[0], testStudy.rounds[0]] })).toThrow();
    for (const patch of [{ capacity: -1 }, { value: testStudy.scale[1].value }, { label: '  ' }]) {
      expect(() => normalizeStudy({ ...testStudy, scale: [{ ...testStudy.scale[0], ...patch }, ...testStudy.scale.slice(1)] })).toThrow();
    }
    expect(() => normalizeStudy({ ...testStudy, title: { title: 'bad' } })).toThrow();
    expect(() => normalizeStudy({ ...testStudy, id: 33 })).toThrow();
  });
  it('uses stable card IDs and recorded bucket membership for comparison after shuffling', () => {
    const rec = ranked('2026-01-01T10:00:00Z', 6);
    const scores = [3, -2, -1, -1, 0, 0, 0, 0, 1, 1, 2, -3];
    const expected = new Map(rec.cardsAtStart.map((card, i) => [card.id, scores[i]]));
    rec.cardsAtStart.reverse();
    expect(studyScores(testStudy, rec)).toEqual(expected);
    expect(studyScores({ ...testStudy, scale: testStudy.scale.map(s => ({ ...s, value: s.value * 10 })) }, rec)).toEqual(expected);
    expect(studyRecordings(testStudy, [{ recording: rec }])).toEqual([rec, undefined]);
  });
  it('shows the recorded column order and scale in miniature distributions', () => {
    const recording = ranked('2026-01-01T10:00:00Z', 0, false);
    const cards = recording.cardsAtStart = recording.cardsAtStart.slice(4, 6);
    cards[0].widgetAssignments![recording.activeStageIdAtStart!]!.order = 10;
    const before = JSON.stringify(recording);
    const distribution = studyDistribution({ ...testStudy, scale: testStudy.scale.map(s => ({ ...s, label: 'Changed', value: 99 })) }, recording);
    expect(distribution[3]).toEqual({ ...testStudy.scale[3], cardIds: [cards[1].id, cards[0].id] });
    expect(distribution[0].cardIds).toEqual([]);
    expect(JSON.stringify(recording)).toBe(before);
  });
});

describe('one result per task', () => {
  it('blocks combined results when a completed column exceeds its frozen or legacy capacity', () => {
    const recording = ranked('2026-01-01T10:00:00Z', 0);
    for (const card of recording.cardsAtStart) card.widgetAssignments![recording.activeStageIdAtStart!]!.zoneId = 'score-6';
    const changed = { ...testStudy, scale: testStudy.scale.map((s, i) => ({ ...s, capacity: i === 6 ? 12 : 0 })) };
    expect(() => studyResultsCsv(changed, [recording])).toThrow(/capacities/);
    expect(studyMaterialIssue(recording.cardsAtStart, [recording], changed)).toMatch(/capacities/);
    delete recording.studyRound!.design;
    expect(() => studyResultsCsv(testStudy, [recording])).toThrow(/capacities/);
  });

  it('uses the same latest completed round for replay and CSV regardless of storage order', () => {
    const old = ranked('2026-01-01T11:00:00Z', 0);
    const latest = ranked('2026-01-01T10:00:00Z', 6);
    latest.studyRound!.completedAt = '2026-01-01T11:30:00Z';
    const partial = ranked('2026-01-01T12:00:00Z', 1, false);
    for (const list of [[old, latest, partial], [partial, latest, old]]) {
      expect(studyRecordings(testStudy, list.map(recording => ({ recording })))[0]).toBe(latest);
      expect(studyResultsCsv(testStudy, list).split('\r\n')[1]).toMatch(/,"3",""$/);
    }
  });
  it('resolves identical timestamps deterministically and rejects missing final assignments', () => {
    const time = '2026-01-01T10:00:00Z';
    const a = { ...ranked(time, 0), sessionId: 'a' };
    const b = { ...ranked(time, 6), sessionId: 'b' };
    for (const list of [[a, b], [b, a]]) {
      expect(studyRecordings(testStudy, list.map(recording => ({ recording })))[0]).toBe(b);
      expect(studyResultsCsv(testStudy, list).split('\r\n')[1]).toMatch(/,"3",""$/);
    }
    b.cardsAtStart[0].widgetAssignments = {};
    expect(() => studyResultsCsv(testStudy, [a, b])).toThrow(/missing placements/i);
  });
  it('refuses to merge different stimuli under the same ID or silently omit a replacement', () => {
    const first = ranked('2026-01-01T10:00:00Z', 0);
    const second = ranked('2026-01-01T11:00:00Z', 6);
    Object.assign(second.studyRound!,testStudy.rounds[1]);
    expect(studyResultsCsv(testStudy, [first,second]).split('\r\n')).toHaveLength(13);
    const card = second.cardsAtStart[0];
    card.meta.name = 'Edited';
    expect(() => studyResultsCsv(testStudy, [first,second])).toThrow(/material/i);
    card.meta.name = first.cardsAtStart[0].meta.name;
    card.id = 'replacement';
    expect(() => studyResultsCsv(testStudy, [first,second])).toThrow(/material/i);
  });
});

describe('study review and handover', () => {
  it('distinguishes legacy CSV columns without renaming unique headers or the stored rounds', () => {
    const names = ['Choice', ' Choice ', 'Round 1', 'image_id', 'First, second'];
    const study = normalizeStudy({ ...testStudy, rounds: names.map((title, i) => ({ id: String(i), title, prompt: 'Rank' })) })!;
    expect(studyResultsCsv(study, [])).toBe('"image_id","image_number","Choice (1)","Choice (2)","Round 1","image_id (4)","First, second"');
    expect(study.rounds.map(r => r.title)).toEqual(names);
    const collision = { ...study, rounds: [...study.rounds, {id:'x', title:'Choice (1)', prompt:'Again'}] };
    expect(studyResultsCsv(collision, [])).toContain('"Choice (1) (1)","Choice (2)"');
  });

  it('introduces the actual pre-sort groups before the ranking grid and repeats them in later rounds', () => {
    const study = { ...testStudy, preSort: { labels: ['Keep', 'Discard'] as [string, string] } };
    for (const taskLanguage of ['de', undefined] as const) {
      const copy = studyCopy({ ...study, taskLanguage });
      expect(copy.instructions[0]).toMatch(/Keep.*Discard.*Continue to Q-Sort/);
      expect(copy.nextRound).toContain(copy.instructions[0]);
      const direct = studyCopy({ ...testStudy, taskLanguage });
      expect(direct.instructions.join(' ')).not.toContain('Continue to Q-Sort');
      expect(direct.nextRound).not.toContain('Continue to Q-Sort');
    }
  });

  it('keeps approval opt-in and rejects malformed approval settings', () => {
    expect(normalizeStudy(testStudy)?.requireReview).toBeUndefined();
    expect(normalizeStudy({ ...testStudy, requireReview: true })?.requireReview).toBe(true);
    expect(() => normalizeStudy({ ...testStudy, requireReview: 'false' })).toThrow();
  });

  it('orders a completed column by its saved slots even if card order disagrees', () => {
    const rec = ranked('2026-01-01T10:00:00Z', 0);
    const column = rec.cardsAtStart.slice(4, 8);
    column.forEach((card, i) => { card.widgetAssignments![rec.activeStageIdAtStart!]!.slotIndex = 3 - i; });
    expect(studyDistribution(testStudy, rec)[3].cardIds).toEqual(column.reverse().map(card => card.id));
  });
});
