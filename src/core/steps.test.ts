import { describe, expect, it } from "vitest";
import { listed } from "./steps";

const EXAMPLE =
  "To describe the load, follow these steps: 1. Trace the primary traffic: users hit the API. 2. Count incoming volume: 500 requests a second. 3. Size the payloads: about 2.5 KB each. 4. Multiply them. 5. State the result.";

describe("listed", () => {
  it("sets the owner's example on separate lines, lead-in kept", () => {
    expect(listed(EXAMPLE).split("\n")).toEqual([
      "To describe the load, follow these steps:",
      "1. Trace the primary traffic: users hit the API.",
      "2. Count incoming volume: 500 requests a second.",
      "3. Size the payloads: about 2.5 KB each.",
      "4. Multiply them.",
      "5. State the result.",
    ]);
  });
  it("is stable when applied twice", () => expect(listed(listed(EXAMPLE))).toBe(listed(EXAMPLE)));
  it("reads a sequence that begins the line", () => expect(listed("1. Mix. 2. Bake.")).toBe("1. Mix.\n2. Bake."));
  it("reads inline bullets after a colon, and bullet dots", () => {
    expect(listed("Remember: - speed - cost - safety")).toBe("Remember:\n- speed\n- cost\n- safety");
    expect(listed("Three • a • b • c")).toBe("Three\n- a\n- b\n- c");
  });
  it("leaves near-misses alone", () => {
    for (const t of [
      "It takes 2.5 litres and 3.5 hours.",
      "In version 2. the API changed.",
      "Only 1. one thing here.",
      "Start at 2. then 3. then 4.",
      "Fast - and cheap - and good.",
      "One - two.",
      "Section 1. Intro and 1. again.",
    ]) expect(listed(t)).toBe(t);
  });
  it("leaves code, maths and existing lists alone", () => {
    const fence = "```\n1. a 2. b\n```";
    expect(listed(fence)).toBe(fence);
    expect(listed("Take `1. a 2. b` literally")).toBe("Take `1. a 2. b` literally");
    expect(listed("Since $1. a 2. b$ holds")).toBe("Since $1. a 2. b$ holds");
    expect(listed("- a - b\n- c")).toBe("- a - b\n- c");
    expect(listed("1. a\n2. b")).toBe("1. a\n2. b");
  });
});

describe("listed leaves tables and maths alone", () => {
  it("a table's rows and a $$ block are not set into steps", () => {
    const table = "| a | b |\n| - | - |\n| 1. x 2. y | - p - q |";
    expect(listed(table)).toBe(table);
    const maths = "$$\nx = 1. a 2. b\n$$";
    expect(listed(maths)).toBe(maths);
  });
});
