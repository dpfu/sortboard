# Architecture

SortBoard is a client-only React application. It has no router, server, account system, or external data service.

## Product model

The app has three runtime modes:

- `setup`: create projects, cards, stacks, and workflow structure
- `sort`: move cards while recording the session
- `end`: browse recordings, inspect the final result, or replay a session

Workflow templates add structure to the shared board:

| Template | Stages | Board structure |
| --- | --- | --- |
| Open | none | Free placement and stacks |
| Closed | `closed-sort` | Source plus category areas |
| Q-Sort | optional `presort`, then `qsort` per task | Optional pre-sort groups and capacity-limited fixed slots |

## Main modules

- `src/App.tsx`: application state, project lifecycle, media ingest, sorting, and replay
- `src/projectBootstrap.ts` loads the active project and local handover once per concurrent startup.
- `src/boardSnapshot.ts` converts between live board data and saved snapshots. `src/cardEditJournal.ts` protects pending card edits during reload.
- `src/sortSetup.ts` checks workflow readiness. For Closed sort it matches cards to eligible categories with capacity limits, allowing reassignment of earlier matches. Keyboard targeting and pointer validation share the same tag rule.
- `src/study/layout.ts` measures wrapped task and label text for the study grid.
- `src/useReplayScene.ts` derives the camera, visible cards, grid and timing markers from the selected recording.
- `src/Board.tsx`: shared board renderer and scroll-based camera geometry
- `src/useBoardPan.ts`: pointer capture, temporary Space hand mode, and gesture cleanup
- `src/types.ts`: cards, workflows, widgets, and recording data
- `src/workflow.ts`: workflow creation and editing helpers
- `src/stageSurface.ts`: visible stage geometry, card layout, and drop targets
- `src/widgetSort.ts`: assignment rules, capacities, and Q-Sort transitions
- `src/persist.ts`: IndexedDB storage and ZIP import/export
- `src/media.ts`: image dimensions, video metadata, and poster generation
- `src/DemoProjectDialog.tsx` and `src/demoProjects.ts`: optional demo selection and import through the standard ZIP path
- `src/replayIndex.ts`: replay tracks and timeline markers
- `src/stackRecording.ts`: group name/membership keyframes and replay group geometry
- `src/ProjectMenu.tsx` and `src/ControlsDialog.tsx`: grouped project controls and contextual gesture reference
- `src/WelcomeDialog.tsx`: first-visit choices and local-data introduction

## Interface styles

`src/styles.css` defines the shared color, border, radius, and shadow tokens in `:root`. UI typography uses `system-ui, sans-serif`; numeric readouts use tabular figures. Neutral surfaces and one green accent cover navigation, selection, focus, and valid drop targets. Warning and destructive states use separate semantic colors; stimulus content retains its own colors.

Lucide React supplies the interface icons through named imports. Decorative icons stay hidden from assistive technology; icon-only controls have accessible names and tooltips. The package notices are distributed in `public/THIRD-PARTY-NOTICES.txt`.

The header separates project selection, Setup/Recordings navigation, and contextual actions. The Setup sidebar holds card and workflow preparation. Sorting has a compact toolbar; recording playback and view controls sit together above the replay board.

## Persistence

IndexedDB stores projects, boards, media assets, sessions, metadata, and setup undo history. Runtime media URLs are created from stored blobs and are not persisted.

With no saved projects, the welcome dialog offers a blank project, the demo library, or ZIP import. Startup and deletion of the last project never generate placeholder cards. Existing projects, including older starter boards, are preserved. Workflow tests seed explicit fixtures independently of onboarding.

Project ZIP exports contain the board state, sessions, asset metadata, media blobs, and optional project instructions. Import assigns new local IDs so an archive can be restored without overwriting an existing project.

SortBoard is pre-release software and does not migrate older persistence formats. A local schema change may reset browser data, and ZIP import accepts only the current archive format. Invalid or unsupported archives are rejected before a project is created.


