import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as persist from './persist';
import type JSZip from 'jszip';
import { testStudy, testStudyArchive } from './testFixtures/study';
import { stackFrame } from './stackRecording';
import { buildReplayIndex, replayCardsAt } from './replayIndex';
import { createWorkflowForTemplate, WIDGET_ZONE_CONTENT } from './workflow';
import type { CardData, RecordingSession, SortWorkflowData } from './types';
import type { PersistedBoardV1, PersistedCardV1, SetupSnapshotV1 } from './persist';

function textCard(id: string, index = 0): PersistedCardV1 {
  return {
    id,
    kind: 'text',
    createdAt: index + 1,
    sizeScale: 1,
    x: 20 + index * 20,
    y: 30 + index * 20,
    z: index + 1,
    meta: {
      name: `Card ${index + 1}`,
      notes: '',
      tags: [],
      frontText: `Card ${index + 1}`,
      color: 'slate',
    },
  };
}

function imageCard(id: string, assetId: string, index = 0): PersistedCardV1 {
  return {
    id,
    kind: 'image',
    createdAt: index + 1,
    sizeScale: 1,
    x: 20 + index * 20,
    y: 30 + index * 20,
    z: index + 1,
    assetId,
    meta: {
      name: `Image ${index + 1}`,
      notes: '',
      tags: [],
      aspectRatio: 1.5,
    },
  };
}

function videoCard(id: string, assetId: string, posterAssetId: string, index = 0): PersistedCardV1 {
  return {
    id,
    kind: 'video',
    createdAt: index + 1,
    sizeScale: 1,
    x: 20 + index * 20,
    y: 30 + index * 20,
    z: index + 1,
    assetId,
    posterAssetId,
    meta: {
      name: `Video ${index + 1}`,
      notes: '',
      tags: [],
      aspectRatio: 16 / 9,
      durationSec: 10,
    },
  };
}

async function mutateZip(source: Blob, mutate: (zip: JSZip) => void | Promise<void>) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await source.arrayBuffer());
  await mutate(zip);
  return zip.generateAsync({ type: 'blob' });
}

function board(
  id: string,
  cards: PersistedCardV1[] = [],
  workflow: SortWorkflowData = createWorkflowForTemplate('open', 1200, 800, cards.length)
): PersistedBoardV1 {
  return {
    version: 2,
    id,
    updatedAt: 1,
    sortConfig: { type: workflow.templateId },
    cardW: 240,
    cardH: 135,
    cardLayoutMode: 'as-is',
    stacks: [],
    workflow,
    activeStageId: workflow.stages[0]?.id,
    cards,
  };
}

function recording(
  cards: CardData[] = [],
  workflow: SortWorkflowData = createWorkflowForTemplate('open', 1200, 800, cards.length),
  createdAt = '2026-02-02T00:00:00.000Z'
): RecordingSession {
  return {
    version: 5,
    createdAt,
    cardW: 240,
    cardH: 135,
    boardW: 1200,
    boardH: 800,
    sortConfig: { type: workflow.templateId },
    cardLayoutModeAtStart: 'as-is',
    workflowAtStart: workflow,
    activeStageIdAtStart: workflow.stages[0]?.id,
    cardsAtStart: cards,
    segments: [],
  };
}

function setupSnapshot(cards: PersistedCardV1[] = []): SetupSnapshotV1 {
  return {
    cardLayoutMode: 'as-is',
    sortConfig: { type: 'open' },
    stacks: [],
    workflow: createWorkflowForTemplate('open', 1200, 800, cards.length),
    cards,
  };
}

