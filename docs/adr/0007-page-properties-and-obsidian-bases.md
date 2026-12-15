# Page properties and Obsidian Bases

Each Page stores its structured properties in a `Y.Map("properties")` inside its Yjs `Y.Doc`, alongside the ProseMirror `Y.XmlFragment`. Because properties live inside `NoteDoc`, they sync through the gapless record log, merge across Devices, and stay end-to-end encrypted without Server protocol changes. On each Device, `app/src/client/` writes properties into a local SQLite `note_properties` table and combines `tags` properties with inline `#tags` from the body into `note_tags` inside the `notes` write transaction. Those projections match `note_attachments` and FTS5, and keep offline indexed queries and Space-wide tag autocomplete fast at 5,000 Pages.

Markdown import and export in S5.2 round-trip Page properties as Obsidian-compatible YAML frontmatter. Jukpo supports Obsidian `.base` YAML definitions both as standalone `.base` items in `SpaceTree` and as inline `base` blocks in Tiptap. Pure TypeScript in `core/` runs the `.base` YAML parser, filter AST, and deterministic formula evaluator without `eval()`. The evaluator supports `note.*`, `file.*`, `formula.*`, and the `this` host-Page context for embedded blocks. Two-way edits in Base views write back to each Page's `Y.Map("properties")` through `notes.saveUpdate`.

## Considered options

- **Separate Server metadata or database API.** Rejected because the Server cannot read end-to-end encrypted Page content or properties. Server-side query endpoints would break zero-knowledge encryption or duplicate sync outside the signed record log.
- **Raw YAML frontmatter text inside ProseMirror.** Rejected because concurrent edits to different properties on two Devices would cause plain-text merge conflicts instead of per-key CRDT merges. Queries would also have to reparse YAML across every Page.
- **Formula evaluation with `eval()` or `Function`.** Rejected because `.base` definitions sync across shared Spaces. Running arbitrary JavaScript would create a code-execution vulnerability in the App.

## Consequences

- The Server protocol and schema do not change. Page properties travel inside encrypted `NoteDoc` updates and checkpoints, and `.base` definitions sync through the Space record log.
- `core/` owns the `.base` YAML parser, filter AST, and deterministic formula evaluator with no Node, DOM, Electron, Capacitor, or Svelte dependencies. Desktop and Mobile share one query implementation and one set of property tests.
- Local SQLite queries against `note_properties` run offline across 5,000 Pages. Two-way edits in Base views update `Y.Map("properties")` through `notes.saveUpdate`, so changes sync and merge like other Page edits.
- **Trade-offs.** Every local Page write updates `note_properties` in the same SQLite transaction. Updating only changed keys keeps that cost inside the keystroke latency budget. Formulas outside the deterministic `.base` subset return parse or evaluation errors instead of running arbitrary JavaScript. Because `Y.Map` uses key-level last-writer-wins, concurrent edits to the same property key keep one value rather than merging characters.
