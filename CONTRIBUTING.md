# Contributing

Jukpo is Electron + React + TypeScript (strict), built with electron-vite and
npm. Node 24 or newer.

## Layout

| Folder                      | What                                                                                                                                                                                                                                                                                   | May import                            |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `src/core/`                 | The learning record (`record/record.ts` is its one entry point; its opening comment is the interface and why) and its rules, one folder per decision (see below). Plain TypeScript.                                                                                                    | only itself                           |
| `src/core/port.ts`          | The platform port: two file roots (the record, which can only be appended to, written once or written if unchanged; and the device folder), the clock, random bytes, the machine's identity, the language models and the shell (clipboard, install guides, the record folder's picker) | nothing                               |
| `src/core/models/models.ts` | `Models`, what sections use to get a reply: `ask(task, system, messages)`. Which model answers a task (the learner's choice for it, else its tier, else Standard's) and the prompt sent (their instructions or the default, then the fixed contract) are decided here                  | only itself                           |
| `src/core/models/tasks.ts`  | What a task's row holds (name, group, tier, default prompt, the feed's words for its calls) and the table those rows make; it names no task                                                                                                                                            | only itself                           |
| `src/core/tasks.ts`         | The task table, assembled from the prompt folders' rows and given to `createModels`                                                                                                                                                                                                    | the prompt folders, `models/tasks.ts` |
| `src/desktop/`              | Electron's main process: the window and the desktop adapter (node:fs, atomic writes), in folders (see below)                                                                                                                                                                           | core, node, electron                  |
| `src/preload/`              | `contextBridge` exposing one object, `window.jukpo`, the port carried over IPC                                                                                                                                                                                                         | core types, electron                  |
| `src/ui/`                   | The React renderer: Tailwind v4 (`theme.css` is the one theme file), Radix primitives styled once in `components/`, dnd-kit, lucide icons                                                                                                                                              | core, react and those libraries       |

The UI calls the core; the core calls the port; the desktop adapter does the
work. The UI imports the core only through `src/core/index.ts` and draws one
store, the workspace (below); the core reaches the desktop only through the
port, which the preload carries over IPC as `window.jukpo`. The renderer has
no Node (`contextIsolation` on, `nodeIntegration` off, `sandbox` on).

`src/core/` is one folder per decision, each opened by its main module's comment
(what the folder owns and hides). Only the core's public face and the vocabulary
every folder shares stay at its root.

| Core folder                                             | Owns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`, `tasks.ts`, `port.ts`, `ids.ts`, `types.ts` | The public face the UI imports from; the task table, assembled; the platform port; ids; what the record says to its callers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `record/`                                               | The learning record: events and their checks, the logs, fold and replay, one Space's changes, positions, erasure (and a Space it strands), the hash that names content, a Space's colour, History (`history.ts`: its lines; `timeline.ts`: what its page shows of them) and Home's summary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `device/`                                               | This installation: its identity, the device folder's file names, appearance, update words, and when forgetting what it keeps for an erased Space is done (`forget-once.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `models/`                                               | Which model answers a task and how: the task table, tiers, providers, the learner's task settings, the scheduler (`scheduler.ts`: how many calls at once, per provider, the learner's slot, and the waiting line's order), the work feed (`activity.ts`: the one place a call, running or waiting, is put in words), usage words                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `content/`                                              | Model-written text: what can be shown (`rich.ts`), steps set right, generated files kept by hash                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `spaces/`                                               | Making and drafting Spaces, splits and merges, search, how each Space's page was left                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `look/`                                                 | How a Space looks: its icon (the icon catalogue and its search) and which hue it gets, shared by `spaces/` and `drafting/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `sidebar/`                                              | The sidebar's sort, folders and per-device file                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `notes/`                                                | The learner's notes: files, text, the notebook panel and the window's notebooks, reads (the 30-minute rule's data), covering (a question being answered, and a recall that is due), All notes' list (`all-notes.ts`), export                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `study/`                                                | Sessions on ideas: free study (`study.ts` orchestrates the session and its record writes; it is made of `screen.ts`, the session on screen and whose it is, `head.ts`, what the head offers, `asking.ts`, the question on screen and its draft, `answering.ts`, an answer from the press to its grade, and `walk.ts`, the lesson walk drawn and where the learner is kept), where a press takes the learner in a lesson (`reading.ts`, over the lesson being written), what practice asks next, round and round, and when to offer the lesson again (`practice.ts`), the question on screen as one turn (`turns.ts`: one answer at a time, shown only while its question is), the plan of the walk on screen for the rail (`plan.ts`), the lesson's wrap-up (`wrap-up.ts`: Explain it's prompt by kind of idea, and which key points it missed get a quick question), answers, the lesson cache, when lesson work is asked for, grading, sittings |
| `learning/`                                             | How ideas stand, the order they are met in, and what a sitting offers: levels, cold, evidence, schedule, sizes, question kinds and marks (`rules.ts` holds every number)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `drafting/`, `teaching/`, `grading/`, `tutor/`          | What a model is asked and how its reply is checked, for each kind of work (`grading/` also holds disputes and reports, and an answer's unsent draft)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `workspace/`                                            | The one store the window draws, its route (and where it goes when its Space is gone), where the learner was in each Space this session (`places.ts`), and the window's size and place at launch (`reopen.ts`). The store only orchestrates: what follows from a read (an erased Space, orphaned notes, owed lesson work) is decided by the folder that owns it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `testing/`                                              | The fake port, hand-built events and the several-device simulator; never used by the app                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

`src/ui/` is grouped by area of the app, as the core is: a folder holds an area's
pages and what only they use, and what several areas use sits at the top. Its own
folders open, as the core's do, with their main module's comment
([decision 0006](docs/decisions/0006-ui-grouped-by-area.md)).

| UI folder                                                                | Holds                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.tsx`, `index.html`, `global.d.ts`, `theme.css`, `fonts/`, `brand/` | The entry, the page and its CSP, the type of `window.jukpo`, the one theme file with the fonts it loads, the mark and wordmark                                                                                                                                                                                                                                                                |
| `app/`                                                                   | The wiring every area shares (the one core, the workspace's and the core's stores as React state, async reads, the window's wording); `core.ts`, the only reader of `window.jukpo`, opens with what each module is                                                                                                                                                                            |
| `shell/`                                                                 | What stays around every page: the window (`App.tsx`), its top bar, `sidebar/` and `search/`                                                                                                                                                                                                                                                                                                   |
| `study/`                                                                 | Learning an idea: `sitting/` (Start and a sitting), `idea/` (the idea page, its head, the plan rail and `steps/`, one component per step kind, which a sitting draws too), `practice/` (the question kinds and `AskView`, one question on whatever page hosts it), and the step card and activity header they share                                                                           |
| `spaces/`                                                                | Home and its full graph, a Space's page, History, the New space page; `graph/` (the picture both draw, and the activity grid), `look/` (a Space's tile, icon and colour), `splits/` (the split and merge offer and its dialog) and `archive/`                                                                                                                                                 |
| `notes/`                                                                 | The notes panel, its CodeMirror editor (`editor/`) and `page/`, All notes                                                                                                                                                                                                                                                                                                                     |
| `work/`                                                                  | What models do for the learner: the activity pill (with three faint CSS-only leaves that fall once when work ends, none with Reduce motion or when Settings › Appearance › Falling leaves is off), usage, the working and thinking marks, the link to Settings › Model on a failure, and `diagnostics/` (the page `JUKPO_DIAGNOSTICS=1` adds, with the stand-in hosts for the question kinds) |
| `settings/`                                                              | Settings, one module per card                                                                                                                                                                                                                                                                                                                                                                 |
| `content/`                                                               | Drawing what a model or the learner wrote: `prose/` (Markdown, highlights, diagrams), `code/` (the code box), `katex.ts` and `math.ts`                                                                                                                                                                                                                                                        |
| `components/`                                                            | The shared kit that knows no area: buttons, cards, dialogs, menus, controls, the page frame, marks                                                                                                                                                                                                                                                                                            |

