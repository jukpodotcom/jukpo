import { expect, it } from "vitest";
import { CHANNELS, checkArgs } from "./bridge";

it("accepts exactly the declared arguments", () => {
  expect(() => checkArgs("record:readText", ["a"])).not.toThrow();
  expect(() => checkArgs("device:writeText", ["a", "b"])).not.toThrow();
  expect(() => checkArgs("port:machine", [])).not.toThrow();
});

it("rejects wrong counts and types, and channels that are not in the table", () => {
  expect(() => checkArgs("record:readText", [])).toThrow(TypeError);
  expect(() => checkArgs("record:readText", ["a", "b"])).toThrow(TypeError);
  expect(() => checkArgs("record:readText", [1])).toThrow(/must be a string/);
  expect(() => checkArgs("device:writeText", ["a", { x: 1 }])).toThrow(/must be a string/);
  expect(() => checkArgs("record:list", [null])).toThrow(TypeError);
  expect(() => checkArgs("port:machine", ["x"])).toThrow(TypeError);
  expect(() => checkArgs("record:remove", ["a"])).toThrow(/not a method/);
  expect(() => checkArgs("device:exists", ["a"])).toThrow(/not a method/);
});

it("the record's write carries an expectation that is \"absent\" or a file version, nothing else", () => {
  const stat = { kind: "file", size: 3, modified: 1700000000000, hash: "0123456789abcdef0123456789abcdef" };
  expect(() => checkArgs("record:writeText", ["a", "b", "absent"])).not.toThrow();
  expect(() => checkArgs("record:writeText", ["a", "b", stat])).not.toThrow();
  expect(() => checkArgs("record:writeText", ["a", "b"])).toThrow(TypeError);
  expect(() => checkArgs("record:writeText", ["a", "b", "present"])).toThrow(/absent/);
  expect(() => checkArgs("record:writeText", ["a", "b", { ...stat, size: -1 }])).toThrow(/absent/);
  expect(() => checkArgs("record:writeText", ["a", "b", { ...stat, kind: "link" }])).toThrow(/absent/);
  expect(() => checkArgs("record:writeText", ["a", "b", null])).toThrow(/absent/);
  expect(() => checkArgs("record:writeText", ["a", "b", { ...stat, hash: "xyz" }])).toThrow(/absent/);
  expect(() => checkArgs("record:writeText", ["a", "b", { kind: "file", size: 3, modified: 1 }])).toThrow(/absent/);
  expect(() => checkArgs("device:writeText", ["a", "b", "absent"])).toThrow(TypeError);
});

it("the record has no remove and no exists; the device has remove; one channel each", () => {
  expect(Object.keys(CHANNELS).sort()).toEqual([
    "device:appendText", "device:list", "device:readText", "device:remove", "device:stat", "device:writeText",
    "port:machine",
    "record:appendText", "record:list", "record:readText", "record:stat", "record:writeText",
  ]);
});
