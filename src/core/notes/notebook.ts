/**
 * A Space's notebook as the panel beside its pages shows it: the notes, which one is shown, what the learner has typed
 * that is not saved yet, and everything that can go wrong with saving. One session per Space, kept while the window
 * lives. Rules it keeps:
 * - A note is only written if it is still what was read. If not, nothing is overwritten and the card is "changed
 *   elsewhere", with the other text beside it, for the learner to `choose`.
 * - Saving is the caller's schedule (the core has no timers): the UI calls `edit` on every change and `save` after a
 *   pause. Saves go one at a time.
 * - A re-read never loses a draft: a card with one, whose file changed, becomes "changed elsewhere" at once.
 * - A draft backed up in the device folder stays there until written or dropped; `saveAll` backs up every draft before
 *   it writes any, and the next session restores them.
 * - Sync copies are shown in the card until dismissed on this device, and are never merged.
 * - The shown note counts as read (reads.ts) only while the panel shows and only if the learner chose it; `tick` is
 *   the heartbeat.
 * No method throws: a failure is `error` in the view (or a card's `save: "failed"`) and the draft is kept.
 */
import type { IdeaId, SpaceId } from "../ids";
import { learnerMessage } from "../learner-message";
import { appendSection, bodyOf, firstLine, headingOf, keepBoth } from "./note-text";
import { SPACE_NOTEBOOK, SPACE_NOTEBOOK_TITLE, noteRefOf, type Note, type NoteCard } from "./notes";
import type { NotesDevice, Stash } from "./notes-device";
import { hashText } from "../record/sha256";
import { hintMode, ideaKey, markOpen, spaceKey } from "./reads";
import type { SpaceHandle } from "../record/space";
import { ideaIn, type SpaceState } from "../record/replay";

export interface CardView {
  readonly key: string;
  readonly kind: NoteCard["kind"];
  readonly title: string;
  readonly area: string | null;
  /** What the learner sees: their draft, or the note. */
  readonly text: string;
  /** The first line of the body, for the note picker; empty when nothing is written under the title. */
  readonly firstLine: string;
  /** The text is another idea's, not yet this idea's own: editing makes it this one's. */
  readonly inherited: boolean;
  /** When the note's file was last written, on any device (ms); null while it has none. A draft does not move it. */
  readonly edited: number | null;
  /** See `NoteCard.ready`. */
  readonly ready: boolean;
  readonly save: "saved" | "unsaved" | "saving" | "failed";
  /** The file's text when it changed under the learner's draft, for the learner to choose against. Null otherwise. */
  readonly elsewhere: string | null;
  /** Conflict copies a sync tool left, not dismissed. */
  readonly copies: readonly { readonly name: string; readonly text: string }[];
}

export interface NotebookView {
  readonly status: "loading" | "ready" | "failed";
  readonly error: string | null;
  readonly cards: readonly CardView[];
  /** The note shown: `SPACE_NOTEBOOK` or an idea's id, which may have no card yet (the panel offers to start one). */
  readonly current: string;
  /** The 30-minute rule's line for the shown note. */
  readonly hint: "line" | "icon" | null;
  /** The last time a note was asked for; `n` changes every time. */
  readonly revealed: {
    readonly key: string;
    readonly n: number;
    /** The learner asked for it, so its editor takes the focus. Otherwise the page did, and nothing moves. */
    readonly focus: boolean;
  } | null;
}

type Choice = "mine" | "theirs" | "both";

/** A note whose text the learner typed is not written yet, by its card's key and title. */
export interface Unsaved {
  readonly key: string;
  readonly title: string;
}

