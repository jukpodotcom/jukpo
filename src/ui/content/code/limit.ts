/**
 * A code box's length limit: what is put in is cut to the room left, and the code already there is never touched. A
 * change that would pass the limit keeps the start of each insertion, in order, while room lasts.
 */
import { EditorState, type ChangeSpec } from "@codemirror/state";

export function keepWithin(maxLength: number) {
  return EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.newDoc.length <= maxLength) return tr;
    // Room is what the limit leaves after the code kept from before the change.
    let room = maxLength - tr.startState.doc.length;
    tr.changes.iterChangedRanges((fromA, toA) => (room += toA - fromA));
    const cut: ChangeSpec[] = [];
    tr.changes.iterChanges((_fromA, _toA, fromB, toB) => {
      const take = Math.max(0, Math.min(room, toB - fromB));
      room -= take;
      if (fromB + take < toB) cut.push({ from: fromB + take, to: toB });
    });
    return [tr, { changes: cut, sequential: true }];
  });
}