All new Q-Sorts store a `study` definition in project metadata and a frozen `studyRound` statement/completion marker in each recording. `StudySetupDialog` edits tasks, scale values/capacities, anchors, optional Pre-Sort groups, language and discussion questions from regular Setup. `src/study/` owns validation, card reshuffling, score comparison, discussion screens and the handover dialog. App connects these screens to the existing board, recorder and replay; there is no separate sorting engine or database. Studies have one or more rounds sharing their cards and scale. Pre-Sort is optional within each round. `StudyComparison` shows a large selected card with a miniature distribution and replay action for each task. Distributions use recorded assignments, order and scale. Up to four discussion cards and the active card are retained in session storage per study run; these view preferences do not modify recordings or exports.

The first round locks the material for the current design. Card order and board layout can vary. Card identity, kind, media, name, displayed text and color must agree. An editable copy starts without recordings. The same selection function supplies round replay, comparison and CSV. For duplicate attempts it prefers the last completion, then the latest start and finally the local session key. Unfinished attempts never supersede completed ones.

Saving an edited design atomically stores the project and prepared board with fresh round IDs. Previous recordings remain available but are not mixed into the new rounds. Each new round recording carries a complete design snapshot, used by replay labels and score interpretation. Round setup and its initial recording are saved atomically before sorting starts. Finishing only advances after the completed recording is saved. New participants receive a separate project that reuses the stored media assets.

Study definitions and round metadata survive normal ZIP export/import. Guided exports also contain a derived score CSV and image credits. The discussion view has no free-text inputs; each completed round can be opened in the shared replay player before continuing to the next task. Older Q-Sort projects enter the same design editor before a new sort; their existing recordings remain readable. The metadata does not change the IndexedDB schema. `taskLanguage: 'de'` selects German exercise text while app controls remain English. Teaching archives are generated under ignored `output/` and transferred separately. `?study=climate-images` asks for project import on first use and reopens the matching local project on later visits. No local server or study backend is needed on GitHub Pages; neither teaching images nor participant results are uploaded there.

Handover lives in the local IndexedDB `meta` store. It binds the participant interface to one project across reloads and study links. New participant creation writes the project, board, active project and handover in one transaction. The local return code verifier is excluded from project archives. Review lasts until the facilitator returns to participant mode, ends handover or reloads. The guard controls navigation only. Data remains accessible in browser storage.

## Recording and replay

The app acquires a workspace lock before mounting. Web Locks serialize tabs. Where unavailable, a dedicated empty IndexedDB database uses exclusive upgrades to elect one writer. Session writes check identity, progress and completion in a read-write transaction. Starting an existing study round twice is rejected in the storage transaction. Each new recording has a local key independent of its original time. ZIP import remaps keys and media references together and preserves recording times.

Setup is the canonical persisted board. Starting a sort captures its prepared state and creates a recording automatically. Live sorting is saved in the recording; returning to Setup or starting another session restores the preparation. Finishing awaits the recording save and opens its final result. Save errors leave sorting available for retry. Recordings can also be opened directly from Setup after a reload.

Before saving a recording checkpoint, `recordingJournal.ts` tries to keep a sanitized copy in session storage. Camera-only changes use a separate incremental journal. On reload, recovery checks the recording key and progress against the saved rows. A failed recovery keeps the pending copy for retry. A missing initial Open or Closed recording can be recreated. Guided rounds must already exist. **Resume sorting** requires a new-format unfinished recording with matching material, workflow, card layout and size.

A recording stores the initial board and workflow. Timestamped segments describe the following changes.

- card drags and sampled paths
- group movement
- widget-assignment changes
- workflow-stage transitions

Recordings include timestamped `stackTrack` snapshots for card layering and, in Open sort, group names, membership, and order. Recordings without that track retain their existing playback behavior.

### Event timing and interpretation

