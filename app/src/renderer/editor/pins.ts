// Finds a spot or Block in a Note's body again after a wait, such as for an upload or a new Note, through every edit
// made meanwhile, the writer's own or another Device's. With a Yjs binding the shared document locates it, because
// another Device's change reaches the editor as a replace of each changed Block, which ProseMirror reads as a delete.
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  type ProsemirrorBinding,
} from "@tiptap/y-tiptap";

/** A spot or Block in a Note's body, found again wherever later edits moved it. */
export type Pin = {
  /** Where it is now; undefined once its Block was deleted or became another kind, so nothing lands in another. */
  at(): number | undefined;
  /** Stops following edits. */
  release(): void;
};

type TransactionEvent = { transaction: Transaction; appendedTransactions: Transaction[] };

/** Pins the start of the Block at `pos` in `editor`'s current body. */
export function pinBlock(editor: Editor, pos: number): Pin {
  const binding = sharedBody(editor);
  const node = editor.state.doc.nodeAt(pos);
  if (node === null) return lostPin;
  return binding === undefined ? mappedPin(editor, pos, followBlock) : sharedBlockPin(editor, binding, node);
}

/** Pins the spot `pos` in `editor`'s current body, inside the line that holds it, if any. */
export function pinPosition(editor: Editor, pos: number): Pin {
  const $pos = editor.state.doc.resolve(pos);
  const line = $pos.parent.isTextblock && $pos.depth > 0 ? pinBlock(editor, $pos.before()) : undefined;
  const binding = sharedBody(editor);
  const spot = binding === undefined ? mappedPin(editor, pos, followSpot) : sharedSpotPin(binding, pos);
  return {
    at: () => {
      const at = spot.at();
      if (line === undefined || at === undefined) return at;
      const start = line.at();
      const size = start === undefined ? 0 : (editor.state.doc.nodeAt(start)?.nodeSize ?? 0);
      return start !== undefined && at > start && at < start + size ? at : undefined;
    },
    release: () => {
      spot.release();
      line?.release();
    },
  };
}

const lostPin: Pin = { at: () => undefined, release: () => {} };

// A new Note's first empty line is the editor's own until the first edit stores it, so Yjs cannot locate anything in
// an empty body yet; its pins follow the edits made here instead.
function sharedBody(editor: Editor): ProsemirrorBinding | undefined {
  const binding = ySyncPluginKey.getState(editor.state)?.binding;
  return binding !== undefined && binding.type.length > 0 ? binding : undefined;
}

// Without a shared body, as in tests of the editor alone, every edit is a local transaction ProseMirror maps exactly.
function mappedPin(editor: Editor, pos: number, follow: (tr: Transaction, pos: number) => number | undefined): Pin {
  let at: number | undefined = pos;
  const onTransaction = ({ transaction, appendedTransactions }: TransactionEvent) => {
    for (const each of [transaction, ...appendedTransactions]) {
      if (at !== undefined) at = follow(each, at);
    }
  };
  editor.on("transaction", onTransaction);
  return { at: () => at, release: () => editor.off("transaction", onTransaction) };
}

function followBlock(transaction: Transaction, pos: number): number | undefined {
  const was = transaction.before.nodeAt(pos);
  const mapped = transaction.mapping.mapResult(pos);
  const block = mapped.deleted ? null : transaction.doc.nodeAt(mapped.pos);
  return block !== null && block.type === was?.type ? mapped.pos : undefined;
}

function followSpot(transaction: Transaction, pos: number): number | undefined {
  const mapped = transaction.mapping.mapResult(pos);
  return mapped.deletedAcross ? undefined : mapped.pos;
}

// A Block keeps its Yjs element through edits to its words, wherever they come from, while deleting it or turning it
// into another kind of Block replaces the element.
function sharedBlockPin(editor: Editor, binding: ProsemirrorBinding, node: ProseMirrorNode): Pin {
  const element = [...binding.mapping].find(([, shown]) => shown === node)?.[0];
  if (element === undefined) return lostPin;
  return {
    at: () => {
      const shown = binding.mapping.get(element);
      if (element._item?.deleted !== false || shown === undefined || Array.isArray(shown)) return undefined;
      return shown.type === node.type ? positionOf(editor.state.doc, shown) : undefined;
    },
    release: () => {},
  };
}

function sharedSpotPin(binding: ProsemirrorBinding, pos: number): Pin {
  const relative = absolutePositionToRelativePosition(pos, binding.type, binding.mapping);
  return {
    at: () => relativePositionToAbsolutePosition(binding.doc, binding.type, relative, binding.mapping) ?? undefined,
    release: () => {},
  };
}

function positionOf(doc: ProseMirrorNode, node: ProseMirrorNode): number | undefined {
  let found: number | undefined;
  doc.descendants((each, pos) => {
    if (found !== undefined) return false;
    if (each === node) found = pos;
    return found === undefined && !each.isTextblock;
  });
  return found;
}
