// "[[" wikilink menu and command for inserting inline links to Pages, headings, and block IDs in the active Space.
// Supports `[[Page`, `[[Page|alias`, `[[#Heading`, `[[#^block-id`, `[[Page#Heading`, and `[[Page#^block-id`.
import { noteLinkTypes } from "@jukpo/core/note-doc";
import type { NoteBlockAnchor, NoteHeading } from "@jukpo/core/wikilinks";
import { Extension, type JSONContent } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import type { SuggestionOptions } from "@tiptap/suggestion";
import type { NoteSummary } from "../../bridge";
import { noteDisplayTitle, resolveNoteByTitle } from "../tree";
import { typedMenu } from "./typed-menu";

/** One row of the "[[" Note-link menu. */
export type MentionItem =
  | {
      kind: "note";
      section: "Pages";
      noteId: string;
      alias: string | null;
      label: string;
      icon: string | null;
    }
  | {
      kind: "heading";
      section: "Headings";
      noteId: string | null;
      heading: string;
      alias: string | null;
      label: string;
      icon: string | null;
    }
  | {
      kind: "block";
      section: "Blocks";
      noteId: string | null;
      blockId: string;
      alias: string | null;
      label: string;
      icon: string | null;
    };

export type PageAnchors = {
  headings: readonly NoteHeading[];
  blockIds: readonly NoteBlockAnchor[];
};

export type MentionSources = {
  notes: readonly NoteSummary[];
  /** The Note being edited, which plain page results leave out. */
  self: string;
  /** Headings and block IDs in the current Page, for `[[#...` and `[[#^...` (lazy so `doc.blocks` runs only on `#`). */
  selfAnchors?: PageAnchors | (() => PageAnchors);
};

/** Maps a picked `MentionItem` to the arguments expected by `insertNoteLink`. */
export function mentionItemLinkArgs(item: MentionItem): {
  noteId: string | null;
  options: { alias: string | null; heading?: string | null; blockId?: string | null };
} {
  if (item.kind === "note") return { noteId: item.noteId, options: { alias: item.alias } };
  if (item.kind === "heading") return { noteId: item.noteId, options: { heading: item.heading, alias: item.alias } };
  return { noteId: item.noteId, options: { blockId: item.blockId, alias: item.alias } };
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    mentionMenu: {
      /** Links to the Note `noteId` inline at the cursor, followed by a space to type on from. */
      insertNoteLink: (
        noteId: string | null,
        options?: { alias?: string | null; heading?: string | null; blockId?: string | null },
      ) => ReturnType;
    };
  }
}

const shownNotes = 8;

