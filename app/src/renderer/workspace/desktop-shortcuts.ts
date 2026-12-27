// Reads a window keydown as one of Desktop's workspace shortcuts, deciding which keys a text field or dialog keeps.
// It names the shortcut only; whether it applies to the workspace's current state is left to the caller.

export type DesktopShortcut =
  | { readonly kind: "search" }
  | { readonly kind: "toggle-split" }
  | { readonly kind: "back" }
  | { readonly kind: "forward" }
  | { readonly kind: "dismiss" }
  | { readonly kind: "enter-space"; readonly index: number }
  | { readonly kind: "toggle-sidebar" }
  | { readonly kind: "toggle-editor-bar" }
  | { readonly kind: "new-tab" }
  | { readonly kind: "close" }
  | { readonly kind: "settings" };

const choiceInputTypes = ["checkbox", "radio", "button", "submit", "reset"];

export function desktopShortcut(event: KeyboardEvent): DesktopShortcut | undefined {
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (target !== null && target.closest("dialog, [role='dialog']") !== null) return undefined;
  const mod = event.metaKey || event.ctrlKey;
  const plainMod = mod && !event.altKey && !event.shiftKey;
  // Search, split, settings, and editor-bar toggle work even while writing, as these combos mean nothing in text.
  if (plainMod && event.key.toLowerCase() === "k") return { kind: "search" };
  if (plainMod && event.key === "\\") return { kind: "toggle-split" };
  if (plainMod && event.key === ",") return { kind: "settings" };
  if (mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === "t") return { kind: "toggle-editor-bar" };
  const inText =
    target !== null &&
    (target.isContentEditable ||
      target.closest("textarea, select") !== null ||
      (target instanceof HTMLInputElement && !choiceInputTypes.includes(target.type)));
  const step = historyStep(event, inText);
  if (step !== undefined) return { kind: step };
  if (inText) return undefined;
  if (event.key === "Escape" && !mod && !event.altKey && !event.shiftKey) return { kind: "dismiss" };
  if (!plainMod) return undefined;
  if (event.key >= "1" && event.key <= "9") {
    return { kind: "enter-space", index: Number.parseInt(event.key, 10) - 1 };
  }
  const lower = event.key.toLowerCase();
  if (lower === "b") return { kind: "toggle-sidebar" };
  if (lower === "t") return { kind: "new-tab" };
  if (lower === "w") return { kind: "close" };
  return undefined;
}

// Cmd/Ctrl+[ and ] go Back and Forward even while writing, since no text field uses them; Alt+Left and Right move
// the cursor by word in text, so they go Back and Forward only outside it.
function historyStep(event: KeyboardEvent, inText: boolean): "back" | "forward" | undefined {
  const mod = event.metaKey || event.ctrlKey;
  if (event.shiftKey) return undefined;
  if (mod && !event.altKey && event.key === "[") return "back";
  if (mod && !event.altKey && event.key === "]") return "forward";
  if (inText || mod || !event.altKey) return undefined;
  if (event.key === "ArrowLeft") return "back";
  if (event.key === "ArrowRight") return "forward";
  return undefined;
}
