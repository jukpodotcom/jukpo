// What kind of Callout a Block is, read the same way by the editor, Markdown paste and export, and the Version diff.
// Hides Obsidian's type aliases and how a Callout written before types existed, which held only an emoji, is read.

/** Obsidian's 13 Callout types, in the order a picker offers them. */
export const calloutTypes = [
  "note",
  "abstract",
  "info",
  "todo",
  "tip",
  "success",
  "question",
  "warning",
  "failure",
  "danger",
  "bug",
  "example",
  "quote",
] as const;

export type CalloutType = (typeof calloutTypes)[number];

/** Whether a Callout folds, and if so whether it starts open (`+` in Markdown) or closed (`-`). */
export type CalloutFold = "open" | "closed" | null;

/** A Callout's look: its type, its title (empty for the type's own name), and how it folds. */
export type Callout = { type: CalloutType; title: string; fold: CalloutFold };

const aliases: ReadonlyMap<string, CalloutType> = new Map([
  ["summary", "abstract"],
  ["tldr", "abstract"],
  ["hint", "tip"],
  ["important", "tip"],
  ["check", "success"],
  ["done", "success"],
  ["help", "question"],
  ["faq", "question"],
  ["caution", "warning"],
  ["attention", "warning"],
  ["fail", "failure"],
  ["missing", "failure"],
  ["error", "danger"],
  ["cite", "quote"],
]);

// Before Callouts had types, each held one emoji from a fixed picker.
const legacyIcons: ReadonlyMap<string, CalloutType> = new Map([
  ["💡", "tip"],
  ["📌", "note"],
  ["⚠️", "warning"],
  ["❗", "danger"],
  ["✅", "success"],
  ["ℹ️", "info"],
  ["🔥", "danger"],
  ["📝", "note"],
  ["❤️", "tip"],
  ["🎉", "success"],
]);

const typeNames: ReadonlySet<string> = new Set(calloutTypes);

function isCalloutType(name: string): name is CalloutType {
  return typeNames.has(name);
}

/** The Callout type `name` stands for in Markdown, such as `TIP`, `faq`, or `tldr`; undefined for an unknown name. */
export function parseCalloutType(name: string): CalloutType | undefined {
  const lower = name.trim().toLowerCase();
  return isCalloutType(lower) ? lower : aliases.get(lower);
}

/**
 * The Callout a Block's `attrs` describe. A legacy `icon` wins while it is set, since choosing a type clears it, and
 * anything unreadable falls back to a plain, unfolded Note.
 */
export function calloutOf(attrs: Readonly<Record<string, unknown>> | undefined): Callout {
  const icon = attrs?.icon;
  const named = attrs?.calloutType;
  const legacy = typeof icon === "string" && icon !== "" ? (legacyIcons.get(icon) ?? "note") : undefined;
  const type = legacy ?? (typeof named === "string" && isCalloutType(named) ? named : "note");
  const title = typeof attrs?.title === "string" ? attrs.title : "";
  const fold = attrs?.fold === "open" || attrs?.fold === "closed" ? attrs.fold : null;
  return { type, title, fold };
}
