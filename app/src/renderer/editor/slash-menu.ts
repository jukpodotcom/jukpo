// The "/" menu and the text styles a Block can be turned into: which Blocks a writer can add, in what order, and the
// words that find each. The bubble menu and the block handle share `textStyles`, so all switchers offer the same list.
import { Extension, type ChainedCommands, type Editor } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import type { SuggestionOptions } from "@tiptap/suggestion";
import { typedMenu } from "./typed-menu";

/** A style the Block holding the cursor can take; `icon` names a Lucide icon. */
export type TextStyle = {
  label: string;
  icon: string;
  keywords: string;
  apply: (chain: ChainedCommands) => ChainedCommands;
  isActive: (editor: Editor) => boolean;
  /** Set on a style that wraps the Blocks in a box, which a table cell cannot hold. */
  boxed?: true;
};

/** One row of the "/" menu. */
export type SlashItem = {
  label: string;
  icon: string;
  section: "Basic blocks" | "Insert" | "Media";
  keywords: string;
  insert: (chain: ChainedCommands) => ChainedCommands;
  /** Set on a row that adds a box, which the menu leaves out of a table cell. */
  boxed?: true;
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
  keywords: "tip note warning info box admonition",
  apply: (chain) => chain.setCallout(),
  isActive: (editor) => editor.isActive("callout"),
  boxed: true,
};

const toggle: TextStyle = {
  label: "Toggle",
  icon: "list-collapse",
  keywords: "details collapsible fold summary disclosure",
  apply: (chain) => chain.setDetails(),
  isActive: (editor) => editor.isActive("details"),
  boxed: true,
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
  toggle,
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
  toggle,
];

/** The style of the Block holding the cursor; plain Text when none matches more closely. */
export function currentTextStyle(editor: Editor): TextStyle {
  return stylePrecedence.find((style) => style.isActive(editor)) ?? paragraph;
}

// Whether a style or row can go at the cursor: nothing boxed goes in a table cell.
function fits(editor: Pick<Editor, "isActive">, boxed: true | undefined): boolean {
  return boxed === undefined || !editor.isActive("table");
}

/** The styles the selected Blocks can be turned into where they are. */
export function textStylesAt(editor: Pick<Editor, "isActive">): TextStyle[] {
  return textStyles.filter((style) => fits(editor, style.boxed));
}

/**
 * Turns the selected Blocks into `style`, first lifting them out of any list, quote, or Callout they were in. A style
 * that cannot go where the Blocks are changes nothing.
 */
export function turnInto(editor: Editor, style: TextStyle): void {
  if (!fits(editor, style.boxed)) return;
  style.apply(editor.chain().focus().clearNodes()).run();
}

const slashItems: readonly SlashItem[] = [
  ...textStyles.map((style): SlashItem => ({
    label: style.label,
    icon: style.icon,
    section: "Basic blocks",
    keywords: style.keywords,
    insert: style.apply,
    boxed: style.boxed,
  })),
  {
    label: "Table",
    icon: "table",
    section: "Insert",
    keywords: "grid rows columns",
    insert: (chain) => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
    boxed: true,
  },
  {
    label: "Divider",
    icon: "minus",
    section: "Insert",
    keywords: "hr rule line separator",
    insert: (chain) => chain.setHorizontalRule(),
  },
  {
    label: "Math block",
    icon: "sigma",
    section: "Insert",
    keywords: "latex equation formula katex tex $$",
    insert: (chain) => chain.insertMathBlock(),
  },
  {
    label: "Mermaid diagram",
    icon: "workflow",
    section: "Insert",
    keywords: "chart flowchart graph sequence ```mermaid",
    insert: (chain) => chain.setCodeBlock({ language: "mermaid" }),
  },
  {
    label: "Query block",
    icon: "search",
    section: "Insert",
    keywords: "search find results filter list ```query",
    insert: (chain) => chain.setCodeBlock({ language: "query" }),
  },
  {
    label: "Base",
    icon: "table",
    section: "Insert",
    keywords: "database view table cards list properties formula ```base",
    insert: (chain) =>
      chain.insertContent({
        type: "codeBlock",
        attrs: { language: "base" },
        content: [
          {
            type: "text",
            text: "views:\n  - type: table\n    name: Table\n    order: [file.name, file.folder, file.tags]\n",
          },
        ],
      }),
  },
  {
    label: "Footnote",
    icon: "superscript",
    section: "Insert",
    keywords: "reference citation source endnote",
    insert: (chain) => chain.insertFootnote(),
    inline: true,
  },
  {
    label: "Hidden comment",
    icon: "eye-off",
    section: "Insert",
    keywords: "%% private author remark",
    insert: (chain) => chain.setHiddenCommentBlock(),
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
    if (!fits(editor, item.boxed) || (item.inline && editor.isActive("codeBlock"))) return false;
    const haystack = `${item.label} ${item.keywords}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/**
 * The "/" menu rows that add a Block rather than restyle text, for a touch insert sheet beside a formatting toolbar:
 * the boxes, then the Insert and Media rows, each only where it fits at `editor`'s cursor.
 */
export function insertableBlocks(editor: Pick<Editor, "isActive">): SlashItem[] {
  return matchSlashItems("", editor).filter((item) => item.section !== "Basic blocks" || item.boxed === true);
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
