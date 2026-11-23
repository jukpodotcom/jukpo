/**
 * A Space's notebook as the panel beside its pages shows it: one list of
 * cards (the Space notebook, then one per idea with a note, then "Notes from"
 * ideas that were removed), what the learner has typed that is not saved yet,
 * which cards are open, and everything that can go wrong with saving. One
 * session per Space, kept by the workspace while the window lives, so the
 * panel can be drawn again on another page of the Space and find its drafts,
 * open cards and scroll as they were.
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
 * - **Sync copies** (conflict files a sync tool left) are shown in the card until
 *   dismissed on this device; the learner keeps one, adds it to the note, or
 *   dismisses it. They are never merged.
 * - **Reading is recorded** (reads.ts): a card counts as read while it is open and
 *   the panel is showing, with a heartbeat (`tick`) while it stays open.
 *
 * What a caller may rely on: no method throws; a failure is `error` in the view
 * (or a card's `save: "failed"`) and the draft is kept.
 */
import type { IdeaId, SpaceId } from "./ids";
import { appendSection, bodyOf, firstLine, keepBoth } from "./note-text";
import type { NoteCard } from "./notes";
import type { Note } from "./notes";
import type { NotesDevice } from "./notes-device";
import { hashText } from "./sha256";
import { hintMode, ideaKey, markOpen, spaceKey } from "./reads";
import type { SpaceHandle } from "./space";

export interface CardView {
  readonly key: string;
  readonly kind: NoteCard["kind"];
  readonly title: string;
  readonly area: string | null;
  /** What the learner sees: their draft, or the note. */
  readonly text: string;
  /** The first line of the body, for a closed card. */
  readonly firstLine: string;
  readonly open: boolean;
  /** The text is another idea's, not yet this idea's own: editing makes it this one's. */
  readonly inherited: boolean;
  readonly save: "saved" | "unsaved" | "saving" | "failed";
  /** The file's text when it changed under the learner's draft: the card offers the choice. Null otherwise. */
  readonly elsewhere: string | null;
  /** Conflict copies a sync tool left, not dismissed. */
  readonly copies: readonly { readonly name: string; readonly text: string }[];
  /** The 30-minute rule's line for this card: shown, shrunk to an icon, or not at all. */
  readonly hint: "line" | "icon" | null;
}

export interface NotebookView {
  readonly status: "loading" | "ready" | "failed";
  readonly error: string | null;
  readonly cards: readonly CardView[];
  /** A card to bring into view; `n` changes every time, so asking twice scrolls twice. */
  readonly revealed: { readonly key: string; readonly n: number; /** The learner asked for it (a jump, a search result): its editor takes the focus. Otherwise the page did, and nothing moves. */ readonly focus: boolean } | null;
}

export type Choice = "mine" | "theirs" | "both";

export interface Notebook {
  snapshot(): NotebookView;
  subscribe(listener: () => void): () => void;
  /** Reads the notes (again, if already read): see the module's rules on drafts. */
  refresh(): Promise<void>;
  edit(key: string, text: string): void;
  /** Writes the card's draft if it has one and the file is as it was read. */
  save(key: string): Promise<void>;
  saveAll(): Promise<void>;
  /** Whether any card has text not yet written (for the window to ask before it goes). */
  unsaved(): boolean;
  setOpen(key: string, open: boolean): void;
  /** Whether the panel is showing: an open card counts as read only while it is. */
  setVisible(visible: boolean): void;
  /**
   * Opens the card and asks for it to be brought into view. The learner asked (a jump, a search result, Add a note): the card
   * counts as read and its editor takes the focus. With `{ page: true }` the page asked (an idea's page shows its own note): the
   * card is shown and scrolled to, and nothing counts or moves the focus until the learner touches it.
   */
  reveal(key: string, by?: { page: true }): void;
  /** The learner put the cursor in the card: it counts as opened by them. */
  touch(key: string): void;
  /** Makes an idea's note (with its title), opens it and brings it into view. */
  add(idea: IdeaId): Promise<void>;
  choose(key: string, choice: Choice): Promise<void>;
  /** A sync copy becomes the note ("replace") or a section of it ("append"); either way it is dismissed, and the note is saved. */
  keepCopy(key: string, name: string, how: "replace" | "append"): Promise<void>;
  /** Which cards the learner can see in the panel (null: no word, all count). Only those that are open and in view count as read. */
  setInView(keys: ReadonlySet<string> | null): void;
  /**
   * Keeps every unsaved draft in the device folder (the window is about to go): `saveAll` first, then this, for what could
   * not be written. A draft that cannot be written (changed elsewhere, a failed save) is kept as soon as that is known,
   * without this. The next session restores them.
   */
  stash(): Promise<void>;
  /** The Space is gone: its unsaved text is kept in the device folder's `orphans`, and its stash removed. True if there was any. */
  orphan(): Promise<boolean>;
  /** Which ideas have a card, the same object while that does not change (what the areas list reads, so a keystroke redraws nothing there). */
  noted(): ReadonlySet<string>;
  dismissCopy(key: string, name: string): void;
  /** The heartbeat of an open card; the UI calls it about once a minute. */
  tick(): void;
  /** Where the panel was scrolled: the UI's, kept here so it survives the panel being drawn again. */
  scrolled(): number;
  scrollTo(top: number): void;
}

