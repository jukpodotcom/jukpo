// The "/" menu and the text styles a Block can be turned into: which Blocks a writer can add, in what order, and the
// words that find each. The bubble menu and the block handle share `textStyles`, so every switcher offers the same list.
import { Extension, type ChainedCommands, type Editor } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import type { SuggestionOptions } from "@tiptap/suggestion";
import { typedMenu } from "./typed-menu";

/** A box a Block can sit in; boxes never nest, except a Table inside a Callout. */
type Box = "callout" | "table";

/** A style the Block holding the cursor can take; `icon` names a Lucide icon. */
export type TextStyle = {
  label: string;
  icon: string;
  keywords: string;
  apply: (chain: ChainedCommands) => ChainedCommands;
  isActive: (editor: Editor) => boolean;
  /** The box this style wraps the Blocks in, if any. */
  box?: Box;
};

/** One row of the "/" menu. */
export type SlashItem = {
  label: string;
  icon: string;
  section: "Basic blocks" | "Insert" | "Media";
  keywords: string;
  insert: (chain: ChainedCommands) => ChainedCommands;
  /** The box this row adds, which the menu leaves out where it cannot go. */
  box?: Box;
  /** Set on a row that adds inline content, such as a link, which a code block's plain text cannot hold. */
  inline?: true;
};

export const defaultTextStyle: TextStyle = {
  label: "Text",
  icon: "pilcrow",
  keywords: "paragraph plain",
  apply: (chain) => chain.setParagraph(),
  isActive: (editor) => editor.isActive("paragraph"),
};

const paragraph = defaultTextStyle;

const headings = ([1, 2, 3, 4, 5, 6] as const).map((level): TextStyle => ({
  label: `Heading ${level}`,
  icon: `heading${level}`,
  keywords: `h${level} title heading`,
  apply: (chain) => chain.setHeading({ level }),
  isActive: (editor) => editor.isActive("heading", { level }),
}));

const bulletList: TextStyle = {
  label: "Bullet list",
  icon: "list",
  keywords: "ul unordered bulleted",
  apply: (chain) => chain.toggleBulletList(),
  isActive: (editor) => editor.isActive("bulletList"),
};

const orderedList: TextStyle = {
  label: "Numbered list",
  icon: "list-ordered",
  keywords: "ol ordered number",
  apply: (chain) => chain.toggleOrderedList(),
  isActive: (editor) => editor.isActive("orderedList"),
};

const checklist: TextStyle = {
  label: "Checklist",
  icon: "list-todo",
  keywords: "todo to-do task checkbox",
  apply: (chain) => chain.toggleTaskList(),
  isActive: (editor) => editor.isActive("taskList"),
};

const blockquote: TextStyle = {
  label: "Quote",
  icon: "quote",
  keywords: "blockquote citation",
  apply: (chain) => chain.toggleBlockquote(),
  isActive: (editor) => editor.isActive("blockquote"),
};

const callout: TextStyle = {
  label: "Callout",
  icon: "lightbulb",
  keywords: "tip note warning info box emoji",
  apply: (chain) => chain.setCallout(),
  isActive: (editor) => editor.isActive("callout"),
  box: "callout",
};

const codeBlock: TextStyle = {
  label: "Code block",
  icon: "square-code",
  keywords: "code pre snippet",
  apply: (chain) => chain.toggleCodeBlock(),
  isActive: (editor) => editor.isActive("codeBlock"),
};

export const textStyles: readonly TextStyle[] = [
  paragraph,
  ...headings,
  bulletList,
  orderedList,
  checklist,
  blockquote,
  callout,
  codeBlock,
];

const stylePrecedence: readonly TextStyle[] = [
  ...headings,
  codeBlock,
  checklist,
  bulletList,
  orderedList,
  blockquote,
  callout,
];

/** The style of the Block holding the cursor; plain Text when none matches more closely. */
export function currentTextStyle(editor: Editor): TextStyle {
  return stylePrecedence.find((style) => style.isActive(editor)) ?? paragraph;
}

// Whether `box` can go at the cursor: nothing boxed goes in a table cell, and a Callout never goes in a Callout.
function boxFits(editor: Pick<Editor, "isActive">, box: Box | undefined): boolean {
  if (box === undefined) return true;
  return !editor.isActive("table") && !(box === "callout" && editor.isActive("callout"));
}

/** The styles the selected Blocks can be turned into where they are. */
export function textStylesAt(editor: Pick<Editor, "isActive">): TextStyle[] {
  return textStyles.filter((style) => boxFits(editor, style.box));
}

/**
 * Turns the selected Blocks into `style`, first lifting them out of any list, quote, or Callout they were in. A style
 * that cannot go where the Blocks are changes nothing.
 */
export function turnInto(editor: Editor, style: TextStyle): void {
  if (!boxFits(editor, style.box)) return;
  style.apply(editor.chain().focus().clearNodes()).run();
}

const slashItems: readonly SlashItem[] = [
  ...textStyles.map((style): SlashItem => ({
    label: style.label,
    icon: style.icon,
    section: "Basic blocks",
    keywords: style.keywords,
    insert: style.apply,
    box: style.box,
  })),
  {
    label: "Table",
    icon: "table",
    section: "Insert",
    keywords: "grid rows columns",
    insert: (chain) => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
    box: "table",
  },
  {
    label: "Divider",
    icon: "minus",
    section: "Insert",
    keywords: "hr rule line separator",
    insert: (chain) => chain.setHorizontalRule(),
  },
  {
    label: "Page",
    icon: "file-plus",
    section: "Insert",
    keywords: "subpage new page link",
    insert: (chain) => chain.addPage(),
    inline: true,
  },
  {
    label: "Image",
    icon: "image",
    section: "Media",
    keywords: "picture photo upload",
    insert: (chain) => chain.addImage(),
  },
  {
    label: "Image link",
    icon: "link",
    section: "Media",
    keywords: "picture photo web url embed",
    insert: (chain) => chain.addImageLink(),
  },
  {
    label: "File",
    icon: "paperclip",
    section: "Media",
    keywords: "upload attach attachment pdf document",
    insert: (chain) => chain.addFile(),
  },
];

/** The "/" menu rows that fit at `editor`'s cursor and whose label or keywords contain every word of `query`. */
export function matchSlashItems(query: string, editor: Pick<Editor, "isActive">): SlashItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return slashItems.filter((item) => {
    if (!boxFits(editor, item.box) || (item.inline && editor.isActive("codeBlock"))) return false;
    const haystack = `${item.label} ${item.keywords}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/**
 * The "/" menu rows that add a Block rather than restyle text, for a touch insert sheet beside a formatting toolbar:
 * Callout, then the Insert and Media rows, each only where it fits at `editor`'s cursor.
 */
export function insertableBlocks(editor: Pick<Editor, "isActive">): SlashItem[] {
  return matchSlashItems("", editor).filter((item) => item.section !== "Basic blocks" || item.label === callout.label);
}

type SlashMenuOptions = { render: SuggestionOptions<SlashItem>["render"] };

/** Opens on "/" and shows its matches through `render`; a pick replaces the "/" and the words after it. */
export const SlashMenu = Extension.create<SlashMenuOptions>({
  name: "slashMenu",

  addOptions() {
    return { render: undefined };
  },

  addProseMirrorPlugins() {
    return [
      typedMenu<SlashItem>({
        editor: this.editor,
        pluginKey: new PluginKey("slashMenu"),
        char: "/",
        items: matchSlashItems,
        command: ({ editor, range, props }) => props.insert(editor.chain().focus().deleteRange(range)).run(),
        render: this.options.render,
      }),
    ];
  },
});