export interface Notebook {
  snapshot(): NotebookView;
  subscribe(listener: () => void): () => void;
  /** Reads the notes (again, if already read). */
  refresh(): Promise<void>;
  edit(key: string, text: string): void;
  /** Writes the card's draft if it has one and the file is as it was read. */
  save(key: string): Promise<void>;
  /**
   * The checkpoint (the panel leaving, the window closing, an export): backs every draft up in the device folder at
   * once (a reload gives no time), then writes each as `save` does. Answers the notes whose text is still not written
   * after, which anything reading the files now would miss.
   */
  saveAll(): Promise<Unsaved[]>;
  /** Whether any card has text not yet written. */
  unsaved(): boolean;
  /** Whether the panel is showing: the shown note counts as read only while it is. */
  setVisible(visible: boolean): void;
  /**
   * Shows a note. The learner asked: it counts as read and its editor takes the focus. With `{ page: true }` the page
   * asked: nothing counts or moves the focus until the learner touches it, and a note already shown stays as the
   * learner left it, unless `anew`.
   */
  show(key: string, by?: { page: true; anew?: true }): void;
  /** The learner put the cursor in the shown note: it counts as chosen by them. */
  touch(key: string): void;
  /** Makes an idea's note (with its title) and shows it, as the learner's. */
  add(idea: IdeaId): Promise<void>;
  choose(key: string, choice: Choice): Promise<void>;
  /**
   * A sync copy becomes the note ("replace") or a section of it ("append"); either way it is dismissed and the note
   * saved.
   */
  keepCopy(key: string, name: string, how: "replace" | "append"): Promise<void>;
  /** Every note's unsaved text, against what its note was. */
  drafts(): Stash;
  /** Which ideas have a card: the same object while that does not change, so a keystroke redraws nothing. */
  noted(): ReadonlySet<string>;
  dismissCopy(key: string, name: string): void;
  /** The heartbeat of the note being read, about once a minute. */
  tick(): void;
}

interface Entry {
  card: NoteCard;
  draft: string | null;
  elsewhere: Note | null;
  saving: boolean;
  failed: boolean;
  /** The draft is in the device folder, where it stays until written or dropped. */
  backedUp: boolean;
  /** False after a write whose re-read failed: the file is read again before the next write. */
  versionKnown: boolean;
}

/**
 * What the note `key` is called where it is shown: its card's title, else the idea's, the notebook's, or "Note" for one
 * that is gone.
 */
export function noteTitle(view: NotebookView, key: string, state: SpaceState | null): string {
  return (
    view.cards.find((c) => c.key === key)?.title ??
    (state ? ideaIn(state, key)?.title : undefined) ??
    (key === SPACE_NOTEBOOK ? SPACE_NOTEBOOK_TITLE : "Note")
  );
}

