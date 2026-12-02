import { describe, expect, it } from "vitest";
import { findJson, partialJson } from "./json";

describe("findJson", () => {
  it("reads a bare object, a fenced one and one inside a sentence", () => {
    expect(findJson('{"a":1}')).toEqual({ a: 1 });
    expect(findJson('```json\n{"a":[1,2]}\n```')).toEqual({ a: [1, 2] });
    expect(findJson('Here you go: {"a":"b"} Hope it helps.')).toEqual({ a: "b" });
  });
  it("says nothing for what is not JSON, and never throws", () => {
    expect(findJson("")).toBeUndefined();
    expect(findJson("no braces")).toBeUndefined();
    expect(findJson('{"a": ')).toBeUndefined();
  });
});

describe("partialJson", () => {
  const FULL =
    '{"title":"Photosynthesis","areas":[{"title":"Light reactions","afterThis":"say \\"why\\""},{"title":"Calvin ' +
    'cycle"}]}';

  it("is the whole value once the text is whole", () => {
    expect(partialJson(FULL)).toEqual(JSON.parse(FULL));
  });
  it("gives something sensible, and never throws, at every prefix of a reply", () => {
    let previous = 0;
    for (let n = 0; n <= FULL.length; n++) {
      const part = partialJson(FULL.slice(0, n));
      if (n === 0) expect(part).toBeUndefined();
      if (n >= 1) expect(part).toBeTypeOf("object");
      // The number of areas shown never goes down as the text grows.
      const areas = ((part as { areas?: unknown[] } | undefined)?.areas ?? []).length;
      expect(areas).toBeGreaterThanOrEqual(previous);
      previous = areas;
    }
  });
  it("shows a string as far as it has come, but not a key or a value that has not begun", () => {
    expect(partialJson('{"title":"Photosy')).toEqual({ title: "Photosy" });
    expect(partialJson('{"title":"Photo","ar')).toEqual({ title: "Photo" });
    expect(partialJson('{"title":"Photo","areas":')).toEqual({ title: "Photo" });
    expect(partialJson('{"title":"Photo",')).toEqual({ title: "Photo" });
    expect(partialJson('{"areas":[{"title":"A"},{"ti')).toEqual({ areas: [{ title: "A" }, {}] });
  });
  it("does not end a string at an escaped quote, and drops a half escape", () => {
    expect(partialJson('{"a":"say \\"hi')).toEqual({ a: 'say "hi' });
    expect(partialJson('{"a":"x\\')).toEqual({ a: "x" });
    expect(partialJson('{"a":"x\\u00')).toEqual({ a: "x" });
  });
  it("ignores a fence or a sentence before the object", () => {
    expect(partialJson('```json\n{"a":"b')).toEqual({ a: "b" });
    expect(partialJson("thinking…")).toBeUndefined();
  });
  it("leaves a number or word at the end out until it is whole", () => {
    expect(partialJson('{"n":1,"m":12')).toEqual({ n: 1 });
    expect(partialJson('{"list":[1,2,tr')).toEqual({ list: [1, 2] });
  });
});
