import { expect, it } from "vitest";
import { homeFolder } from "./home";

it("prefers JUKPO_HOME, else the data folder", () => {
  expect(homeFolder({ JUKPO_HOME: "/x" }, "/data")).toBe("/x");
  expect(homeFolder({ JUKPO_HOME: "" }, "/data")).toBe("/data");
  expect(homeFolder({}, "/data")).toBe("/data");
});
