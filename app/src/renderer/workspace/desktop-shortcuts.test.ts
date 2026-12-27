// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { desktopShortcut } from "./desktop-shortcuts";

function keyEvent(
  key: string,
  options: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; target?: EventTarget } = {},
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    metaKey: options.metaKey ?? false,
    ctrlKey: options.ctrlKey ?? false,
    shiftKey: options.shiftKey ?? false,
    altKey: options.altKey ?? false,
  });
  if (options.target !== undefined) {
    Object.defineProperty(event, "target", { value: options.target });
  }
  return event;
}

describe("desktopShortcut", () => {
  it("recognizes Cmd/Ctrl+Shift+T to toggle the editor bar even while writing in an editor", () => {
    const field = document.createElement("textarea");
    document.body.append(field);
    try {
      expect(desktopShortcut(keyEvent("T", { metaKey: true, shiftKey: true, target: field }))).toEqual({
        kind: "toggle-editor-bar",
      });
      expect(desktopShortcut(keyEvent("t", { ctrlKey: true, shiftKey: true, target: field }))).toEqual({
        kind: "toggle-editor-bar",
      });
      // Plain Cmd/Ctrl+T outside text opens a new tab instead of toggling the editor bar.
      expect(desktopShortcut(keyEvent("t", { metaKey: true }))).toEqual({ kind: "new-tab" });
      expect(desktopShortcut(keyEvent("t", { metaKey: true, target: field }))).toBeUndefined();
    } finally {
      field.remove();
    }
  });

  it("ignores workspace shortcuts inside modal dialogs", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const button = document.createElement("button");
    dialog.append(button);
    document.body.append(dialog);
    try {
      expect(desktopShortcut(keyEvent("T", { metaKey: true, shiftKey: true, target: button }))).toBeUndefined();
      expect(desktopShortcut(keyEvent("k", { metaKey: true, target: button }))).toBeUndefined();
    } finally {
      dialog.remove();
    }
  });
});
