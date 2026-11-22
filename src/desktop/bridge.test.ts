import { expect, it } from "vitest";
import { checkArgs } from "./bridge";

it("accepts exactly the declared arguments", () => {
  expect(() => checkArgs("readText", ["a"])).not.toThrow();
  expect(() => checkArgs("writeText", ["a", "b"])).not.toThrow();
});

it("rejects wrong counts and types", () => {
  expect(() => checkArgs("readText", [])).toThrow(TypeError);
  expect(() => checkArgs("readText", ["a", "b"])).toThrow(TypeError);
  expect(() => checkArgs("readText", [1])).toThrow(/must be a string/);
  expect(() => checkArgs("writeText", ["a", { x: 1 }])).toThrow(/must be a string/);
  expect(() => checkArgs("list", [null])).toThrow(TypeError);
});
