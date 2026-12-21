// Hidden comments, Obsidian's `%% ... %%`: words the writer keeps in the Page for themselves, inline or as a Block of
// lines. They show, muted, only while the Page is being edited, and never to a Reader or in print; `editor-styles.css`
// hides them. Not to be confused with a Comment, which sits beside the Page rather than in it.
import { markInputRule, Mark, mergeAttributes, Node, wrappingInputRule } from "@tiptap/core";
import { stepOutKeys } from "./step-out";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    hiddenCommentBlock: {
      /** Wraps the selected lines in a hidden comment. */
      setHiddenCommentBlock: () => ReturnType;
    };
  }
}

const HiddenComment = Mark.create({
  name: "hiddenComment",
  // Words typed after a comment's closing "%%" are no longer hidden.
  inclusive: false,
  parseHTML: () => [{ tag: "span[data-hidden-comment]" }],
  renderHTML: ({ HTMLAttributes }) => [
    "span",
    mergeAttributes(HTMLAttributes, { "data-hidden-comment": "true", class: "hidden-comment" }),
    0,
  ],
  addInputRules() {
    return [markInputRule({ find: /%%((?:[^%\n]|%(?!%))+)%%$/, type: this.type })];
  },
});

const HiddenCommentBlock = Node.create({
  name: "hiddenCommentBlock",
  group: "block",
  content: "paragraph+",
  defining: true,
  parseHTML: () => [{ tag: 'div[data-type="hiddenCommentBlock"]' }],
  renderHTML: ({ HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, { "data-type": "hiddenCommentBlock", class: "hidden-comment-block" }),
    0,
  ],
  addCommands() {
    return {
      setHiddenCommentBlock:
        () =>
        ({ commands }) =>
          commands.wrapIn(this.name),
    };
  },
  addInputRules() {
    return [wrappingInputRule({ find: /^%%\s$/, type: this.type })];
  },
  addKeyboardShortcuts() {
    return stepOutKeys(this.name);
  },
});

/** The inline hidden comment mark and the hidden comment Block. */
export const hiddenComments = [HiddenComment, HiddenCommentBlock];