In `sessions.json`, each row contains a `recording`. Times on the replay axis use milliseconds from the start. On resume the clock restarts just after the previous replay endpoint, excluding time away. A completed recording adds `elapsedMs` so playback can include time after the last move. Settling animations may extend the displayed duration.

| Field or event | Meaning |
| --- | --- |
| `segments` | Committed actions. A drag records a card, input method when available, start and release times (`t0`, `t1`), release position, settled position and sampled path. |
| `path` | Samples are `[timeMs, x, y]` in board coordinates. Pointer sampling targets a minimum interval of 33 ms and retains both ends of a hold. Across gaps longer than 80 ms, playback holds the previous position until the final 33 ms. Intermediate movement is estimated. |
| `cameraTrack` and `stackTrack` | Changes in view and stacking, independent of the action count. |
| `events[].type` | Additional markers at `tMs`, selectable in **View → Recorded events**. They never assign cards or change scores. |
| `preview-open`, `preview-close` | The media preview for `cardId` opened or closed during sorting. Playback does not reopen it. |
| `drop-rejected`, `drop-unchanged` | A rejected attempt or a release leaving placement unchanged. The event stores card ID, input method and attempted path. The board keeps its committed position. |
| `pause`, `resume` | A saved pause or resumption of an interrupted sort, with an ISO wall-clock timestamp in `at`. A reload alone does not establish a pause time. |

A recording is a sampled interaction history. It cannot measure gaze, reasons for a pause, exact pointer travel or how much of a video was watched. No audio or screen capture is recorded. Older recordings without event data or hold samples retain the limits of their original traces.

### Playback geometry

New study rounds save the measured heading and column header heights in `recording.studyTextLayout`. Setup measures the first prompt at the preview width. Each round measures its own prompt at the initial sorting width. The same geometry drives card layout, hit testing, resume and playback after a ZIP transfer. New recordings set `studyTextLayout.compactTray` to fit the first scoring row on shorter screens where possible. Recordings without the flag keep 104 px study tray cells. Recordings without measured text retain the original 72 px prompt and 64 px column headers. Text can scroll within these bounds if needed.

Replay uses the same board renderer as live sorting and never writes replay poses back to the prepared board.

Closed sort and Pre-Sort prepare a spaced grid once, then preserve individual drop positions without reflowing other cards. Their surface geometry and card display sizes stay fixed at the recording's initial viewport. A drop on neutral space retains the source assignment. Q-Sort assignments store an optional physical `slotIndex`: removing a card leaves a hole, and dropping into an empty slot fills that place without shifting other cards. Earlier assignments retain their compact layout; resuming and moving a card pins the existing visible places. Slot changes survive recordings and ZIP transfer. Standard recordings carry `surfaceLayoutVersion: 3`, adding Q-Sort tray grids with stable positions and columns whose height follows their capacity. Configured studies use version 4, with larger previews, the task above the grid and scale anchors. Earlier versions retain their original geometry. Rejected or unchanged drags explicitly restore the card motion values, even when the saved coordinates have not changed.

Open-sort panning changes the camera, never card coordinates. The camera frame includes a gutter around the board so navigation works at every zoom level. Camera keyframes record zoom and pan separately from card actions; replay can follow that track or use a free camera.

Camera-only updates request a recording checkpoint after a gesture or a 150 ms pause, and once per second during continuous movement. A small synchronous session-storage journal retains the uncommitted camera tail for same-tab reload recovery; it is cleared only after the corresponding IndexedDB write succeeds. If journal storage is unavailable, recording writes remain eager. Completed card actions and stage changes still save immediately. Finishing, exporting, and page lifecycle events flush the latest recording; discarding a session cancels its pending checkpoint and removes its journal.

In Closed sort, Pre-Sort and the live Q-Sort grid, dragging near a board edge scrolls that container. Pointer movement and scroll displacement are combined for the card position, drop hit-testing and trace samples. A bottom gutter lets the last slot move clear of the scroll activation band. Drag end, cancellation and unmount stop the animation loop. Replay does not run drag scrolling.