export function createNotebook(deps: {
  space: SpaceHandle;
  spaceId: SpaceId;
  device: NotesDevice;
  now: () => number;
  /** Where the notes are listed from: the window's one reading of the record; the Space's handle by default. */
  list?: () => Promise<NoteCard[]>;
}): Notebook {
  const { space, spaceId, device, now } = deps;
  const list = deps.list ?? (() => space.notes.list());
  let entries = new Map<string, Entry>();
  let status: NotebookView["status"] = "loading";
  let error: string | null = null;
  let current: string = SPACE_NOTEBOOK;
  /** The learner chose the shown note themselves. Only then is it read; a default or page-chosen note is not. */
  let chosen = false;
  let visible = false;
  let revealed: NotebookView["revealed"] = null;
  let reveals = 0;
  let queue: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  let reading = new Set<string>();
  let lastStash = "";
  let restored = false;
  let noted: ReadonlySet<string> = new Set();

  const copyKey = (key: string, name: string) => `${spaceId}/${key}/${name}`;
  const textOf = (e: Entry) => e.draft ?? e.card.note.text;

  function view(): NotebookView {
    const dismissed = device.get().dismissed;
    const seen = device.get().hintSeen;
    const shown = entries.get(current);
    return {
      status,
      error,
      revealed,
      current,
      hint: shown ? hintMode(seen, shown.card.ready) : null,
      cards: [...entries.values()].map((e) => {
        const text = textOf(e);
        return {
          key: e.card.key,
          kind: e.card.kind,
          title: e.card.title,
          area: e.card.area,
          text,
          firstLine: firstLine(text),
          inherited: e.card.note.inherited && e.draft === null,
          edited: e.card.note.edited,
          ready: e.card.ready,
          save: e.saving ? "saving" : e.failed ? "failed" : e.draft !== null ? "unsaved" : "saved",
          elsewhere: e.elsewhere?.text ?? null,
          copies: e.card.note.conflicts.filter((c) => dismissed[copyKey(e.card.key, c.name)] !== hashText(c.text)),
        };
      }),
    };
  }
  let snap = view();
  function emit(): void {
    snap = view();
    const keys = [...entries.keys()].filter((k) => k !== SPACE_NOTEBOOK);
    if (keys.length !== noted.size || keys.some((k) => !noted.has(k))) noted = new Set(keys);
    for (const l of listeners) l();
  }

  const readKeys = () =>
    new Set(
      [...reading].flatMap((key) => {
        const ref = noteRefOf(key);
        if (ref === null) return [];
        return [ref === SPACE_NOTEBOOK ? spaceKey(spaceId) : ideaKey(ref.idea)];
      }),
    );

  function syncReads(): void {
    const next = new Set<string>();
    const e = entries.get(current);
    if (visible && chosen && e && !(current === SPACE_NOTEBOOK && bodyOf(textOf(e)) === "")) next.add(current);
    const fresh = [...next].filter((key) => !reading.has(key));
    const gone = [...reading].some((key) => !next.has(key));
    reading = next;
    if (fresh.length === 0 && !gone) return;
    device.update((d) => ({ ...d, reads: markOpen(d.reads, readKeys(), now()) }));
    if (fresh.some((key) => hintMode(device.get().hintSeen, entries.get(key)?.card.ready ?? false) === "line"))
      device.update((d) => ({ ...d, hintSeen: d.hintSeen + 1 }));
  }

  const enqueue = (run: () => Promise<void>): Promise<void> => (queue = queue.then(run, run));

  function merge(cards: readonly NoteCard[]): void {
    const next = new Map<string, Entry>();
    for (const card of cards) {
      const had = entries.get(card.key);
      if (!had) {
        next.set(card.key, {
          card,
          draft: null,
          elsewhere: null,
          saving: false,
          failed: false,
          backedUp: false,
          versionKnown: true,
        });
        continue;
      }
      const changed = card.note.text !== had.card.note.text;
      if (had.draft !== null && changed) {
        // The draft's base stays; the file's new text waits for the learner's choice.
        had.elsewhere = card.note;
        had.card = { ...card, note: had.card.note };
      } else {
        had.card = card;
        had.elsewhere = null;
        had.versionKnown = true;
      }
      next.set(card.key, had);
    }
    // A note that is no longer listed but has unsaved text stays, so that text is not lost.
    for (const [key, had] of entries) if (!next.has(key) && had.draft !== null) next.set(key, had);
    entries = next;
  }

  async function reread(e: Entry): Promise<Note | null> {
    try {
      return await space.notes.read(e.card.ref);
    } catch (cause) {
      error = learnerMessage(cause);
      return null;
    }
  }

  /** One write of `text` against `expected`; true if written. A refusal leaves the other text in `elsewhere`. */
  async function write(e: Entry, text: string, expected: Note): Promise<boolean> {
    e.saving = true;
    e.failed = false;
    emit();
    try {
      const done = await space.notes.write(e.card.ref, text, expected);
      const fresh = await reread(e);
      if (done) {
        e.elsewhere = null;
        const mine = e.draft ?? text;
        if (fresh && fresh.text !== text && fresh.text !== mine) {
          // Another device's change landed between the write and the read: what was written is the base, and the
          // learner's text stays theirs to keep.
          e.card = { ...e.card, note: { ...e.card.note, text, inherited: false } };
          e.versionKnown = false;
          e.draft = mine;
          e.elsewhere = fresh;
          return true;
        }
        // If the write cannot be read back, the text just written is the card's, and its version is read again later.
        if (fresh) e.card = { ...e.card, note: fresh };
        else e.card = { ...e.card, note: { ...e.card.note, text, inherited: false } };
        e.versionKnown = fresh !== null;
        if (e.draft === text || e.draft === fresh?.text) e.draft = null;
        return true;
      }
      if (fresh && fresh.text === text) {
        e.card = { ...e.card, note: fresh };
        e.elsewhere = null;
        if (e.draft === text) e.draft = null;
        return true;
      }
      if (fresh) e.elsewhere = fresh;
      return false;
    } catch (cause) {
      e.failed = true;
      error = learnerMessage(cause);
      return false;
    } finally {
      e.saving = false;
    }
  }

  /** Writes the backed-up drafts to the device folder, if that is not what is there already. */
  function persist(): Promise<void> {
    for (const e of entries.values()) e.backedUp = e.draft !== null && (e.backedUp || e.elsewhere !== null || e.failed);
    const drafts = draftsOf((e) => e.backedUp);
    const text = JSON.stringify(drafts);
    if (text !== lastStash && !(lastStash === "" && text === "{}")) {
      lastStash = text === "{}" ? "" : text;
      device.writeStash(spaceId, drafts);
    }
    return device.flush();
  }

  /** The unsaved drafts of the notes `which` takes, each against the text its note was. */
  function draftsOf(which: (e: Entry) => boolean): Stash {
    const drafts: Record<string, { text: string; base: string }> = {};
    for (const [key, e] of entries)
      if (e.draft !== null && which(e)) drafts[key] = { text: e.draft, base: hashText(e.card.note.text) };
    return drafts;
  }

  /**
   * Puts back what an earlier session kept, as a conflict if the note changed since. A draft whose note is no longer
   * listed (its file went by sync) comes back as a "Notes from" note against no file. Rejects, putting nothing back,
   * if a gone note cannot be read; the next refresh tries again.
   */
  async function restore(): Promise<string[]> {
    const back: string[] = [];
    const kept = await device.readStash(spaceId);
    const gone = Object.entries(kept).flatMap(([key, stashed]) => {
      const ref = noteRefOf(key);
      return entries.has(key) || ref === null ? [] : [{ key, ref, stashed }];
    });
    const lost = await Promise.all(gone.map(async (g) => ({ ...g, note: await space.notes.read(g.ref) })));
    for (const { key, ref, stashed, note } of lost) {
      const card: NoteCard = {
        key,
        ref,
        kind: "removed",
        title: `Notes from ${headingOf(stashed.text) || "a removed idea"}`,
        area: null,
        ready: false,
        note,
      };
      entries.set(key, {
        card,
        draft: null,
        elsewhere: null,
        saving: false,
        failed: false,
        backedUp: false,
        versionKnown: true,
      });
    }
    for (const [key, { text, base }] of Object.entries(kept)) {
      const e = entries.get(key);
      if (e === undefined || e.draft !== null || text === e.card.note.text) continue;
      e.draft = text;
      e.backedUp = true;
      if (hashText(e.card.note.text) !== base) e.elsewhere = e.card.note;
      else back.push(key);
    }
    restored = true;
    lastStash = JSON.stringify(kept);
    return back;
  }

  const notebook: Notebook = {
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    // Queued with the saves, so a list read before a save cannot land after it and put old text back.
    refresh: () =>
      enqueue(async () => {
        try {
          merge(await list());
          if (!restored) for (const key of await restore()) void notebook.save(key);
          status = "ready";
          error = null;
        } catch (cause) {
          if (status === "loading") status = "failed";
          error = learnerMessage(cause);
        }
        syncReads();
        void persist();
        emit();
      }),

    touch(key) {
      if (key !== current || chosen) return;
      chosen = true;
      syncReads();
      emit();
    },

    edit(key, text) {
      const e = entries.get(key);
      if (!e) return;
      if (key === current) chosen = true;
      // Typed back to the note or to the other device's text, nothing of the learner's is left. Not while a save is
      // writing: the note is about to change, so text typed back to the old one is still the learner's.
      e.draft = !e.saving && (text === e.card.note.text || text === e.elsewhere?.text) ? null : text;
      e.failed = false;
      if (e.draft === null && e.elsewhere) {
        e.card = { ...e.card, note: e.elsewhere };
        e.elsewhere = null;
      }
      if (e.draft === null && e.backedUp) void persist();
      syncReads();
      emit();
    },

    save: (key) =>
      enqueue(async () => {
        const e = entries.get(key);
        if (!e || e.draft === null || e.elsewhere) return;
        if (!e.versionKnown) {
          const fresh = await reread(e);
          if (fresh && fresh.text === e.card.note.text) {
            e.card = { ...e.card, note: fresh };
            e.versionKnown = true;
          } else if (fresh) {
            e.elsewhere = fresh;
            void persist();
            emit();
            return;
          } else return;
        }
        await write(e, e.draft, e.card.note);
        void persist();
        emit();
      }),
    saveAll: async () => {
      for (const e of entries.values()) if (e.draft !== null) e.backedUp = true;
      const backedUp = persist();
      // Wait for a read under way: it may restore drafts too.
      await enqueue(async () => undefined);
      await Promise.all([...entries.keys()].map((k) => notebook.save(k)));
      await backedUp;
      return [...entries.values()]
        .filter((e) => e.draft !== null)
        .map((e) => ({ key: e.card.key, title: e.card.title }));
    },
    unsaved: () => [...entries.values()].some((e) => e.draft !== null),

    setVisible(value) {
      if (visible === value) return;
      visible = value;
      syncReads();
      emit();
    },
    show(key, by) {
      if (by && !by.anew && key === current) return;
      current = key;
      chosen = !by;
      revealed = { key, n: ++reveals, focus: !by };
      syncReads();
      emit();
    },
    async add(idea) {
      try {
        await space.notes.start({ idea });
        await notebook.refresh();
        notebook.show(idea);
      } catch (cause) {
        error = learnerMessage(cause);
        emit();
      }
    },

    choose: (key, choice) =>
      enqueue(async () => {
        const e = entries.get(key);
        if (!e || !e.elsewhere || e.draft === null) return;
        const theirs = e.elsewhere;
        if (choice === "theirs") {
          e.card = { ...e.card, note: theirs };
          e.draft = null;
          e.elsewhere = null;
        } else {
          e.draft = choice === "mine" ? e.draft : keepBoth(e.draft, theirs.text);
          // Written against theirs, so a third change meanwhile is a new choice, never an overwrite.
          await write(e, e.draft, theirs);
        }
        void persist();
        emit();
      }),

    async keepCopy(key, name, how) {
      const e = entries.get(key);
      const copy = e?.card.note.conflicts.find((c) => c.name === name);
      if (!e || !copy) return;
      const text = how === "replace" ? copy.text : appendSection(textOf(e), "From a sync copy", copy.text);
      e.draft = text === e.card.note.text ? null : text;
      notebook.dismissCopy(key, name);
      await notebook.save(key);
    },
    drafts: () => draftsOf(() => true),
    noted: () => noted,
    dismissCopy(key, name) {
      const e = entries.get(key);
      const copy = e?.card.note.conflicts.find((c) => c.name === name);
      if (!copy) return;
      device.update((d) => ({ ...d, dismissed: { ...d.dismissed, [copyKey(key, name)]: hashText(copy.text) } }));
      emit();
    },

    tick() {
      if (reading.size > 0) device.update((d) => ({ ...d, reads: markOpen(d.reads, readKeys(), now()) }));
    },
  };
  return notebook;
}
