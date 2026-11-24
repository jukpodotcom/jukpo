import { describe, expect, it } from "vitest";
import { startTiming } from "./timing";

const facts = { task: "idea.lesson", provider: "antigravity", model: "gemini-flash", promptChars: 1234 } as const;

describe("a call's timing line", () => {
  it("has the task, provider, model, sizes and the three times, and nothing else", () => {
    let t = 1000;
    const timer = startTiming(facts, () => t);
    t = 1200;
    timer.activity();
    t = 5200;
    timer.text(10);
    t = 5300;
    timer.text(5);
    t = 6000;
    expect(timer.stop("ok")).toBe("model call task=idea.lesson provider=antigravity model=gemini-flash prompt=1234 first-activity-ms=200 first-text-ms=4200 total-ms=5000 output=15 outcome=ok");
  });

  it("says - for what never happened, and text counts as the first activity when nothing else came", () => {
    let t = 0;
    const silent = startTiming(facts, () => t);
    t = 90_000;
    expect(silent.stop("timeout")).toContain("first-activity-ms=- first-text-ms=- total-ms=90000 output=0 outcome=timeout");
    const plain = startTiming(facts, () => t);
    t += 300;
    plain.text(1);
    expect(plain.stop("ok")).toContain("first-activity-ms=300 first-text-ms=300");
  });
});

it("a name with a space or a line break cannot forge a second line", async () => {
  const { startTiming } = await import("./timing");
  const line = startTiming({ task: "idea.lesson", provider: "claude", model: "m\nmodel call task=x", promptChars: 1 }, () => 0).stop("ok");
  expect(line.split("\n")).toHaveLength(1);
  expect(line).toContain("model=m?model?call?task=x ");
});
