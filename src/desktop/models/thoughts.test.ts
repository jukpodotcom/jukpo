import { describe, expect, it } from "vitest";
import { THOUGHTS_CAP } from "../../core/port";
import { createThoughts } from "./thoughts";

describe("thoughts held for one call", () => {
  it("collect pieces as plain text, exactly as sent", () => {
    const t = createThoughts(true);
    expect(t.add("Let me <b>think</b> ")).toBe(true);
    t.add("# about it");
    expect(t.text()).toBe("Let me <b>think</b> # about it");
  });
  it("when not allowed (by the learner or the request) are nothing at all", () => {
    const t = createThoughts(false);
    expect(t.add("secret")).toBe(false);
    expect(t.text()).toBe("");
  });
  it("keep only the last THOUGHTS_CAP characters, however much is thought", () => {
    const t = createThoughts(true);
    for (let i = 0; i < 50; i++) t.add("x".repeat(1000));
    t.add("END");
    expect(t.text()).toHaveLength(THOUGHTS_CAP);
    expect(t.text().endsWith("xEND")).toBe(true);
  });
  it("never begin with half of a surrogate pair", () => {
    const t = createThoughts(true);
    t.add("a" + "😀".repeat(THOUGHTS_CAP / 2));
    const first = t.text().charCodeAt(0);
    expect(first >= 0xdc00 && first <= 0xdfff).toBe(false);
  });
  it("are forgotten on clear", () => {
    const t = createThoughts(true);
    t.add("x");
    t.clear();
    expect(t.text()).toBe("");
  });
});
