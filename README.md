# SortBoard

SortBoard is an experimental, local-first board for sorting text, images, and short videos.
It runs entirely in a desktop browser and does not require a backend or account.

**Live demo:** [dpfu.github.io/sortboard](https://dpfu.github.io/sortboard/)

## Status

SortBoard is pre-release research software. The current goal is a small, testable v0.1 rather than a general-purpose collaboration platform.

## Sort modes

| Mode | Purpose |
| --- | --- |
| Open sort | Place cards freely, with optional movable stacks and board zoom. |
| Closed sort | Sort cards from a source into named categories. |
| Q-Sort | Rank cards on a capacity-limited scale, with optional Pre-Sort and repeated tasks. |

All three modes use the same board and card model.

## Core workflow

1. On your first visit, choose **Start with a blank project** for your own material or **Start with a demo project**. Closed sort with 15 images is suggested for a short test. No project or placeholder cards are created until you choose.
2. In **Setup**, add cards, choose a sort mode, and configure categories or the distribution. Select a card or area to open its details.
3. Select **Start sorting**. Recording starts automatically. Double-click an image or video to inspect it. **Instructions** opens the task; **Controls** collects the available gestures.
4. Select **Finish sorting** when ready. Q-Sort uses **Finish round**; optional Pre-Sort advances with **Continue to Q-Sort**.
5. Review the result, play the recording, or scrub through the timeline. **Export project** starts a ZIP download with the project and its recordings. Check that the download finishes before leaving the device.

**Setup** and **Recordings** are available from the project header. **New sorting session** starts from the prepared Setup board. Completed sorts do not overwrite that preparation. The project-name menu contains project switching, creation, import, and export. **Demo projects** is always visible at the top of the left Setup sidebar.

During media import, review any skipped files before continuing. Start and Resume check that images decode and videos can load a first frame. Play through important clips before fieldwork to check the rest of each video. The **Full text** marker identifies a statement that does not fit its card. Double-click or press **Enter** while sorting to read it in full.

New Open cards use free space near the current view. In Setup, select multiple loose cards and choose **Arrange selected loose cards** to spread just those cards. Use **Ctrl/Command + Z** to undo and **Ctrl/Command + Shift + Z** to redo in the current project. A new edit clears redo.

New projects and demos start sorting in full screen by default. Open **Display** in Setup to turn off **Start in full screen** or change card proportions and size. Existing projects retain their saved preference. Full screen can also be toggled while sorting; **Esc** returns to the window. Finishing a sort leaves full screen. If full screen is unavailable, sorting continues in the window.

**Open-sort navigation:** drag empty space to pan, or hold **Space** and drag over cards. Middle-button dragging also pans. In Setup, **Shift + drag** selects several cards; **Enter** selects a focused card. **Center board** restores the view. Panning is always available; zoom is optional. Drop cards onto one another to form a stack and double-click its label to name it. Group names and membership are included in the recording.

During Open sorting, arrow keys move the focused card or its stack. Press **Shift + Enter** on a card, then again on a destination card to group them. **Esc** cancels grouping. **Shift + Arrow** removes a card from its stack.

Use **Pause** to save an Open or Closed sort and **Resume sorting** to continue. The back arrow opens **Discard this sort**. Confirming deletes the unfinished recording. Finishing an unchanged Open sort requires confirmation.

Before starting a Closed sort, SortBoard checks whether all cards can be assigned at once. A category without tag restrictions accepts any card. Otherwise at least one tag must match, ignoring case. If the check fails, review **Tags**, **Allowed tags** and **Max cards**. Arrow keys prefer eligible categories in the chosen direction.

In Closed sort and Pre-Sort, cards stay where you release them. Dropping inside an eligible category assigns the card; dropping on neutral board space keeps it unsorted. Other cards stay in place. Arrow keys choose an available position in the next area. The final Q-Sort stage uses fixed slots and image trays with stable positions. Drop onto an empty place to fill it; removing a card leaves that place empty. Dropping elsewhere in a column uses its first free place, and dropping onto an occupied place never displaces another card. Full columns reject a drop and return the card to its previous place. Smaller windows scroll vertically to keep images readable.

Replay opens at the final result. **Go to start**, **Play recording**, and **Show result** control playback. **View** contains recorded-camera versus free-view navigation and display sizing. The recorded viewport remains fixed and is fitted into the current window.

**View → Recorded events** jumps to preview opens and closes, rejected or unchanged drops, pauses and resumptions when present. These markers leave the score and action count unchanged. Replay interpolates sampled card positions. It cannot establish attention or intent. See the [recording format and limits](docs/architecture.md#event-timing-and-interpretation).


## Guided studies

Every Q-Sort uses the same task-based flow, including a single round. In Setup, choose **Q-Sort → Set up tasks and rounds**. Starting an unconfigured Q-Sort also opens this editor. Enter one or more tasks, name the scale ends and middle, and set the values and places. **Fit to cards** adjusts capacities to the current card count. New designs start with one round and no Pre-Sort. Pre-Sort is optional and can have two named groups; older templates retain their group labels when configured. A task round is a complete sort; Pre-Sort is a preparation step within each round. Exercise language and discussion questions are configurable; app controls remain English.

In **Introduction and discussion**, type one question per line. Blank lines are ignored when saving. Clear a question list to omit those prompts.

Odd scales have one middle label. Even scales have two end labels and no neutral position. A new four-position scale starts at −2, −1, +1, +2. You can edit values and labels independently. **Fit to cards** changes capacities while preserving your labels and values. The editor keeps a separate draft for each scale length until you save or cancel. Only the displayed scale is saved. Use distinct round titles and distinct scale labels. If older titles collide, the CSV adds round numbers to distinguish the columns.

**Edit Q-Sort design** reopens the editor. **Study overview** opens the introduction as facilitator. Importing a prepared study opens it directly. **Start sorting** here keeps facilitator controls available for self-directed exercises.

### Sharing a device

1. Export a backup. Before the first round, select **Hand over to participant**. After a completed study, **New participant** creates a separate project and starts the same handover. Set a return code of at least six characters and keep it with the facilitator. There is no code reset.
2. Participants can sort, pause, resume and continue with reshuffled cards. Reloading returns to participant mode. Workspace, previous projects, discussion prompts and exports stay hidden.
3. To hide the next question until the current discussion ends, enable **Require facilitator approval between rounds on a shared device** in the design. After a round, enter the code under **Review together** for its result and replay. After the last round, **Choose images** (or **Choose cards**) shows up to four cards beside the distributions. With approval enabled, choose **Release round** in the review to reveal the next task. Reloading before the participant starts requires a fresh release. Otherwise **Back to participant** returns to the exercise.
4. Use **End handover** and the code to restore facilitator controls, including **Discussion prompts** and **Export study**.

Handover requires HTTPS or localhost. It limits navigation in this browser. Anyone with access to the browser's underlying storage can still access local data. The code and verifier stay out of project exports.

Cards are locked as soon as the first round starts, including while it is paused. Use **Workspace** and **Create editable copy** to change the cards in a fresh project without recordings.

**Export study** includes the original media, task statements, recordings, image credits and a `results.csv` table. **New participant** creates a fresh project while preserving earlier results. Saving a changed design prepares fresh rounds and keeps previous recordings available in **Recordings**. Each new recording stores its task, scale and labels. Earlier Q-Sort recordings remain replayable. Open and Closed sort keep their existing workspace flow.

Large Q-Sorts scroll vertically. While dragging, hold a card near the upper or lower board edge to reach an offscreen place; the card follows the pointer as the board scrolls. Image trays and grid places stay fixed. Large sets therefore require more scrolling; double-click an image for a larger preview.

**[Seminar entry](https://dpfu.github.io/sortboard/?study=climate-images):** import the separately provided climate-image project ZIP once on the seminar computer, then select **Start sorting**. It contains twelve images and two German tasks. Instructions and reflection questions are German; app controls remain English. The final screen guides the group through comparison, replay and downloading its work. On later visits the link reopens the matching project. Results remain in that browser and are not submitted automatically. See the [seminar guide](docs/climate-seminar.md).

To rebuild the teaching project from its existing attributed collection, use `python3 scripts/prepare_climate_study.py --materials /path/to/image-materials`. The archive is generated under ignored `output/` for separate transfer. Image credits stay in the project and its exports; the teaching images and participant results are not bundled in the public site. Prepared studies can also be opened through normal project import.

## Image demos

The optional demo library contains 30 DiffusionDB / Imagegen pairs. Choose the suggested Open (60 images), Closed (15), or Q-Sort (24) selection, select your own images, or start with an empty template. Q-Sort capacities follow the selected image count. Each demo creates a separate browser-local project with task instructions and source details in card Notes.

The welcome screen links to the library; **Demo projects** reopens it from Setup. Choosing a blank project does not load the library. Only the selected images are copied into a project. Its 60 resized WebP copies total about 5.6 MiB. Original prompts and provenance are retained; images are resized without cropping. See [demo sources](public/demo/README.md) and the [colleague test guide](docs/colleague-test.md).

## Local data and exports

Projects, media, and recordings are stored in the browser with IndexedDB. SortBoard does not upload them. A ZIP is a snapshot. Later local edits require another export. The Setup footer shows when the latest download started if it belongs to the current project. This time resets on reload. Open the workspace in one tab at a time. If you see a notice in a second tab, close the first tab and choose **Try again**.

Importing a project creates separate local identifiers and preserves recording times. For older studies with multiple attempts at the same task, the comparison, round replay and CSV use the most recently completed attempt. Earlier recordings remain available in **Recordings**. If the study cards differ across rounds or from the board, inspect the recordings individually. SortBoard blocks the combined result and export in that case.

If saving fails, keep the tab open, check available browser storage and use **Retry save**. Retry a failed finish or pause separately. **Try again** reloads a workspace that could not open. With session storage available, the same tab can recover pending checkpoints on reload. Choose **Resume sorting** for a compatible interrupted Open or Closed sort, or **Resume round** for a guided study. Closing the tab can lose unsaved changes.

Clearing browser site data removes local projects. Export important work regularly with **Export project**.

A project export is a ZIP archive containing:

- `manifest.json`
- `project.json`
- `board.json`
- `sessions.json`
- `assets.json`
- the referenced media files in `assets/`

The archive is intended for backup and transfer between SortBoard installations using the current export format. Pre-release updates may reset local browser data or reject exports created by older versions. The JSON is inspectable, but the export is not a stable analysis API.

## Prior art

Card sorting, visual sorting and online Q studies have a substantial software history. These projects provide useful points of comparison for SortBoard's local-first board and replayable sorting process.

| Project and reference | Access / deployment | Sorting features |
| --- | --- | --- |
| **[MeSort](https://mesoftware.org/index.php/mesort/)** — [2020 manual](https://mesoftware.org/wp-content/uploads/2020/03/Working-Paper-Manual-MeSort-v1.0.pdf) | Web; open source ([AGPL-3.0](https://github.com/zemki/mesort)). Developed at the University of Bremen. | Circle, Q- and concentric-circle/network sorts; image/text tokens, multiple passes, accompanying questions and PDF/XLSX exports. |
| **[VQMethod](https://vqmethod.com/Home)** — [2019 paper](https://journals.sagepub.com/doi/10.1177/2059799119832194) | Hosted; advertised as free for researchers. | Image, video and sound Q-sort cards; configurable grids, real-time reports, data export and hosted media storage. |
| **[QMethod Software](https://qmethodsoftware.com/)** — [2019 citation](https://qmethodsoftware.com/how-to-cite-qmethod-software/) | Hosted commercial service with a limited free tier. | Study creation, participant management, dashboards, exports and guided Q-method analysis. |
| **[Q-sortware](https://www.qsortware.net/)** — [2010 launch](https://www.qsortware.net/about.html) | Hosted; free to use. | Online Q-sorting with study links, accompanying questions and CSV data export. |
| **[Q-sorTouch](https://qsortouch.com/new/)** — [2017 launch](https://www.qsortware.net/about.html) | Hosted commercial service; touch-oriented. | Image/sound stimuli, randomization, additional response formats and multilingual interfaces. |
| **[HtmlQ](https://github.com/aproxima/htmlq)** — [2015 release](https://github.com/aproxima/htmlq/releases/tag/1.0.4) | Open source (MIT); self-hosted web application. | HTML5 Q-sorting, XML configuration and compatibility with FlashQ settings and its optional PHP backend. |
| **[EQ Web Sort](https://github.com/shawnbanasick/eq-web-sort)** — 2024 citation for v6.0.0 | Open source (GPL-3.0); configurable web hosting or offline notebook use. | Statement/image Q-sorts, customizable grids and storage back ends; no built-in cookies, tokens or analytics. |
| **[xSort](https://xsortapp.com/)** | Freeware; native macOS application. | Table-like card sorting with open, semi-open and closed exercises, subgroups, and real-time cluster/distance analysis. |

## Run locally

Requirements:

- Node.js 20 (20.19+), 22 (22.12+) or 24 and newer
- npm 10 or newer
- a modern desktop browser

Install the locked dependencies and start the development server:

```bash
npm ci
npm run dev
```

Create a production build:

```bash
npm run build
```

## Test

Run the unit and component tests:

```bash
npm test
```

Install the Playwright browsers once, then run the Chromium smoke tests:

```bash
npm run test:e2e:install
npm run test:e2e:smoke
```

Run the full browser suite with:

```bash
npm run test:e2e:full
```

The Pages workflow requires the full browser suite after the unit tests and build. Browser-specific exclusions are declared in the Playwright tests.

## Current limits

- single-user and local-only
- desktop-browser interface
- no backend sync, accounts, or live collaboration
- no URL or social-platform import
- no Q-method statistics or analysis report
- video support depends on browser and operating-system codecs
- persistence and export schemas may change before v0.1, without migration support

See [docs/architecture.md](docs/architecture.md) for the implementation overview.

## License

SortBoard is available under the [MIT License](LICENSE).

Interface icons use [Lucide](https://lucide.dev/). See [third-party notices](public/THIRD-PARTY-NOTICES.txt).