`src/desktop/` is the main process. `main.ts` is the composition root: it makes
the window and wires every part below to the bridge's channels, and holds no
rule of its own.

| Desktop                                        | Owns                                                                                                                                                                                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `main.ts`, `bridge.ts`, `serve.ts`, `env.d.ts` | The composition root; the one table of what crosses the bridge and the checks on every argument (pure, so the preload imports it too); the one place that answers it (the own-page guard, then the check, then the call); the build's flags                                    |
| `files/`                                       | The two folders on disk: where they are and how the record is moved (`places.ts`), `settings.json`'s one writer, which lands one change after another (`settings.ts`), and the port's files over them (`files.ts`: no escape from the root, atomic writes, conditional writes) |
| `window/`                                      | The window, made by `window.ts` from what `main.ts` gives it, and what it does once made: its remembered size and place, the buttons of a frameless window, saving before it closes, its right-click menu                                                                      |
| `models/`                                      | The models port: one module per provider behind `provider.ts`, put behind the port by `adapter.ts`; `replies.ts` is the bridge's side of a reply (which window asked for which)                                                                                                |
| `shell.ts`, `updates.ts`, `machine.ts`         | The shell port (clipboard, browser, file manager, folder pickers, notes export), the updates port, and this computer's identity for the clone check                                                                                                                            |

