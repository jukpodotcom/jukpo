import { describe, expect, it } from "vitest";
import { fakePort } from "./testing/fake-port";
import { isId, newId } from "./ids";

describe("ids", () => {
  it("are a prefix, an underscore and 12 characters of lowercase Crockford base 32", () => {
    const port = fakePort();
    for (let i = 0; i < 200; i++) expect(newId("i", port.random)).toMatch(/^i_[0-9a-hjkmnp-tv-z]{12}$/);
  });

  it("use all five bits of every byte and never the letters i, l, o, u", () => {
    const seen = new Set<string>();
    const walk = { bytes: (n: number) => Uint8Array.from({ length: n }, (_, i) => (seen.size + i) % 256) };
    for (let i = 0; i < 40; i++)
      newId("k", walk)
        .slice(2)
        .split("")
        .forEach((c) => seen.add(c));
    expect([...seen].some((c) => "ilou".includes(c))).toBe(false);
    expect(seen.size).toBe(32);
  });

  it("differ between seeds and repeat for one seed", () => {
    expect(newId("s", fakePort({}, { seed: 1 }).random)).toBe(newId("s", fakePort({}, { seed: 1 }).random));
    expect(newId("s", fakePort({}, { seed: 1 }).random)).not.toBe(newId("s", fakePort({}, { seed: 2 }).random));
  });

  it("isId refuses another kind, a wrong length, capitals and path characters", () => {
    expect(isId("i", "i_7k2m9x4qh8c3")).toBe(true);
    expect(isId("s", "i_7k2m9x4qh8c3")).toBe(false);
    expect(isId("i", "i_7k2m9x4qh8c")).toBe(false);
    expect(isId("i", "i_7K2M9X4QH8C3")).toBe(false);
    expect(isId("i", "i_7k2m9x4qh8c/")).toBe(false);
    expect(isId("i", "i_7k2m9x4qh8il")).toBe(false);
    expect(isId("i", 5)).toBe(false);
  });
});
