// The Note editor's Block and mark set, bound to a NoteDoc body, and the formatting commands toolbars can offer.
// Owns which Tiptap extensions exist so the editor, its styles, and every toolbar agree on one schema.
import type { AnyExtension, Editor } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import StarterKit from "@tiptap/starter-kit";
import type * as Y from "yjs";

/** Extensions for editing `body` collaboratively, with `undoManager` as the only undo history. */
export function noteExtensions(body: Y.XmlFragment, undoManager: Y.UndoManager): AnyExtension[] {
  return [
    // No trailing-node fixer: it edits a Note just by opening it, which readers cannot save and which two
    // devices opening the same Note would both do, merging into duplicate empty paragraphs.
    StarterKit.configure({ undoRedo: false, link: false, trailingNode: false }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({ placeholder: "Start writing…" }),
    Collaboration.configure({ fragment: body, yUndoOptions: { undoManager } }),
  ];
}

export type TitleDelta = readonly { insert?: unknown; delete?: number; retain?: number }[];
export type CaretAffinity = "before" | "after";

/** Maps a caret offset in the old title through a Yjs text delta so remote edits and undo keep the caret in place. */
export function shiftTitleOffset(offset: number, delta: TitleDelta, affinity: CaretAffinity = "before"): number {
  let index = 0;
  let shifted = offset;
  for (const op of delta) {
    if (index > offset) break;
    if (op.retain !== undefined) {
      index += op.retain;
    } else if (op.delete !== undefined) {
      shifted -= Math.max(0, Math.min(op.delete, offset - index));
      index += op.delete;
    } else if (typeof op.insert === "string") {
      if (affinity === "after" ? index <= offset : index < offset) shifted += op.insert.length;
    }
  }
  return shifted;
}

export type FormatGroup = "mark" | "heading" | "block";

export type FormatName =
  | "bold"
  | "italic"
  | "underline"
  | "strike"
  | "code"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "blockquote"
  | "codeBlock";

type Format = {
  name: FormatName;
  group: FormatGroup;
  label: string;
  icon: string;
  isActive(editor: Editor): boolean;
  toggle(editor: Editor): void;
};

export const formats: readonly Format[] = [
  {
    name: "bold",
    group: "mark",
    label: "Bold",
    icon: "bold",
    isActive: (editor) => editor.isActive("bold"),
    toggle: (editor) => editor.chain().focus().toggleBold().run(),
  },
  {
    name: "italic",
    group: "mark",
    label: "Italic",
    icon: "italic",
    isActive: (editor) => editor.isActive("italic"),
    toggle: (editor) => editor.chain().focus().toggleItalic().run(),
  },
  {
    name: "underline",
    group: "mark",
    label: "Underline",
    icon: "underline",
    isActive: (editor) => editor.isActive("underline"),
    toggle: (editor) => editor.chain().focus().toggleUnderline().run(),
  },
  {
    name: "strike",
    group: "mark",
    label: "Strikethrough",
    icon: "strikethrough",
    isActive: (editor) => editor.isActive("strike"),
    toggle: (editor) => editor.chain().focus().toggleStrike().run(),
  },
  {
    name: "code",
    group: "mark",
    label: "Inline code",
    icon: "code",
    isActive: (editor) => editor.isActive("code"),
    toggle: (editor) => editor.chain().focus().toggleCode().run(),
  },
  {
    name: "heading1",
    group: "heading",
    label: "Heading 1",
    icon: "heading1",
    isActive: (editor) => editor.isActive("heading", { level: 1 }),
    toggle: (editor) => editor.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    name: "heading2",
    group: "heading",
    label: "Heading 2",
    icon: "heading2",
    isActive: (editor) => editor.isActive("heading", { level: 2 }),
    toggle: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    name: "heading3",
    group: "heading",
    label: "Heading 3",
    icon: "heading3",
    isActive: (editor) => editor.isActive("heading", { level: 3 }),
    toggle: (editor) => editor.chain().focus().toggleHeading({ level: 3 }).run(),
  },
  {
    name: "bulletList",
    group: "block",
    label: "Bulleted list",
    icon: "list",
    isActive: (editor) => editor.isActive("bulletList"),
    toggle: (editor) => editor.chain().focus().toggleBulletList().run(),
  },
  {
    name: "orderedList",
    group: "block",
    label: "Numbered list",
    icon: "list-ordered",
    isActive: (editor) => editor.isActive("orderedList"),
    toggle: (editor) => editor.chain().focus().toggleOrderedList().run(),
  },
  {
    name: "taskList",
    group: "block",
    label: "Checklist",
    icon: "list-todo",
    isActive: (editor) => editor.isActive("taskList"),
    toggle: (editor) => editor.chain().focus().toggleTaskList().run(),
  },
  {
    name: "blockquote",
    group: "block",
    label: "Quote",
    icon: "quote",
    isActive: (editor) => editor.isActive("blockquote"),
    toggle: (editor) => editor.chain().focus().toggleBlockquote().run(),
  },
  {
    name: "codeBlock",
    group: "block",
    label: "Code block",
    icon: "square-code",
    isActive: (editor) => editor.isActive("codeBlock"),
    toggle: (editor) => editor.chain().focus().toggleCodeBlock().run(),
  },
];

/** What a formatting toolbar shows and does for the focused Note; rebuilt whenever the editor changes. */
export type Formatting = {
  formats: readonly { name: FormatName; group: FormatGroup; label: string; icon: string; active: boolean }[];
  canUndo: boolean;
  canRedo: boolean;
  toggle(name: FormatName): void;
  undo(): void;
  redo(): void;
};