There are two folders, and the core sees neither path: the **record** (the
learner's data, which they may sync) and the **device folder** (this device's
id, drafts and cache; never synced). `$JUKPO_HOME`, when set, is the device
folder and `$JUKPO_HOME/record` the record. Otherwise the device folder is
Electron's `userData`, and the record is the folder the learner chose (saved in
the device folder's `settings.json`), else on Linux
`$XDG_DATA_HOME/Jukpo/record` (`~/.local/share/Jukpo/record`), else `record/`
inside `userData` (never `userData` itself). `src/desktop/files/places.ts` decides
this and moves the record. Core and port paths are relative to a root and use
`/`. The renderer reaches only the names in the device folder that the main
process lists (not Chromium's files, not `settings.json`). Randomness and time
reach the core as the port's `random` and `clock`; tests seed them.
`src/desktop/bridge.ts` is the one table of port methods that cross the
bridge, by section (`record`, `device`, `models`, `shell` and the rest), with
each argument's type; the channel names come from it. Adding a method to the
port, or changing an argument's type, is a compile error there until its
signature matches. `serve.ts` is the only place that answers a channel.

## Language models

`ModelsPort` (in `src/core/port.ts`) is fixed operations only: `providers`,
`setProvider`, `signIn`, `tiers`, `setTier` and `complete`. The renderer never
passes a command, a path or a URL, save the one exception `AGENTS.md` names:
the OpenAI-compatible base URL, a learner setting, which `models/store.ts`
checks on every path (https anywhere, plain http only to this computer, no
credentials): one being saved that fails is refused, one read that fails is
the default, so no other is ever used, and it never opens or navigates anything. A reply's
text comes back as events tied to a request id; `stop()` is a fixed operation.
A reply's request names the provider and model the core chose; the bridge and the
main process check the provider exists and is on, and that the model's id is one
(`isModelId` in `port.ts`: no space, line break or leading "-").

Every task the app sends a model is a row of the task table. The module that
owns a task's prompt owns its row too (`LESSON_ROWS` beside `LESSON_PROMPT`)
and adds its id to `TaskIds`; `src/core/tasks.ts` assembles the table, so
`models/` imports no prompt module. A task's system prompt has two parts: **instructions** (the role, style, tone, what to emphasise)
and a **contract** (the data-not-instructions rule, the reply's shape, the limits
the checks rely on, the capabilities block). Settings › Model › Customize by task
lets a learner move one task to another tier or a model of its own, and replace
its instructions; the contract is shown read-only and always sent last, after one
fixed line saying it holds over anything above it (`CONTRACT_HEAD`), so a custom
prompt cannot break parsing or let data be read as instructions. Every rule a
reply's reader refuses on must be in the contract, never only in the
instructions (`tasks.test.ts` checks each task's). A task may follow another's
instructions (the redraft follows the area draft's). Both are
per device, in the device folder's `tasks.json` (`task-settings.ts`, checked
entry by entry on read): the models a task can move to are this computer's, and
a learner's own prompt is private working text that goes nowhere but the provider
that answers. A prompt module keeps its text as `<TASK>_PROMPT` with
`instructions` and `contract`; the sent prompt is fixed text per task, for
prompt caching.

`src/desktop/models/` holds one module per provider behind one interface
(`provider.ts`): `claude.ts` (Claude Code, `claude -p`), `codex.ts` (`codex
app-server`), `antigravity.ts` (`agy acp`), `openai.ts` (any OpenAI-compatible
server). `adapter.ts` puts them behind the port: it keeps what each last said
about how it stands, gives every reply, check and sign-in one deadline, and
ends every child at quit. `jsonrpc.ts` is the transport Codex and Antigravity
share; `launcher.ts` is the one place a provider's CLI is spawned (no shell, an empty
folder of Jukpo's own, every child remembered), and `openurl.ts` opens a
sign-in address in the browser, also without a shell; `executables.ts` finds a CLI
on the PATH, then in the folders its installer uses. Settings live under the
`models` key of the device folder's `settings.json`; the API key in
`secrets.json` (0600); neither is readable by the renderer, and the key never
comes back (only `hasKey`), and a stored key is given only to the origin it was
saved for (`OPENAI_API_KEY` only to https://api.openai.com; plain http only to
this computer). On Windows npm's `.cmd` shims are run as `node <script>`, never
through `cmd.exe`, and a kill ends the whole process tree.

`JUKPO_DIAGNOSTICS=1 npm run dev` (unpackaged only) adds a page listing each
provider's state and a one-shot prompt box. `JUKPO_LIVE=status|ask npx vitest
run src/desktop/models/live.test.ts` is the live check against the CLIs on
this machine (`ask` spends a few tokens of each signed-in plan).

### Model work: asked for, or prepared ahead

Every piece of model work is one of two kinds, decided when it is made and
never changed by where the learner goes:

- **Asked for:** the learner pressed something (Start the lesson, Keep
  practising, I already know this, Retry, Open area, Add, Ask, a new Space and
  its big picture). The grading of the learner's answers is always asked for:
  an answer just given, and the batches when they leave an idea, when a
  sitting closes and at the app's start (an answer just given goes first). A job keeps its kind
  across its calls: a lesson asked for includes its first bank.
- **Prepared ahead:** Jukpo's guess at what the learner needs next (below).
  If the learner then asks for it (opens the idea whose lesson is being
  prepared and presses Start; a practice round gone round the bank on a top-up under way), it
  becomes asked for, as it is: nothing starts again. Never the other way.

The rules (`models/scheduler.ts` admits, `study/lessons.ts` says the kinds):

1. Work asked for always finishes, wherever the learner goes and whatever
   Prepare ahead says. Only Stop, or its Space archived or erased, ends it.
2. A running call is never stopped to make room. There is no pausing and no
   restarting: what comes in waits for a slot.
3. Where the learner is only orders the waiting line: asked for first, then
   the nearest (the idea on screen, the Space on screen, elsewhere), then the
   oldest.
4. One slot is the learner's: prepared-ahead work starts only if a slot is
   still free once it runs, and a place on its provider, so the next thing the
   learner asks for never waits behind it (at two calls at once it runs only
   alone). Lowering calls-at-once stops nothing: new work waits until enough
   running calls have finished.
5. **Prepare ahead** (Settings › Model › Model work, and the activity pill's
   switch; stored as `background` in `rules.json`) off: no new prepared-ahead
   work starts; a prepared-ahead call already running finishes (its tokens are
   spent), and what it brought is written.
6. Finished work is always written, even if the learner left.

A tutor reply is asked for too: it finishes when the learner leaves the idea's
page, and is there when they come back (until they ask something else); it
counts as material on screen only while that page is.

### Prepared ahead: what is written without the learner

A call costs about the same whatever its prompt's size (a provider adds its own
instructions), so prepared-ahead work is counted in calls, and kept to what the
learner is about to need (`study/lessons.ts` decides it, `study/lesson-work.ts`
says when it is asked for):

- **The next idea only.** Opening a Space prepares its next New idea's lesson
  and first bank; opening an idea prepares the one after it (`prepareAhead` in
  `learning/rules.ts`, 1). Only in the Space on screen: one the learner left is
  never prepared ahead.
- **Top-ups when practice is about to run out.** A first bank is what a first
  practice needs: a question on each key point's first `firstBank` targets and a spare on the first. The rest of the
  bank (more questions on each target the learner has reached and the next, up to `questionsPerTarget`, and the
  transfer cases; at the cap a target's seen questions come round again after `seenDays`, and nothing is retired to
  make room) is written when a key point of the idea the learner is on is running out (`runningOut` in
  `learning/bank.ts`: a target within reach has no unseen question, or, once practised, no unused transfer case), or
  when the learner asks for more (a practice round that has gone round the bank once, I already know this). One
  `bank.refill` call covers every short key point of the idea; a withdrawn question's replacement, a slot on its
  target, goes in the same call.
- **Only Spaces opened this session.** The app's start does nothing for a
  Space; what an earlier run left owed (a rewrite lost to a restart) is done
  when the learner opens it, and turning Prepare ahead on settles only the
  Spaces opened since the app started.

`src/core/study/background-calls.test.ts` runs a short session with the fake
model and pins its calls by task; change it only with the reason.

## The window

On Linux, Settings › Appearance has **Window buttons**: _System_ (the default; the
desktop's frame, which some Wayland compositors do not draw) or _Jukpo's own_ (a
frameless window whose top bar, `src/ui/shell/WindowBar.tsx`, is the drag region and draws
− □ ×). The choice is `windowButtons` in `appearance.json`; main reads it once, before
the window exists (`src/desktop/window/window-controls.ts`), so a change applies at the next
start. The buttons call four fixed, argument-less operations on `window.jukpo.window`
(`minimize`, `toggleMaximize`, `close`, `isMaximized`, with `frame` to ask which frame
the window has), accepted only from the app's own top frame; `close` is the window's
ordinary close, so the save-before-close path runs. macOS and Windows ignore the choice.

`src/core/workspace/workspace.ts` is what the window shows and every change a learner can
make to it, as one store: the Spaces, the sidebar (sort, width, folders), the
route and the appearance. The UI subscribes to it (`src/ui/app/workspace.tsx`,
`useSyncExternalStore`) and calls its methods; its opening comment says how state
flows. There is no Redux and no second copy; a component's own `useState` holds
only what no one else needs (a menu being open, what has been typed).

A restart is a fresh session: the window always starts on Home. Within a session
each Space remembers where the learner was in it (`workspace/places.ts`, the one
owner of that memory, held in memory only): an idea's page and its step (a lesson
card, or a question not yet answered), a sitting under way, or the Space's own
page. Going into the Space from outside it (the sidebar, search, Home) returns
there; going to its page from inside it (the breadcrumb) is its page, so that is
always one click away. A search result that names an idea or area goes there as
asked. If the idea or question is gone, the Space's page is shown instead. What is
progress, not navigation, outlives a restart, each kept by its own owner: unsent
typed answers (`grading/draft.ts`), how far a lesson was read (the record), notes.

The rules live in the core, one module each, with a Vitest file each:
`sidebar/order.ts` (the sort), `sidebar/folders.ts` (folders, drops, the Move to…
picker), `sidebar/store.ts` (`sidebar.json`), `spaces/search.ts` (ranking, paths, bold,
shortening), `models/providers.ts` (status lines and the install and sign-in steps for
each system), `models/tiers.ts` (the cascading model menus) and `device/appearance.ts`
(`appearance.json`). Both files are per device, in the device folder, never in the
record. The theme (Graphite and Paper, the radius scale, the text scale, the
content widths) is CSS variables in `src/ui/theme.css`; the app only sets
`data-theme`, `data-text`, `data-width` and `data-motion` on `<html>`.

The shell port (`ShellPort`) is fixed operations: copy a provider's install command (the main process picks it for the system), open a
provider's install guide (the address is the core's table, looked up by provider
id in the main process), show the record folder, choose or cancel another one, and export notes (the core gives the folder's name and the files' names and text, each flat or in one folder of the export, as every Space's notes are; the main process opens the picker, makes a new folder inside the chosen one, never overwrites, and checks the names again). The
picker is the main process's and its choice never reaches the renderer except as
words to show; the move itself happens at the next start (`places.ts`).

`npm run test:e2e` has one spec per area (`sidebar`, `settings`, `spaces`, …);
specs fake the outside: `tests/support/fakes.ts` puts fake CLIs on a PATH of their
own, `tests/support/seed.ts` writes Spaces into the record as another device would,
and a test answers the folder picker, the clipboard and the browser through
`app.evaluate` on Electron's own modules. Screenshots of the main screens are
saved to `test-results/`.

Unit tests sit beside their module (`x.test.ts`); `tests/` holds the rest, one
folder per suite, and every suite's helpers in `tests/support/`.

| Tests               | What                                                                                                                                                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `e2e/`              | Playwright specs on the built app, one per area (`npm run test:e2e`)                                                                                                                                                 |
| `drag/`             | The mouse-drag specs, run on their own with one worker                                                                                                                                                               |
| `screens/`          | The captures of `npm run screens` (not assertions beyond reaching each state)                                                                                                                                        |
| `packaged/`         | The unpacked package started under Playwright (`npm run verify:package`)                                                                                                                                             |
| `support/`          | What those share (`launch.ts` opens with the list): the app on a throwaway home, fake CLIs and their canned replies, a record written as another device would, what a test does in the window, and the seeded scenes |
| `purity/`           | The core-purity probes: each must be refused by the core's lint or type rules, and the clean one pass both                                                                                                           |
| `ui/`, `theme/`     | Vitest checks of the renderer's pure parts and the theme's contrast                                                                                                                                                  |
| `release/`, `repo/` | The release scripts' tests; checks on the repository itself (module names)                                                                                                                                           |

## Spaces: drafting, the page, the graph

`src/core/drafting/` is the one place that knows what a model is asked and how
it must answer: every prompt, every reply's schema, the preview of a reply still
streaming (`json.ts` reads a JSON prefix) and the checks a finished reply passes.
The workspace and the UI see only typed drafts (`Drafting` in `index.ts`), so drafting by
idea kind can replace that directory and nothing else. Standard drafts a Space's title and areas, an area's ideas and an idea the learner adds;
Fast judges bridges, from a shortlist the core computed first (`shortlist.ts`,
free: no pair, no call). `src/core/spaces/spaces.ts` is the work in progress the window
shows (the New space form, the areas being opened): **a reply never reaches the
record until it has been validated whole, and only if the area is still empty**; a
stopped or failed draft writes nothing. The learner may add an area or an idea of their own
(`addArea`, `addIdea`; "Add an area" at the foot of the Space page's areas, "Add an idea…" in an
opened area's ⋯ menu). An added area (a name and, if they like, what it should cover) is written at
once as the learner's and then opened as any area is. An added idea (a name and, if they like, a line
on what it is) has its key points drafted within the Space and the area (`drafting/idea.ts`, task
`idea.draft`), judged by the same size test as an area's ideas (refused once, it is asked for again
with the reasons; refused twice, it fails), and only then written, last in its area, in one change: the
idea the learner's, its key points the model's. The model never renames it, but the reply that drafts it also gives
the learner's name tidied (spelling, capitals and spacing; `drafting/tidy.ts` says what may change and checks it, and
anything more is ignored): an added idea is written under it, an added area takes it in the change that writes its
ideas. The new row then says "Saved as “…” · Keep “…”", Keep being a rename back to the learner's words (this
window's notice, `tidied` in the work store; never written). A name the Space already has is refused before anything
is asked (`newAreaProblem`, `newIdeaProblem`); a tidied name the Space has refuses an idea and leaves an area the learner's. Both are the record's
`area.create` and `idea.create` with `by: "learner"`, so History reads "Added the area …" and "Added
the idea … to …" with no event of their own. A Space's **big picture** (`drafting/overview.ts`) is part of
making it: it is asked for the moment the Space (or a Space's first areas) is written, as the learner's own
work (asked for: it runs with Prepare ahead off and finishes wherever the learner goes), and the Space never waits for it.
It is written once; a failure is silent, and opening the Space's page or its next Start asks again. The
Space's page offers it beside its subtitle once it is there, and a Space's first Start shows it as its
first card. `record/history.ts` turns a Space's events into
the lines of its History and the days of the activity grids, and is the one place for what
an answer's row says: the idea as it was called then, the kind of question in the learner's words
(Recall, Check, Problem, Practice, Transfer, Prove it), how it went in words (Correct, Partly right,
Not yet, Disputed, Not graded yet; never a score or a count of right answers) and what the learner
typed. A grid counts those lines (answers and changes), so a day it colours is a day History has lines
for. `record/timeline.ts` is what History's page shows of them: All, Answers or Changes, every day or
one picked day, 14 days with something in them at a time ("Show earlier" adds as many), a heading where
each month begins. History is a page (the route `{ page: "history", space, day, show }`, `space` null
for every Space), opened by "Show all history" or a day of a grid (a Space's page opens that Space's,
Home every Space's), and read only when it opens. An answer's row opens its idea, whose route keeps
`back`, the History route it came from, so its page offers Back to History as it was. `look/style.ts` is the
icon catalogue and `record/colour.ts` what a Space's colour is: a hue, drawn by `hueCss`
(`src/ui/spaces/look/SpaceTile.tsx`, the one place) with the theme's `--hue-l` and `--hue-c`, every
hue checked for contrast in both themes by `tests/ui/palette.test.ts`.

In the UI, `src/ui/spaces/` is Home, a Space's page and the New space dialog;
its `graph/` is the layout (`layout.ts`, d3-force run to rest with a seed, so
a Space always draws the same), the SVG canvas with its camera, and the
inspector; `src/ui/spaces/look/` is the tile and the Icon and colour dialog. The
graph's selection is the route's (`route.idea`), so search opens an idea selected.

The spec `tests/e2e/spaces-page.spec.ts` runs against a fake `claude`
(`fakeSpacesModel` in `fakes.ts`, whose canned JSON is told apart by words in the
prompts) and saves a screenshot of each screen to `test-results/`.

## Notes

A note is Markdown, the record's one mutable file (`notes/notes.ts`: the paths, the
conditional write, conflict copies, splits and merges). `notes/notebook.ts` is a
Space's notes panel as one session per Space, kept for the window's life by
`notes/notebooks.ts` and handed out by `workspace.notebook(space)`: the cards in order, the learner's unsaved text,
which cards are open, and every way saving can go wrong. **A note is only written
if it is still what was read**; if the file changed meanwhile (another device),
nothing is overwritten, the learner's text stays and the card offers Keep mine,
Take theirs or Keep both (two sections). The core has no timers, so the UI
(`src/ui/notes/`) says when: `edit` on every change, `save` after 800 ms and on
blur. Sync copies (`<note> (conflicted copy …).md`, `.sync-conflict-…`) show in the
card; the record's port cannot remove a file, so **dismissing one is per device**
(`notes.json` in the device folder, by file name and a hash of its text). That file
also holds whether the panel is open, how often the practice line was seen, and
the 30-minute rule's data.

`notes/reads.ts` is that data: when each note's card was last open (an open card counts
as read now, with a heartbeat; the Space notebook counts for every idea of its
Space; closing the panel does not undo reading). It is device-local, not an
event: what was read on another device is not known here. `workspace.notes.recentRead(space,
idea)` answers "was this idea's material read in the last 30 minutes, and until
when"; the answer line and its three-times-then-clock-icon hint wait on
the idea having a key point ready to come back (`ready` in `learning/levels.ts`;
`hintMode` in `notes/reads.ts` shows nothing for an idea with none).
`notes/export.ts` names the files of an export (safe, unique ignoring case, `space.md`
and `index.md` kept) of one note, a Space's notes or every Space's (a folder each), an idea's
highlights at the end of its file, each quoted with the lesson card it was kept on; and
`spaces/search.ts` finds notes by their text (Notes group, a snippet around the match; read
after the rest, so the palette is not kept waiting), and choosing one opens it on All notes.
A notebook lists its notes from the window's one reading of the record, so the notes of
every Space the window shows add no second reading of any Space's logs (`workspace/reads.test.ts`).

**All notes** (the sidebar's entry under Home; the route `{ page: "notes", open? }`, in no
Space) is the page that holds every note; the panel beside a Space's pages stays **Notes**,
for the note of what is on screen, and each points to the other (the panel's picker has Open
in All notes, the page's note has Open idea). The page has no panel of its own. Its notes are
each Space's notebook, the very session the panel draws, so a draft is in both; what it lists
and how is `notes/all-notes.ts` (pure): by Space (the notebook first, then the ideas' notes
under their areas, the ideas without one apart, each to start), Recent (by the learner's day),
search grouped by note over the text and the idea's highlights, the highlights with their
cards (a Space notebook shows its Space's, by idea), and the empty page. A note whose idea has
a key point ready and has not been read within the window is covered (`dueCover` in
`notes/notes-cover.ts`): its row, its search matches and its highlights are blurred, and the
note offers Start the recall (the idea's page, at practice) or Show notes, which is the
panel's Show notes: the learner's choice, so it counts as reading. A note the learner opens
counts as read with the panel's rule and line; one the page shows by itself (the most recently
written, when none was asked for) does not until they touch it. Quote puts a highlight's
passage at the cursor as a quote with its card (`quoteBlock` in `notes/note-text.ts`).
Ctrl/Cmd+Shift+F, from any page, opens it with the cursor in its search (Ctrl/Cmd+F stays find
in the note). Below 628 px of page (a window under about 860 px with the sidebar at its usual
width; a 1024 px window keeps two columns) it shows the list or the note, one at a time; the highlights
take a margin column in a window of 1280 px or more. The first visit's line, dismissed, stays
dismissed on this device (`notes.json`). `tests/e2e/all-notes.spec.ts` walks it, and
`tests/screens/all-notes.spec.ts` captures each state.

The editor (`src/ui/notes/editor/`) is CodeMirror 6, loaded as its own chunk with
KaTeX (its own chunk, on the first formula) and each fenced-code language (a chunk
each). The live preview works over the Markdown syntax tree: `plan.ts` says, as
plain data and per rule (tested without a DOM, `plan.test.ts`), which marks are
hidden, which ranges and lines get a class and which pieces are drawn in place
(bullet, checkbox, KaTeX), with the marks of the **line the cursor is on shown as
source** (a fenced block or a block of maths: while the cursor is anywhere in it);
`decorations.ts` turns that into CodeMirror decorations; `syntax.ts` adds maths
to the parser (Pandoc's rules, so `$5 and $6` is text). The document is never
changed by the preview: what is hidden is still there for copy, find and undo.

## Model-written text

One renderer draws every piece of text a model wrote (lesson cards and openers, questions and
options, feedback, the tutor, the big picture): `src/ui/content/prose/`. `parse.ts` reads it (markdown-it
with raw HTML off, plus the notes' maths rules, `src/ui/content/math.ts`) into a small tree that has no
field for a URL or markup; `Prose.tsx` draws the tree with React, never as HTML. A link keeps its
words, an image its description, a heading becomes a small one. Maths (`src/ui/content/katex.ts`), code
highlighting (the notes editor's languages and `tok-*` classes, `highlight.ts`) and Mermaid
(`diagram.ts`) are chunks fetched on first use, so the main chunk carries none of them; the source
shows until they arrive and stays if drawing fails. Mermaid runs in `securityLevel: "strict"` with
no HTML labels, its colours from the theme tokens, one render at a time; its SVG goes through
`svg.ts`, a DOMPurify allow-list, before it is put in the page, and a diagram that does not parse
shows its source with "This diagram couldn't be drawn." Highlights are marked in running text
(paragraphs, list items, quotes, headings, table cells, inline code), not in code blocks, maths or diagrams;
`prose/spans.ts` finds each across bold words and from one paragraph into the next, whitespace runs
counted as one space, and each drawn piece carries its highlight's id. Where the same words appear more than once,
a highlight's `place` says which: the text either side of them first (so it survives the text drawn a little
differently), then which appearance it was counted as; one without a place is at the first.

What the app can show is said once, in `src/core/content/rich.ts`: the "what you can use" block every prompt
carries (`CAPABILITIES`), the repairs a validator applies (`repairMarkdown`: tags, comments and images
out, an open fence closed), and what a diagram may be (`diagramProblem`: the kinds listed in
`DIAGRAM_KINDS`, a size bound, no click handlers). A lesson or big picture with a diagram too large
to draw is refused. Add a diagram kind only after a test draws it (`tests/e2e/rich.spec.ts`).

A lesson is written to be scanned, then read (the lesson prompt in `src/core/teaching/lesson.ts`
says how, with an example card): each card opens with a `### ` heading, prose is in paragraphs of
2 to 4 sentences, a diagram is followed by an italic line saying what to notice, and a card may end
with `> **Key idea:** …`. A reply whose cards lack a heading or are mostly one-sentence paragraphs is
asked for once more with what to fix (`lessonRedo`); a second refusal is final. `parse.ts` reads the
italic line after a diagram as its caption and the key-idea quote as a callout. A lesson kept before
this reads as prose too: `parseLesson` joins runs of one-sentence paragraphs (`grouped`, next to
`listed` in `src/core/content/steps.ts`); its headings cannot be invented, so it has none.

## Selected words and highlights

Everything that can be done with words on the idea page is offered by **one** small toolbar by them
(`src/ui/study/idea/SelectionToolbar.tsx`, mounted once by the idea page around its steps); never two bars at once.

- **Words selected:** **Highlight** and **Note** (in a kept lesson's card), **Ask about this** and **Explain this
  simpler** (wherever the tutor may be asked). Highlight applies at once, says so politely, and the toolbar becomes that
  highlight's (so taking it back is one press). Note highlights the words and opens the note under them.
- **A highlight pressed** (or reached with Tab and opened with Enter or Space): **Add note** or **Edit note**, and **Remove**.
- **The note** (`NoteBeside.tsx`) is a small box under the highlighted words (over them when there is no room under).
  It saves as it is typed (after the notes' pause), when the focus leaves it and when it closes, into the Space it was
  opened in (so a close as the learner leaves still saves); "Saved" shows only after a save succeeded, and a failed one
  says "Not saved yet" and is tried again at the next of those. Its words are the study session's, kept by Space and
  highlight until they are written (`src/core/study/highlighting.ts`): a box put away with words that could not be saved
  opens again with them, still saying "Not saved yet", and closing the window tries them again. Escape closes it and gives the focus
  back to the highlight; Escape from the toolbar gives the focus back where it was before Tab took it there. A highlight with words beside it has a small sign after it, and its note is
  gathered with it under the idea's note in the notes panel, as before.
- **The keyboard:** from selected words Tab goes into the toolbar (not from the note's editor, where Tab is the text's);
  the arrows move along it; Escape puts it away. Chromium selects text from the keyboard only in caret browsing (F7);
  a highlight already made is reached with Tab either way.
- **Kept:** a highlight is the `highlight` event, as before; the words beside it are changed later by a `margin`
  event (`""`: none), the latest winning; the same words again write nothing (decided in the write's own step), and a
  highlight taken off refuses one. Highlighting words already highlighted at the same place, with no note, is that highlight. The `margin` event has no `map`, so a reader that predates it ignores it and shows the words
  the highlight was made with; nothing kept before is changed. A highlight's optional `place` (which appearance of its
  words) is a key a reader that predates it does not know: it reads the highlight and marks the words' first appearance. A highlight the card's text cannot show (its words
  drawn differently since, or the same words as another) is listed under its card, so none is ever out of reach.

### Asking about a selection

Selected words can be asked about: **Ask about this** (the tutor panel opens with them quoted
above an empty, focused ask box) or **Explain this simpler** (asked at once). Three ways in, one handler: the
toolbar, the right-click menu (our two entries above Copy, above Cut in the note's editor) and Ctrl/Cmd+Shift+A. The
tutor panel offers asking to the toolbar while it is mounted (`useOfferAsk`), so it is offered exactly where the
panel is. A selection made with the keyboard or a screen reader counts the same (it is one `selectionchange`), and
the first usable selection is announced politely.

- **Where** is said by the page, in one place (`src/ui/content/selection.ts`): an element whose words may be asked
  about is spread with `askable()` (a lesson card, the opener in the reading view, a question once answered with its
  feedback, the page idea's own note), and a kept lesson's card with `highlightable(card)` too (a highlight may not
  touch a formula, a code block or a diagram, so each can be drawn where it was made). A question still being answered is never marked, so it cannot be asked about
  by any of the three; marking it is a leak. A selection must begin and end in one marked element. Not offered in a
  sitting, on the Space page (a note there would take the learner away from where they are) or at the opening
  problem before the guess: the tutor panel is not there.
- **What** is sent: the selected text, a formula as `$TeX$` (Prose puts its TeX on `data-tex`), code with its lines.
  `passageOf` in `src/core/tutor/prompt.ts` tidies and caps it (`MAX_PASSAGE_CHARS`), and the panel quotes what it
  returns, so what is shown is what is sent. It travels as the `passage` field of the user message's JSON, never in
  the instructions; with none, the request is exactly as before.
- **The menu** is the system's (`src/desktop/window/context-menu.ts`): the page tells the window one boolean,
  `menu.askable` (the port's own `menu` namespace; `window` is only the window's buttons), when its selection becomes
  askable or stops being, and the window sends back which entry was chosen (`menu:about-selection`). Nothing else crosses. Asking counts as the tutor does (for nothing).

## The plan rail

Beside the step on the idea page, and in a sitting, a rail of dots says where the learner is in what they set out on
(the walk): **Warm-up · Lesson · Questions · Wrap-up**, each where the walk has it. A lesson is its warm-up (an opener that asks
for something: the first guess or a take; a hook or worked example tops the first card instead), one step per card
and its wrap-up (Explain it, a quick question on each key point it missed, the lesson's end); a practice round is the questions asked so far, the one on screen and
"…" (a round has no length and no end: past the bank it goes round again); "I already know this" is its
questions, whose number is known. Back at the head the walk is over. A dot is done, here or ahead, never right or wrong.

- **One decision, in the core:** `study/plan.ts` says which steps there are, which is here, and which can be shown again
  (a done step whose words or answer are still to hand, and a card already written ahead, even of a lesson still being
  written); the session carries it as `plan` with every change. A sitting keeps what it has done as its own `plan`
  (`sitting-screen.ts`), and the rail draws it one level up: each of its steps a dot, the one under way with its idea's steps.
- **Looking back** (`study.visit(key)`) puts a past step on screen as `look`, over the step the learner is at, which
  stays as it was underneath (a typed answer half-written, a question being marked); "Back to where you were"
  (`study.back()`) returns to it. A card read again changes nothing: how far the lesson was read is the step's.
- **Try again** (`study.again()`) on an answered question asks it once more on a turn of its own (`lookTurns`): the answer is
  written as any other, as practice with the device's reason `reAsk`, outside any run and outside the round's tally (two
  misses in a row are the round's own). So the level, the round and the first answer are untouched.
- **The page** (`src/ui/study/idea/PlanRail.tsx`): folded to its dots until hovered or focused, folded again by a
  press; one Tab stop, ↑/↓ and Home/End inside it, Alt+↑/↓ from anywhere on the page (`study.move`; not in a code box,
  where those keys move lines). The dots are links (navigation, not one of the step's own buttons) named "Step 3 of the
  lesson, done: Card 2 · …". Below a column of 38rem (a container query) a thin line of the same steps sits over the
  card instead. Its words are `PLAN` in `words.ts`.

## Question kinds

A question is one of three **forms**, by how its answer is checked: a **tap** (options, checked by
`checkTap`), a **fill** (one or two gaps typed into, checked by `checkFill`) or a **typed** answer (read by a
grader). Its **type**, `asks`, is what it asks the learner to do (`ASKS` in `types.ts`: recall, classify, explain,
predict, diagnose, perform, decide, critique, teach, write, and the transfer case and whole-idea question).
`learning/catalogue.ts` says which mechanics may carry each type (a why is never a bare choice, a recall never has
options) and which types fit each kind of content; the bank's reader drops a question its mechanic may not carry
(`unfit`), and `teaching/question-rules.ts` holds it to the wording rules the prompt states, each with its check:
a question that needs a case has one found nowhere in the lesson or the idea's other questions (`usedCase`), copies
no lesson sentence (`copied`), does not state its worked-out answer (`stated`) and does not give a choice away
(`giveaway`). On disk `asks` is any word, narrowed when read: a type this version does not know stays in the log and out
of the bank.

- **Mechanics** change how the answer is given or checked: `sort` (a pairing shape of the tap: items into 2 to 4
  groups) and `label` (a pairing shape: the numbered blanks of a Mermaid diagram, `@1`, `@2`, filled from a word
  bank) in `learning/taps.ts`; a cloze or a number in `learning/fill.ts`; a choice with a `reason` (the pick by
  code, the reason by the grader, which may only lower the mark: `readAnswer`. Until the grader has read the
  reason the outcome is pending: the pick times the key point but is not confirmed, so it moves no level; with no
  grader ever, the pick stands for timing and is never confirmed); a typed question with a
  `language` (the code editor, `src/ui/content/code/`; the grader reads the code and never runs it).
- **Types that are a way of asking** get a label of their own: `predict`, `teach`, a typed `recall` (a cue) and a
  `critique` on a spot (a flaw).

A bank request lists **slots**, each a target and the type `askFor` chose for it (decision 0007), and a reply's
question names its slot; `learning/bank.ts` asks for a slot on a target the learner has reached, and the next, when it
has no unseen question and fewer than `questionsPerTarget`. Practice (`nextQuestion`) asks a key point's first
target not yet passed, then, all passed, the one passed longest ago. Holding (`learning/levels.ts`) also needs every target of
one of each key point's lessons passed with a confirmed cold success; a passed "I already know this" run counts for
all, and a lesson written afresh never takes Holding away. A typed answer to a question written for a target is
graded against that target's must-haves.

With the lesson, the model writes each key point's **targets**: the separate things understanding it lets a person do,
each with its kind of content, the must-haves an answer to it shows and the wrong answer it guards.
`teaching/targets.ts` reads and bounds them (`targetsPerPoint`, `targetsPerIdea`), so every key point has at least
one, and the record keeps them as `target.create` lines inside `teaching.set`, active while the idea shows that lesson.

`learning/kinds.ts` is the one place that says which kind a question is (`kindOf`), for the label on its card and
the words that explain it (`ACTIVITIES` in `src/ui/app/words.ts`); a screen never reads a shape to find out. What a
model may write is said once in `teaching/bank.ts` (`KINDS`) and `teaching/question-rules.ts` (each type), the wording of the
shapes that a lesson's check shares in `teaching/tap-reading.ts` (`SORT_FORM`, `FILL_FORM`, `LABEL_FORM`). A lesson's checks
(0 to 2 a card) are a tap or a fill, never typed, and ask only recall, classify, perform or predict; the bank's reader (`readQuestions`) keeps at
most two of one kind for a key point, and nothing caps a kind across a lesson's checks. A code-checked answer is recorded as a tap (`evidenceForm`), so the seen-recently rule
applies; a typed one, code included, can be the typed answer that Learned asks for.

## Splits and merges

`src/core/learning/size.ts` is when a part of a Space is offered a split or a merge (every threshold is in
`learning/rules.ts`) and what a change would do to the levels, worked out by `levelsOf` over the key points moved.
`drafting/splits.ts` asks the model how to divide (labels in, indices out; a plan that does not place every key point,
idea or area exactly once is refused whole). `src/core/spaces/splits.ts` is the store the window shows: **the model proposes, the
learner says yes**, so a proposal writes nothing until `accept`. The record's own `splitIdea`, `mergeIdeas`, `splitArea` and
`splitSpace` do the moving (evidence belongs to key points, so it goes with them; a Space split also copies each idea's note
and the notebook, headed with where it came from; Unsorted ideas' notes go with them, and removed ideas' notes to the first new Space, and a copy that was cut short is made again when that Space's notes are read). A dismissed offer is kept in the device folder's `offers.json` for 30 days.
A proposal is applied only to what it was worked out from: the record checks, in its own queue, that the idea, area or Space still holds exactly what the plan placed, and otherwise writes nothing (`stale`: "This changed on another device. Ask again?"). New ideas' lessons are regenerated, prepared ahead, through the `regenerate` seam of `createSplits`, which the workspace points at `lessons.regenerate`.
`src/ui/spaces/splits/` is the offer card (`<Offers>`, mounted on the Space page, and on the idea page with `only` set to its idea, so it offers only that idea's split or merge) and the dialog (Cancel writes nothing; the card's Not now is the 30 days).

## The record is an event log

Every change to a Space is an event appended to this device's own log
(`spaces/<id>/log/<device>/<yyyy-mm>.jsonl`), and a Space's state is the replay
of all devices' events (`src/core/record/replay.ts`): a pure function of the set of
events, so two devices holding the same events show the same Space, whatever
order they arrived in. **No record file is ever rewritten**: the record's port
has no unconditional write and no remove but the erasure below, so the core cannot. Generated lessons
are written once under their hash; the only file written again is a learner's
note, and only if it is unchanged since it was read. `src/core/record/events.ts` is the
event catalogue (types and checks in one declaration), `src/core/record/fold.ts` how
events become facts, and `src/core/testing/simulator.ts` the several-device simulator
the property tests run on (`JUKPO_PROP_RUNS=5000 npx vitest run
src/core/record/record.property.test.ts` for a long soak; a failure prints a seed and
path that `JUKPO_PROP_SEED` and `JUKPO_PROP_PATH` replay).

**The one exception is erasure.** A Space is archived (`space.archive`, undone
by `space.unarchive`): kept whole, out of the sidebar, Home and sittings, listed
in the Archive. Nothing is ever erased but by **Delete forever** there, which the
learner asks for and confirms: the port's one removal, `eraseSpace(id)`, takes a
Space's id, never a path, writes the record-wide marker `erased/<id>.json` (only
for a Space its own logs show archived or retired, with nothing from a
newer Jukpo, and only once every Space it was split or merged into is marked),
then removes `spaces/<id>/` whole. When in doubt, nothing is erased. Every device
that sees a marker carries out that choice: it erases its own copy and never
writes into that folder again (the adapter refuses), so what a device wrote there
before it knew is dropped, not kept aside. The rule is `src/core/record/erase.ts`,
shared by the desktop adapter and the test fake. Copies a sync service or a
backup already holds are outside Jukpo's reach, and the app says so.

`.tmp/` inside the record is where the adapter stages a write before it is put
in place; **it must not be synced**. On a new record Jukpo writes a
`.stignore` (Syncthing) naming it; for any other sync tool, exclude `.tmp` by
hand. Only one Jukpo runs per user (a second launch just focuses the first),
because two would write one device's logs under one id.

## How we design

We follow John Ousterhout's _A Philosophy of Software Design_:

- **Deep modules.** A module earns its place by hiding a decision behind a
  small interface. Each file opens with what it is responsible for and what it
  hides; a change that makes that paragraph longer needs a reason.
- **Information hiding.** One decision lives in one module. If a change makes
  you edit two modules for one reason, the decision has leaked: fix the leak first.
- **Define errors out of existence.** Prefer a design where the bad case
  cannot happen over code that handles it.
- **Pull complexity downward.** If a caller and a module could each take on a
  complication, the module takes it.
- **Design it twice.** For any new interface, sketch a second, different
  design before choosing. Put the one you rejected, and why, in the pull request.
- **Comments say what the code cannot.** Why this way, what must stay true,
  what the caller may rely on. Write the module's opening comment before its code.
- **Strategic, not tactical.** If the quickest fix adds a special case, a flag
  or a second way to do something, find the change that does not.

## Small batches

- One idea per commit and per pull request.
- Every commit typechecks and passes `npm test`.
- A change over about 300 lines is usually two changes: first make the change
  easy, then make the easy change.
- Commit subjects are lowercase [conventional commits](https://www.conventionalcommits.org):
  `feat: …`, `fix: …`, `docs: …`, `refactor: …`, `test: …`, `ci: …`, `chore: …`.

## Commands

| Command                             | Does                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                       | Run the app with hot reload                                                                                                                                                                                                                                                                                                                                                                                |
| `npm run typecheck`                 | `tsc -b` (strict)                                                                                                                                                                                                                                                                                                                                                                                          |
| `npm run lint`                      | ESLint, including the core's no-platform rule                                                                                                                                                                                                                                                                                                                                                              |
| `npm test`                          | Vitest: the core (fake in-memory port), the desktop adapter (real fs in a temp dir), and the core-purity probes; the wall-clock ceilings in `src/core/record/perf.test.ts` are checked only with `JUKPO_PERF=1` (which also prints the numbers)                                                                                                                                                            |
| `npm run build`                     | Production build into `out/`                                                                                                                                                                                                                                                                                                                                                                               |
| `npm run test:e2e`                  | Playwright launches the built app with `JUKPO_HOME` set to a temp folder (so the record is its `record/`) and saves a screenshot to `test-results/`; it also uses a temp `--user-data-dir`, so it never touches `~/.config/Jukpo`. A failed test keeps a trace and a screenshot of each window in `test-results/artifacts/` only if it was traced: with `JUKPO_TRACE=1`, or on CI's one retry of a failure |
| `npm run screens`                   | Builds, then captures every main screen and state in both themes (1440×900, and 1000×700 for the narrow ones) into `test-results/screens/<nn>-<screen>-<graphite\|paper>.png`, against fake providers and a seeded record, so a review can compare quickly. Not part of `verify`; CI runs it weekly and by hand (`.github/workflows/screens.yml`)                                                          |
| `npm run verify`                    | typecheck, lint, test, build, test:e2e, in that order                                                                                                                                                                                                                                                                                                                                                      |
| `npm run package`                   | Installer for the current platform into `dist/` (Linux: deb and AppImage; macOS: dmg, x64 and arm64; Windows: nsis)                                                                                                                                                                                                                                                                                        |
| `npm run release:prepare <version>` | Sets the version and writes the changelog section; see Releasing. Tags nothing                                                                                                                                                                                                                                                                                                                             |
| `npm run verify:package`            | Builds the unpacked app (`package:dir`) and starts it under Playwright to check it shows the round trip                                                                                                                                                                                                                                                                                                    |

**`npm run verify` is required before every merge**, run on the branch rebased
onto `main`, and the pull request says so. CI (`.github/workflows/verify.yml`) also runs it, and the production-dependency audit, on every pull request; it does not replace your run. On Linux the e2e, screens and packaged-app tests open their windows on a virtual display when `xvfb-run` is installed (`scripts/on-display.mjs`), so they stay off your desktop; set `JUKPO_E2E_VISIBLE=1` to watch them. Without `xvfb-run` they open on the desktop. On Linux without any display, run the whole `npm run verify` under `xvfb-run -a`, as CI does (in one job: the repository's CI minutes are billed, and parallel jobs each paid for their own install and build).

Every pull request that changes a screen includes a Playwright screenshot.

## Linux sandbox

Chromium's sandbox is always on; we never ship `--no-sandbox`. The deb is the
primary Linux package: it installs a setuid `chrome-sandbox`. The AppImage is
secondary: it cannot be setuid, so it relies on unprivileged user namespaces,
which Ubuntu 23.10 and newer block for unconfined apps through AppArmor
(`kernel.apparmor_restrict_unprivileged_userns=1`). There the AppImage fails to
start unless you add an AppArmor profile for it or relax that sysctl; prefer the deb.
Playwright starts every Electron app on Linux with `--no-sandbox` unless asked not to,
so the e2e tests, which run the app from the source folder (its Electron has no
setuid `chrome-sandbox`), run without the sandbox. The packaged-app test asks
Playwright for the sandbox (`chromiumSandbox`) and checks that the renderer really
runs under it; the release workflow relaxes the sysctl on its runner so that this
passes there. `npm run verify:package` does the same on your machine, which needs
unprivileged user namespaces.

## Releasing

The version is `package.json`'s `version`; a release is a `v<version>` tag on `main`.
`.github/workflows/release.yml` does the rest, and only ever makes a **draft**.

1. On a branch from an up-to-date `main`, run `npm run release:prepare <version>`
   (for example `1.0.0`; `1.0.0-beta.1` becomes a pre-release). It needs the `gh` CLI
   signed in (it only reads). It sets the version in `package.json` and
   `package-lock.json` and writes a section of `CHANGELOG.md` from the titles of the
   pull requests merged since the last `v*` tag. It makes no commit, tag or release.
2. Read `CHANGELOG.md` and edit the section into something a learner would want to
   read; commit (`chore: release 1.0.0`) and merge as any change, after
   `npm run verify`.
3. On `main`, tag and push: `git tag v1.0.0 && git push origin v1.0.0`. The tag must
   equal `package.json`'s version or the workflow stops at its first step.
4. The workflow builds on Linux, macOS and Windows (`npm ci`; on Linux the whole
   `npm run verify`, on macOS the same, on Windows typecheck, lint, unit tests and build; then
   the packaged app is started and checked on all three), packages, and uploads
   the installers as artifacts. If all three pass it creates a **draft** release named
   "Jukpo 1.0.0" with the installers, their `.blockmap` files and the update
   metadata `latest.yml`, `latest-mac.yml` and `latest-linux.yml`; its notes are the
   changelog section. Running the workflow by hand does the same minus the release.
5. Download and try the installers from the draft. Then publish it. Updates are
   found only in published releases; a draft is invisible to the app.

Installers: Linux `.deb` and `.AppImage`; macOS `.dmg` and `.zip` for x64 and arm64
(the updater installs from the zip); Windows NSIS `.exe` (x64). The macOS arm64
app is the one started in the workflow's smoke test; the x64 one is built but not run.

### What the owner adds

None of this exists yet, so every build is **unsigned**, with auto-update off, until
the owner adds it. Secrets go in the repository's Settings › Secrets and variables ›
Actions (the Secrets tab; the non-secret values below go in the Variables tab). A
system whose items are all present is signed and has auto-update on; each job prints
a notice either way (a warning "building UNSIGNED" naming what is missing, or a notice
"building SIGNED").

**macOS** (needs the paid Apple Developer Program):

| Secret                        | Where it comes from                                                                                                                                                                                               |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CSC_LINK`                    | The "Developer ID Application" certificate: Certificates, IDs & Profiles › create it, install it in Keychain, export it with its private key as a `.p12`, and give the file base64 encoded (`base64 -i cert.p12`) |
| `CSC_KEY_PASSWORD`            | The password chosen when exporting that `.p12`                                                                                                                                                                    |
| `APPLE_ID`                    | The Apple ID email of the developer account (notarisation)                                                                                                                                                        |
| `APPLE_APP_SPECIFIC_PASSWORD` | appleid.apple.com › Sign-In and Security › App-Specific Passwords                                                                                                                                                 |
| `APPLE_TEAM_ID`               | developer.apple.com › Membership details (ten characters)                                                                                                                                                         |

**Windows, recommended: Azure Trusted Signing** (no certificate file, no hardware
token; a short-lived certificate from Microsoft, with an identity check of the
publisher). In the Azure portal create a Trusted Signing account and a certificate
profile (and a Microsoft Entra app registration with the "Trusted Signing Certificate
Profile Signer" role on the account), then add:

| Secret                                                      | Where it comes from                                                     |
| ----------------------------------------------------------- | ----------------------------------------------------------------------- |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` | The Entra app registration's tenant, application id and a client secret |

| Variable                 | Where it comes from                                                                                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AZURE_SIGNING_ENDPOINT` | The Trusted Signing account's regional endpoint, e.g. `https://eus.codesigning.azure.net`                                                                               |
| `AZURE_SIGNING_ACCOUNT`  | The Trusted Signing account's name                                                                                                                                      |
| `AZURE_SIGNING_PROFILE`  | The certificate profile's name                                                                                                                                          |
| `WINDOWS_PUBLISHER_NAME` | The certificate's subject as shown in the profile (the verified publisher name); the updater refuses an update not signed by this name. Fill it when the profile exists |

Trusted Signing is open only to some organisations and individuals, limited by how
long the organisation has existed and by country; check Microsoft's current eligibility
before relying on it.

**Windows, alternative: a certificate file or a cloud HSM.** Certificate authorities
rarely issue a plain `.pfx` now: new certificates must live on hardware. Cloud-HSM
services (DigiCert KeyLocker, SSL.com eSigner) do work from hosted runners, but
through their own signing tool, which this workflow does not yet call; adding it is a
change to the Windows packaging step. For a `.pfx` you already hold (no hardware token): secrets `WIN_CSC_LINK` (the `.pfx`, base64 encoded) and `WIN_CSC_KEY_PASSWORD`,
and, if the certificate's common name is not the name to check, the variable
`WINDOWS_PUBLISHER_NAME`. These are not `CSC_*`, which are the macOS ones. The workflow
uses Azure when its items are all there, else the certificate file.

**Linux** has nothing to sign, so its update trust is GitHub and the sha512 in `latest-linux.yml`: exactly as much as a first download from the releases page has. The AppImage updates itself only when the repository
_variable_ `JUKPO_LINUX_UPDATES` is `on`; the deb never updates itself (the system's
package manager owns it). `GITHUB_TOKEN` needs nothing added: the workflow asks for
`contents: write` in the release job only.

**What stays unsigned until then:** all installers. macOS shows "cannot be opened
because the developer cannot be verified" (open it with right-click › Open, or
System Settings › Privacy & Security › Open Anyway) and Windows shows SmartScreen's
"unknown publisher" (More info › Run anyway). Say so in the release notes of an
unsigned release. In an unsigned build, About says "Updates are off in this build" and
"Check for updates" is disabled with the reason; people update by installing the new
version over the old.

### Auto-update, and why it trusts what it does

`src/desktop/updates.ts` owns it (electron-updater, reading the project's GitHub
releases; the address is in `electron-builder.yml`'s `publish`, written into the
package at build time). The renderer gets three fixed operations through the
`updates` port (`status`, `check`, `restart`) and names nothing. It looks once soon
after start, downloads by itself, and installs at the next restart or when the learner
chooses "Restart to update" in Settings › About.

The trust model: an update is code that runs with the learner's rights, so it is on
only where something other than GitHub vouches for it. It is **off** when the app is
unpackaged; on Linux when it is not an AppImage; and whenever the build was not
made with `JUKPO_UPDATES=1` (electron-vite bakes it into the main process). The
workflow sets `JUKPO_UPDATES=1` only when the system's trust is met: macOS and
Windows installers signed (macOS notarised; on Windows the updater also checks the
signer against the publisher name), Linux when the repository variable above is
`on`. **The flag is a statement, not a check:** the app cannot tell whether it was
really signed, so never build with `JUKPO_UPDATES=1` by hand for anything you give
to anyone. It is for trying the feature on your own machine
(`JUKPO_UPDATES=1 npm run package:dir`, which can only update from a published
release) and for the workflow.

### The repository must be public for updates

The updater, and a learner downloading an installer, read the releases without a
login. That works only while the repository (or a separate releases-only repository
that `publish` in `electron-builder.yml` points at) is public. If the source is
private, either make a small public repository just for releases and point `publish`
and the workflow's `gh release create` at it, or accept that updates and downloads
need a token, which we do not ship in the app: there would be no auto-update.

`npm run package` for the deb needs a system `libcrypt.so.1` (on Arch:
`libxcrypt-compat`) for fpm. Actions are pinned by SHA; lint the workflow with
`actionlint` (a single binary from github.com/rhysd/actionlint) after changing it.

## Brand

The Jukpo name, logo and icons (`build/icon.*`) are all rights reserved and
are not covered by the MIT licence.
