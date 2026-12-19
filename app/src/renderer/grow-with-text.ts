import type { Attachment } from "svelte/attachments";

/**
 * Sizes a textarea to its text, from its `rows` up to its CSS max-height, where it scrolls. Pass the current text so
 * the size follows every change.
 */
export function growWithText(text: string): Attachment<HTMLTextAreaElement> {
  void text;
  return (field) => {
    field.style.height = "auto";
    // scrollHeight leaves out the border, which a border-box height must include.
    field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
  };
}
