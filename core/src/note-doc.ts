// A Note's Yjs document holding its title and Block body; hides the Yjs layout so the editor, store, and sync agree.
import * as Y from "yjs";

/** Encoded state of a Note with no title and no Blocks. */
export const emptyNoteState: Uint8Array = Y.encodeStateAsUpdate(new Y.Doc());

/** Merges multiple Yjs updates for the same document into one compact update. */
export function mergeDocumentUpdates(updates: readonly Uint8Array[]): Uint8Array {
  return Y.mergeUpdates([...updates]);
}

/** Block types that link to another Note via a string `note` attribute. */
export const noteLinkTypes = { block: "noteLink", mention: "noteMention" } as const;

/** Block types that show an Attachment via a string `attachment` attribute; an image without one is web-only. */
export const attachmentBlockTypes = { image: "image", file: "file" } as const;

const linkNames: ReadonlySet<string> = new Set(Object.values(noteLinkTypes));
const attachmentNames: ReadonlySet<string> = new Set(Object.values(attachmentBlockTypes));

/** A Block or text run in ProseMirror JSON shape, matching the editor's Yjs binding. */
export type BlockJson = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: BlockJson[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
};

/** One to-do checkbox item inside a Note, addressed by its 0-based document order. */
export type NoteTask = {
  index: number;
  text: string;
  checked: boolean;
};

const mergedOrigin = Symbol("merged");
const overlappingMarkSuffix = /--[a-zA-Z0-9+/=]{8}$/;

export class NoteDoc {
  readonly #doc = new Y.Doc();

  /** Throws if `state` is not a valid Yjs update. */
  constructor(state: Uint8Array) {
    Y.applyUpdate(this.#doc, state);
  }

  get title(): string {
    return this.#titleText().toString();
  }

  /** Applies only the minimal character diff so concurrent edits elsewhere in the title survive merging. */
  set title(title: string) {
    const text = this.#titleText();
    const current = text.toString();
    if (current === title) return;
    const [start, end] = changedRange(current, title);
    this.#doc.transact(() => {
      text.delete(start, current.length - end - start);
      text.insert(start, title.slice(start, title.length - end));
    });
  }

  /** Title Yjs text type for binding undo history across both title and body. */
  get titleText(): Y.Text {
    return this.#titleText();
  }

  /** Body fragment bound directly by the ProseMirror/Tiptap editor. */
  get body(): Y.XmlFragment {
    return this.#doc.getXmlFragment("body");
  }

  /** Body Blocks as ProseMirror JSON. */
  get blocks(): BlockJson[] {
    return this.body.toArray().flatMap(toJson);
  }

  /** Replaces every Block in one transaction. */
  set blocks(blocks: BlockJson[]) {
    const body = this.body;
    this.#doc.transact(() => {
      body.delete(0, body.length);
      body.insert(0, toYjs(blocks));
    });
  }

  /** Distinct Note IDs referenced by link Blocks or mentions inside this Note. */
  get linkedNotes(): Set<string> {
    return new Set(referencedIds(this.body, linkNames, "note"));
  }

  /**
   * The body as search reads it, NFC-normalized with one line per Block: its text, the title `titleOf` gives each
   * linked Page, image captions, and file names.
   */
  searchText(titleOf: (noteId: string) => string | undefined): string {
    return searchableText(this.body, titleOf)
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter((line) => line.length > 0)
      .join("\n")
      .normalize("NFC");
  }

  /** Distinct Attachment IDs shown by image or file Blocks anywhere inside this Note. */
  get referencedAttachments(): Set<string> {
    return new Set(referencedIds(this.body, attachmentNames, "attachment"));
  }

  /** All to-do items in this Note in document order, including nested subtasks. */
  tasks(titleOf?: (noteId: string) => string | undefined): NoteTask[] {
    return collectTaskElements(this.body).map((item, index) => ({
      index,
      text: taskItemText(item, titleOf),
      checked: isTaskChecked(item),
    }));
  }

  /**
   * Sets the `checked` state of the `index`-th to-do item in document order.
   * When `expectedText` is given, verifies the item matches it (falling back to a unique matching item with the
   * opposite checked state if concurrent edits shifted indices) so a stale index never toggles the wrong task.
   * Returns true if a matching item existed and its checked state changed.
   */
  setTaskChecked(
    index: number,
    checked: boolean,
    options?: { expectedText?: string; titleOf?: (noteId: string) => string | undefined },
  ): boolean {
    if (!Number.isInteger(index) || index < 0) return false;
    const items = collectTaskElements(this.body);
    const expectedText = options?.expectedText;
    let item = items[index];
    if (expectedText !== undefined) {
      if (item === undefined || taskItemText(item, options?.titleOf) !== expectedText) {
        const candidates = items.filter(
          (candidate) =>
            taskItemText(candidate, options?.titleOf) === expectedText && isTaskChecked(candidate) !== checked,
        );
        if (candidates.length !== 1) return false;
        item = candidates[0];
      }
    }
    if (item === undefined) return false;
    if (isTaskChecked(item) === checked) return false;
    const attributes: Y.XmlElement<Record<string, NonNullable<unknown>>> = item;
    this.#doc.transact(() => {
      attributes.setAttribute("checked", checked);
    });
    return true;
  }

  /** Full Yjs state encoded as a single update. */
  get state(): Uint8Array {
    return Y.encodeStateAsUpdate(this.#doc);
  }

  /** Merges a remote Yjs update in any order; throws if `update` is invalid. */
  apply(update: Uint8Array): void {
    Y.applyUpdate(this.#doc, update, mergedOrigin);
  }

  /** Subscribes to every update on this document, local or applied. */
  onUpdate(listener: (update: Uint8Array) => void): () => void {
    const handler = (update: Uint8Array) => listener(update);
    this.#doc.on("update", handler);
    return () => this.#doc.off("update", handler);
  }

  /** Subscribes only to local edits, excluding updates merged via `apply`. */
  onEdit(listener: (update: Uint8Array) => void): () => void {
    const handler = (update: Uint8Array, origin: unknown) => {
      if (origin !== mergedOrigin) listener(update);
    };
    this.#doc.on("update", handler);
    return () => this.#doc.off("update", handler);
  }

  destroy(): void {
    this.#doc.destroy();
  }

  #titleText(): Y.Text {
    return this.#doc.getText("title");
  }
}

