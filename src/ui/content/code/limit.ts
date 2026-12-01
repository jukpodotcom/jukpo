/**
 * A code box's length limit: what is put in is cut to the room left, and the code already there is never touched.
 * A change that would pass the limit keeps the start of each insertion, in order, while room lasts; the rest of it is
 * not taken (the count under the box shows the limit was met). The cursor stays after what was taken.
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
