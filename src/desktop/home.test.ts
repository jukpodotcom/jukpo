import { join } from "node:path";
import { expect, it } from "vitest";
import { homeFolder } from "./home";

it("prefers JUKPO_HOME, else record/ inside the data folder (never the data folder itself)", () => {
  expect(homeFolder({ JUKPO_HOME: "/x" }, "/data")).toBe("/x");
  expect(homeFolder({ JUKPO_HOME: "" }, "/data")).toBe(join("/data", "record"));
  expect(homeFolder({}, "/data")).toBe(join("/data", "record"));
});