function toJson(child: Y.XmlElement | Y.XmlText | Y.XmlHook): BlockJson[] {
  if (child instanceof Y.XmlText) {
    const delta: { insert: unknown; attributes?: Record<string, unknown> }[] = child.toDelta();
    return delta.flatMap(({ insert, attributes = {} }) => {
      if (typeof insert !== "string") return [];
      const marks = Object.entries(attributes).map(([name, value]) => {
        const type = name.replace(overlappingMarkSuffix, "");
        const attrs =
          typeof value === "object" && value !== null && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value))
            : {};
        return Object.keys(attrs).length > 0 ? { type, attrs } : { type };
      });
      return [marks.length > 0 ? { type: "text", text: insert, marks } : { type: "text", text: insert }];
    });
  }
  if (!(child instanceof Y.XmlElement)) return [];
  const block: BlockJson = { type: child.nodeName };
  const attrs: Record<string, unknown> = child.getAttributes();
  if (Object.keys(attrs).length > 0) block.attrs = attrs;
  const content = child.toArray().flatMap(toJson);
  if (content.length > 0) block.content = content;
  return [block];
}

function toYjs(blocks: BlockJson[]): (Y.XmlElement | Y.XmlText)[] {
  const made: (Y.XmlElement | Y.XmlText)[] = [];
  let runs: { insert: string; attributes: Record<string, unknown> }[] = [];
  const flushText = () => {
    if (runs.length === 0) return;
    const text = new Y.XmlText();
    text.applyDelta(runs);
    made.push(text);
    runs = [];
  };
  for (const block of blocks) {
    if (block.type === "text") {
      const attributes = Object.fromEntries((block.marks ?? []).map((mark) => [mark.type, mark.attrs ?? {}]));
      if (block.text) runs.push({ insert: block.text, attributes });
      continue;
    }
    flushText();
    const element = new Y.XmlElement(block.type);
    const attributes: Y.XmlElement<Record<string, NonNullable<unknown>>> = element;
    for (const [key, value] of Object.entries(block.attrs ?? {})) {
      if (value !== null && value !== undefined) attributes.setAttribute(key, value);
    }
    element.insert(0, toYjs(block.content ?? []));
    made.push(element);
  }
  flushText();
  return made;
}

