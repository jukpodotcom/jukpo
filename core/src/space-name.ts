// A Space's name and Look as its own Yjs document so the Server can gate renames separately from tree edits.
import * as Y from "yjs";

/** A Space's display name and optional Look hue and Icon name. */
export type NameAndLook = { name: string; color: string | null; icon: string | null };

/** Encoded state of a Space with no name or Look set yet. */
export const emptyNameAndLook: Uint8Array = Y.encodeStateAsUpdate(new Y.Doc());

const fieldsKey = "space";
const fieldNames = ["name", "color", "icon"] as const;

export class SpaceNameAndLook {
  readonly #doc = new Y.Doc();

  /** Throws if `state` is not a valid Yjs update. Pass `client` per session to avoid growing the Yjs state vector. */
  constructor(state: Uint8Array, client?: number) {
    Y.applyUpdate(this.#doc, state);
    if (client !== undefined) this.#doc.clientID = client;
  }

  /** Current name and Look, defaulting missing or unreadable fields to empty name and null color/icon. */
  get value(): NameAndLook {
    const fields = this.#fields();
    const readText = (field: keyof NameAndLook): string | null => {
      const value = fields.get(field);
      return typeof value === "string" ? value : null;
    };
    return { name: readText("name") ?? "", color: readText("color"), icon: readText("icon") };
  }

  /** Applies defined fields from `change` as one transaction and returns the delta, or undefined on a no-op. */
  update(change: Partial<NameAndLook>): Uint8Array | undefined {
    const fields = this.#fields();
    let made: Uint8Array | undefined;
    const capture = (update: Uint8Array) => {
      made = update;
    };
    this.#doc.on("update", capture);
    try {
      this.#doc.transact(() => {
        for (const field of fieldNames) {
          const next = change[field];
          if (next === undefined) continue;
          if (fields.has(field) && fields.get(field) === next) continue;
          fields.set(field, next);
        }
      });
    } finally {
      this.#doc.off("update", capture);
    }
    return made;
  }

  /** Merges a remote Yjs update in any order; throws if `update` is invalid. */
  apply(update: Uint8Array): void {
    Y.applyUpdate(this.#doc, update);
  }

  /** Full Yjs state encoded as a single update. */
  get state(): Uint8Array {
    return Y.encodeStateAsUpdate(this.#doc);
  }

  destroy(): void {
    this.#doc.destroy();
  }

  #fields(): Y.Map<unknown> {
    return this.#doc.getMap<unknown>(fieldsKey);
  }
}
