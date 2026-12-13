# Note properties and Obsidian Bases

Each Note stores its structured properties in a `Y.Map("properties")` inside its existing Yjs `Y.Doc` alongside the ProseMirror `Y.XmlFragment`. Because properties live inside `NoteDoc`, they sync through the existing gapless record log, CRDT-merge across Devices, and remain end-to-end encrypted with zero Server protocol changes. On each Device, `app/src/client/` materializes properties into a local SQLite `note_properties` projection table inside the same write transaction as `notes` (matching `note_attachments` and FTS5), enabling fast offline indexed queries across 5,000+ Notes.

Markdown import and export (S5.2) round-trip Note properties as Obsidian-compatible YAML frontmatter. Obsidian `.base` YAML definitions are supported both as standalone `.base` items in `SpaceTree` and as inline `base` blocks in Tiptap. The `.base` YAML parser, filter AST, and deterministic formula evaluator (with no `eval()`) live in pure TypeScript inside `core/`, supporting `note.*`, `file.*`, `formula.*`, and embedded `this` host-Note context. Two-way editing in Base views writes back to each Note's `Y.Map("properties")` through `saveNoteUpdate`.

## Considered Options

- **Separate Server metadata or database API.** Rejected because the Server cannot read end-to-end encrypted Note content or properties; adding Server-side query endpoints would break zero-knowledge encryption or duplicate sync outside the signed record log.
- **Storing raw YAML frontmatter text inside ProseMirror.** Rejected because concurrent edits to different properties on two Devices would cause plain-text merge conflicts instead of per-key CRDT merges, and querying would require reparsing YAML across every Note.
- **`eval`-based or `Function`-based formula evaluation.** Rejected because `.base` definitions sync across shared Spaces; executing arbitrary JavaScript would introduce a code-execution vulnerability in the App.

## Consequences

- Zero Server protocol or schema changes: Note properties travel inside existing encrypted `NoteDoc` updates and checkpoints, and `.base` definitions sync through the same Space record log.
- `core/` owns the `.base` YAML parser, filter AST, and safe deterministic formula evaluator with no Node, DOM, Electron, Capacitor, or Svelte dependencies, so Desktop and Mobile share identical query semantics and property tests.
- Local SQLite queries against `note_properties` stay fast and offline-capable across 5,000+ Notes, while two-way edits in Base views mutate `Y.Map("properties")` via `saveNoteUpdate` so changes sync and merge like any other Note edit.
- **Trade-offs:** Every local Note write updates `note_properties` inside the same SQLite transaction, adding minor projection work per save (kept within the keystroke latency budget by updating only changed keys). Formulas outside the deterministic `.base` subset surface explicit parse or evaluation errors rather than running arbitrary JavaScript, and `Y.Map` key-level last-writer-wins means concurrent edits to the exact same property key resolve to one value rather than merging character-by-character.
