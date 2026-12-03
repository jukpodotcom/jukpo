# 0006. The interface is grouped by area of the app, not by kind of file

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

`src/ui/` had grown into folders named for what kind of file each held: `screens/` (one folder per page), `components/`
(the kit, plus the study step card, the working marks and the model link), `shell/status/` (model work), `learn/`,
`splits/` and `style/`. A change to one area, such as how a sitting asks a question, meant reading `screens/sitting/`,
`screens/idea/steps/`, `learn/` and `components/` at once, and nothing said those four belong together. The core is
already grouped by what it knows (`study/`, `record/`, `learning/`), so the two halves of a change sat under different
names.

## Decision

- **One folder per area of the app:** `study/` (sittings, the idea page, the question kinds), `spaces/` (Home, a Space's
  page and graph, its look, splits, the archive), `notes/`, `work/` (what models do: the activity pill, usage, the
  working and thinking marks, diagnostics) and `settings/`. An area holds its pages and what only they use.
- **Only what knows no area sits at the top:** `app/` (the core and the window's wording as React state), `shell/` (the
  window, its bar, the sidebar and search), `content/` (drawing prose, code and maths) and `components/` (the kit:
  buttons, cards, dialogs, menus).
- **A file used by two areas stays in the area that owns its meaning**, and the other imports it: the plan rail and
  steps are study's, though a sitting and the idea page both draw them; a Space's tile is spaces', though the sidebar
  and notes draw it.

## Alternatives

- **Keep `screens/` and move only the strays** (the step card, the work marks) out of `components/`. Smaller, but a
  page and the pieces only it uses would still live in two trees, which is the cost the change is for.
- **One folder per page**, with no area level. Study's three pages (Start, a sitting, the idea page) share the steps
  and the question kinds, so they would need a fourth shared folder, which is `study/` under another name.

## Consequences

- An area's change is usually inside one folder, and reads next to the core folder of the same name.
- A new page goes in its area; a new shared widget goes in `components/` only if it would mean the same in every area.
- The boundary is a convention: no lint rule stops one area importing another, as sittings and the idea page must.
