// "[[" wikilink menu and command for inserting inline links to other Notes in the active Space.
// Ranks Notes by prefix, word-start, then substring match, and consumes any trailing "]]" after the selection.
import { noteLinkTypes } from "@jukpo/core/note-doc";
import { Extension, type JSONContent } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import type { SuggestionOptions } from "@tiptap/suggestion";
import type { NoteSummary } from "../../bridge";
import { noteDisplayTitle } from "../tree";
import { typedMenu } from "./typed-menu";

/** One row of the "[[" Note-link menu. */
export type MentionItem = {
  kind: "note";
  section: "Notes";
  noteId: string;
  label: string;
  icon: string | null;
};

export type MentionSources = {
  notes: readonly NoteSummary[];
  /** The Note being edited, which the menu leaves out. */
  self: string;
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    mentionMenu: {
      /** Links to the Note `noteId` inline at the cursor, followed by a space to type on from. */
      insertNoteLink: (noteId: string) => ReturnType;
    };
  }
}

const shownNotes = 8;

const noteLink = (noteId: string): JSONContent[] => [
  { type: noteLinkTypes.mention, attrs: { note: noteId } },
  { type: "text", text: " " },
];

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

/** Notes matching `query`, newest first within each match tier. */
export function matchMentions(query: string, sources: MentionSources): MentionItem[] {
  const words = query.toLowerCase().trim();
  const notes = ranked(
    sources.notes.filter((note) => note.id !== sources.self).toSorted((a, b) => b.updatedAt - a.updatedAt),
    words,
    (note) => [noteDisplayTitle(note.title)],
  );
  return notes.slice(0, shownNotes).map((note): MentionItem => ({
    kind: "note",
    section: "Notes",
    noteId: note.id,
    label: noteDisplayTitle(note.title),
    icon: note.icon ?? "file-text",
  }));
}

type MentionMenuOptions = {
  sources: () => MentionSources;
  render: SuggestionOptions<MentionItem>["render"];
};

/** Opens on "[[" and shows matching Notes through `render`; a pick, or `insertNoteLink`, inserts a `noteMention`. */
export const MentionMenu = Extension.create<MentionMenuOptions>({
  name: "mentionMenu",

  addOptions() {
    return {
      sources: () => ({ notes: [], self: "" }),
      render: undefined,
    };
  },

  addCommands() {
    return {
      insertNoteLink:
        (noteId) =>
        ({ commands }) =>
          commands.insertContent(noteLink(noteId)),
    };
  },

  addProseMirrorPlugins() {
    const { sources, render } = this.options;
    return [
      typedMenu<MentionItem>({
        editor: this.editor,
        pluginKey: new PluginKey("mentionMenu"),
        char: "[[",
        items: (query) => matchMentions(query, sources()),
        command: ({ editor, range, props }) => {
          // Only text right after the query is consumed, never a Note link or line break that follows it.
          const next = editor.state.doc.resolve(range.to).nodeAfter;
          const after = next?.isText === true ? (next.text ?? "") : "";
          const to = after.startsWith("]]") ? range.to + 2 : after.startsWith(" ") ? range.to + 1 : range.to;
          editor.chain().focus().insertContentAt({ from: range.from, to }, noteLink(props.noteId)).run();
        },
        render,
      }),
    ];
  },
});
