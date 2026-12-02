/**
 * A Space's notebook as the panel beside its pages shows it: one list of
 * notes (the Space notebook, then one per idea with a note, then "Notes from"
 * ideas that were removed), which one is shown, what the learner has typed
 * that is not saved yet, and everything that can go wrong with saving. One
 * session per Space, kept by the workspace while the window lives, so the
 * panel can be drawn again on another page of the Space and find its drafts
 * and the note it showed as they were.
 *
 * The rules it keeps, in one place:
 * - **A note is only ever written if it is still what was read** (notes.ts's
 *   expected write). When it is not, nothing is overwritten and the learner's
 *   text stays: the card is "changed elsewhere", with the other text beside it,
 *   and the learner chooses (`choose`): keep theirs written here, take the other
 *   device's, or keep both as two sections. No other way out writes anything.
 * - **Saving is the caller's schedule** (the core has no timers): the UI calls
 *   `edit` on every change and `save` after a pause and when the learner leaves.
 *   Saves go one at a time, so two saves of one note never race each other.
 * - **A re-read never loses a draft** (`refresh`, when the window gains the
 *   focus): a card with no draft shows the new text; a card with one, whose file
 *   changed, becomes "changed elsewhere" at once, before a save would find out.
 * - **A draft backed up stays backed up** until it is written or the learner drops it: `saveAll`, the checkpoint (the
 * panel   leaving, the window going, an export), puts every draft in the device folder before it writes any; a draft
 * that cannot   be written (changed elsewhere, a failed save) goes there as soon as that is known; the next session
 * restores them all.
 * - **Sync copies** (conflict files a sync tool left) are shown in the card until
 *   dismissed on this device; the learner keeps one, adds it to the note, or
 *   dismisses it. They are never merged.
 * - **One note is shown at a time** (`current`), and it may be an idea that has
 *   no note yet (the panel offers to start one).
 * - **Reading is recorded** (reads.ts): the shown note counts as read only while
 *   the panel is showing and only if the learner chose it themselves (picked it,
 *   asked for it from a search or "Add a note", or put the cursor in it). A note
 *   shown because it is the default, or because the page is about its idea, is
 *   not read until then. A heartbeat (`tick`) keeps the time near while it is.
 *
 * What a caller may rely on: no method throws; a failure is `error` in the view
 * (or a card's `save: "failed"`) and the draft is kept.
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
  /** The first line of the body: a preview in the note picker; empty when nothing is written under the title. */
  readonly firstLine: string;
  /** The text is another idea's, not yet this idea's own: editing makes it this one's. */
  readonly inherited: boolean;
  /**
   * When the note's file was last written, on any device (ms); null while it has none. A draft not yet saved does not
   * move it.
   */
  readonly edited: number | null;
  /** The idea has key points ready to come back (the notebook: any idea of the Space has): see `NoteCard.ready`. */
  readonly ready: boolean;
  readonly save: "saved" | "unsaved" | "saving" | "failed";
  /** The file's text when it changed under the learner's draft: the card offers the choice. Null otherwise. */
  readonly elsewhere: string | null;
  /** Conflict copies a sync tool left, not dismissed. */
  readonly copies: readonly { readonly name: string; readonly text: string }[];
}

export interface NotebookView {
  readonly status: "loading" | "ready" | "failed";
  readonly error: string | null;
  readonly cards: readonly CardView[];
  /**
   * The note shown: `SPACE_NOTEBOOK` or an idea's id, which may have no card yet (no note: the panel offers to start
   * one).
   */
  readonly current: string;
  /** The 30-minute rule's line for the shown note: shown, shrunk to an icon, or not at all. */
  readonly hint: "line" | "icon" | null;
  /** The last time a note was asked for; `n` changes every time. */
  readonly revealed: {
    readonly key: string;
    readonly n: number;
    /**
     * The learner asked for it (picked it, a search result): its editor takes the focus. Otherwise the page did, and
     * nothing moves.
     */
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
  /** Reads the notes (again, if already read): see the module's rules on drafts. */
  refresh(): Promise<void>;
  edit(key: string, text: string): void;
  /** Writes the card's draft if it has one and the file is as it was read. */
  save(key: string): Promise<void>;
  /**
   * The checkpoint (the panel leaving, the window closing, an export): puts every card's draft in the device folder at
   * once, before anything is waited for (a reload gives no time), then, after a read under way and what it restores
   * from an earlier session, writes each as `save` does. A draft in the device folder stays there until it is written
   * or the learner drops it, so the next session restores whatever this one did not finish. Answers the notes whose
   * text is still not written after (changed elsewhere, or a save that failed): what anything that reads the files now
   * would miss.
   */
  saveAll(): Promise<Unsaved[]>;
  /** Whether any card has text not yet written (for the window to ask before it goes). */
  unsaved(): boolean;
  /** Whether the panel is showing: the shown note counts as read only while it is. */
  setVisible(visible: boolean): void;
  /**
   * Shows a note (`SPACE_NOTEBOOK` or an idea's id, with a note or not). The learner asked (picked it, a search result,
   * Add a note): it counts as read and its editor takes the focus. With `{ page: true }` the page asked (an idea's page
   * shows its own note): it is shown, and nothing counts or moves the focus until the learner touches it; the note
   * already shown stays as the learner left it, unless `anew`: a page that is a view of its own (All notes' pick) shows
   * it as the page's, whatever the panel had.
   */
  show(key: string, by?: { page: true; anew?: true }): void;
  /** The learner put the cursor in the shown note: it counts as chosen by them. */
  touch(key: string): void;
  /** Makes an idea's note (with its title) and shows it, as the learner's. */
  add(idea: IdeaId): Promise<void>;
  choose(key: string, choice: Choice): Promise<void>;
  /**
   * A sync copy becomes the note ("replace") or a section of it ("append"); either way it is dismissed, and the note is
   * saved.
   */
  keepCopy(key: string, name: string, how: "replace" | "append"): Promise<void>;
  /** Every note's unsaved text, against what its note was (its Space is gone: notebooks.ts rescues it). */
  drafts(): Stash;
  /**
   * Which ideas have a card, the same object while that does not change (what the areas list reads, so a keystroke
   * redraws nothing there).
   */
  noted(): ReadonlySet<string>;
  dismissCopy(key: string, name: string): void;
  /** The heartbeat of the note being read; the UI calls it about once a minute. */
  tick(): void;
}

interface Entry {
  card: NoteCard;
  draft: string | null;
  elsewhere: Note | null;
  saving: boolean;
  failed: boolean;
  /**
   * The draft is in the device folder (a checkpoint put it there, it came back from there, or it could not be written):
   * it stays there until it is written or dropped.
   */
  backedUp: boolean;
  /**
   * The card's version is what the file is (false after a write whose re-read failed: it is read again before the next
   * write).
   */
  versionKnown: boolean;
}

/**
 * `list` is where the notes are listed from (the window's one reading of the record, so a refresh reads no Space
 * twice); the Space's handle by default.
 */
/**
 * What the note `key` is called where it is shown: its card's title; for an idea with no note yet, the idea's (once the
 * Space is read); the Space notebook's; else "Note" (a note that is gone).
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
  list?: () => Promise<NoteCard[]>;
}): Notebook {
  const { space, spaceId, device, now } = deps;
  const list = deps.list ?? (() => space.notes.list());
  let entries = new Map<string, Entry>();
  let status: NotebookView["status"] = "loading";
  let error: string | null = null;
  let current: string = SPACE_NOTEBOOK;
  /**
   * The learner chose the shown note themselves (picked, searched, cursor, typing). Only then is it read: a note shown
   * by default or by the page is not.
   */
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

