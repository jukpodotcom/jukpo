import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { emptyNameAndLook, SpaceNameAndLook, type NameAndLook } from "./space-name";

const fieldArbitrary = fc.record<Partial<NameAndLook>>(
  {
    name: fc.string({ maxLength: 20 }),
    color: fc.option(fc.constantFrom("amber", "blue", "green", "rose"), { nil: null }),
    icon: fc.option(fc.constantFrom("book", "home", "sparkles"), { nil: null }),
  },
  { requiredKeys: [] },
);

describe("SpaceNameAndLook", () => {
  it("starts with an empty name and null color and icon", () => {
    const doc = new SpaceNameAndLook(emptyNameAndLook);
    expect(doc.value).toEqual({ name: "", color: null, icon: null });
    doc.destroy();
  });

  it("updates partial fields without disturbing untouched ones and returns undefined on no-op", () => {
    const doc = new SpaceNameAndLook(emptyNameAndLook, 7);
    const first = doc.update({ name: "Kitchen" });
    expect(first).toBeInstanceOf(Uint8Array);
    expect(doc.update({ name: "Kitchen" })).toBeUndefined();

    const second = doc.update({ color: "amber", icon: "book" });
    expect(second).toBeInstanceOf(Uint8Array);
    expect(doc.value).toEqual({ name: "Kitchen", color: "amber", icon: "book" });

    const reloaded = new SpaceNameAndLook(doc.state);
    expect(reloaded.value).toEqual({ name: "Kitchen", color: "amber", icon: "book" });
    doc.destroy();
    reloaded.destroy();
  });

  it("merges concurrent updates to disjoint fields and converges on arbitrary concurrent edits", () => {
    const base = new SpaceNameAndLook(emptyNameAndLook, 1);
    base.update({ name: "Work" });

    const left = new SpaceNameAndLook(base.state, 2);
    const right = new SpaceNameAndLook(base.state, 3);
    const leftUpdate = left.update({ name: "Projects" });
    const rightUpdate = right.update({ color: "blue", icon: "home" });
    if (rightUpdate) left.apply(rightUpdate);
    if (leftUpdate) right.apply(leftUpdate);

    expect(left.value).toEqual({ name: "Projects", color: "blue", icon: "home" });
    expect(right.value).toEqual(left.value);

    base.destroy();
    left.destroy();
    right.destroy();

    fc.assert(
      fc.property(fieldArbitrary, fieldArbitrary, (aChange, bChange) => {
        const a = new SpaceNameAndLook(emptyNameAndLook, 10);
        const b = new SpaceNameAndLook(emptyNameAndLook, 20);
        const uA = a.update(aChange);
        const uB = b.update(bChange);
        if (uB) a.apply(uB);
        if (uA) b.apply(uA);
        expect(a.value).toEqual(b.value);
        a.destroy();
        b.destroy();
      }),
    );
  });

  it("reuses one Yjs client across session writes when client is provided", () => {
    let state = emptyNameAndLook;
    for (let i = 0; i < 10; i++) {
      const doc = new SpaceNameAndLook(state, 5);
      doc.update({ name: `Space ${i}` });
      state = doc.state;
      doc.destroy();
    }
    expect(Y.decodeStateVector(Y.encodeStateVectorFromUpdate(state)).size).toBe(1);
  });

  it("rejects invalid Yjs updates", () => {
    expect(() => new SpaceNameAndLook(new Uint8Array([255, 255, 255]))).toThrow();
    const doc = new SpaceNameAndLook(emptyNameAndLook);
    expect(() => doc.apply(new Uint8Array([1, 2, 3]))).toThrow();
    doc.destroy();
  });

  it("defaults non-string remote fields safely", () => {
    const raw = new Y.Doc();
    const map = raw.getMap("space");
    map.set("name", 123);
    map.set("color", ["blue"]);
    map.set("icon", { name: "book" });
    const doc = new SpaceNameAndLook(Y.encodeStateAsUpdate(raw));
    expect(doc.value).toEqual({ name: "", color: null, icon: null });
    raw.destroy();
    doc.destroy();
  });
});
