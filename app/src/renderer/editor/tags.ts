// Inline `#tag` syntax highlighting and `#` autocomplete menu in the Page editor.
// Plain text `#tag` tokens are decorated in place (no custom node) so Markdown round-tripping stays 1:1 with Obsidian.
import { findInlineTags } from "@jukpo/core/note-doc";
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
  const lower = clean.toLowerCase();
  const prefix: string[] = [];
  const contains: string[] = [];
  let exact = false;

  for (const tag of existingTags) {
    const tagLower = tag.toLowerCase();
    if (tagLower === lower) exact = true;
    if (lower.length === 0 || tagLower.startsWith(lower)) {
      prefix.push(tag);
    } else if (tagLower.includes(lower)) {
      contains.push(tag);
    }
  }

  const items: TagItem[] = [...prefix, ...contains].slice(0, shownTags).map((tag) => ({
    tag,
    label: `#${tag}`,
    section: "Tags",
    icon: "tag",
  }));

  if (clean.length > 0 && !exact) {
    const parsed = findInlineTags(`#${clean}`);
    if (parsed.length === 1 && parsed[0]?.tag.toLowerCase() === lower) {
      items.push({ tag: parsed[0].tag, label: `Create #${parsed[0].tag}`, section: "New tag", icon: "plus" });
    }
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

    const flush = () => {
      if (run.length === 0) return;
      for (const match of findInlineTags(run)) {
        const from = mapOffset(offsets, match.start);
        const to = mapOffset(offsets, match.end);
        if (from !== undefined && to !== undefined && to > from) {
          decorations.push(Decoration.inline(from, to, { class: "inline-tag" }));
        }
      }
      run = "";
      offsets.length = 0;
    };

    node.forEach((child, childOffset) => {
      if (!child.isText || child.text === undefined) {
        flush();
        return;
      }
      const excluded = child.marks.some((mark) => mark.type.name === "code" || mark.type.name === "link");
      if (excluded) {
        flush();
        return;
      }
      offsets.push({ textOffset: run.length, docPos: pos + 1 + childOffset, length: child.text.length });
      run += child.text;
    });
    flush();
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
  tags: () => readonly string[];
  render: SuggestionOptions<TagItem>["render"];
};

/** Decorates valid inline `#tags` and opens a `#` autocomplete menu once a tag prefix is typed. */
export const InlineTags = Extension.create<TagMenuOptions>({
  name: "inlineTags",

  addOptions() {
    return {
      tags: () => [],
      render: undefined,
    };
  },

  addProseMirrorPlugins() {
    const { tags, render } = this.options;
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

    const suggestionPlugin = Suggestion<TagItem>({
      editor: this.editor,
      pluginKey: new PluginKey("tagMenu"),
      char: "#",
      allowSpaces: false,
      allow: ({ state, range }) => {
        const $from = state.doc.resolve(range.from);
        if ($from.parent.type.name === "codeBlock") return false;
        if ($from.marks().some((mark) => mark.type.name === "code" || mark.type.name === "link")) return false;
        const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
        const charBefore = textBefore.slice(-1);
        return validPreceding.test(charBefore);
      },
      shouldShow: ({ query, editor }) =>
        query.length > 0 &&
        !query.startsWith("#") &&
        !editor.isActive("codeBlock") &&
        !editor.isActive("code") &&
        !editor.isActive("link"),
      items: ({ query }) => matchTags(query, tags()),
      command: ({ editor, range, props }) => {
        const next = editor.state.doc.resolve(range.to).nodeAfter;
        const after = next?.isText === true ? (next.text ?? "") : "";
        const trailing = after.startsWith(" ") ? "" : " ";
        editor.chain().focus().insertContentAt(range, `#${props.tag}${trailing}`).run();
      },
      render,
    });

    return [highlightPlugin, suggestionPlugin];
  },
});