  /**
   * What is being read now, for the 30-minute rule: the shown note, if the learner chose it and the panel shows,
   * written down when that changes.
   */
  function syncReads(): void {
    const next = new Set<string>();
    const e = entries.get(current);
    // A notebook with only its title has nothing in it to have read.
    if (visible && chosen && e && !(current === SPACE_NOTEBOOK && bodyOf(textOf(e)) === "")) next.add(current);
    const fresh = [...next].filter((key) => !reading.has(key));
    const gone = [...reading].some((key) => !next.has(key));
    reading = next;
    if (fresh.length === 0 && !gone) return;
    device.update((d) => ({ ...d, reads: markOpen(d.reads, readKeys(), now()) }));
    // The practice line has been "seen" once per opening, however many cards it opened.
    if (fresh.some((key) => hintMode(device.get().hintSeen, entries.get(key)?.card.ready ?? false) === "line"))
      device.update((d) => ({ ...d, hintSeen: d.hintSeen + 1 }));
  }

  /** Runs one write at a time. */
  const enqueue = (run: () => Promise<void>): Promise<void> => (queue = queue.then(run, run));

  /**
   * Folds a fresh list into the entries: drafts are kept, and a file that changed under one is the learner's choice to
   * make.
   */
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
        // What the draft was made against stays the base; the file's new text waits for the learner's choice.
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

  /** The note as the file is now, or null if it cannot be read. */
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
          // A change landed between the write and the read: the other device's. What was written is the base, and the
          // learner's text (the one just submitted, or what they typed since) stays theirs to keep: the card is
          // "changed elsewhere".
          e.card = { ...e.card, note: { ...e.card.note, text, inherited: false } };
          e.versionKnown = false;
          e.draft = mine;
          e.elsewhere = fresh;
          return true;
        }
        // The text just written is what is on disk: if it cannot be read back, that is the card's text and its version
        // is read again later.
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

  /**
   * Writes the drafts the device folder holds, if that is not what is there already: each one backed up (by `saveAll`,
   * or come back from there) or that cannot be written (changed elsewhere, a failed save), until it is written or
   * dropped.
   */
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
   * Puts back what an earlier session kept: the words, and a conflict if the note changed since they were written. A
   * draft whose note is no longer listed (its file went, by sync) comes back as a rescued note: "Notes from" its title,
   * against no file, so it is kept (and stashed) until the learner writes or drops it. Rejects, putting nothing back
   * and leaving the stash as it is, if a gone note cannot be read; the next refresh tries again.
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

    // In the queue with the saves: a list read before a save must not land after it and put old text back.
    refresh: () =>
      enqueue(async () => {
        try {
          merge(await list());
          // What was typed before the window went is written now, unless the note changed meanwhile (then it is a
          // choice).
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
      // Typed back to the note (or to what the other device wrote): nothing of the learner's is left, and nothing to
      // choose against. Not while a save is writing: the note is about to be what was sent, so text typed back to the
      // old one is the learner's.
      e.draft = !e.saving && (text === e.card.note.text || text === e.elsewhere?.text) ? null : text;
      e.failed = false;
      if (e.draft === null && e.elsewhere) {
        e.card = { ...e.card, note: e.elsewhere };
        e.elsewhere = null;
      }
      // Dropped: the device folder lets it go too.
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
      // After a read under way, and what it puts back from an earlier session: those are drafts too.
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
          // Written against what the file is now (theirs), so a third change in the meantime is a new choice, never an
          // overwrite.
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