interface Entry {
  card: NoteCard;
  draft: string | null;
  elsewhere: Note | null;
  saving: boolean;
  failed: boolean;
  /** The card's version is what the file is (false after a write whose re-read failed: it is read again before the next write). */
  versionKnown: boolean;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function createNotebook(deps: { space: SpaceHandle; spaceId: SpaceId; device: NotesDevice; now: () => number }): Notebook {
  const { space, spaceId, device, now } = deps;
  let entries = new Map<string, Entry>();
  let status: NotebookView["status"] = "loading";
  let error: string | null = null;
  const open = new Set<string>(["space"]);
  /** The cards the learner opened themselves (header, jump, search, cursor, typing). Only these are read: a card that is open because the page or the default left it so is not. */
  const opened = new Set<string>();
  let visible = false;
  let revealed: NotebookView["revealed"] = null;
  let reveals = 0;
  let queue: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  let reading = new Set<string>();
  let scroll = 0;
  let inView: ReadonlySet<string> | null = null;
  let lastStash = "";
  let restored = false;
  let noted: ReadonlySet<string> = new Set();

  const copyKey = (key: string, name: string) => `${spaceId}/${key}/${name}`;
  const textOf = (e: Entry) => e.draft ?? e.card.note.text;

  function view(): NotebookView {
    const dismissed = device.get().dismissed;
    const seen = device.get().hintSeen;
    return {
      status,
      error,
      revealed,
      cards: [...entries.values()].map((e) => {
        const text = textOf(e);
        const isOpen = open.has(e.card.key);
        return {
          key: e.card.key,
          kind: e.card.kind,
          title: e.card.title,
          area: e.card.area,
          text,
          firstLine: firstLine(text),
          open: isOpen,
          inherited: e.card.note.inherited && e.draft === null,
          save: e.saving ? "saving" : e.failed ? "failed" : e.draft !== null ? "unsaved" : "saved",
          elsewhere: e.elsewhere?.text ?? null,
          copies: e.card.note.conflicts.filter((c) => dismissed[copyKey(e.card.key, c.name)] !== hashText(c.text)),
          hint: isOpen ? hintMode(seen, e.card.ready) : null,
        };
      }),
    };
  }
  let snap = view();
  function emit(): void {
    snap = view();
    const keys = [...entries.keys()].filter((k) => k !== "space");
    if (keys.length !== noted.size || keys.some((k) => !noted.has(k))) noted = new Set(keys);
    for (const l of listeners) l();
  }

  const readKey = (key: string) => (key === "space" ? spaceKey(spaceId) : ideaKey(key as IdeaId));
  const readKeys = () => new Set([...reading].map(readKey));

  /** What is being read now, for the 30-minute rule: the open cards, while the panel shows, written down when that changes. */
  function syncReads(): void {
    const next = new Set<string>();
    if (visible) {
      for (const key of open) {
        if (!opened.has(key)) continue;
        const e = entries.get(key);
        if (!e || (inView && !inView.has(key))) continue;
        // A notebook with only its title has nothing in it to have read.
        if (key === "space" && bodyOf(textOf(e)) === "") continue;
        next.add(key);
      }
    }
    const fresh = [...next].filter((key) => !reading.has(key));
    const gone = [...reading].some((key) => !next.has(key));
    reading = next;
    if (fresh.length === 0 && !gone) return;
    device.update((d) => ({ ...d, reads: markOpen(d.reads, readKeys(), now()) }));
    // The practice line has been "seen" once per opening, however many cards it opened.
    if (fresh.some((key) => hintMode(device.get().hintSeen, entries.get(key)!.card.ready) === "line")) device.update((d) => ({ ...d, hintSeen: d.hintSeen + 1 }));
  }

  /** Runs one write at a time. */
  const enqueue = (run: () => Promise<void>): Promise<void> => (queue = queue.then(run, run));

  /** Folds a fresh list into the entries: drafts are kept, and a file that changed under one is the learner's choice to make. */
  function merge(cards: readonly NoteCard[]): void {
    const next = new Map<string, Entry>();
    for (const card of cards) {
      const had = entries.get(card.key);
      if (!had) {
        next.set(card.key, { card, draft: null, elsewhere: null, saving: false, failed: false, versionKnown: true });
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
      return await space.readNote(e.card.ref);
    } catch (cause) {
      error = messageOf(cause);
      return null;
    }
  }

  /** One write of `text` against `expected`; true if written. A refusal leaves the other text in `elsewhere`. */
  async function write(e: Entry, text: string, expected: Note): Promise<boolean> {
    e.saving = true;
    e.failed = false;
    emit();
    try {
      const done = await space.writeNote(e.card.ref, text, expected);
      const fresh = await reread(e);
      if (done) {
        // The text just written is what is on disk: if it cannot be read back, that is the card's text and its version is read again later.
        if (fresh) e.card = { ...e.card, note: fresh };
        else e.card = { ...e.card, note: { ...e.card.note, text, inherited: false } };
        e.versionKnown = fresh !== null;
        e.elsewhere = null;
        if (e.draft === text) e.draft = null;
        // A change that landed between the write and the read is the other device's: the learner's text is theirs to keep.
        if (fresh && fresh.text !== text && e.draft !== null) e.elsewhere = fresh;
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
      error = messageOf(cause);
      return false;
    } finally {
      e.saving = false;
    }
  }

  /** Writes the unsaved drafts that cannot go to the record (or all of them) to the device folder, if that is not what is there already. */
  function persist(all: boolean): Promise<void> {
    const drafts: Record<string, { text: string; base: string }> = {};
    for (const [key, e] of entries) if (e.draft !== null && (all || e.elsewhere !== null || e.failed)) drafts[key] = { text: e.draft, base: hashText(e.card.note.text) };
    const text = JSON.stringify(drafts);
    if (text !== lastStash && !(lastStash === "" && text === "{}")) {
      lastStash = text === "{}" ? "" : text;
      device.writeStash(spaceId, drafts);
    }
    return device.flush();
  }

  /** Puts back what an earlier session kept: the words, and a conflict if the note changed since they were written. */
  async function restore(): Promise<string[]> {
    restored = true;
    const back: string[] = [];
    const kept = await device.readStash(spaceId);
    for (const [key, { text, base }] of Object.entries(kept)) {
      const e = entries.get(key);
      if (!e || e.draft !== null || text === e.card.note.text) continue;
      e.draft = text;
      if (hashText(e.card.note.text) !== base) e.elsewhere = e.card.note;
      else back.push(key);
    }
    lastStash = JSON.stringify(kept);
    return back;
  }

  const notebook: Notebook = {
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    scrolled: () => scroll,
    scrollTo: (top) => void (scroll = top),

    // In the queue with the saves: a list read before a save must not land after it and put old text back.
    refresh: () =>
      enqueue(async () => {
        try {
          merge(await space.notes());
          // What was typed before the window went is written now, unless the note changed meanwhile (then it is a choice).
          if (!restored) for (const key of await restore()) void notebook.save(key);
          status = "ready";
          error = null;
        } catch (cause) {
          if (status === "loading") status = "failed";
          error = messageOf(cause);
        }
        syncReads();
        void persist(false);
        emit();
      }),

    touch(key) {
      if (!open.has(key) || opened.has(key)) return;
      opened.add(key);
      syncReads();
      emit();
    },

    edit(key, text) {
      const e = entries.get(key);
      if (!e) return;
      opened.add(key);
      // Typed back to the note (or to what the other device wrote): nothing of the learner's is left, and nothing to choose against.
      e.draft = text === e.card.note.text || text === e.elsewhere?.text ? null : text;
      e.failed = false;
      if (e.draft === null && e.elsewhere) {
        e.card = { ...e.card, note: e.elsewhere };
        e.elsewhere = null;
      }
      if (key === "space") syncReads();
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
            void persist(false);
            emit();
            return;
          } else return;
        }
        await write(e, e.draft, e.card.note);
        void persist(false);
        emit();
      }),
    saveAll: async () => {
      await Promise.all([...entries.keys()].map((k) => notebook.save(k)));
    },
    unsaved: () => [...entries.values()].some((e) => e.draft !== null),

    setOpen(key, value) {
      if (value) {
        open.add(key);
        opened.add(key);
      } else {
        open.delete(key);
        opened.delete(key);
      }
      syncReads();
      emit();
    },
    setVisible(value) {
      if (visible === value) return;
      visible = value;
      syncReads();
      emit();
    },
    reveal(key, by) {
      open.add(key);
      if (!by) opened.add(key);
      revealed = { key, n: ++reveals, focus: !by };
      syncReads();
      emit();
    },
    async add(idea) {
      try {
        await space.startNote({ idea });
        await notebook.refresh();
        notebook.reveal(idea);
      } catch (cause) {
        error = messageOf(cause);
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
          // Written against what the file is now (theirs), so a third change in the meantime is a new choice, never an overwrite.
          await write(e, e.draft, theirs);
        }
        void persist(false);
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
    setInView(keys) {
      inView = keys;
      syncReads();
    },
    stash: () => persist(true),
    async orphan() {
      const drafts: Record<string, { text: string; base: string }> = {};
      for (const [key, e] of entries) if (e.draft !== null) drafts[key] = { text: e.draft, base: hashText(e.card.note.text) };
      if (Object.keys(drafts).length === 0) return false;
      device.writeOrphan(spaceId, drafts);
      device.writeStash(spaceId, {});
      await device.flush();
      return true;
    },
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