const captionAttribute: ReadonlyMap<string, string> = new Map([
  [attachmentBlockTypes.image, "alt"],
  [attachmentBlockTypes.file, "name"],
]);

// Every Block element starts a line; a Page link, block or inline, reads as its title within the line around it.
function searchableText(node: Y.XmlFragment | Y.XmlElement, titleOf: (noteId: string) => string | undefined): string {
  return node
    .toArray()
    .map((child) => {
      if (child instanceof Y.XmlText) return plainRuns(child);
      if (!(child instanceof Y.XmlElement)) return "";
      if (linkNames.has(child.nodeName)) {
        const id: unknown = child.getAttribute("note");
        return typeof id === "string" ? ` ${titleOf(id) ?? ""} ` : " ";
      }
      const attribute = captionAttribute.get(child.nodeName);
      const caption: unknown = attribute === undefined ? undefined : child.getAttribute(attribute);
      return `\n${typeof caption === "string" ? caption : ""}\n${searchableText(child, titleOf)}\n`;
    })
    .join("");
}

function plainRuns(text: Y.XmlText): string {
  const delta: { insert: unknown }[] = text.toDelta();
  return delta.map(({ insert }) => (typeof insert === "string" ? insert : "")).join("");
}

const nestedListNames: ReadonlySet<string> = new Set(["taskList", "bulletList", "orderedList"]);

function collectTaskElements(node: Y.XmlFragment | Y.XmlElement): Y.XmlElement[] {
  const items: Y.XmlElement[] = [];
  for (const child of node.toArray()) {
    if (!(child instanceof Y.XmlElement)) continue;
    if (child.nodeName === "taskItem") items.push(child);
    items.push(...collectTaskElements(child));
  }
  return items;
}

function isTaskChecked(item: Y.XmlElement): boolean {
  const value: unknown = item.getAttribute("checked");
  return value === true || value === "true";
}

function taskItemText(node: Y.XmlElement, titleOf?: (noteId: string) => string | undefined): string {
  return ownText(node, titleOf).replace(/\s+/g, " ").trim().normalize("NFC");
}

function ownText(node: Y.XmlElement, titleOf?: (noteId: string) => string | undefined): string {
  return node
    .toArray()
    .map((child) => {
      if (child instanceof Y.XmlText) return plainRuns(child);
      if (!(child instanceof Y.XmlElement)) return "";
      if (nestedListNames.has(child.nodeName)) return "";
      if (linkNames.has(child.nodeName)) {
        const id: unknown = child.getAttribute("note");
        return typeof id === "string" ? ` ${titleOf?.(id) ?? ""} ` : " ";
      }
      return ` ${ownText(child, titleOf)} `;
    })
    .join("");
}

function referencedIds(node: Y.XmlFragment | Y.XmlElement, types: ReadonlySet<string>, attribute: string): string[] {
  return node.toArray().flatMap((child) => {
    if (!(child instanceof Y.XmlElement)) return [];
    const id: unknown = child.getAttribute(attribute);
    if (types.has(child.nodeName) && typeof id === "string" && id.length > 0) return [id];
    return referencedIds(child, types, attribute);
  });
}

// Common prefix and suffix lengths without splitting UTF-16 surrogate pairs.
function changedRange(before: string, after: string): [number, number] {
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before[start] === after[start]) start++;
  if (start > 0 && isHighSurrogate(before.charCodeAt(start - 1))) start--;
  let end = 0;
  while (end < limit - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  if (end > 0 && isLowSurrogate(before.charCodeAt(before.length - end))) end--;
  return [start, end];
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;