describe('current persistence schema', () => {
  beforeEach(async () => {
    await persist.persistDeleteAll();
  });

  it('commits media and the board together even across cleanup or a failed second read', async () => {
    const next = board('p', [imageCard('first', 'a'), imageCard('second', 'b')]);
    await persist.persistPutBoard(board('p'));
    const first = { id: 'a', blob: new Blob(['one']) };
    const second = { id: 'b', blob: new Blob(['two']) };
    vi.spyOn(second.blob, 'arrayBuffer').mockRejectedValueOnce(new Error('Read failed'));
    await expect(persist.persistPutBoard(next, [first, second])).rejects.toThrow('Read failed');
    expect((await persist.persistGetBoard('p'))?.cards).toEqual([]);
    expect(await persist.persistGetAsset('a')).toBeUndefined();

    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      if (this.name === 'assets' && key === 'b') throw new Error('Second asset failed');
      return put.call(this, value, key);
    });
    try {
      await expect(persist.persistPutBoard(next, [first, second])).rejects.toThrow('Second asset failed');
    } finally { spy.mockRestore(); }
    expect((await persist.persistGetBoard('p'))?.cards).toEqual([]);
    expect(await persist.persistGetAsset('a')).toBeUndefined();

    let release!: (value: ArrayBuffer) => void;
    vi.spyOn(second.blob, 'arrayBuffer').mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
    const writing = persist.persistPutBoard(next, [first, second]);
    await persist.persistGarbageCollectUnreferencedAssets();
    expect(await persist.persistGetAsset('a')).toBeUndefined();
    release(await new Blob(['two']).arrayBuffer());
    await writing;
    await persist.persistGarbageCollectUnreferencedAssets();
    expect((await persist.persistGetBoard('p'))?.cards.map(c => c.assetId)).toEqual(['a', 'b']);
    expect(await (await persist.persistGetAsset('a'))?.blob.text()).toBe('one');
    expect(await (await persist.persistGetAsset('b'))?.blob.text()).toBe('two');
  });

  it('rejects invalid board and study data before committing an import', async () => {
    const source = new Blob([new Uint8Array(await testStudyArchive())]);
    const malformedStudy = await mutateZip(source, async zip => {
      const project = JSON.parse(await zip.file('project.json')!.async('string'));
      project.study.title = { name: 'Broken' };
      zip.file('project.json', JSON.stringify(project));
    });
    await expect(persist.persistImportProjectZip(malformedStudy)).rejects.toThrow(/study/);
    const cases: Array<[(board: PersistedBoardV1) => void, RegExp]> = [
      [board => { board.cards[1].id = board.cards[0].id; }, /Duplicate card/],
      [board => { delete board.cards[0].assetId; }, /asset ID/],
      [board => { board.workflow.templateId = board.sortConfig.type = 'closed'; }, /stages/],
      [board => { board.workflow.widgets[0].kind = 'source'; }, /widgets/],
      [board => { Object.assign(board.workflow.widgets[0], { buckets: [null] }); }, /buckets/],
    ];
    for (const [change, error] of cases) {
      const bad = await mutateZip(source, async zip => {
        const payload = JSON.parse(await zip.file('board.json')!.async('string'));
        change(payload);
        zip.file('board.json', JSON.stringify(payload));
      });
      await expect(persist.persistImportProjectZip(bad)).rejects.toThrow(error);
    }
    expect(await persist.persistListProjects()).toEqual([]);
  });

  it('keeps already-stored projects with an invalid study title accessible', async () => {
    const { openDB } = await import('idb');
    const db = await openDB('sortboard-mvp');
    await db.put('projects', {
      version: 1, id: 'broken', name: 'Original', createdAt: 1, updatedAt: 1,
      study: { ...testStudy, title: { name: 'Invalid' } },
    }, 'broken');
    db.close();
    expect((await persist.persistListProjects())[0].study).toEqual({ ...testStudy, title: 'Original' });
  });

  it('rolls back a ZIP when any request fails, without orphaned assets or a changed active project', async () => {
    const source = new Blob([new Uint8Array(await testStudyArchive())]);
    const original = await persist.persistImportProjectZip(source);
    const add = IDBObjectStore.prototype.add;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, value, key) {
      return add.call(this, value, this.name === 'assets' ? 'collision' : key);
    });
    try {
      await expect(persist.persistImportProjectZip(source)).rejects.toThrow();
    } finally { spy.mockRestore(); }
    expect(await persist.persistGetActiveProjectId()).toBe(original.projectId);
    expect(await persist.persistListProjects()).toHaveLength(1);
    expect(await persist.persistGetAsset('collision')).toBeUndefined();
  });

  it('validates each committed drag and preserves earlier camera and stack frames', async () => {
    const rec = recording([textCard('a')]);
    const segment = { id: 'one', type: 'drag' as const, cardId: 'a', t0: 0, t1: 5, path: [],
      from: { x: 20, y: 30 }, drop: { x: 22, y: 30 }, final: { x: 22, y: 30 } };
    const write = (recording: RecordingSession) =>
      persist.persistPutSession({ version: 1, id: 'r', boardId: 'p', updatedAt: 1, recording });
    await expect(write({ ...rec, createdAt: 'bad' })).rejects.toThrow(/timestamp/);
    await expect(write({ ...rec, segments: [{ ...segment, cardId: 'missing' }] })).rejects.toThrow(/card/);
    await expect(write({ ...rec, segments: [{ ...segment, t0: 10 }] })).rejects.toThrow(/segment/);
    await expect(write({ ...rec, segments: [{ ...segment, path: [[4, 1, 2], [3, 5, 6]] }] })).rejects.toThrow(/path/);
    await expect(write({ ...rec, segments: [{ ...segment, path: [[1, NaN, 1]] }] })).rejects.toThrow(/path/);
    rec.segments = [segment];
    rec.stackTrack = [stackFrame(rec.cardsAtStart, [], 0)];
    rec.cameraTrack = [{ tMs: 0, centerX: 100, centerY: 100, scale: 1, viewportW: 200, viewportH: 200, source: 'initial' }];
    await write(rec);
    await expect(write({ ...rec, segments: [{ ...segment, t1: 10 }] })).rejects.toThrow(/progress/);
    await expect(write({ ...rec, stackTrack: [] })).rejects.toThrow(/progress/);
    await expect(write({ ...rec, cameraTrack: [{ ...rec.cameraTrack[0], centerY: 50 }] })).rejects.toThrow(/progress/);
    const [saved] = await persist.persistListSessions('p');
    expect(saved.recording).toMatchObject(rec);
  });

  it('protects unfinished Open sort actions and interactions from stale checkpoints', async () => {
    const rec = recording([textCard('a')]);
    rec.segments = [{ id: 'one', type: 'drag', input: 'keyboard', cardId: 'a', t0: 0, t1: 1,
      from: { x: 20, y: 30 }, drop: { x: 21, y: 30 }, final: { x: 21, y: 30 }, path: [[0, 20, 30], [1, 21, 30]] }];
    rec.events = [{ type: 'resume', tMs: 200, at: '2026-02-02T00:01:00Z' }];
    const saved = { version: 1 as const, id: rec.createdAt, boardId: 'p', updatedAt: 1, recording: rec };
    await persist.persistPutSession(saved);
    await expect(persist.persistPutSession({ ...saved, recording: { ...rec, segments: [] } })).rejects.toThrow(/progress/);
    await expect(persist.persistPutSession({ ...saved, recording: { ...rec, events: [] } })).rejects.toThrow(/interactions/);
    const [row] = await persist.persistListSessions('p');
    expect(row.recording.segments).toMatchObject(rec.segments);
    expect(row.recording.events).toEqual(rec.events);
  });

  it('never overwrites a completed study round, even from a stale tab', async () => {
    const rec = recording();
    rec.studyRound = { id: 'one', title: 'One', prompt: 'Rank' };
    const stale = { version: 1 as const, id: rec.createdAt, boardId: 'p', updatedAt: 1, recording: rec };
    await persist.persistPutSession(stale);
    const completed = { ...rec, studyRound: { ...rec.studyRound, completedAt: '2026-02-02T00:01:00Z' } };
    await persist.persistPutSession({ ...stale, recording: completed });
    await expect(persist.persistPutSession(stale)).rejects.toThrow(/completed/i);
    await expect(persist.persistPutSession({ ...stale, boardId: 'other' })).rejects.toThrow(/identity mismatch/);
    expect((await persist.persistListSessions('p'))[0].recording.studyRound).toEqual(completed.studyRound);
  });

  it('serializes competing study starts and rejects stale edits to the locked board', async () => {
    const { projectId } = await persist.persistImportProjectZip(new Blob([new Uint8Array(await testStudyArchive())]));
    const original = (await persist.persistGetBoard(projectId))!;
    const start = { ...recording(original.cards, original.workflow), studyRound: testStudy.rounds[0] };
    const results = await Promise.allSettled(['first', 'second'].map(sessionId =>
      persist.persistStudyRoundStart({ ...original, activeSessionId: sessionId }, { ...start, sessionId })));
    expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await persist.persistListSessions(projectId)).toHaveLength(1);
    const changed = original.cards.map((c, i) => i ? c : { ...c, meta: { ...c.meta, name: 'Renamed' } });
    await expect(persist.persistPutBoard({ ...original, cards: changed })).rejects.toThrow(/locked/i);
    await expect(persist.persistStudyRoundStart({ ...original, cards: changed }, {
      ...start, sessionId: 'other', cardsAtStart: changed, studyRound: testStudy.rounds[1],
    })).rejects.toThrow(/material/i);
    expect((await persist.persistGetBoard(projectId))?.cards).toEqual(original.cards);
    expect(await persist.persistListSessions(projectId)).toHaveLength(1);
  });

  it('allows inspection of legacy mixed studies but blocks combined export', async () => {
    const { projectId } = await persist.persistImportProjectZip(new Blob([new Uint8Array(await testStudyArchive())]));
    const original = (await persist.persistGetBoard(projectId))!;
    const start = { ...recording(original.cards, original.workflow), studyRound: testStudy.rounds[0] };
    await persist.persistStudyRoundStart({ ...original, activeSessionId: start.createdAt }, start);
    const archive = await persist.persistExportProjectZip(projectId);
    const mixed = await mutateZip(archive, async zip => {
      const file = zip.file('board.json');
      expect(file).toBeTruthy();
      const board = JSON.parse(await file!.async('string'));
      board.cards[0].meta.name = 'Edited after starting';
      zip.file('board.json', JSON.stringify(board));
    });
    const copy = await persist.persistImportProjectZip(mixed);
    const [saved] = await persist.persistListSessions(copy.projectId);
    expect(saved.recording.cardsAtStart[0].meta.name).toBe(original.cards[0].meta.name);
    await expect(persist.persistExportProjectZip(copy.projectId)).rejects.toThrow(/material/i);
    await expect(persist.persistExportProjectZip(projectId)).resolves.toBeInstanceOf(Blob);
  });

  it('keeps completed standard recordings immutable across repeat imports with the same timestamps', async () => {
    const rec = { ...recording(), completedAt: '2026-02-02T00:01:00Z' };
    const row = { version: 1 as const, id: rec.createdAt, boardId: 'p', updatedAt: 1, recording: rec };
    await persist.persistPutProject({ id: 'p', name: 'Test', version: 1, createdAt: 1, updatedAt: 2 });
    await persist.persistPutBoard({ ...board('p'), activeSessionId: row.id });
    await persist.persistPutSession(row);
    await persist.persistPutSession(row);
    await expect(persist.persistPutSession({ ...row, recording: recording() })).rejects.toThrow(/completed/i);
    await expect(persist.persistDeleteSession(row.id)).rejects.toThrow(/completed/i);
    const zip = await persist.persistExportProjectZip('p');
    const ids = new Set([row.id]);
    for (let i = 0; i < 2; i++) {
      const { projectId } = await persist.persistImportProjectZip(zip);
      const [copy] = await persist.persistListSessions(projectId);
      expect(copy.recording).toMatchObject({ createdAt: rec.createdAt, completedAt: rec.completedAt, sessionId: copy.id });
      expect((await persist.persistGetBoard(projectId))?.activeSessionId).toBe(copy.id);
      expect(ids.has(copy.id)).toBe(false);
      ids.add(copy.id);
    }
  });

  it('stores file assets as typed blobs', async () => {
    const fileAsset = new File(['hello'], 'tiny-image.png', { type: 'image/png' });

    await persist.persistPutAsset('file-asset', fileAsset, fileAsset.type);

    const stored = await persist.persistGetAsset('file-asset');
    expect(stored?.blob).toBeInstanceOf(Blob);
    expect(stored?.blob).not.toBeInstanceOf(File);
    expect(stored?.blob.type).toBe('image/png');
    await expect(stored?.blob.text()).resolves.toBe('hello');
  });

  it('retains fixed Q-Sort places in boards, recordings and replay after ZIP transfer', async () => {
    const workflow = createWorkflowForTemplate('qsort', 1200, 800, 12);
    const stageId = workflow.stages.find(stage => stage.kind === 'qsort')!.id;
    const widget = workflow.widgets.find(widget => widget.kind === 'qsort')!;
    const bucket = widget.buckets[3];
    bucket.capacity = 4;
    const cards = [0, 2].map(slotIndex => ({ ...textCard(`card-${slotIndex}`, slotIndex), widgetAssignments: {
      [stageId]: { widgetId: widget.id, zoneId: bucket.id, order: slotIndex, slotIndex },
    } }));
    const rec = recording(cards as CardData[], workflow);
    rec.activeStageIdAtStart = stageId;
    rec.segments = [{ type:'drag', id:'move', cardId:cards[0].id, t0:0, t1:100, path:[], from:{x:0,y:0}, drop:{x:0,y:300}, final:{x:0,y:300},
      widgetAssignmentChanges:[{cardId:cards[0].id, stageId, assignment:{widgetId:widget.id,zoneId:bucket.id,order:3,slotIndex:3}}] }];
    await persist.persistPutProject({version:1,id:'fixed-qsort',name:'Fixed Q-Sort',createdAt:1,updatedAt:1});
    await persist.persistPutBoard({...board('fixed-qsort',cards,workflow),activeStageId:stageId});
    await persist.persistPutSession({version:1,id:rec.createdAt,boardId:'fixed-qsort',updatedAt:1,recording:rec});
    const zip = await persist.persistExportProjectZip('fixed-qsort');
    const imported = await persist.persistImportProjectZip(zip);
    const importedBoard = await persist.persistGetBoard(imported.projectId);
    expect(importedBoard!.cards.map(card => card.widgetAssignments![stageId]!.slotIndex)).toEqual([0,2]);
    const restored = (await persist.persistListSessions(imported.projectId))[0].recording;
    expect(restored.createdAt).toBe(rec.createdAt);
    expect((await persist.persistListProjects()).find(p => p.id === imported.projectId)?.createdAt).toBe(1);
    expect(restored.cardsAtStart.map(card => card.widgetAssignments![stageId]!.slotIndex)).toEqual([0,2]);
    const index = buildReplayIndex(restored);
    const final = replayCardsAt(restored,index,index.durationMs + 1);
    expect(final.map(card => card.widgetAssignments![stageId]!.slotIndex)).toEqual([3,2]);
  });

  it.each([2, 3] as const)('roundtrips workflow, media, and layout version %d through ZIP', async (surfaceLayoutVersion) => {
    const workflow = createWorkflowForTemplate('closed', 1200, 800, 2);
    const stageId = workflow.stages[0]!.id;
    const source = workflow.widgets.find((widget) => widget.kind === 'source')!;
    const category = workflow.widgets.find((widget) => widget.kind === 'category')!;
    const cards = [
      {
        ...imageCard('image-1', 'asset-image'),
        widgetAssignments: {
          [stageId]: { widgetId: category.id, zoneId: WIDGET_ZONE_CONTENT, order: 0 },
        },
      },
      {
        ...textCard('text-1', 1),
        widgetAssignments: {
          [stageId]: { widgetId: source.id, zoneId: WIDGET_ZONE_CONTENT, order: 0 },
        },
      },
    ] satisfies PersistedCardV1[];

    await persist.persistPutAsset('asset-image', new Blob(['image'], { type: 'image/png' }), 'image/png');
    await persist.persistPutProject({
      version: 1,
      id: 'closed-project',
      name: 'Closed Project',
      createdAt: 1,
      updatedAt: 1,
    });
    await persist.persistPutBoard(board('closed-project', cards, workflow));
    await persist.persistPutSession({
      version: 1,
      id: '2026-02-02T00:00:00.000Z',
      boardId: 'closed-project',
      updatedAt: 1,
      recording: { ...recording(cards as CardData[], workflow), surfaceLayoutVersion },
    });

    const zipBlob = await persist.persistExportProjectZip('closed-project');

    const imported = await persist.persistImportProjectZip(zipBlob);
    const importedProject = (await persist.persistListProjects()).find(p => p.id === imported.projectId);
    const importedBoard = await persist.persistGetBoard(imported.projectId);
    const importedSessions = await persist.persistListSessions(imported.projectId);

    expect(importedProject?.name).toBe('Closed Project (copy)');
    expect(importedBoard?.version).toBe(2);
    expect(importedBoard).not.toHaveProperty('closedContainers');
    expect(importedBoard?.workflow).toEqual(workflow);
    expect(importedBoard?.cards.map((card) => card.widgetAssignments?.[stageId])).toEqual(
      cards.map((card) => card.widgetAssignments?.[stageId])
    );
    const importedImage = importedBoard?.cards.find((card) => card.id === 'image-1');
    expect(importedImage?.assetId).toBeTruthy();
    expect(importedImage?.assetId).not.toBe('asset-image');
    expect(importedImage).not.toHaveProperty('closedContainerId');
    expect(importedSessions).toHaveLength(1);
    expect(importedSessions[0]!.recording.version).toBe(5);
    expect(importedSessions[0]!.recording.surfaceLayoutVersion).toBe(surfaceLayoutVersion);
    expect(importedSessions[0]!.recording).not.toHaveProperty('closedContainersAtStart');
    expect(importedSessions[0]!.recording.workflowAtStart).toEqual(workflow);
    expect(importedSessions[0]!.recording.cardsAtStart[0]!.assetId).toBe(importedImage?.assetId);
  });

  it('exports video and poster assets with current extensions and MIME types', async () => {
    const video = videoCard('video-1', 'video-asset', 'poster-asset');
    await persist.persistPutAsset('video-asset', new Blob(['video'], { type: 'video/mp4' }), 'video/mp4');
    await persist.persistPutAsset('poster-asset', new Blob(['poster'], { type: 'image/jpeg' }), 'image/jpeg');
    await persist.persistPutProject({ version: 1, id: 'video-project', name: 'Video', createdAt: 1, updatedAt: 1 });
    await persist.persistPutBoard(board('video-project', [video]));

    const zipBlob = await persist.persistExportProjectZip('video-project');
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await zipBlob.arrayBuffer());
    const assets = JSON.parse((await zip.file('assets.json')?.async('string')) || '[]') as Array<{
      id: string;
      mime: string;
      file: string;
    }>;
    expect(assets.find((item) => item.id === 'video-asset')?.file).toBe('assets/video-asset.mp4');
    expect(assets.find((item) => item.id === 'poster-asset')?.file).toBe('assets/poster-asset.jpg');

    const imported = await persist.persistImportProjectZip(zipBlob);
    const importedBoard = await persist.persistGetBoard(imported.projectId);
    const importedVideo = importedBoard?.cards[0];
    const videoAsset = importedVideo?.assetId ? await persist.persistGetAsset(importedVideo.assetId) : undefined;
    const posterAsset = importedVideo?.posterAssetId ? await persist.persistGetAsset(importedVideo.posterAssetId) : undefined;
    expect(videoAsset?.blob.type).toBe('video/mp4');
    expect(posterAsset?.blob.type).toBe('image/jpeg');
  });

  it('rejects unsupported board and recording versions instead of migrating them', async () => {
    await expect(persist.persistPutBoard({ ...board('old-board'), version: 1 } as any)).rejects.toThrow(
      'Unsupported board version'
    );
    await expect(
      persist.persistPutSession({
        version: 1,
        id: 'old-session',
        boardId: 'old-board',
        updatedAt: 1,
        recording: { ...recording(), version: 4 } as any,
      })
    ).rejects.toThrow('Unsupported recording version');
  });

  it('rejects an old board inside a ZIP before creating a project', async () => {
    await persist.persistPutProject({ version: 1, id: 'zip-project', name: 'ZIP', createdAt: 1, updatedAt: 1 });
    await persist.persistPutBoard(board('zip-project', [textCard('text-1')]));
    const validZip = await persist.persistExportProjectZip('zip-project');
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await validZip.arrayBuffer());
    const boardJson = JSON.parse((await zip.file('board.json')!.async('string')) || '{}');
    boardJson.version = 1;
    zip.file('board.json', JSON.stringify(boardJson));
    const invalidZip = await zip.generateAsync({ type: 'blob' });
    const before = await persist.persistListProjects();

    await expect(persist.persistImportProjectZip(invalidZip)).rejects.toThrow('Unsupported board version');
    expect(await persist.persistListProjects()).toEqual(before);
  });

  it('rejects duplicate and dangling session references before changing persistence', async () => {
    const projectId = 'session-reference-project';
    const sessionId = '2026-02-02T00:00:00.000Z';
    const currentBoard = board(projectId, [textCard('text-1')]);
    currentBoard.activeSessionId = sessionId;
    await persist.persistPutProject({ version: 1, id: projectId, name: 'Session refs', createdAt: 1, updatedAt: 1 });
    await persist.persistPutBoard(currentBoard);
    await persist.persistPutSession({
      version: 1,
      id: sessionId,
      boardId: projectId,
      updatedAt: 1,
      recording: recording([], undefined, sessionId),
    });
    await persist.persistSetActiveProjectId(projectId);
    const validZip = await persist.persistExportProjectZip(projectId);
    const projectsBefore = await persist.persistListProjects();
    const activeBefore = await persist.persistGetActiveProjectId();

    const duplicateSessionZip = await mutateZip(validZip, async (zip) => {
      const sessions = JSON.parse(await zip.file('sessions.json')!.async('string'));
      sessions.push({ ...sessions[0] });
      zip.file('sessions.json', JSON.stringify(sessions));
    });
    await expect(persist.persistImportProjectZip(duplicateSessionZip)).rejects.toThrow(
      `Duplicate session ID in archive: ${sessionId}`
    );

    const danglingActiveSessionZip = await mutateZip(validZip, async (zip) => {
      const archiveBoard = JSON.parse(await zip.file('board.json')!.async('string'));
      archiveBoard.activeSessionId = 'missing-session';
      zip.file('board.json', JSON.stringify(archiveBoard));
    });
    await expect(persist.persistImportProjectZip(danglingActiveSessionZip)).rejects.toThrow(
      'Active session is missing from archive: missing-session'
    );

    expect(await persist.persistListProjects()).toEqual(projectsBefore);
    expect(await persist.persistGetActiveProjectId()).toBe(activeBefore);
  });

  it('rejects undeclared or missing board and recording assets before changing persistence', async () => {
    const projectId = 'asset-reference-project';
    const sessionId = '2026-03-03T00:00:00.000Z';
    for (const [id, mime] of [
      ['board-asset', 'image/png'],
      ['recording-asset', 'video/mp4'],
      ['recording-poster', 'image/jpeg'],
    ] as const) {
      await persist.persistPutAsset(id, new Blob([id], { type: mime }), mime);
    }
    await persist.persistPutProject({ version: 1, id: projectId, name: 'Asset refs', createdAt: 1, updatedAt: 1 });
    await persist.persistPutBoard(board(projectId, [imageCard('board-image', 'board-asset')]));
    await persist.persistPutSession({
      version: 1,
      id: sessionId,
      boardId: projectId,
      updatedAt: 1,
      recording: recording([videoCard('recorded-video', 'recording-asset', 'recording-poster') as CardData]),
    });
    await persist.persistSetActiveProjectId(projectId);
    const validZip = await persist.persistExportProjectZip(projectId);
    const projectsBefore = await persist.persistListProjects();
    const activeBefore = await persist.persistGetActiveProjectId();

    for (const assetId of ['board-asset', 'recording-asset', 'recording-poster']) {
      const undeclaredZip = await mutateZip(validZip, async (zip) => {
        const assets = JSON.parse(await zip.file('assets.json')!.async('string'));
        zip.file('assets.json', JSON.stringify(assets.filter((asset: { id: string }) => asset.id !== assetId)));
      });
      await expect(persist.persistImportProjectZip(undeclaredZip)).rejects.toThrow(
        `Asset is referenced but not declared in assets.json: ${assetId}`
      );
    }

    const missingFileZip = await mutateZip(validZip, async (zip) => {
      const assets = JSON.parse(await zip.file('assets.json')!.async('string')) as Array<{ id: string; file: string }>;
      const boardAsset = assets.find((asset) => asset.id === 'board-asset')!;
      zip.remove(boardAsset.file);
    });
    await expect(persist.persistImportProjectZip(missingFileZip)).rejects.toThrow(
      'Missing asset file: assets/board-asset.png'
    );

    expect(await persist.persistListProjects()).toEqual(projectsBefore);
    expect(await persist.persistGetActiveProjectId()).toBe(activeBefore);
  });

  it('refuses to export missing assets referenced by boards or recordings', async () => {
    await persist.persistPutProject({ version: 1, id: 'missing-board-asset', name: 'Board asset', createdAt: 1, updatedAt: 1 });
    await persist.persistPutBoard(board('missing-board-asset', [imageCard('image', 'not-stored-board-asset')]));
    await expect(persist.persistExportProjectZip('missing-board-asset')).rejects.toThrow(
      'Cannot export project: referenced asset is missing: not-stored-board-asset'
    );

    await persist.persistPutProject({
      version: 1,
      id: 'missing-recording-asset',
      name: 'Recording asset',
      createdAt: 1,
      updatedAt: 1,
    });
    await persist.persistPutBoard(board('missing-recording-asset', [textCard('text')]));
    await persist.persistPutSession({
      version: 1,
      id: 'missing-recording-session',
      boardId: 'missing-recording-asset',
      updatedAt: 1,
      recording: recording([imageCard('recorded-image', 'not-stored-recording-asset') as CardData]),
    });
    await expect(persist.persistExportProjectZip('missing-recording-asset')).rejects.toThrow(
      'Cannot export project: referenced asset is missing: not-stored-recording-asset'
    );
  });

  it('normalizes current metadata values without accepting old card kinds', async () => {
    const current = board('metadata', [
      {
        ...textCard('text-1'),
        sizeScale: Number.NaN,
        meta: { name: '', notes: '  note  ', tags: ['  tag  ', ''], frontText: '', color: 'invalid' as any },
      },
    ]);
    await persist.persistPutBoard(current);

    const stored = await persist.persistGetBoard('metadata');
    expect(stored?.cards[0]).toMatchObject({
      kind: 'text',
      sizeScale: 1,
      meta: { name: 'Card 1', notes: 'note', tags: ['tag'], frontText: 'Card 1', color: 'slate' },
    });
    await expect(
      persist.persistPutBoard({ ...current, cards: [{ ...current.cards[0], kind: 'dummy' }] } as any)
    ).rejects.toThrow('Unsupported card kind');
  });

  it('defaults legacy stacks on, zoom and full screen off, while preserving explicit settings', async () => {
    await persist.persistPutBoard(board('legacy-stacks'));
    await persist.persistPutBoard({
      ...board('disabled-stacks'),
      sortConfig: { type: 'open', stacksEnabled: false, zoomEnabled: true, startInFullscreen: true },
    });

    expect((await persist.persistGetBoard('legacy-stacks'))?.sortConfig.stacksEnabled).toBe(true);
    expect((await persist.persistGetBoard('legacy-stacks'))?.sortConfig.zoomEnabled).toBe(false);
    expect((await persist.persistGetBoard('legacy-stacks'))?.sortConfig.startInFullscreen).toBe(false);
    expect((await persist.persistGetBoard('disabled-stacks'))?.sortConfig.stacksEnabled).toBe(false);
    expect((await persist.persistGetBoard('disabled-stacks'))?.sortConfig.zoomEnabled).toBe(true);
    expect((await persist.persistGetBoard('disabled-stacks'))?.sortConfig.startInFullscreen).toBe(true);
  });

  it('seeds unassigned current Closed and Q-Sort cards into their source widgets', async () => {
    for (const templateId of ['closed', 'qsort'] as const) {
      const workflow = createWorkflowForTemplate(templateId, 1200, 800, 2);
      const currentBoard = board(`${templateId}-seed`, [textCard(`${templateId}-1`), textCard(`${templateId}-2`, 1)], workflow);
      if (templateId === 'qsort') {
        currentBoard.activeStageId = workflow.stages.find((stage) => stage.kind === 'qsort')!.id;
      }
      await persist.persistPutBoard(currentBoard);
      const stored = await persist.persistGetBoard(currentBoard.id);
      const source = workflow.widgets.find((widget) => widget.kind === 'source')!;
      expect(stored?.cards.map(c => c.id)).toEqual(currentBoard.cards.map(c => c.id));
      expect(stored?.cards.every((card) => card.widgetAssignments?.[source.stageId]?.widgetId === source.id)).toBe(true);
      expect(stored?.cards.every((card) => card.widgetAssignments?.[source.stageId]?.zoneId === WIDGET_ZONE_CONTENT)).toBe(true);
    }
  });

  it('round-trips group names and membership without changing the prepared board or older recordings', async () => {
    const prepared = [textCard('first'), textCard('second', 1)];
    const projectId = 'group-project';
    await persist.persistPutProject({ version: 1, id: projectId, name: 'Groups', createdAt: 1, updatedAt: 1 });
    await persist.persistPutBoard(board(projectId, prepared));
    const current = recording(prepared as CardData[]);
    const grouped = prepared.map((card, index) => ({ ...card, stackId: 'pair', stackOrder: index } as CardData));
    current.stackTrack = [
      stackFrame(prepared as CardData[], [], 0),
      stackFrame(grouped, [{ id: 'pair', name: 'Shared meaning', createdAt: 1 }], 500),
    ];
    await persist.persistPutSession({ version: 1, id: current.createdAt, boardId: projectId, updatedAt: 2, recording: current });
    const older = recording(prepared as CardData[], undefined, '2026-02-01T00:00:00.000Z');
    await persist.persistPutSession({ version: 1, id: older.createdAt, boardId: projectId, updatedAt: 1, recording: older });
    const zip = await persist.persistExportProjectZip(projectId);
    const imported = await persist.persistImportProjectZip(zip);
    const importedBoard = await persist.persistGetBoard(imported.projectId);
    expect(importedBoard?.cards.map(c => c.id)).toEqual(['first', 'second']);
    expect(importedBoard?.cards.every(card => !card.stackId)).toBe(true);
    const rows = await persist.persistListSessions(imported.projectId);
    const restored = rows.find(row => row.recording.stackTrack)?.recording;
    expect(restored?.stackTrack).toEqual(current.stackTrack);
    expect(replayCardsAt(restored!, buildReplayIndex(restored!), 500).map(card => card.stackId)).toEqual(['pair', 'pair']);
    expect(rows.find(row => !row.recording.stackTrack)?.recording.cardsAtStart).toHaveLength(2);
  });

  it('deletes individual sessions and assets', async () => {
    await persist.persistPutSession({
      version: 1,
      id: 'session-1',
      boardId: 'project-1',
      updatedAt: 1,
      recording: recording([], undefined, '2026-02-02T00:00:00.000Z'),
    });
    await persist.persistPutSession({
      version: 1,
      id: 'session-2',
      boardId: 'project-1',
      updatedAt: 2,
      recording: recording([], undefined, '2026-02-03T00:00:00.000Z'),
    });
    await persist.persistPutAsset('delete-me', new Blob(['x'], { type: 'image/png' }), 'image/png');

    await persist.persistDeleteSession('session-1');
    await persist.persistDeleteAsset('delete-me');

    expect((await persist.persistListSessions('project-1')).map((session) => session.id)).toEqual(['session-2']);
    expect(await persist.persistGetAsset('delete-me')).toBeUndefined();
  });

  it('garbage-collects only assets unreferenced by boards, sessions, and undo', async () => {
    for (const id of ['board-asset', 'session-asset', 'undo-asset', 'garbage']) {
      await persist.persistPutAsset(id, new Blob([id], { type: 'image/png' }), 'image/png');
    }
    await persist.persistPutProject({ version: 1, id: 'gc-project', name: 'GC', createdAt: 1, updatedAt: 1 });
    await persist.persistPutBoard(board('gc-project', [imageCard('board-image', 'board-asset')]));
    const sessionCard = imageCard('session-image', 'session-asset') as CardData;
    await persist.persistPutSession({
      version: 1,
      id: 'gc-session',
      boardId: 'gc-project',
      updatedAt: 1,
      recording: recording([sessionCard]),
    });
    await persist.persistPutSetupUndo('gc-project', [setupSnapshot([imageCard('undo-image', 'undo-asset')])]);

    expect(await persist.persistGarbageCollectUnreferencedAssets()).toEqual({ removed: 1 });
    expect(await persist.persistGetAsset('board-asset')).toBeTruthy();
    expect(await persist.persistGetAsset('session-asset')).toBeTruthy();
    expect(await persist.persistGetAsset('undo-asset')).toBeTruthy();
    expect(await persist.persistGetAsset('garbage')).toBeUndefined();
  });

  it('deletes a project, its undo and sessions, but keeps assets referenced elsewhere', async () => {
    for (const id of ['shared', 'only-a', 'only-b']) {
      await persist.persistPutAsset(id, new Blob([id], { type: 'image/png' }), 'image/png');
    }
    await persist.persistPutProject({ version: 1, id: 'a', name: 'A', createdAt: 1, updatedAt: 1 });
    await persist.persistPutProject({ version: 1, id: 'b', name: 'B', createdAt: 2, updatedAt: 2 });
    await persist.persistSetActiveProjectId('a');
    await persist.persistPutBoard(board('a', [imageCard('a-shared', 'shared'), imageCard('a-only', 'only-a', 1)]));
    await persist.persistPutBoard(board('b', [imageCard('b-shared', 'shared'), imageCard('b-only', 'only-b', 1)]));
    await persist.persistPutSetupUndo('a', [setupSnapshot([textCard('undo-a')])]);
    await persist.persistPutSession({
      version: 1,
      id: 'a-session',
      boardId: 'a',
      updatedAt: 1,
      recording: recording(),
    });

    const result = await persist.persistDeleteProject('a');

    expect(result.activeProjectId).toBe('b');
    expect(await persist.persistGetBoard('a')).toBeUndefined();
    expect(await persist.persistGetSetupUndo('a')).toBeUndefined();
    expect(await persist.persistListSessions('a')).toEqual([]);
    expect(await persist.persistGetAsset('shared')).toBeTruthy();
    expect(await persist.persistGetAsset('only-a')).toBeUndefined();
    expect(await persist.persistGetAsset('only-b')).toBeTruthy();
  });

  it('stores, restores, and clears current setup undo snapshots', async () => {
    const snapshot = setupSnapshot([textCard('undo-card')]);
    await persist.persistPutSetupUndo('undo-project', [snapshot]);

    const stored = await persist.persistGetSetupUndo('undo-project');
    expect(stored?.version).toBe(1);
    expect(stored?.past).toEqual([
      {
        ...snapshot,
        sortConfig: { type: 'open', stacksEnabled: true, zoomEnabled: false, startInFullscreen: false },
      },
    ]);

    await persist.persistClearSetupUndo('undo-project');
    expect(await persist.persistGetSetupUndo('undo-project')).toBeUndefined();
  });
});
