// "@" mentions inside a sentence: a person, a Note, or a date. Hides the stored shapes (`personMention`, `dateMention`
// in YYYY-MM-DD, and note-links.ts's `noteMention`) and how the "@" menu ranks what matches the words typed.
import { noteLinkTypes } from "@jukpo/core/note-doc";
import { Extension, mergeAttributes, Node } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import type { SuggestionOptions } from "@tiptap/suggestion";
import type { NoteSummary, Person } from "../../bridge";
import { noteDisplayTitle } from "../tree";
import { typedMenu } from "./typed-menu";

/** One row of the "@" menu; `icon` names a Lucide icon, or a Note's own icon. */
export type MentionItem = { label: string; icon: string | null } & (
  | { kind: "person"; section: "People"; person: Person }
  | { kind: "note"; section: "Notes"; noteId: string }
  | { kind: "date"; section: "Dates"; date: string }
);

export type MentionSources = {
  people: readonly Person[];
  notes: readonly NoteSummary[];
  /** The Note being edited, which the menu leaves out. */
  self: string;
  today: Date;
};

const shownPeople = 5;
const shownNotes = 8;

const personName = (person: Pick<Person, "username" | "displayName">): string =>
  person.displayName.trim() || person.username;

// A date as the Note stores it, YYYY-MM-DD in this Device's time zone, so it names the same day wherever it is read.
function storedDate(day: Date): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

function dayFrom(today: Date, offset: number): Date {
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
}

/** The day `stored` names, or undefined when it is not a real YYYY-MM-DD date. */
function parseStoredDate(stored: string): Date | undefined {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(stored);
  if (parts === null) return undefined;
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : undefined;
}

/** How a mentioned date reads, such as "December 13, 2026"; anything unreadable shows as stored. */
export function longDate(stored: string): string {
  const date = parseStoredDate(stored);
  return date === undefined
    ? stored
    : date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}

// Names starting with the words come first, then a word in them starting with it, then any other match.
function ranked<T>(all: readonly T[], words: string, names: (item: T) => string[]): T[] {
  const rank = (item: T): number | undefined => {
    const lower = names(item).map((name) => name.toLowerCase());
    if (lower.some((name) => name.startsWith(words))) return 0;
    if (lower.some((name) => name.includes(` ${words}`))) return 1;
    return lower.some((name) => name.includes(words)) ? 2 : undefined;
  };
  return all
    .map((item) => ({ item, rank: rank(item) }))
    .filter((entry): entry is { item: T; rank: number } => entry.rank !== undefined)
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ item }) => item);
}

/** What the "@" menu offers for `query`: people, then Notes, then dates, best matches first within each. */
export function matchMentions(query: string, sources: MentionSources): MentionItem[] {
  const words = query.toLowerCase().trim();
  const people = ranked(sources.people, words, (person) => [personName(person), person.username]);
  const notes = ranked(
    sources.notes.filter((note) => note.id !== sources.self).toSorted((a, b) => b.updatedAt - a.updatedAt),
    words,
    (note) => [noteDisplayTitle(note.title)],
  );
  const named = [
    { label: "Today", offset: 0 },
    { label: "Tomorrow", offset: 1 },
    { label: "Yesterday", offset: -1 },
  ].filter(({ label }) => label.toLowerCase().startsWith(words));
  const days = named.map(({ label, offset }) => ({ label, date: storedDate(dayFrom(sources.today, offset)) }));
  const typed = parseStoredDate(words);
  if (typed !== undefined) days.push({ label: longDate(words), date: words });
  return [
    ...people.slice(0, shownPeople).map((person): MentionItem => ({
      kind: "person",
      section: "People",
      person,
      label: personName(person),
      icon: "user",
    })),
    ...notes.slice(0, shownNotes).map((note): MentionItem => ({
      kind: "note",
      section: "Notes",
      noteId: note.id,
      label: noteDisplayTitle(note.title),
      icon: note.icon ?? "file-text",
    })),
    ...days.map(({ label, date }): MentionItem => ({ kind: "date", section: "Dates", date, label, icon: "calendar" })),
  ];
}