const noteLink = (
  noteId: string | null,
  options?: { alias?: string | null; heading?: string | null; blockId?: string | null },
): JSONContent[] => [
  {
    type: noteLinkTypes.mention,
    attrs: {
      note: noteId,
      alias: options?.alias ?? null,
      heading: options?.heading ?? null,
      blockId: options?.blockId ?? null,
    },
  },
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

function matchAnchorItems(
  anchorQuery: string,
  noteId: string | null,
  alias: string | null,
  anchors: PageAnchors,
): MentionItem[] {
  if (anchorQuery.startsWith("^")) {
    const words = anchorQuery.slice(1).toLowerCase().trim();
    return ranked(anchors.blockIds, words, (item) => [item.blockId, item.preview])
      .slice(0, shownNotes)
      .map((item): MentionItem => ({
        kind: "block",
        section: "Blocks",
        noteId,
        blockId: item.blockId,
        alias,
        label: item.preview === "" ? `^${item.blockId}` : `^${item.blockId} — ${item.preview}`,
        icon: "hash",
      }));
  }
  const words = anchorQuery.toLowerCase().trim();
  return ranked(anchors.headings, words, (item) => [item.text])
    .slice(0, shownNotes)
    .map((item): MentionItem => ({
      kind: "heading",
      section: "Headings",
      noteId,
      heading: item.text,
      alias,
      label: item.text,
      icon: "hash",
    }));
}

/** Notes, headings, or block IDs matching `query`, newest first within each match tier for Pages. */
export function matchMentions(query: string, sources: MentionSources, targetAnchors?: PageAnchors): MentionItem[] {
  const pipe = query.indexOf("|");
  const destination = pipe === -1 ? query : query.slice(0, pipe);
  const rawAlias = pipe === -1 ? "" : query.slice(pipe + 1).trim();
  const alias = rawAlias === "" ? null : rawAlias;

  const hash = destination.indexOf("#");
  if (hash !== -1) {
    const targetTitle = destination.slice(0, hash).trim();
    const anchorQuery = destination.slice(hash + 1);
    if (targetTitle === "") {
      const own = typeof sources.selfAnchors === "function" ? sources.selfAnchors() : sources.selfAnchors;
      return matchAnchorItems(anchorQuery, null, alias, own ?? { headings: [], blockIds: [] });
    }
    const target = resolveNoteByTitle(sources.notes, targetTitle);
    if (target === undefined || targetAnchors === undefined) return [];
    return matchAnchorItems(anchorQuery, target.id, alias, targetAnchors);
  }

  const words = destination.toLowerCase().trim();
  const notes = ranked(
    sources.notes.filter((note) => note.id !== sources.self).toSorted((a, b) => b.updatedAt - a.updatedAt),
    words,
    (note) => [noteDisplayTitle(note.title)],
  );
  return notes.slice(0, shownNotes).map((note): MentionItem => ({
    kind: "note",
    section: "Pages",
    noteId: note.id,
    alias,
    label: noteDisplayTitle(note.title),
    icon: note.icon ?? "file-text",
  }));
}

type MentionMenuOptions = {
  sources: () => MentionSources;
  loadAnchors?: (noteId: string) => Promise<PageAnchors>;
  render: SuggestionOptions<MentionItem>["render"];
};

/** Opens on "[[" and shows matching Notes, headings, or block IDs through `render`. */
export const MentionMenu = Extension.create<MentionMenuOptions>({
  name: "mentionMenu",

  addOptions() {
    return {
      sources: () => ({ notes: [], self: "" }),
      loadAnchors: undefined,
      render: undefined,
    };
  },

  addCommands() {
    return {
      insertNoteLink:
        (noteId, options) =>
        ({ commands }) =>
          commands.insertContent(noteLink(noteId, options)),
    };
  },

  addProseMirrorPlugins() {
    const { sources, loadAnchors, render } = this.options;
    const anchorCache = new Map<string, Promise<PageAnchors>>();
    const cachedAnchors = (targetId: string): Promise<PageAnchors> => {
      const existing = anchorCache.get(targetId);
      if (existing !== undefined) return existing;
      if (loadAnchors === undefined) return Promise.resolve({ headings: [], blockIds: [] });
      const pending = loadAnchors(targetId).catch((): PageAnchors => ({ headings: [], blockIds: [] }));
      anchorCache.set(targetId, pending);
      return pending;
    };
    const wrappedRender: SuggestionOptions<MentionItem>["render"] =
      render === undefined
        ? undefined
        : () => {
            const inner = render();
            return {
              ...inner,
              onExit: (props) => {
                anchorCache.clear();
                inner.onExit?.(props);
              },
            };
          };
    return [
      typedMenu<MentionItem>({
        editor: this.editor,
        pluginKey: new PluginKey("mentionMenu"),
        char: "[[",
        canContinue: (query) => {
          const pipe = query.indexOf("|");
          const dest = pipe === -1 ? query : query.slice(0, pipe);
          const hash = dest.indexOf("#");
          if (hash > 0) return resolveNoteByTitle(sources().notes, dest.slice(0, hash).trim()) !== undefined;
          return matchMentions(query, sources()).length > 0;
        },
        items: async (query) => {
          const current = sources();
          const pipe = query.indexOf("|");
          const destination = pipe === -1 ? query : query.slice(0, pipe);
          const hash = destination.indexOf("#");
          if (hash > 0 && loadAnchors !== undefined) {
            const target = resolveNoteByTitle(current.notes, destination.slice(0, hash).trim());
            if (target !== undefined) {
              const anchors = await cachedAnchors(target.id);
              return matchMentions(query, sources(), anchors);
            }
          }
          return matchMentions(query, current);
        },
        command: ({ editor, range, props }) => {
          // Only text right after the query is consumed, never a Note link or line break that follows it.
          const next = editor.state.doc.resolve(range.to).nodeAfter;
          const after = next?.isText === true ? (next.text ?? "") : "";
          const to = after.startsWith("]]") ? range.to + 2 : after.startsWith(" ") ? range.to + 1 : range.to;
          const { noteId, options } = mentionItemLinkArgs(props);
          editor.chain().focus().insertContentAt({ from: range.from, to }, noteLink(noteId, options)).run();
        },
        render: wrappedRender,
      }),
    ];
  },
});
