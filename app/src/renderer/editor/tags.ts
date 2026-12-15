// Inline `#tag` syntax highlighting and `#` autocomplete menu in the Page editor.
// Plain text `#tag` tokens are decorated in place (no custom node) so Markdown round-tripping stays 1:1 with Obsidian.
import { findInlineTags, foldTag, isValidInlineTag } from "@jukpo/core/note-doc";
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Suggestion, type SuggestionOptions } from "@tiptap/suggestion";

/** One row of the `#` inline tag autocomplete menu. */
export type TagItem = {
  tag: string;
  label: string;
  section: "Tags" | "New tag";
  icon: string;
};

const shownTags = 8;
const validPreceding = /^$|[\s([{]$/;

/** Ranks existing Space tags matching `query` (prefix first, then substring) plus a create option for new tags. */
export function matchTags(query: string, existingTags: readonly string[]): TagItem[] {
  const clean = query.replace(/^#+/, "").trim().normalize("NFC");
  const folded = foldTag(clean);
  const prefix: string[] = [];
  const contains: string[] = [];
  let exact = false;

  for (const tag of existingTags) {
    if (!isValidInlineTag(tag)) continue;
    const tagFolded = foldTag(tag);
    if (tagFolded === folded) exact = true;
    if (folded.length === 0 || tagFolded.startsWith(folded)) {
      prefix.push(tag);
    } else if (tagFolded.includes(folded)) {
      contains.push(tag);
    }
  }

  const items: TagItem[] = [...prefix, ...contains].slice(0, shownTags).map((tag) => ({
    tag,
    label: `#${tag}`,
    section: "Tags",
    icon: "tag",
  }));

  if (clean.length > 0 && !exact && isValidInlineTag(clean)) {
    items.push({ tag: clean, label: `Create #${clean}`, section: "New tag", icon: "plus" });
  }

  return items;
}

function buildTagDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") return false;
    if (!node.isTextblock) return true;

    let run = "";
    const offsets: { textOffset: number; docPos: number; length: number }[] = [];

    node.forEach((child, childOffset) => {
      if (!child.isText || child.text === undefined) {
        run += "\ufffc";
        return;
      }
      const excluded = child.marks.some((mark) => mark.type.name === "code" || mark.type.name === "link");
      if (excluded) {
        // Sentinel keeps text right after inline code/link from matching `^`.
        run += "\ufffc";
        return;
      }
      offsets.push({ textOffset: run.length, docPos: pos + 1 + childOffset, length: child.text.length });
      run += child.text;
    });

    for (const match of findInlineTags(run)) {
      const from = mapOffset(offsets, match.start);
      const to = mapOffset(offsets, match.end);
      if (from !== undefined && to !== undefined && to > from) {
        decorations.push(Decoration.inline(from, to, { class: "inline-tag" }));
      }
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

function mapOffset(
  segments: readonly { textOffset: number; docPos: number; length: number }[],
  offset: number,
): number | undefined {
  for (const segment of segments) {
    if (offset >= segment.textOffset && offset <= segment.textOffset + segment.length) {
      return segment.docPos + (offset - segment.textOffset);
    }
  }
  return undefined;
}

type TagMenuOptions = {
  /** Cached tags for synchronous `shouldShow` checks; refreshed per `#` menu session via `loadTags`. */
  tags: () => readonly string[];
  /** Fetches fresh Space tags once when a `#` autocomplete session starts. */
  loadTags?: () => Promise<readonly string[]>;
  render: SuggestionOptions<TagItem>["render"];
};

/** Decorates valid inline `#tags` and opens a `#` autocomplete menu once a tag prefix is typed. */
export const InlineTags = Extension.create<TagMenuOptions>({
  name: "inlineTags",

  addOptions() {
    return {
      tags: () => [],
      loadTags: undefined,
      render: undefined,
    };
  },

  addProseMirrorPlugins() {
    const { tags, loadTags, render } = this.options;
    const highlightKey = new PluginKey<DecorationSet>("inlineTagsHighlight");
    const highlightPlugin = new Plugin<DecorationSet>({
      key: highlightKey,
      state: {
        init: (_, state) => buildTagDecorations(state.doc),
        apply: (tr, old) => (tr.docChanged ? buildTagDecorations(tr.doc) : old),
      },
      props: {
        decorations(state) {
          return highlightKey.getState(state);
        },
      },
    });

    // Snapshot Space tags once per `#` session so split-pane edits show up immediately without half-typed self-matches.
    let sessionTags: readonly string[] | undefined;
    let sessionPromise: Promise<readonly string[]> | undefined;

    const wrappedRender: SuggestionOptions<TagItem>["render"] =
      render === undefined
        ? undefined
        : () => {
            const inner = render();
            return {
              ...inner,
              onExit(props) {
                sessionTags = undefined;
                sessionPromise = undefined;
                inner.onExit?.(props);
              },
            };
          };

    const suggestionPlugin = Suggestion<TagItem>({
      editor: this.editor,
      pluginKey: new PluginKey("tagMenu"),
      char: "#",
      allowSpaces: false,
      allowedPrefixes: null,
      allow: ({ state, range }) => {
        const $from = state.doc.resolve(range.from);
        if ($from.parent.type.name === "codeBlock") return false;
        if ($from.marks().some((mark) => mark.type.name === "code" || mark.type.name === "link")) return false;
        const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
        const charBefore = textBefore.slice(-1);
        return validPreceding.test(charBefore);
      },
      shouldShow: ({ query, editor }) => {
        if (query.length === 0 || query.startsWith("#")) return false;
        if (editor.isActive("codeBlock") || editor.isActive("code") || editor.isActive("link")) return false;
        return matchTags(query, sessionTags ?? tags()).length > 0;
      },
      items: async ({ query }) => {
        if (sessionTags === undefined && loadTags !== undefined) {
          sessionPromise ??= loadTags()
            .then((loaded) => {
              sessionTags = loaded;
              return loaded;
            })
            .catch(() => tags());
          await sessionPromise;
        }
        return matchTags(query, sessionTags ?? tags());
      },
      command: ({ editor, range, props }) => {
        const next = editor.state.doc.resolve(range.to).nodeAfter;
        const after = next?.isText === true ? (next.text ?? "") : "";
        const trailing = after.startsWith(" ") ? "" : " ";
        editor.chain().focus().insertContentAt(range, `#${props.tag}${trailing}`).run();
      },
      render: wrappedRender,
    });

    return [highlightPlugin, suggestionPlugin];
  },
});