const DateMention = Node.create({
  name: "dateMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { date: { default: "", parseHTML: (element) => element.getAttribute("data-date") ?? "" } };
  },

  parseHTML: () => [{ tag: 'span[data-type="date-mention"]' }],

  renderHTML({ node, HTMLAttributes }) {
    const attributes = { "data-type": "date-mention", "data-date": node.attrs.date };
    return ["span", mergeAttributes(HTMLAttributes, attributes), `@${longDate(String(node.attrs.date))}`];
  },

  renderText: ({ node }) => `@${longDate(String(node.attrs.date))}`,
});

type PeopleOptions = {
  /** People who may read the Space, for current display names. */
  people: () => readonly Person[];
  /** Calls `redraw` whenever `people` may have changed; returns a way to stop. */
  watchPeople: (redraw: () => void) => () => void;
};

// Draws the name the person goes by now, and keeps the name it was given so it still reads right once they are gone.
function mentionedName(people: readonly Person[], attrs: Record<string, unknown>): string {
  const username = String(attrs.username ?? "");
  const known = people.find((person) => person.username === username);
  if (known !== undefined) return personName(known);
  return String(attrs.name ?? "") || username;
}

const PersonMention = Node.create<PeopleOptions>({
  name: "personMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addOptions() {
    return { people: () => [], watchPeople: () => () => {} };
  },

  addAttributes() {
    return {
      username: { default: "", parseHTML: (element) => element.getAttribute("data-username") ?? "" },
      name: { default: "", parseHTML: (element) => element.getAttribute("data-name") ?? "" },
    };
  },

  parseHTML: () => [{ tag: 'span[data-type="person-mention"]' }],

  renderHTML({ node, HTMLAttributes }) {
    const attributes = {
      "data-type": "person-mention",
      "data-username": node.attrs.username,
      "data-name": node.attrs.name,
    };
    return [
      "span",
      mergeAttributes(HTMLAttributes, attributes),
      `@${mentionedName(this.options.people(), node.attrs)}`,
    ];
  },

  renderText({ node }) {
    return `@${mentionedName(this.options.people(), node.attrs)}`;
  },

  addNodeView() {
    const { people, watchPeople } = this.options;
    return ({ node }) => {
      const dom = document.createElement("span");
      dom.dataset.type = "person-mention";
      let { attrs } = node;
      const draw = () => {
        dom.textContent = `@${mentionedName(people(), attrs)}`;
      };
      draw();
      return {
        dom,
        update: (updated) => {
          if (updated.type !== node.type) return false;
          attrs = updated.attrs;
          draw();
          return true;
        },
        destroy: watchPeople(draw),
      };
    };
  },
});

/** The `personMention` and `dateMention` nodes every Note can hold, whether or not its editor has the "@" menu. */
export const Mentions = Extension.create<PeopleOptions>({
  name: "mentions",

  addOptions() {
    return { people: () => [], watchPeople: () => () => {} };
  },

  addExtensions() {
    return [DateMention, PersonMention.configure(this.options)];
  },
});

function contentOf(item: MentionItem) {
  switch (item.kind) {
    case "person":
      return { type: "personMention", attrs: { username: item.person.username, name: personName(item.person) } };
    case "note":
      return { type: noteLinkTypes.mention, attrs: { note: item.noteId } };
    case "date":
      return { type: "dateMention", attrs: { date: item.date } };
  }
}

type MentionMenuOptions = {
  sources: () => MentionSources;
  render: SuggestionOptions<MentionItem>["render"];
};

/** Opens on "@" and shows matches through `render`; a pick becomes a mention followed by a space. */
export const MentionMenu = Extension.create<MentionMenuOptions>({
  name: "mentionMenu",

  addOptions() {
    return {
      sources: () => ({ people: [], notes: [], self: "", today: new Date() }),
      render: undefined,
    };
  },

  addProseMirrorPlugins() {
    const { sources, render } = this.options;
    return [
      typedMenu<MentionItem>({
        editor: this.editor,
        pluginKey: new PluginKey("mentionMenu"),
        char: "@",
        items: (query) => matchMentions(query, sources()),
        // A space already after the "@" words serves as the mention's own.
        command: ({ editor, range, props }) => {
          const to = editor.state.doc.textBetween(range.to, range.to + 1) === " " ? range.to + 1 : range.to;
          editor
            .chain()
            .focus()
            .insertContentAt({ from: range.from, to }, [contentOf(props), { type: "text", text: " " }])
            .run();
        },
        render,
      }),
    ];
  },
});
